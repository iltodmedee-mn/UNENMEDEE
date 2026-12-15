import { timingSafeEqual } from "node:crypto";

import { SNAPSHOT_TAG } from "@/lib/snapshots";

/**
 * On-demand cache purge (Nov 2026: a story unpublished in the database stayed on the home page for
 * 30 minutes, the `news` cache life). The pipeline and maintenance tasks call /api/revalidate after
 * they write. No new secret is needed: both sides already reach the database, so the caller stores a
 * single-use nonce in `app_settings` and the route accepts it once, within `NONCE_TTL_MS`.
 *
 * A pipeline run purges only the snapshot tags (`snap-…`) whose snapshot changed, plus "clusters" when a cluster changed
 * (scripts/write-snapshots.ts, docs/adr/0001-list-pages-read-snapshots.md). Maintenance purges the
 * named tags below; "articles" re-renders every article page as crawlers visit it (each an ISR write),
 * so only a repair of stored rows asks for it.
 */
export const NONCE_KEY = "revalidate_nonce";
/** Per-nonce key inside app_settings (<= 64 chars) so overlapping workflows do not clobber each other's purge. */
export const nonceKey = (nonce: string) => `${NONCE_KEY}:${nonce.slice(0, 32)}`;
export const NONCE_TTL_MS = 5 * 60_000;
export const PURGE_TAGS = ["feed", "digests", "clusters", "cluster-pages", "articles", "tenders", "documents", "officials"] as const;
export type PurgeTag = (typeof PURGE_TAGS)[number];
export const RUN_TAGS: PurgeTag[] = ["feed", "digests", "clusters", "cluster-pages"];

/** The stored value: `<nonce>|<ISO time>`. */
export const nonceValue = (nonce: string, at: Date) => `${nonce}|${at.toISOString()}`;

/** True when `given` equals the stored nonce and the nonce is younger than NONCE_TTL_MS. */
export function nonceValid(stored: string | null | undefined, given: unknown, now: Date): boolean {
  if (!stored || typeof given !== "string" || !/^[a-f0-9]{64}$/.test(given)) return false;
  const [nonce, iso] = stored.split("|");
  if (!nonce || nonce.length !== given.length) return false;
  const at = Date.parse(iso ?? "");
  if (!Number.isFinite(at) || now.getTime() - at > NONCE_TTL_MS || at - now.getTime() > 60_000) return false;
  return timingSafeEqual(Buffer.from(nonce), Buffer.from(given));
}

/** Tags one request may purge (23 list pages and a few named tags fit easily). */
export const MAX_TAGS = 64;

/** One stored indicator's tag (getIndicator in queries.ts): a sync that rewrote that row may purge it. */
export const INDICATOR_TAG = /^indicator-[a-z0-9_]{1,40}$/;

/** One cluster's page tag (getCluster): a run purges only the clusters that changed (audit 14). */
export const CLUSTER_TAG = /^cluster-[1-9]\d{0,8}$/;

/** The requested tags that are allowed (the named ones, snapshot and indicator tags); unknown names are dropped. */
export function allowedTags(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [...RUN_TAGS];
  const ok = raw.filter((t): t is string => typeof t === "string" && ((PURGE_TAGS as readonly string[]).includes(t) || SNAPSHOT_TAG.test(t) || INDICATOR_TAG.test(t) || CLUSTER_TAG.test(t)));
  return [...new Set(ok)].slice(0, MAX_TAGS);
}
