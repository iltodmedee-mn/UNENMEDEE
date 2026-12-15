/**
 * The watchdog's database collectors (scripts/health-check.ts only orchestrates them). Each one
 * fills the snapshot `healthProblems` (health.ts) decides on, and asks the module that owns the
 * rule instead of restating it in SQL:
 *   - "published", "AI-summarized", "dated"           → story-rules.ts
 *   - what a `social_posts.post_id` means             → social/post-ledger.ts
 *   - the budget guard's day and provider set         → ai/usage-log.ts (`dailySpendUsd`)
 *   - what a failing source is                        → scraper/db-sink.ts (`sourceHealth`)
 * Only facts nobody else owns (table sizes, push counts, digest authors) are read here.
 * Pure of the clock: `now` is injected (tests/health-collect.test.ts, PGlite).
 */
import { and, desc, eq, gt, gte, inArray, isNull, sql, type SQL } from "drizzle-orm";

import type { DB } from "@/db";
import { appSettings, articles, digests, feedSnapshots, pressItems, pushSubscriptions, siteErrors, sources, videos } from "@/db/schema";
import { dailySpendUsd } from "@/lib/ai/usage-log";
import { type CoreSnapshot, type IntegritySnapshot, SOCIAL_PLATFORMS, type SocialPlatform, type SocialSnapshot } from "@/lib/health";
import { OUTLETS } from "@/lib/press/outlets";
import { FEED_FILTERS } from "@/lib/queries";
import { feedKey } from "@/lib/snapshots";
import { MAX_AGE_DAYS } from "@/lib/scraper/dates";
import { sourceHealth } from "@/lib/scraper/db-sink";
import { EXTRACTION_KEY, parseExtractionReport } from "@/lib/scraper/recheck";
import { parseTlsReport, TLS_BROKEN_KEY } from "@/lib/scraper/tls-exempt";
import { lastRealPost, unknownSince } from "@/lib/social/post-ledger";
import { aiSummarized, dated, published, undated } from "@/lib/story-rules";

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/** The share of the daily paid cap (`AI_DAILY_BUDGET_USD`) from which a day counts as "at the cap". */
export const CAP_DAY_FRACTION = 0.9;

type At = Date | string | null;

/** Hours between a database timestamp (a Date, or the string a driver may return) and `now`; null when there is none. */
export function hoursSince(at: At | undefined, now: Date): number | null {
  if (!at) return null;
  return (now.getTime() - new Date(at).getTime()) / HOUR_MS;
}

const maxAt = (col: unknown) => sql<At>`max(${col})`;

async function newestArticle(db: DB, where: SQL | undefined, col: "createdAt" | "sourceCheckedAt" = "createdAt"): Promise<At> {
  const [r] = await db.select({ at: maxAt(articles[col]) }).from(articles).where(where);
  return r?.at ?? null;
}

async function countArticles(db: DB, where: SQL | undefined): Promise<number> {
  const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(articles).where(where);
  return r?.n ?? 0;
}

export async function collectCore(db: DB, now: Date, dailyUsd: number): Promise<CoreSnapshot> {
  const since24h = new Date(now.getTime() - DAY_MS);
  const [lastArticle, lastAi, lastRecheck, [lastDigest], [lastPush], aiBacklog, published24h, fallback24h, health, [push], recent, size, spend] = await Promise.all([
    // Published rows only: archive/menu pages stored unpublished must not make a dead feed look alive.
    newestArticle(db, published),
    newestArticle(db, aiSummarized),
    newestArticle(db, undefined, "sourceCheckedAt"),
    db.select({ at: maxAt(digests.createdAt) }).from(digests),
    db.select({ at: maxAt(pushSubscriptions.lastSuccessAt) }).from(pushSubscriptions),
    countArticles(db, and(published, isNull(articles.tldrSummary))),
    countArticles(db, and(published, gte(articles.createdAt, since24h))),
    countArticles(db, and(published, eq(articles.summaryFallback, true), gte(articles.createdAt, since24h))),
    sourceHealth(db),
    db.select({ subs: sql<number>`count(*)::int`, failing: sql<number>`(count(*) filter (where ${pushSubscriptions.failures} >= 3))::int` }).from(pushSubscriptions),
    db.select({ by: digests.generatedBy }).from(digests).where(eq(digests.kind, "12h")).orderBy(desc(digests.createdAt)).limit(4),
    db.execute(sql`select pg_database_size(current_database()) / 1048576.0 as mb`),
    dailySpendUsd(db, 7, now),
  ]);
  return {
    hoursSinceArticle: hoursSince(lastArticle, now),
    hoursSinceAi: hoursSince(lastAi, now),
    hoursSinceDigest: hoursSince(lastDigest?.at, now),
    aiBacklog,
    activeSources: health.active,
    failingSources: health.failing,
    pushSubs: push?.subs ?? 0,
    pushFailing: push?.failing ?? 0,
    hoursSincePushSuccess: hoursSince(lastPush?.at, now),
    dbMb: Number((size as unknown as { rows: { mb: unknown }[] }).rows[0]?.mb ?? 0),
    published24h,
    fallback24h,
    recentDigests: recent.map((r) => r.by),
    paidCapDays: spend.filter((usd) => usd >= dailyUsd * CAP_DAY_FRACTION).length,
    hoursSinceRecheck: hoursSince(lastRecheck, now),
  };
}

