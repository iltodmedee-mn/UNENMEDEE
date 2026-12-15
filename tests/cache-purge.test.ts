import assert from "node:assert/strict";
import { test } from "node:test";

import { allowedTags, NONCE_TTL_MS, nonceValid, nonceValue, RUN_TAGS } from "@/lib/cache-purge";

const NOW = new Date("2026-11-08T04:00:00Z");
const N = "a".repeat(64);

test("a fresh nonce is accepted once it matches exactly", () => {
  const stored = nonceValue(N, new Date(NOW.getTime() - 60_000));
  assert.equal(nonceValid(stored, N, NOW), true);
  assert.equal(nonceValid(stored, "b".repeat(64), NOW), false);
  assert.equal(nonceValid(stored, N.slice(1), NOW), false);
  assert.equal(nonceValid(stored, 42, NOW), false);
  assert.equal(nonceValid(null, N, NOW), false);
});

test("an old or a future-dated nonce is refused", () => {
  assert.equal(nonceValid(nonceValue(N, new Date(NOW.getTime() - NONCE_TTL_MS - 1)), N, NOW), false);
  assert.equal(nonceValid(nonceValue(N, new Date(NOW.getTime() + 5 * 60_000)), N, NOW), false);
  assert.equal(nonceValid(`${N}|not a date`, N, NOW), false);
});

test("only known tags are purged; the default is the list pages, not every article", () => {
  assert.deepEqual(allowedTags(undefined), RUN_TAGS);
  assert.ok(!RUN_TAGS.includes("articles"));
  assert.deepEqual(allowedTags(["feed", "unknown-tag", "officials", "articles", "feed"]), ["feed", "officials", "articles"]);
  assert.deepEqual(allowedTags(["indicator-money_map", "indicator-x;drop", "indicators"]), ["indicator-money_map"]);
});

test("snapshot tags pass, anything else shaped like one does not", () => {
  assert.deepEqual(allowedTags(["snap-feed-all", "snap-feed-health", "snap-", "snap-FEED", "snap-../x", "clusters"]), ["snap-feed-all", "snap-feed-health", "clusters"]);
  assert.equal(allowedTags(Array.from({ length: 100 }, (_, i) => `snap-feed-${i}`)).length, 64, "capped");
});

test("a run may purge one cluster's pages, every cluster page, or the tender pages (audit 14, 16)", () => {
  assert.deepEqual(allowedTags(["cluster-12", "cluster-0", "cluster-012", "cluster-pages", "tenders", "cluster-x"]), ["cluster-12", "cluster-pages", "tenders"]);
});

test("every script that rewrites an indicator row purges it (getIndicator is cached for days, audit 15)", async () => {
  const { readdirSync, readFileSync } = await import("node:fs");
  const dir = new URL("../scripts/", import.meta.url);
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".ts"))) {
    const text = readFileSync(new URL(f, dir), "utf8");
    if (!/insert\(indicatorSnapshots\)/.test(text)) continue;
    assert.ok(/purgeIndicators\(|requestPurge\(\[\s*"indicator-/.test(text), `${f} writes an indicator row but purges nothing`);
  }
});
