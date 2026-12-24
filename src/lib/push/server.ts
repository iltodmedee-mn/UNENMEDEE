import { count, eq, inArray, sql } from "drizzle-orm";
import webpush from "web-push";

import type { DB } from "@/db";
import { appSettings, pushSubscriptions } from "@/db/schema";

import { classifyPushFailure, isSystemicFailure, MAX_PUSH_FAILURES, type PushPayload, pushFailureText, pushTopic, systemicHosts } from "./core";
import { errorLine, oneLine } from "@/lib/log-safe";

/**
 * Web Push sending (GitHub Actions) and key storage.
 *
 * The VAPID key pair lives in `app_settings`, which both Vercel and GitHub Actions can read
 * through DATABASE_URL, so no extra secret has to be configured anywhere. The public key is
 * also exposed to browsers (it is public by design). Never regenerate the pair: existing
 * subscriptions are bound to it.
 */

const PUBLIC_KEY = "vapid_public_key";
const PRIVATE_KEY = "vapid_private_key";
const SUBJECT = process.env.VAPID_SUBJECT || "https://iltodmedee.mn";

export async function getVapidPublicKey(db: DB): Promise<string | null> {
  const [row] = await db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, PUBLIC_KEY));
  return row?.value ?? null;
}

/** Returns the key pair, creating it once on first use. */
export async function ensureVapidKeys(db: DB, attempt = 0): Promise<{ publicKey: string; privateKey: string }> {
  const rows = await db.select().from(appSettings).where(inArray(appSettings.key, [PUBLIC_KEY, PRIVATE_KEY]));
  const pub = rows.find((r) => r.key === PUBLIC_KEY)?.value;
  const priv = rows.find((r) => r.key === PRIVATE_KEY)?.value;
  if (pub && priv) return { publicKey: pub, privateKey: priv };
  // One re-read after writing, never more: an empty or half-written row used to loop for ever (audit R-6).
  if (attempt > 0) throw new Error("VAPID keys are still incomplete in app_settings after writing them");
  // Subscriptions are bound to the pair they were created with: a new pair would make every one of
  // them fail (and get deleted). Missing rows with subscribers present means the settings were lost.
  const [{ n }] = await db.select({ n: count() }).from(pushSubscriptions);
  if (n > 0) throw new Error(`VAPID keys are missing from app_settings while ${n} push subscription(s) exist: restore the keys, never generate a new pair`);
  const keys = webpush.generateVAPIDKeys();
  // Both rows in one statement. Nothing stored: onConflictDoNothing, so two racing runs keep the
  // first pair. Half a pair stored (no subscriber can depend on it, checked above): both are
  // replaced, since a new half next to an old one is not a key pair (audit R-6).
  const partial = Boolean(pub || priv);
  try {
    const insert = db.insert(appSettings).values([
      { key: PUBLIC_KEY, value: keys.publicKey },
      { key: PRIVATE_KEY, value: keys.privateKey },
    ]);
    await (partial ? insert.onConflictDoUpdate({ target: appSettings.key, set: { value: sql`excluded.value`, updatedAt: new Date() } }) : insert.onConflictDoNothing());
  } catch (err) {
    // drizzle's message carries the written values (the private key); only the cause travels on.
    throw new Error(`app_settings write failed (${PRIVATE_KEY})`, { cause: (err as { cause?: unknown }).cause });
  }
  return ensureVapidKeys(db, attempt + 1);
}

/** Sends one payload to one stored subscription (the "test" button). */
export async function sendToEndpoint(db: DB, endpoint: string, payload: PushPayload): Promise<{ ok: boolean; status?: number; message?: string }> {
  const [s] = await db.select().from(pushSubscriptions).where(eq(pushSubscriptions.endpoint, endpoint)).limit(1);
  if (!s) return { ok: false, status: 404 };
  const { publicKey, privateKey } = await ensureVapidKeys(db);
  webpush.setVapidDetails(SUBJECT, publicKey, privateKey);
  try {
    await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(payload), { TTL: 600, urgency: "high" });
    await db.update(pushSubscriptions).set({ lastSuccessAt: new Date(), failures: 0 }).where(eq(pushSubscriptions.id, s.id));
    return { ok: true };
  } catch (err) {
    const status = (err as { statusCode?: number }).statusCode;
    if (status === 404 || status === 410) await db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, s.id));
    // The push service's answer (VAPID mismatch, bad key…) for the admin's test button, not only a number.
    return { ok: false, status, message: errorLine(err, 200) };
  }
}

