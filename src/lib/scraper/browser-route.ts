/**
 * Every request a browser page makes during the scrape, checked before it reaches the network
 * (audit S-3). Chromium used to run with --ignore-certificate-errors for every host, and a redirect
 * was only seen after the browser had already followed it (the answered-requests log). Now:
 *
 * - a host that is not public is never contacted;
 * - a host on `tls_broken_hosts` is fetched by Node with verification off for that host alone;
 * - every other host must pass a verified handshake, and is fetched with `maxRedirects: 0`;
 * - a redirect is handed to the browser only after its target passed the same checks, so the
 *   browser's next request (routed here again) never goes somewhere unchecked.
 */

/** What `route.fetch` answers (Playwright's APIResponse, or a fake in tests). */
export interface FetchedResponse {
  status(): number;
  headers(): Record<string, string>;
  dispose?(): Promise<void>;
}

/** The part of Playwright's Route this uses (a fake in tests). */
export interface GuardedRoute<R extends FetchedResponse = FetchedResponse> {
  request(): {
    url(): string;
    method(): string;
    headers(): Record<string, string>;
    allHeaders?(): Promise<Record<string, string>>;
    postDataBuffer(): Buffer | null;
    resourceType(): string;
  };
  abort(errorCode?: string): Promise<void>;
  continue(): Promise<void>;
  fetch(options: { maxRedirects: number }): Promise<R>;
  fulfill(options: { response?: R; status?: number; headers?: Record<string, string>; body?: Buffer }): Promise<void>;
}

export interface ExemptResponse {
  status: number;
  headers: Record<string, string>;
  body: Buffer;
}

export interface RouteGuards {
  blockedTypes: ReadonlySet<string>;
  isPublicHost(hostname: string): Promise<boolean>;
  /** A verified handshake (an exempt host answers true without one). */
  certTrusted(url: string): Promise<boolean>;
  exempt(url: URL): boolean;
  fetchExempt(req: { url: string; method: string; headers: Record<string, string>; body: Buffer | null }): Promise<ExemptResponse>;
  onError?(url: string, err: unknown): void;
}

/** Headers a fulfilled response must not carry: Node already decoded the body and knows its length. */
const DROP = new Set(["content-encoding", "content-length", "transfer-encoding", "connection"]);

async function targetAllowed(next: URL, g: RouteGuards): Promise<boolean> {
  if (next.protocol !== "http:" && next.protocol !== "https:") return false;
  if (!(await g.isPublicHost(next.hostname))) return false;
  return g.exempt(next) || (await g.certTrusted(next.toString()));
}

/** The Location of a 3xx, resolved, or null. */
function redirectTarget(status: number, headers: Record<string, string>, base: URL): URL | null {
  if (status < 300 || status >= 400) return null;
  const location = headers.location ?? headers.Location;
  if (!location) return null;
  try {
    return new URL(location, base);
  } catch {
    return null;
  }
}

export async function guardRoute<R extends FetchedResponse>(route: GuardedRoute<R>, g: RouteGuards): Promise<void> {
  // A fetch that fails (the page navigated away, a timeout, a reset) aborts that one request: an
  // error thrown from a route handler is unhandled and would end the whole crawl.
  try {
    await checkAndForward(route, g);
  } catch (err) {
    g.onError?.(route.request().url(), err);
    await route.abort("failed").catch(() => {});
  }
}

async function checkAndForward<R extends FetchedResponse>(route: GuardedRoute<R>, g: RouteGuards): Promise<void> {
  const req = route.request();
  if (g.blockedTypes.has(req.resourceType())) return route.abort();
  let url: URL;
  try {
    url = new URL(req.url());
  } catch {
    return route.abort("failed");
  }
  // data:, blob: and the like never leave the browser.
  if (url.protocol !== "http:" && url.protocol !== "https:") return route.continue();
  if (!(await g.isPublicHost(url.hostname))) return route.abort("addressunreachable");
  if (g.exempt(url)) {
    const hdrs = req.allHeaders ? await req.allHeaders() : req.headers();
    const res = await g.fetchExempt({ url: url.toString(), method: req.method(), headers: hdrs, body: req.postDataBuffer() });
    const next = redirectTarget(res.status, res.headers, url);
    if (next && !(await targetAllowed(next, g))) return route.abort("blockedbyclient");
    const headers = Object.fromEntries(Object.entries(res.headers).filter(([k]) => !DROP.has(k.toLowerCase())));
    return route.fulfill({ status: res.status, headers, body: res.body });
  }
  if (!(await g.certTrusted(url.toString()))) return route.abort("failed");
  const response = await route.fetch({ maxRedirects: 0 });
  const next = redirectTarget(response.status(), response.headers(), url);
  if (next && !(await targetAllowed(next, g))) {
    await response.dispose?.().catch(() => {});
    return route.abort("blockedbyclient");
  }
  return route.fulfill({ response });
}
