import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import { sql } from "drizzle-orm";

import type { DB } from "@/db";

process.env.DATABASE_URL = "pglite:memory";

/** getDonations' read on PGlite (audit 13): private notes stay out of the public read; the month has an end. */
describe("getDonations (PGlite)", () => {
  let db: DB;
  let month: string;
  before(async () => {
    const { getDb } = await import("@/db");
    const { migrateDemo } = await import("@/db/demo-migrate");
    db = getDb();
    await migrateDemo(db);
    const { ubDateKey } = await import("@/lib/archive");
    month = ubDateKey(Date.now()).slice(0, 7);
    const [y, m] = month.split("-").map(Number);
    const next = `${m === 12 ? y + 1 : y}-${String(m === 12 ? 1 : m + 1).padStart(2, "0")}-01`;
    await db.execute(sql`insert into donations (received_on, amount_mnt, donor, note, note_public) values
      (${`${month}-01`}, 5000, 'Б.Б.', 'Амжилт', true),
      (${`${month}-01`}, 7000, null, 'Утас 9911 2233', false),
      (${next}, 1000000, 'Ирээдүй', null, false)`);
  });
  after(async () => {
    const { closeDb } = await import("@/db");
    await closeDb();
  });

  it("the public read never carries an uncleared note; the admin read does", async () => {
    const { readDonations } = await import("@/lib/queries");
    const pub = await readDonations(db, month, 10, false);
    assert.deepEqual(pub.rows.map((r) => r.note).filter(Boolean), ["Амжилт"]);
    const admin = await readDonations(db, month, 10, true);
    assert.ok(admin.rows.some((r) => r.note === "Утас 9911 2233"));
  });

  it("this month counts only this month's days, not a typed future day", async () => {
    const { readDonations } = await import("@/lib/queries");
    const g = await readDonations(db, month, 10, false);
    assert.equal(g.monthMnt, 12_000);
    assert.equal(g.monthCount, 2);
    assert.deepEqual(g.days, [{ day: 1, named: 1, anonymous: 1 }]);
    assert.equal(g.totalMnt, 1_012_000, "the all-time total still has every row");
  });
});
