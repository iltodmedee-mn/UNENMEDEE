/**
 * Threads posting (graph.threads.com): an IMAGE container with our hook card and the link in the
 * text (or a TEXT container with `link_attachment` when there is no card), then publish.
 * Long-lived tokens last 60 days and are refreshed by the pipeline (scripts/post-social.ts keeps
 * the current one in app_settings key THREADS_SETTINGS_KEY; THREADS_TOKEN only seeds it, see
 * token-state.ts). Texts are capped at 500 characters, emoji counting as their UTF-8 bytes. The
 * token travels as the documented `access_token` parameter and never appears in an error message.
 */
import { editionLabel, ruleBasedNote } from "@/lib/edition";
import { largestAmount, tldrSentences } from "@/lib/format";
import { PRODUCTION_URL } from "@/lib/site";

import type { ArticleForPost, DigestForPost } from "./facebook";
import { hashtags } from "./hashtags";
import { publishStep } from "./outcome";
import { readJsonBody } from "@/lib/read-json";

export const THREADS_API = "https://graph.threads.com";
export const THREADS_SETTINGS_KEY = "threads";
export const THREADS_MAX = 500;

export interface ThreadsPost {
  text: string;
  link: string;
  /** Our JPEG hook card: an IMAGE post with the link in the text; without it a TEXT post with a link card. */
  imageUrl?: string;
  /** A generated video (src/lib/video): a VIDEO post with the link in the text. */
  videoUrl?: string;
}

/**
 * Threads counts emoji (and other astral symbols, and the U+FE0F that turns "⚖" into "⚖️") as
 * their UTF-8 byte length.
 */
export function threadsLength(text: string): number {
  let n = 0;
  for (const ch of text) n += /\p{Extended_Pictographic}/u.test(ch) || ch.codePointAt(0)! > 0xffff || ch === "\uFE0F" ? Buffer.byteLength(ch) : 1;
  return n;
}

/** Cuts at a whole grapheme (never half an emoji or a letter without its accent) and adds "…". */
export function cut(text: string, max: number): string {
  if (threadsLength(text) <= max) return text;
  let out = "";
  for (const { segment } of new Intl.Segmenter("mn", { granularity: "grapheme" }).segment(text)) {
    if (threadsLength(out + segment) > max - 1) break;
    out += segment;
  }
  return `${out.trimEnd()}…`;
}

/** Hook first: the top story and why it matters, the link, with the card as the image. */
export function threadsDigestPost(d: DigestForPost, site = PRODUCTION_URL): ThreadsPost {
  const link = `${site}/digest`;
  const top = d.items[0];
  const head = `🗞 ${editionLabel(d)}\n\n⚡ ${cut(top?.headline ?? d.title, 180)}`;
  // Threads counts bytes (500): the short form of the rule-based note.
  const tail = `${ruleBasedNote(d) ? "\n\nℹ️ AI редакторгүй, дүрмээр эрэмбэлсэн." : ""}\n\nБүх ${d.items.length} мэдээ 👉 ${link}\n${hashtags("threads")}`;
  const room = THREADS_MAX - threadsLength(head + tail + "\n👉 ");
  const why = top?.whyItMatters && room > 40 ? `\n👉 ${cut(top.whyItMatters, room)}` : "";
  return { text: cut(head + why + tail, THREADS_MAX), link, imageUrl: `${site}/ig-image?d=${d.id}` };
}

/** One important story: the headline as the hook, the first summary sentence, amount, source, link. */
export function threadsArticlePost(a: ArticleForPost, site = PRODUCTION_URL): ThreadsPost {
  const link = `${site}/article/${a.slug}`;
  const amount = largestAmount(a.amounts);
  const tail = `\n\n👉 ${link}\n${hashtags("threads", a.topic)}`;
  // "Танд хамаатай юу?" in one line when the text says who it changes things for, else the summary.
  const forYou = a.impact?.change ? `👤 ${a.impact.who ? `${a.impact.who}: ` : ""}${a.impact.change}` : null;
  const parts = [`${a.riskFlag ? "🚨" : "⚡"} ${cut(a.title, 200)}`, "", cut(forYou ?? tldrSentences(a.tldr, 1)[0] ?? "", 180), "", ...(amount ? [`💰 ${amount}`] : []), `🏛 ${a.sourceName}`];
  return { text: cut(parts.join("\n"), THREADS_MAX - threadsLength(tail)) + tail, link, imageUrl: `${site}/ig-image?a=${encodeURIComponent(a.slug)}` };
}