/** Data the public site must never show wrong (health.ts IntegritySnapshot). */
/** Published undated stories one source may add in 24 h before the watchdog names it. */
export const UNDATED_BURST = 3;

/** SQL twin of `isLatinText` (script.ts) for the plain A–Z letters: more Latin than Cyrillic, 12+ of them. */
const latinMostly = (col: SQL) => sql`(length(regexp_replace(coalesce(${col}, ''), '[^A-Za-z]', '', 'g')) >= 12
  and length(regexp_replace(coalesce(${col}, ''), '[^A-Za-z]', '', 'g')) > length(regexp_replace(coalesce(${col}, ''), '[^А-Яа-яЁёӨөҮү]', '', 'g')))`;

export async function collectIntegrity(db: DB, now: Date): Promise<IntegritySnapshot> {
  const since30d = new Date(now.getTime() - 30 * DAY_MS);
  const since14d = new Date(now.getTime() - 14 * DAY_MS);
  const oldestFresh = new Date(now.getTime() - MAX_AGE_DAYS * DAY_MS);
  // like, not a regex: in a template literal "\[" loses its backslash and became a class.
  const brokenText = sql`(${articles.tldrSummary} like '%undefined%' or ${articles.tldrSummary} like '%[object Object]%'
    or ${articles.tldrSummary} like '%''facts'':%' or ${articles.tldrSummary} like '%"facts":%'
    or ${articles.factVsSpin}::text like '%[object Object]%'
    or ${articles.factVsSpin}->>'spin_detected' in ('undefined', 'null')
    or ${latinMostly(sql`${articles.tldrSummary}`)} or ${latinMostly(sql`${articles.readerTitle}`)})`;
  const since24h = new Date(now.getTime() - DAY_MS);
  const [broken, wide, dups, silent, burst] = await Promise.all([
    countArticles(db, and(published, gte(articles.createdAt, since30d), brokenText)),
    db.execute(sql`select count(*)::int as n from (select cluster_id from articles where cluster_id is not null and ${published}
      group by cluster_id having max(published_at) - min(published_at) > interval '7 days') c`),
    db.execute(sql`select count(*)::int as n from (select content_hash from articles group by content_hash having count(*) > 1) d`),
    // Only rows the publish rule would show: dated and inside MAX_AGE_DAYS. Sites whose link harvest
    // finds only old archive pages or undated static pages store them unpublished on purpose;
    // counting those named 19 healthy sources (Nov 2026).
    db
      .select({ domain: sources.domain })
      .from(sources)
      .innerJoin(articles, eq(articles.sourceId, sources.id))
      .where(and(eq(sources.isActive, true), gte(articles.createdAt, since14d), gt(articles.publishedAt, oldestFresh), dated))
      .groupBy(sources.domain)
      .having(sql`count(*) >= 10 and count(*) filter (where ${articles.isPublished}) = 0`)
      .orderBy(sources.domain),
    // Several undated stories from one site in a day are almost always an old archive read as new
    // (Nov 7 2026: 14 khural.mn resolutions from 2025 led the feed as "found today").
    db
      .select({ domain: sources.domain })
      .from(sources)
      .innerJoin(articles, eq(articles.sourceId, sources.id))
      .where(and(published, undated, gte(articles.createdAt, since24h)))
      .groupBy(sources.domain)
      .having(sql`count(*) >= ${UNDATED_BURST}`)
      .orderBy(sources.domain),
  ]);
  const n = (r: unknown) => Number((r as { rows: { n: unknown }[] }).rows[0]?.n ?? 0);
  // Server errors readers hit in the last 24 h (src/instrumentation.ts → site_errors), kept
  // separate from client browser errors so high-volume JS errors never crowd out server 500s.
  const [serverErrors, clientErrors] = await Promise.all([
    db
      .select({ route: siteErrors.route, message: siteErrors.message, count: siteErrors.count })
      .from(siteErrors)
      .where(and(gte(siteErrors.lastSeen, since24h), sql`${siteErrors.route} NOT LIKE 'CLIENT %'`))
      .orderBy(desc(siteErrors.count))
      .limit(5),
    db
      .select({ route: siteErrors.route, message: siteErrors.message, count: siteErrors.count })
      .from(siteErrors)
      .where(and(gte(siteErrors.lastSeen, since24h), sql`${siteErrors.route} LIKE 'CLIENT %'`))
      .orderBy(desc(siteErrors.count))
      .limit(3),
  ]);
  const errors = [...serverErrors, ...clientErrors];
  // The pipeline fallback's last GitHub answer (pg_net keeps responses for a few hours): a 4xx means
  // the token or the URL is wrong and the fallback silently does nothing (Nov 7 2026: 403 for a day).
  const dispatch = await db
    .execute(sql`select status_code from net._http_response where created > ${since24h} order by created desc limit 1`)
    .then((r) => Number((r as unknown as { rows: { status_code: unknown }[] }).rows[0]?.status_code ?? 0) || null)
    .catch(() => null);
  // The weekly extraction check (scripts/recheck-sources.ts); a report older than 15 days is stale.
  const [extractionRow] = await db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, EXTRACTION_KEY));
  const extraction = parseExtractionReport(extractionRow?.value);
  const extractionFresh = extraction && now.getTime() - Date.parse(extraction.at) < 15 * DAY_MS;
  // The weekly certificate check: hosts that joined the unverified list, named for 8 days.
  const [tlsRow] = await db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, TLS_BROKEN_KEY));
  const tls = parseTlsReport(tlsRow?.value);
  // List pages read snapshots (docs/adr/0001-list-pages-read-snapshots.md). The oldest of today's
  // filters: every run rewrites each one, so one that failed stays old, and the newest time hid it
  // (audit R-5). A filter that no longer exists keeps its row and is left out.
  const [snap] = await db
    .select({ at: sql<string | null>`min(${feedSnapshots.builtAt})::text` })
    .from(feedSnapshots)
    .where(inArray(feedSnapshots.key, FEED_FILTERS.map(feedKey)));
  return {
    brokenAiText: broken,
    widespreadClusters: n(wide),
    duplicateHashes: n(dups),
    silentSources: silent.map((x) => x.domain),
    undatedBursts: burst.map((x) => x.domain),
    siteErrors: errors,
    fallbackDispatchStatus: dispatch,
    hoursSinceSnapshot: snap?.at ? hoursSince(snap.at, now) : null,
    tlsNewlyBroken: tls && now.getTime() - Date.parse(tls.at) < 8 * DAY_MS ? tls.added : [],
    unreadableSources: extractionFresh ? extraction.broken.map((b) => `${b.domain} (${b.empty}/${b.read})`) : [],
  };
}

