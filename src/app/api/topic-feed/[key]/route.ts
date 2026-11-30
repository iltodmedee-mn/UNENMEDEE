import { type FeedFilter, getFeedPage } from "@/lib/queries";
import { FOLLOWABLE_TOPICS, isFollowableTopic } from "@/lib/topic-follow";

/**
 * One topic's newest stories for "Миний мэдээ" (/my). Prerendered per topic from the topic's
 * snapshot (the 20 stories /topic/<key> shows), so it is rebuilt only when that list changes, not
 * on the feed's 3-hour clock (audit 16).
 */
export function generateStaticParams() {
  return FOLLOWABLE_TOPICS.map((key) => ({ key }));
}

export async function GET(_: Request, ctx: RouteContext<"/api/topic-feed/[key]">) {
  const { key } = await ctx.params;
  if (!isFollowableTopic(key)) return Response.json({ error: "unknown topic" }, { status: 404 });
  return Response.json((await getFeedPage(key as FeedFilter)).stories);
}
