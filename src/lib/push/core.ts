import { createPublicKey } from "node:crypto";

import { z } from "zod";

import { tldrSentences } from "@/lib/format";

/**
 * Pure Web Push helpers (no DB, no network) so they can be unit tested.
 */

/**
 * Push services of the browsers we support. Anyone can call the subscribe action, so only
 * endpoints on these hosts are stored: it cannot be abused to make us POST to arbitrary URLs.
 */
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /^web\.push\.apple\.com$/, /\.notify\.windows\.com$/, /^android\.googleapis\.com$/];

export function isAllowedPushEndpoint(endpoint: string): boolean {
  // Real endpoints are < 500 characters; every public action checks this, so a megabyte-long
  // "endpoint" never reaches a map or a query.
  if (endpoint.length > 1_000) return false;
  try {
    const u = new URL(endpoint);
    // Canonical only: the sender (web-push) parses the stored string again, and a spelling the
    // two parsers read differently ("https://fcm.googleapis.com\\@evil…") must not pass here and
    // post somewhere else there. Browsers hand out canonical endpoints.
    return u.href === endpoint && u.protocol === "https:" && !u.username && !u.password && !u.port && PUSH_HOSTS.some((h) => h.test(u.hostname));
  } catch {
    return false;
  }
}

/** Bytes of a base64url (or base64) string, or null when it is not one. */
export function base64UrlBytes(value: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_\-+/]+={0,2}$/.test(value)) return null;
  try {
    return new Uint8Array(Buffer.from(value.replace(/-/g, "+").replace(/_/g, "/"), "base64"));
  } catch {
    return null;
  }
}

/**
 * The keys a browser hands out: p256dh is an uncompressed P-256 point (65 bytes, 0x04 first) and
 * auth a 16-byte secret. Only the lengths were checked, so a stored junk key made web-push throw
 * on every send, and that subscription was retried on every run.
 */
export const isP256dh = (v: string) => {
  const b = base64UrlBytes(v);
  if (b === null || b.length !== 65 || b[0] !== 0x04) return false;
  // On the curve too: an off-curve point passed the length check, then web-push threw a crypto
  // error with no status on every send and the row was retried for ever (Nov 2026 audit S-6).
  try {
    const coord = (from: number) => Buffer.from(b.subarray(from, from + 32)).toString("base64url");
    createPublicKey({ key: { kty: "EC", crv: "P-256", x: coord(1), y: coord(33) }, format: "jwk" });
    return true;
  } catch {
    return false;
  }
};
export const isAuthSecret = (v: string) => base64UrlBytes(v)?.length === 16;

export const SubscriptionSchema = z.object({
  endpoint: z.string().max(1_000).refine(isAllowedPushEndpoint, "unsupported push service"),
  keys: z.object({
    p256dh: z.string().min(20).max(200).refine(isP256dh, "invalid p256dh key"),
    auth: z.string().min(8).max(100).refine(isAuthSecret, "invalid auth secret"),
  }),
});

export type SubscriptionInput = z.infer<typeof SubscriptionSchema>;

/**
 * What subscribePush (server action) and POST /api/push (the service worker's renewal) both accept:
 * the subscription plus, for a renewal, the endpoint it replaces (whose follows move across).
 * One function, so the route can never be laxer than the action.
 */
export function parseSubscribeRequest(input: unknown): { sub: SubscriptionInput; old: OldSubscription | null } | null {
  const parsed = SubscriptionSchema.safeParse(input);
  if (!parsed.success) return null;
  const { oldEndpoint, oldAuth } = typeof input === "object" && input !== null ? (input as { oldEndpoint?: unknown; oldAuth?: unknown }) : {};
  // The old row moves only with its auth secret: an endpoint URL alone must not let anyone
  // delete another reader's subscription (audit S-6).
  const old =
    typeof oldEndpoint === "string" && oldEndpoint !== parsed.data.endpoint && isAllowedPushEndpoint(oldEndpoint) && typeof oldAuth === "string" && /^[A-Za-z0-9_-]{16,64}={0,2}$/.test(oldAuth)
      ? { endpoint: oldEndpoint, auth: oldAuth.replace(/=+$/, "") }
      : null;
  return { sub: parsed.data, old };
}

/** The subscription a browser renewal replaces: its endpoint and the auth secret that proves it. */
export interface OldSubscription {
  endpoint: string;
  auth: string;
}

export const PUSH_PER_IP_PER_HOUR = 60;
const recentByIp = new Map<string, number[]>();

/** Per IP and server instance; Mongolian carriers put many readers behind one IP, hence 60. */
export function ipAllowed(ip: string, now: number): boolean {
  const recent = (recentByIp.get(ip) ?? []).filter((t) => now - t < 3_600_000);
  if (recent.length >= PUSH_PER_IP_PER_HOUR) return false;
  recentByIp.set(ip, [...recent, now]);
  if (recentByIp.size > 10_000) recentByIp.clear(); // bounded memory per server instance
  return true;
}

/** Test helper: forget every counted request. */
export function resetIpLimit(): void {
  recentByIp.clear();
}

export interface PushPayload {
  title: string;
  body: string;
  url: string;
  /** Same tag replaces an older notification instead of stacking. */
  tag?: string;
}

/**
 * HTTP `Topic` header for Web Push (RFC 8030). RFC allows `-` and `_`, but Apple's
 * `web.push.apple.com` rejects non-alphanumeric characters with `400 BadWebPushTopic`,
 * so we strip them to `[A-Za-z0-9]` (max 32 chars). `p.tag` itself stays untouched in
 * the JSON payload for `ServiceWorkerRegistration.showNotification` deduplication.
 */