/** Per platform: hours since a post really went out, and posts of unknown outcome in the last 7 days. */
export async function collectSocial(db: DB, now: Date): Promise<Partial<Record<SocialPlatform, SocialSnapshot>>> {
  const unknown = await unknownSince(db, 7, now);
  const out: Partial<Record<SocialPlatform, SocialSnapshot>> = {};
  for (const p of SOCIAL_PLATFORMS) {
    const [article, digest] = await Promise.all([lastRealPost(db, p, "article"), lastRealPost(db, p, "digest")]);
    const news = [article, digest].filter((d): d is Date => d !== null).sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
    out[p] = { hoursSinceOk: hoursSince(await lastRealPost(db, p), now), hoursSinceNewsOk: hoursSince(news, now), unknown7d: unknown[p] ?? 0 };
  }
  return out;
}

/** The newest video made, per platform the newest video really posted, and per press outlet the newest headline. */
export async function collectVideosAndPress(db: DB, now: Date) {
  const [lastVideo] = await db.select({ at: maxAt(videos.createdAt) }).from(videos);
  const hoursSincePost: Partial<Record<SocialPlatform, number | null>> = {};
  for (const p of SOCIAL_PLATFORMS) {
    const at = await lastRealPost(db, p, "video");
    if (at) hoursSincePost[p] = hoursSince(at, now);
  }
  const press: Record<string, number | null> = Object.fromEntries(OUTLETS.map((o) => [o.domain, null]));
  const found = await db.select({ outlet: pressItems.outlet, at: maxAt(pressItems.foundAt) }).from(pressItems).groupBy(pressItems.outlet);
  for (const r of found) if (r.outlet in press) press[r.outlet] = hoursSince(r.at, now);
  return { videos: { hoursSinceVideo: hoursSince(lastVideo?.at, now), hoursSincePost }, press };
}

