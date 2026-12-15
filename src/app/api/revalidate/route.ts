import { and, eq, inArray } from "drizzle-orm";
import { revalidateTag } from "next/cache";

import { getDb, hasDatabase } from "@/db";
import { appSettings } from "@/db/schema";
import { allowedTags, NONCE_KEY, nonceKey, nonceValid } from "@/lib/cache-purge";
import { clientIp, failureLimiter } from "@/lib/rate-limit";
import { readTextWithLimit } from "@/lib/read-body";

const perIp = failureLimiter(60, 60_000);

/**
 * POST {nonce, tags?}: marks the named cache tags stale (src/lib/cache-purge.ts). The nonce is
 * single-use: it is deleted with a conditional delete, so two requests cannot both use it.
 */
export async function POST(request: Request) {
  if (!hasDatabase()) return new Response(null, { status: 404 });
  const ip = clientIp(request.headers);
  if (perIp.blocked(ip)) return new Response(null, { status: 429 });
  perIp.fail(ip);
  const text = await readTextWithLimit(request, 2_000);
  if (text === null) return new Response(null, { status: 413 });
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return new Response(null, { status: 400 });
  }
  // `null` or a bare value is a bad request, not a 500 in the watchdog's error list; a nonce of
  // the wrong shape is refused before the database is read (audit S-12).
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return new Response(null, { status: 400 });
  const body = parsed as { nonce?: unknown; tags?: unknown };
  if (typeof body.nonce !== "string" || !/^[a-f0-9]{64}$/.test(body.nonce)) return new Response(null, { status: 403 });
  try {
    const db = getDb();
    const rows = await db
      .select({ key: appSettings.key, value: appSettings.value })
      .from(appSettings)
      .where(inArray(appSettings.key, [nonceKey(body.nonce), NONCE_KEY]))
      .limit(2);
    const now = new Date();
    const match = rows.find((r) => nonceValid(r.value, body.nonce, now));
    if (!match) return new Response(null, { status: 403 });
    const used = await db.delete(appSettings).where(and(eq(appSettings.key, match.key), eq(appSettings.value, match.value))).returning({ key: appSettings.key });
    if (!used.length) return new Response(null, { status: 403 });
  } catch {
    return new Response(null, { status: 503 });
  }
  const tags = allowedTags(body.tags);
  // Expired, not just stale: the owner reloads right after a run and must see the new list at once
  // ("max" would serve the old page to that first request). The render count is the same.
  for (const tag of tags) revalidateTag(tag, { expire: 0 });
  return Response.json({ ok: true, tags });
}