export function pushTopic(tag?: string): string | undefined {
  const clean = tag?.replace(/[^A-Za-z0-9]/g, "").slice(0, 32);
  return clean || undefined;
}

/** Notifications are short: Android shows ~2 lines, iOS ~4. */
export function clip(text: string, max: number): string {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length <= max ? t : `${t.slice(0, max - 1).trimEnd()}…`;
}

export interface NotifiableArticle {
  id: number;
  slug: string;
  title: string;
  tldr: string | null;
  sourceName: string;
  riskFlag: boolean;
}

export function articlePayload(a: NotifiableArticle): PushPayload {
  const firstLine = tldrSentences(a.tldr ?? "", 1)[0] ?? "";
  return {
    title: clip(`${a.riskFlag ? "🚨 " : "📰 "}${a.title}`, 90),
    body: clip(firstLine ? `${firstLine} · ${a.sourceName}` : a.sourceName, 160),
    url: `/article/${a.slug}`,
    tag: `article-${a.id}`,
  };
}

/**
 * One notification per run: the most important story, with the rest counted in the body.
 * Several pushes in a burst were partly rejected by Apple and are noisy on any phone.
 */
export function newsPayload(stories: NotifiableArticle[]): PushPayload | null {
  const [top, ...rest] = stories;
  if (!top) return null;
  const p = articlePayload(top);
  if (rest.length === 0) return p;
  const firstLine = tldrSentences(top.tldr ?? "", 1)[0] ?? "";
  // Unique tag per lead story so consecutive multi-story pushes do not silently replace an unread
  // notification in the mobile tray; pushTopic() strips the hyphen for Apple APNs.
  return { ...p, body: clip(`${firstLine ? `${firstLine} ` : ""}+${rest.length} чухал мэдээ`, 160), tag: `news-${top.id}` };
}

export const TEST_PAYLOAD: PushPayload = {
  title: "🔔 ИЛ ТОД мэдэгдэл ажиллаж байна",
  body: "Чухал шинэ мэдээ гарахад ингэж мэдэгдэнэ.",
  url: "/",
  tag: "test",
};

export function digestPayload(d: { id?: number; title: string; intro: string; kind: string; generatedBy?: string }): PushPayload {
  return {
    title: clip(`🗞 ${d.kind === "30d" ? "30 хоногийн тойм" : "Онцлох тойм"}: ${d.title}`, 90),
    // A rule-based edition says so first: the body is clipped, the note must survive.
    body: clip(d.generatedBy === "rule-based" ? `AI редакторгүй, дүрмээр эрэмбэлсэн. ${d.intro}` : d.intro, 160),
    url: "/digest",
    // Unique tag per edition so a new 12h digest always alerts even when the previous one is unread.
    tag: d.id ? `digest-${d.id}` : "digest",
  };
}

/**
 * What a push service's answer means for the stored subscription. 404/410 = the browser dropped it
 * (delete). Another 4xx (a VAPID mismatch, a bad key) is this subscription's own problem and counts
 * towards its removal. 429, 5xx and network errors are the service's problem: never count them, or
 * a few hours of outage would delete every subscriber.
 */
export function classifyPushFailure(status: number | undefined, message = ""): "gone" | "permanent" | "transient" {
  if (status === 404 || status === 410) return "gone";
  // web-push refuses a malformed stored key locally, before any request (no status): that row can
  // never succeed, so it counts towards MAX_PUSH_FAILURES instead of being retried for ever.
  if (status === undefined && /p256dh|auth secret|subscription keys|should be \d+ bytes|INVALID_PUBLIC_KEY|invalid public key|point is not on the curve/i.test(message)) return "permanent";
  if (status !== undefined && status >= 400 && status < 500 && status !== 429 && status !== 408) return "permanent";
  return "transient";
}

/**
 * What classifyPushFailure reads from a thrown error: Node's code and the message. Node's crypto
 * says "Public key is not valid for specified curve" with the code ERR_CRYPTO_ECDH_INVALID_PUBLIC_KEY,
 * so the message alone never matched (audit S-6).
 */
export function pushFailureText(err: unknown): string {
  const code = (err as { code?: unknown } | null)?.code;
  const message = (err as { message?: unknown } | null)?.message;
  return `${typeof code === "string" ? code : ""} ${typeof message === "string" ? message : ""}`.trim();
}

/** Consecutive permanent failures after which a subscription is dropped. */
export const MAX_PUSH_FAILURES = 5;

/**
 * True when most subscriptions failed "permanently" in one run: that is our side (a restored or
 * wrong VAPID pair, a bad payload), not each subscriber's, so nobody's counter goes up. Without
 * this, 5 runs of a VAPID mismatch (under a day) would delete every subscriber.
 */
export function isSystemicFailure(permanent: number, attempted: number): boolean {
  return permanent >= 3 && permanent * 2 > attempted;
}

/**
 * Push-service hosts where most subscriptions failed permanently in one run (e.g. every
 * `web.push.apple.com` subscriber getting `400 BadWebPushTopic` while Android succeeds).
 * Checking per host keeps a provider-specific bug from deleting every user on that OS.
 */
export function systemicHosts(attemptedByHost: ReadonlyMap<string, number>, failedByHost: ReadonlyMap<string, number>): Set<string> {
  const bad = new Set<string>();
  for (const [host, failed] of failedByHost) {
    if (isSystemicFailure(failed, attemptedByHost.get(host) ?? 0)) bad.add(host);
  }
  return bad;
}