/**
 * Supabase egress, estimated (Nov 2026: 6.22 GB of the free 5 GB by day 19, seen only on the
 * owner's screenshot). The rows the database returned, from `pg_stat_statements`, against the
 * previous watchdog run's total (app_settings "egress_probe"), times the bytes per row this
 * project measured that month (6.22 GB / 8.0 M rows). An estimate, never a bill.
 */
export const EGRESS_KEY = "egress_probe";
export const EGRESS_BYTES_PER_ROW = 800;

export interface EgressProbe {
  at: string;
  rows: number;
}

/** MB per day between two probes, or null (no previous probe, a stats reset, or under 6 hours apart). */
export function egressMbPerDay(prev: EgressProbe | null, cur: EgressProbe): number | null {
  if (!prev || cur.rows < prev.rows) return null;
  const hours = (Date.parse(cur.at) - Date.parse(prev.at)) / HOUR_MS;
  if (!Number.isFinite(hours) || hours < 6) return null;
  return Math.round((((cur.rows - prev.rows) * EGRESS_BYTES_PER_ROW) / 1e6) * (24 / hours));
}

/**
 * What a watchdog run does with the counter: the estimate, and whether the new reading replaces the
 * stored one. It is kept until it can be compared: a manual run an hour after the scheduled one
 * overwrote the probe, so the next scheduled run had nothing 6 h old and reported nothing (audit R-5).
 */
export function egressStep(prev: EgressProbe | null, cur: EgressProbe): { estimate: number | null; store: boolean } {
  const estimate = egressMbPerDay(prev, cur);
  const store = !prev || cur.rows < prev.rows || estimate !== null || !Number.isFinite(Date.parse(prev.at));
  return { estimate, store };
}

/** Reads the counter, stores it for the next run, and returns the estimate (null without pg_stat_statements). */
export async function collectEgress(db: DB, now: Date): Promise<number | null> {
  const total = await db
    .execute(sql`select coalesce(sum(s.rows), 0)::bigint as rows from extensions.pg_stat_statements s where s.userid = (select oid from pg_roles where rolname = current_user)`)
    .then((r) => Number((r as unknown as { rows: { rows: unknown }[] }).rows[0]?.rows ?? NaN))
    .catch(() => NaN);
  if (!Number.isFinite(total)) return null;
  const [row] = await db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, EGRESS_KEY));
  let prev: EgressProbe | null = null;
  try {
    const p = row ? (JSON.parse(row.value) as EgressProbe) : null;
    prev = p && typeof p.at === "string" && typeof p.rows === "number" ? p : null;
  } catch {
    prev = null;
  }
  const cur: EgressProbe = { at: now.toISOString(), rows: total };
  const { estimate, store } = egressStep(prev, cur);
  if (!store) return null;
  const value = JSON.stringify(cur);
  await db.insert(appSettings).values({ key: EGRESS_KEY, value }).onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: now } });
  return estimate;
}
