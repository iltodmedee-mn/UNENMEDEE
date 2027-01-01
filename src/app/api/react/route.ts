import { and, eq, isNotNull } from "drizzle-orm";

import { getDb, hasDatabase } from "@/db";
import { articles } from "@/db/schema";
import { emptyCounts } from "@/lib/reaction-kinds";
import { addReaction, COUNTS_CACHE_S, parseArticleId, parseReaction, reactionCounts } from "@/lib/reactions";
import { clientIp, failureLimiter } from "@/lib/rate-limit";
import { readTextWithLimit } from "@/lib/read-body";
import { sameOrigin } from "@/lib/same-origin";
import { canonicalRedirect } from "@/lib/site";

const isVisibleArticle = async (id: number) => {
  const [row] = await getDb()
    .select({ id: articles.id })
    .from(articles)
    .where(and(eq(articles.id, id), eq(articles.isPublished, true), isNotNull(articles.tldrSummary)))
    .limit(1);
  return Boolean(row);
};

/**
 * A story's counts for everyone. The CDN keeps the answer COUNTS_CACHE_S seconds (and serves the old
 * one while it refreshes), so the database is read at most once a minute per story read.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const id = parseArticleId(url.searchParams.get("id"));
  if (!id) return Response.json({ error: "bad request" }, { status: 400 });
  // Any other query (a cache-buster, "id=01") is a new CDN key that reads the database each time:
  // sent to the one cached URL instead (Nov 2026 audit S-7).
  if (url.search !== `?id=${id}`) return canonicalRedirect(`${url.pathname}?id=${id}`);
  if (!hasDatabase()) return Response.json(emptyCounts());
  try {
    if (!(await isVisibleArticle(id))) return Response.json({ error: "not found" }, { status: 404, headers: { "cache-control": `public, max-age=60, s-maxage=${COUNTS_CACHE_S}` } });
    const counts = await reactionCounts(getDb(), id);
    return Response.json(counts, { headers: { "cache-control": `public, max-age=0, s-maxage=${COUNTS_CACHE_S}, stale-while-revalidate=600` } });
  } catch {
    return Response.json({ error: "unavailable" }, { status: 503, headers: { "cache-control": "no-store" } });
  }
}

/**
 * One reader tap under a story (src/lib/reactions.ts): counts it and answers the story's counts.
 * 30 taps an hour per IP (per server instance), on top of the browser remembering its own taps.
 */
const perIp = failureLimiter(30, 3_600_000);

export async function POST(request: Request) {
  if (!hasDatabase()) return Response.json({ error: "unavailable" }, { status: 503 });
  if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) return Response.json({ error: "unsupported" }, { status: 415 });
  if (!sameOrigin(request)) return Response.json({ error: "forbidden" }, { status: 403 });
  const ip = clientIp(request.headers);
  if (perIp.blocked(ip)) return Response.json({ error: "too many" }, { status: 429 });
  perIp.fail(ip);
  const text = await readTextWithLimit(request, 200);
  if (text === null) return Response.json({ error: "too large" }, { status: 413 });
  const tap = parseReaction(text);
  if (!tap) return Response.json({ error: "bad request" }, { status: 400 });
  try {
    if (!(await isVisibleArticle(tap.articleId))) return Response.json({ error: "not counted" }, { status: 404, headers: { "cache-control": "no-store" } });
    const counts = await addReaction(getDb(), tap.articleId, tap.kind);
    return Response.json(counts, { headers: { "cache-control": "no-store" } });
  } catch (err) {
    // A story that does not exist (foreign key 23503) is the caller's mistake; anything else is ours.
    const code = (err as { cause?: { code?: string }; code?: string } | null)?.cause?.code ?? (err as { code?: string } | null)?.code;
    return Response.json({ error: "not counted" }, { status: code === "23503" ? 404 : 503, headers: { "cache-control": "no-store" } });
  }
}