type Fetch = typeof fetch;

const PUBLISH_RETRIES = 3;
const PUBLISH_BACKOFF_MS = [3_000, 6_000, 10_000];
const THREADS_NOT_READY_SUBCODE = 4279009;

class ThreadsError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: number,
    readonly subcode?: number,
    readonly transient?: boolean,
  ) {
    super(message);
    this.name = "ThreadsError";
  }
}

const isThreadsNotReady = (err: unknown): boolean =>
  err instanceof ThreadsError && err.status < 500 && (err.code === 24 || err.subcode === THREADS_NOT_READY_SUBCODE);

function stepOf(url: string, method = "GET"): string {
  const path = url.split("?")[0];
  if (path.endsWith("/threads_publish")) return "publish";
  if (path.endsWith("/threads")) return method === "POST" ? "create" : "status";
  if (path.endsWith("/refresh_access_token")) return "refresh";
  return "status";
}

async function call(fetchImpl: Fetch, url: string, init?: RequestInit): Promise<Record<string, unknown>> {
  const res = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(30_000) });
  const json = (await readJsonBody(res)) as Record<string, unknown> & {
    error?: { message?: string; code?: number; error_subcode?: number; is_transient?: boolean; error_user_msg?: string };
  };
  if (!res.ok || json.error) {
    const e = json.error;
    const code = e?.code;
    const sub = e?.error_subcode;
    const extras = [sub !== undefined && `subcode ${sub}`, e?.is_transient && "transient", e?.error_user_msg].filter(Boolean).join(", ");
    const msg = `Threads ${res.status}: (${stepOf(url, init?.method)}) ${e?.message ?? "request failed"} (code ${code ?? "?"})${extras ? ` [${extras}]` : ""}`.slice(0, 300);
    throw new ThreadsError(msg, res.status, code, sub, e?.is_transient);
  }
  return json;
}

/** Refreshes a long-lived token (restarts its 60 days). */
export async function refreshToken(token: string, fetchImpl: Fetch = fetch): Promise<string> {
  const json = await call(fetchImpl, `${THREADS_API}/refresh_access_token?${new URLSearchParams({ grant_type: "th_refresh_token", access_token: token })}`);
  if (typeof json.access_token !== "string") throw new Error("Threads refresh returned no token");
  return json.access_token;
}

/** Creates the VIDEO, IMAGE or TEXT container, waits until it is FINISHED, publishes it and returns the post id. */
export async function publishThreads(opts: { token: string; post: ThreadsPost; fetchImpl?: Fetch; sleep?: (ms: number) => Promise<void> }): Promise<string> {
  const f = opts.fetchImpl ?? fetch;
  const sleep = opts.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const token = opts.token;
  const body = opts.post.videoUrl
    ? new URLSearchParams({ media_type: "VIDEO", video_url: opts.post.videoUrl, text: opts.post.text, access_token: token })
    : opts.post.imageUrl
      ? new URLSearchParams({ media_type: "IMAGE", image_url: opts.post.imageUrl, text: opts.post.text, access_token: token })
      : new URLSearchParams({ media_type: "TEXT", text: opts.post.text, link_attachment: opts.post.link, access_token: token });
  // A video is processed for longer: up to 3 minutes of checks instead of 30 seconds.
  const checks = opts.post.videoUrl ? 36 : 10;
  const wait = opts.post.videoUrl ? 5_000 : 3_000;
  const created = await call(f, `${THREADS_API}/v1.0/me/threads`, { method: "POST", body });
  const id = String(created.id ?? "");
  if (!id) throw new Error("Threads returned no container id");
  await waitFinished(f, id, token, checks, wait, sleep);
  return publishContainer(f, id, token, sleep);
}

