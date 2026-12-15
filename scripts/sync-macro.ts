/**
 * Bank of Mongolia indicators for the home strip and /data: policy rate, inflation, official
 * exchange rates, gold price, international reserves. Five requests, one host (8 s apart).
 *
 *   npm run macro:sync               # store the snapshot in indicator_snapshots ("mongolbank")
 *   npm run macro:sync -- --dry-run  # print it
 */
import "dotenv/config";
import "@/lib/runtime-banner";
import { parseArgs } from "node:util";

import { eq } from "drizzle-orm";

import { closeDb, getDb, hasDatabase } from "@/db";
import { indicatorSnapshots } from "@/db/schema";
import { purgeIndicators } from "@/lib/purge-request";
import { fetchMacroSnapshot, type MacroSnapshot } from "@/lib/mongolbank/client";
import { errorDetail } from "@/lib/log-safe";

const { values } = parseArgs({ options: { "dry-run": { type: "boolean", default: false } } });

async function main() {
  const dryRun = values["dry-run"];
  if (!dryRun && !hasDatabase()) {
    console.error("✗ DATABASE_URL is not set. Use --dry-run to test without a database.");
    process.exitCode = 1;
    return;
  }
  const snap = await fetchMacroSnapshot();
  const asOf = snap.fx?.date ?? snap.gold?.date ?? null;
  console.log(
    `🏦 Mongolbank: policy ${snap.policyRate?.value ?? "—"}% (${snap.policyRate?.since ?? "—"}), inflation ${snap.inflation?.national ?? "—"}% (${snap.inflation?.month ?? "—"}), USD ${snap.fx?.rates.find((r) => r.code === "USD")?.rate ?? "—"}, gold ${snap.gold?.buy ?? "—"}, reserves ${snap.reserves?.value ?? "—"}M$ (${snap.reserves?.month ?? "—"})`,
  );
  if (!snap.policyRate && !snap.inflation && !snap.fx) throw new Error("Mongolbank returned no data; keeping the previous snapshot.");
  if (dryRun) return;
  const db = getDb();
  let merged = snap;
  if (!snap.policyRate || !snap.inflation || !snap.fx || !snap.gold || !snap.reserves) {
    const [existing] = await db.select({ data: indicatorSnapshots.data }).from(indicatorSnapshots).where(eq(indicatorSnapshots.key, "mongolbank")).limit(1);
    const prev = existing?.data as Partial<MacroSnapshot> | undefined;
    if (prev) {
      merged = {
        policyRate: snap.policyRate ?? prev.policyRate ?? null,
        inflation: snap.inflation ?? prev.inflation ?? null,
        fx: snap.fx ?? prev.fx ?? null,
        gold: snap.gold ?? prev.gold ?? null,
        reserves: snap.reserves ?? prev.reserves ?? null,
      };
    }
  }
  const finalAsOf = merged.fx?.date ?? merged.gold?.date ?? asOf;
  const row = { key: "mongolbank", data: merged, asOf: finalAsOf, updatedAt: new Date() };
  await db.insert(indicatorSnapshots).values(row).onConflictDoUpdate({ target: indicatorSnapshots.key, set: row });
  await purgeIndicators(["mongolbank"]);
  console.log(`🏦 Stored (${JSON.stringify(merged).length} B).`);
}

main()
  .catch((err) => {
    console.error(`::error::sync-macro: ${errorDetail(err)}`);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
