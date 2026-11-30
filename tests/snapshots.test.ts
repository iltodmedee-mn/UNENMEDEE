import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import { sql } from "drizzle-orm";

import type { DB } from "@/db";
import { contentHash, feedKey, parseSnapshot, SNAPSHOT_TAG, SNAPSHOT_VERSION, snapshotTag, toDate } from "@/lib/snapshots";

process.env.DATABASE_URL = "pglite:memory";

describe("snapshot helpers", () => {
  it("keys and tags", () => {
    assert.equal(feedKey("all"), "feed:all");
    assert.equal(snapshotTag(feedKey("all")), "snap-feed-all");
    assert.ok(SNAPSHOT_TAG.test(snapshotTag(feedKey("health"))));
  });
  it("the hash follows the content", () => {
    assert.equal(contentHash({ a: 1 }), contentHash({ a: 1 }));
    assert.notEqual(contentHash({ a: 1 }), contentHash({ a: 2 }));
  });
  it("reads only its own version, and dates come back as Dates", () => {
    assert.equal(parseSnapshot(null), null);
    assert.equal(parseSnapshot({ v: SNAPSHOT_VERSION + 1, builtAt: "x", data: {} }), null);
    assert.deepEqual(parseSnapshot({ v: SNAPSHOT_VERSION, builtAt: "2026-11-08T00:00:00.000Z", data: { a: 1 } })?.data, { a: 1 });
    assert.equal(toDate("2026-11-08T00:00:00.000Z")?.toISOString(), "2026-11-08T00:00:00.000Z");
    assert.equal(toDate(null), null);
    assert.equal(toDate("not a date"), null);
  });
});

describe("writeSnapshots (PGlite, demo data)", () => {
  let db: DB;
  before(async () => {
    const { getDb } = await import("@/db");
    const { migrateDemo } = await import("@/db/demo-migrate");
    const { seedDemo } = await import("@/db/demo-seed");
    db = getDb();
    await migrateDemo(db);
    await seedDemo(db, "tests/fixtures", new Date());
  });
  after(async () => {
    const { closeDb } = await import("@/db");
    await closeDb();
  });

  it("writes every list, rebuilds only what changed, and a withdrawn story leaves the home snapshot", async () => {
    const { writeSnapshots } = await import("@/lib/snapshot-writer");
    const { FEED_FILTERS } = await import("@/lib/queries");
    const first = await writeSnapshots();
    assert.equal(new Set(FEED_FILTERS).size, FEED_FILTERS.length, "no list page twice (audit P-8)");
    assert.equal(new Set(first).size, first.length);
    assert.equal(first.length, FEED_FILTERS.length, "the first run creates every snapshot");
    assert.deepEqual(await writeSnapshots(), [], "nothing changed, nothing to rebuild");

    const home = async () => {
      const r = (await db.execute(sql`select data from feed_snapshots where key = 'feed:all'`)).rows[0] as { data: { data: { stories: { id: number }[] } } };
      return parseSnapshot<{ stories: { id: number }[] }>(r.data)!.data.stories;
    };
    const top = (await home())[0];
    assert.ok(top, "the demo home feed has stories");
    await db.execute(sql`update articles set is_published = false where id = ${top.id}`);
    const changed = await writeSnapshots();
    assert.ok(changed.includes("snap-feed-all"), `home rebuilt: ${changed.join(", ")}`);
    assert.ok(!(await home()).some((s) => s.id === top.id), "the withdrawn story is gone from the snapshot");
  });

  it("a failed purge is asked again: forgetting the hash makes the next run report the page as changed", async () => {
    const { forgetHashes, writeSnapshots } = await import("@/lib/snapshot-writer");
    assert.deepEqual(await writeSnapshots(), [], "settled");
    // The purge of the home page and one topic failed: the next run must purge exactly those again.
    assert.equal(await forgetHashes(["snap-feed-all", "snap-feed-budget", "clusters", "snap-feed-nope"]), 2);
    assert.deepEqual((await writeSnapshots()).sort(), ["snap-feed-all", "snap-feed-budget"]);
    assert.deepEqual(await writeSnapshots(), []);
    assert.equal(await forgetHashes([]), 0);
  });

  it("a list page carries its own date and archive days, and is rebuilt once when the day turns (audit 15)", async () => {
    const { writeSnapshots } = await import("@/lib/snapshot-writer");
    const now = new Date();
    await writeSnapshots(now);
    assert.deepEqual(await writeSnapshots(new Date(now.getTime() + 60_000)), [], "same day, same lists: nothing to rebuild");
    const r = (await db.execute(sql`select data from feed_snapshots where key = 'feed:all'`)).rows[0] as { data: { builtAt: string; data: { archiveDays: unknown[] } } };
    assert.ok(Array.isArray(r.data.data.archiveDays) && r.data.data.archiveDays.length > 0, "archive days stored with the list");
    const tomorrow = await writeSnapshots(new Date(now.getTime() + 86_400_000));
    assert.ok(tomorrow.length > 0, "the next day rebuilds the lists once (the date line)");
  });

  it("clusters are purged only after a cluster changed (audit P-1)", async () => {
    const { clustersChangedSince, rememberClusters } = await import("@/lib/snapshot-writer");
    const first = await clustersChangedSince();
    assert.equal(first.changed, true, "never purged before");
    await rememberClusters(first.state);
    assert.equal((await clustersChangedSince()).changed, false, "nothing changed since");
    assert.ok(first.tags.includes("cluster-pages"), "no earlier state: every cluster page once");
    const [{ id }] = (await db.execute(sql`insert into clusters (title, updated_at) values ('new', now() + interval '1 second') returning id`)).rows as { id: number }[];
    const next = await clustersChangedSince();
    assert.equal(next.changed, true, "a new cluster");
    // Only the list and the new cluster's pages, not every clustered article page (audit 14).
    assert.deepEqual(next.tags, ["clusters", `cluster-${id}`]);
    await rememberClusters(next.state);
    await db.execute(sql`delete from clusters where title = 'new'`);
    const gone = await clustersChangedSince();
    assert.equal(gone.changed, true, "a deleted cluster");
    assert.ok(gone.tags.includes("cluster-pages"), "a deletion purges every cluster page");
    await rememberClusters(gone.state);
    await db.execute(sql`insert into clusters (title, updated_at) values ('keep', now() + interval '2 second')`);
    await rememberClusters((await clustersChangedSince()).state);
    // A deletion and a new cluster in one run keep the count: the sum of ids still tells.
    await db.execute(sql`delete from clusters where title = 'keep'`);
    await db.execute(sql`insert into clusters (title, updated_at) values ('newer', now() + interval '3 second')`);
    assert.ok((await clustersChangedSince()).tags.includes("cluster-pages"));
  });
});