/** Polls a container until FINISHED; tolerates container-replication code 24 lags briefly. */
async function waitFinished(f: Fetch, id: string, token: string, checks: number, wait: number, sleep: (ms: number) => Promise<void>): Promise<void> {
  // Meta's Threads replica often lags just after POST /me/threads; pause briefly before polling.
  await sleep(Math.min(2_000, wait));
  let notReady = 0;
  for (let i = 0; ; i++) {
    let s: Record<string, unknown>;
    try {
      s = await call(f, `${THREADS_API}/v1.0/${encodeURIComponent(id)}?${new URLSearchParams({ fields: "status,error_message", access_token: token })}`);
      notReady = 0;
    } catch (err) {
      if (isThreadsNotReady(err) && ++notReady <= 3 && i < checks - 1) {
        await sleep(wait);
        continue;
      }
      throw err;
    }
    if (s.status === "FINISHED") return;
    if (s.status === "ERROR" || s.status === "EXPIRED") throw new Error(`Threads container ${s.status}: ${String(s.error_message ?? "")}`);
    // The post would fail or go out without its card.
    if (i >= checks - 1) throw new Error(`Threads container not finished after ${i + 1} checks (${String(s.status ?? "?")})`);
    await sleep(wait);
  }
}

/** Calls threads_publish with backoff retries on Meta container-replication lags (code 24). */
async function publishContainer(f: Fetch, id: string, token: string, sleep: (ms: number) => Promise<void>): Promise<string> {
  for (let attempt = 0; ; attempt++) {
    try {
      const published = await publishStep(() => call(f, `${THREADS_API}/v1.0/me/threads_publish`, { method: "POST", body: new URLSearchParams({ creation_id: id, access_token: token }) }));
      return String(published.id ?? id);
    } catch (err) {
      if (!isThreadsNotReady(err) || attempt >= PUBLISH_RETRIES) throw err;
      await sleep(PUBLISH_BACKOFF_MS[attempt] ?? 10_000);
    }
  }
}

/** Threads' limit for one carousel. */
export const THREADS_CAROUSEL_MAX = 20;

/**
 * A carousel of our JPEG cards (the weekly quiz): one IMAGE item per card, each waited for, then
 * the CAROUSEL container with the text, waited for and published. Returns the post id.
 */
export async function publishThreadsCarousel(opts: { token: string; imageUrls: string[]; text: string; fetchImpl?: Fetch; sleep?: (ms: number) => Promise<void> }): Promise<string> {
  const f = opts.fetchImpl ?? fetch;
  const sleep = opts.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const token = opts.token;
  if (opts.imageUrls.length < 2 || opts.imageUrls.length > THREADS_CAROUSEL_MAX) throw new Error(`Threads carousel needs 2–${THREADS_CAROUSEL_MAX} images, got ${opts.imageUrls.length}`);
  const children: string[] = [];
  for (const imageUrl of opts.imageUrls) {
    const item = await call(f, `${THREADS_API}/v1.0/me/threads`, { method: "POST", body: new URLSearchParams({ media_type: "IMAGE", image_url: imageUrl, is_carousel_item: "true", access_token: token }) });
    const id = String(item.id ?? "");
    if (!id) throw new Error("Threads returned no carousel item id");
    children.push(id);
  }
  for (const id of children) await waitFinished(f, id, token, 10, 3_000, sleep);
  const parent = await call(f, `${THREADS_API}/v1.0/me/threads`, { method: "POST", body: new URLSearchParams({ media_type: "CAROUSEL", children: children.join(","), text: opts.text, access_token: token }) });
  const id = String(parent.id ?? "");
  if (!id) throw new Error("Threads returned no carousel container id");
  await waitFinished(f, id, token, 10, 3_000, sleep);
  return publishContainer(f, id, token, sleep);
}