export interface SendResult {
  sent: number;
  removed: number;
  failed: number;
}

/**
 * Sends every payload to every subscriber. Subscriptions the push service reports as gone
 * (404/410) are deleted; others are dropped after 5 consecutive failures.
 */
export async function sendToAll(db: DB, payloads: PushPayload[]): Promise<SendResult> {
  const result: SendResult = { sent: 0, removed: 0, failed: 0 };
  if (payloads.length === 0) return result;
  const { publicKey, privateKey } = await ensureVapidKeys(db);
  webpush.setVapidDetails(SUBJECT, publicKey, privateKey);
  const subs = await db.select().from(pushSubscriptions);
  const gone: number[] = [];
  const succeeded: number[] = [];
  const failedPermanently: { id: number; host: string }[] = [];
  const attemptedByHost = new Map<string, number>();
  const failedByHost = new Map<string, number>();

  // Small batches: push services rate limit, and a run has at most a few payloads.
  for (let i = 0; i < subs.length; i += 50) {
    await Promise.all(
      subs.slice(i, i + 50).map(async (s) => {
        const host = new URL(s.endpoint).host;
        let ok = true;
        let transient = false;
        for (const p of payloads) {
          try {
            await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(p), {
              TTL: 6 * 3_600,
              // High urgency maps to APNs priority 10 and FCM high priority so locked phones
              // (iOS Low Power Mode, Android Doze) wake and display alerts immediately.
              urgency: "high",
              topic: pushTopic(p.tag),
            });
            result.sent++;
          } catch (err) {
            const status = (err as { statusCode?: number }).statusCode;
            const kind = classifyPushFailure(status, pushFailureText(err));
            if (kind === "gone") {
              gone.push(s.id);
              return;
            }
            ok = false;
            if (kind === "transient") transient = true;
            result.failed++;
            // Host only: the endpoint path identifies a device.
            const body = (err as { body?: string }).body ?? (err as Error).message;
            console.warn(`  ✗ push to ${host} failed: ${status ?? "?"} ${oneLine(body, 200)}`);
          }
        }
        attemptedByHost.set(host, (attemptedByHost.get(host) ?? 0) + 1);
        // A push-service outage (429/5xx/network) leaves the counter alone: only the subscription's
        // own permanent errors count towards its removal.
        if (ok) succeeded.push(s.id);
        else if (!transient) {
          failedPermanently.push({ id: s.id, host });
          failedByHost.set(host, (failedByHost.get(host) ?? 0) + 1);
        }
      }),
    );
  }
  if (succeeded.length) await db.update(pushSubscriptions).set({ lastSuccessAt: new Date(), failures: 0 }).where(inArray(pushSubscriptions.id, succeeded));
  const badHosts = systemicHosts(attemptedByHost, failedByHost);
  const overallSystemic = isSystemicFailure(failedPermanently.length, subs.length - gone.length);
  if (overallSystemic || badHosts.size > 0) {
    const scope = overallSystemic ? `${failedPermanently.length}/${subs.length - gone.length} push subscriptions` : `all/most subscriptions on ${[...badHosts].join(", ")}`;
    console.error(`::error::${scope} were rejected (4xx): a VAPID, header or payload problem on our side, so affected subscriptions are not counted towards removal.`);
    // A red step: the run log alone was not seen (audit R-6).
    process.exitCode = 1;
  }
  const toIncrement = overallSystemic ? [] : failedPermanently.filter((f) => !badHosts.has(f.host)).map((f) => f.id);
  if (toIncrement.length) {
    await db
      .update(pushSubscriptions)
      .set({ failures: sql`${pushSubscriptions.failures} + 1` })
      .where(inArray(pushSubscriptions.id, toIncrement));
  }
  if (gone.length) await db.delete(pushSubscriptions).where(inArray(pushSubscriptions.id, gone));
  const stale = await db.delete(pushSubscriptions).where(sql`${pushSubscriptions.failures} >= ${MAX_PUSH_FAILURES}`).returning({ id: pushSubscriptions.id });
  result.removed = gone.length + stale.length;
  return result;
}
