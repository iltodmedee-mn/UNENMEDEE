/**
 * Push notifications for subscribers ("Мэдэгдэл авах").
 *
 *   npm run push:send -- --mode news     # important news analyzed in the last day (after ai:process)
 *   npm run push:send -- --mode digest   # the newest digest edition (after npm run digest)
 *   npm run push:send -- --mode news --dry-run
 *
 * News: importance >= 70 or a risk flag, published in the last 24 h, never notified before.
 * One notification per run: the top story, with "+N чухал мэдээ" for the rest.
 * News mode also sends "Миний гишүүн" alerts: one per subscriber whose followed MPs are named
 * (extracted_entities.people = politicians.short_name) in articles of the last 24 h.
 */
import "dotenv/config";
import "@/lib/runtime-banner";
import { parseArgs } from "node:util";

import { and, desc, eq, gte, inArray, isNull, sql } from "drizzle-orm";

import { closeDb, getDb, hasDatabase } from "@/db";
import { appSettings, articles, digests, politicians, pushSubscriptions } from "@/db/schema";
import { advanceMarker, rewindMarker } from "@/lib/claims";
import { mentionAlerts, mentionLookupNames } from "@/lib/officials/follow-alerts";
import { selectPushCandidates } from "@/lib/push/news-selection";
import { digestPayload, newsPayload, type PushPayload } from "@/lib/push/core";
import { sendToAll, sendToEndpoint } from "@/lib/push/server";
import { errorDetail, oneLine } from "@/lib/log-safe";
import { displayTitle, postable } from "@/lib/story-rules";

const { values } = parseArgs({
  options: {
    mode: { type: "string", default: "news" },
    "dry-run": { type: "boolean", default: false },
  },
});

const IMPORTANCE_MIN = Number(process.env.PUSH_IMPORTANCE_MIN ?? 70);
const LAST_DIGEST_KEY = "push_last_digest_id";

async function newsPayloads(): Promise<{ payloads: PushPayload[]; ids: number[] }> {
  const db = getDb();
  const rows = await selectPushCandidates(db, IMPORTANCE_MIN);
  const payload = newsPayload(rows);
  return { payloads: payload ? [payload] : [], ids: rows.map((r) => r.id) };
}

async function digestPayloads(): Promise<{ payloads: PushPayload[]; digestId: number | null; previous?: string | null }> {
  const db = getDb();
  const [latest] = await db
    .select()
    .from(digests)
    // 12 h: a push step that failed is retried by the next pipeline run, not lost.
    .where(gte(digests.createdAt, new Date(Date.now() - 12 * 3_600_000)))
    .orderBy(desc(digests.createdAt))
    .limit(1);
  if (!latest) return { payloads: [], digestId: null };
  const [last] = await db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, LAST_DIGEST_KEY));
  if (last && Number(last.value) >= latest.id) return { payloads: [], digestId: null };
  return { payloads: [digestPayload(latest)], digestId: latest.id, previous: last?.value ?? null };
}

async function sendMentionAlerts(dryRun: boolean) {
  const db = getDb();
  const rows = await db
    .select({ id: articles.id, slug: articles.slug, title: displayTitle, people: sql<string[]>`coalesce(${articles.extractedEntities}->'people', '[]'::jsonb)` })
    .from(articles)
    // `postable` like the news push: published, AI-summarized and dated (an undated old page found
    // today is not news about the member, audit R-6).
    .where(and(postable, isNull(articles.mentionNotifiedAt), gte(articles.publishedAt, new Date(Date.now() - 24 * 3_600_000))))
    .orderBy(sql`${articles.importanceScore} desc nulls last`)
    .limit(200);
  if (!rows.length) return;
  const subs = await db
    .select({ endpoint: pushSubscriptions.endpoint, follows: pushSubscriptions.followPoliticians })
    .from(pushSubscriptions)
    .where(sql`cardinality(${pushSubscriptions.followPoliticians}) > 0`);
  // Only the members these articles name, former ones included (a short name shared across terms is
  // never attributed), and only when someone follows a member: the whole roster on every run was
  // the second-largest Supabase read (Nov 2026 audit P-9, docs/USAGE.md).
  const names = subs.length ? mentionLookupNames(rows) : [];
  const pols = names.length
    ? await db.select({ id: politicians.id, shortName: politicians.shortName, isActive: politicians.isActive }).from(politicians).where(inArray(politicians.shortName, names))
    : [];
  const alerts = mentionAlerts(rows, pols, subs);
  for (const a of alerts) console.log(`  → mention: ${oneLine(a.payload.title)} | ${oneLine(a.payload.body)}`);
  if (dryRun) return;
  let sent = 0;
  for (const a of alerts) if ((await sendToEndpoint(db, a.endpoint, a.payload)).ok) sent++;
  // Every alert failed (push service down): leave the rows for the next run (24 h window).
  if (alerts.length > 0 && sent === 0) return console.log(`👤 Миний гишүүн: 0/${alerts.length} alert(s) delivered; retried next run.`);
  await db.update(articles).set({ mentionNotifiedAt: new Date() }).where(inArray(articles.id, rows.map((r) => r.id)));
  console.log(`👤 Миний гишүүн: ${sent}/${alerts.length} alert(s) sent for ${rows.length} new article(s).`);
}

async function main() {
  if (!hasDatabase()) {
    console.error("✗ DATABASE_URL is not set.");
    process.exitCode = 1;
    return;
  }
  const db = getDb();
  const mode = values.mode === "digest" ? "digest" : "news";
  if (mode === "news") await sendMentionAlerts(values["dry-run"]);
  const plan = mode === "digest" ? await digestPayloads() : await newsPayloads();
  if (plan.payloads.length === 0) {
    console.log(`🔕 Nothing new to notify (${mode}).`);
    return;
  }
  for (const p of plan.payloads) console.log(`  → ${oneLine(p.title)} | ${oneLine(p.body)} | ${p.url}`);
  if (values["dry-run"]) return;

  if ("digestId" in plan && plan.digestId !== null && !(await advanceMarker(db, LAST_DIGEST_KEY, plan.digestId))) {
    console.log("🔕 Another run already sent this digest.");
    return;
  }
  let res: Awaited<ReturnType<typeof sendToAll>>;
  try {
    res = await sendToAll(db, plan.payloads);
  } catch (err) {
    // A throw after the claim must give the digest back too, or it is never sent (audit R-6).
    if ("digestId" in plan && plan.digestId !== null) await rewindMarker(db, LAST_DIGEST_KEY, plan.digestId, Number(plan.previous ?? 0));
    throw err;
  }
  const allFailed = res.sent === 0 && res.failed > 0;
  // Mark as notified once something was delivered, or with zero subscribers (future subscribers
  // should not get a backlog). A run where every send failed leaves it for the next run.
  if ("ids" in plan && plan.ids.length && !allFailed) await db.update(articles).set({ notifiedAt: new Date() }).where(inArray(articles.id, plan.ids));
  if ("digestId" in plan && plan.digestId !== null && allFailed) {
    // Give the claim back so the next run (12 h window) tries again.
    await rewindMarker(db, LAST_DIGEST_KEY, plan.digestId, Number(plan.previous ?? 0));
  }
  console.log(`🔔 ${mode}: ${res.sent} notification(s) sent, ${res.failed} failed, ${res.removed} dead subscription(s) removed.`);
}

main()
  .catch((err) => {
    console.error("✗ Push failed:", errorDetail(err));
    process.exitCode = 1;
  })
  .finally(closeDb);
