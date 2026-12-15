import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { type ExemptResponse, type FetchedResponse, type GuardedRoute, guardRoute, type RouteGuards } from "@/lib/scraper/browser-route";

/** A fake Playwright route: records what the guard did with the request. */
function fakeRoute(url: string, answer: { status: number; headers?: Record<string, string> } = { status: 200 }, type = "document") {
  const did: string[] = [];
  let fulfilled: { status?: number; headers?: Record<string, string>; body?: Buffer; response?: FetchedResponse } | null = null;
  const route: GuardedRoute = {
    request: () => ({ url: () => url, method: () => "GET", headers: () => ({ accept: "text/html" }), postDataBuffer: () => null, resourceType: () => type }),
    abort: async (code) => void did.push(`abort:${code ?? ""}`),
    continue: async () => void did.push("continue"),
    fetch: async (o) => {
      did.push(`fetch:${o.maxRedirects}`);
      return { status: () => answer.status, headers: () => answer.headers ?? {} };
    },
    fulfill: async (o) => {
      did.push("fulfill");
      fulfilled = o;
    },
  };
  return { route, did, fulfilled: () => fulfilled };
}

const PRIVATE = new Set(["10.0.0.5", "metadata.internal"]);
function guards(over: Partial<RouteGuards> = {}): RouteGuards & { exemptCalls: string[] } {
  const exemptCalls: string[] = [];
  return {
    blockedTypes: new Set(["image"]),
    isPublicHost: async (h) => !PRIVATE.has(h),
    certTrusted: async (u) => !u.includes("badcert.mn"),
    exempt: (u) => u.hostname === "broken.gov.mn",
    fetchExempt: async (req): Promise<ExemptResponse> => {
      exemptCalls.push(req.url);
      return { status: 200, headers: { "content-type": "text/html", "content-encoding": "gzip", "content-length": "9" }, body: Buffer.from("<p>ok</p>") };
    },
    exemptCalls,
    ...over,
  };
}

describe("browser requests are checked before the network (audit S-3)", () => {
  it("a verified host is fetched without following redirects, then handed over", async () => {
    const f = fakeRoute("https://news.gov.mn/a");
    await guardRoute(f.route, guards());
    assert.deepEqual(f.did, ["fetch:0", "fulfill"]);
  });

  it("a redirect to a private address is never followed and disposes the APIResponse", async () => {
    let disposed = false;
    const f = fakeRoute("https://news.gov.mn/a", { status: 302, headers: { location: "http://10.0.0.5/admin" } });
    const origFetch = f.route.fetch;
    f.route.fetch = async (o) => {
      const r = await origFetch(o);
      return { ...r, dispose: async () => void (disposed = true) };
    };
    await guardRoute(f.route, guards());
    assert.deepEqual(f.did, ["fetch:0", "abort:blockedbyclient"]);
    assert.equal(disposed, true);
  });

  it("a redirect to a host with a bad certificate is never followed", async () => {
    const f = fakeRoute("https://news.gov.mn/a", { status: 301, headers: { location: "https://badcert.mn/x" } });
    await guardRoute(f.route, guards());
    assert.deepEqual(f.did, ["fetch:0", "abort:blockedbyclient"]);
  });

  it("a public redirect is handed to the browser, which asks again (and is checked again)", async () => {
    const f = fakeRoute("https://news.gov.mn/a", { status: 302, headers: { location: "/b" } });
    await guardRoute(f.route, guards());
    assert.deepEqual(f.did, ["fetch:0", "fulfill"]);
  });

  it("a private host, a bad certificate and blocked resources never reach the network", async () => {
    for (const [url, type, want] of [
      ["http://10.0.0.5/", "document", "abort:addressunreachable"],
      ["https://badcert.mn/", "document", "abort:failed"],
      ["https://news.gov.mn/x.png", "image", "abort:"],
    ] as const) {
      const f = fakeRoute(url, { status: 200 }, type);
      await guardRoute(f.route, guards());
      assert.deepEqual(f.did, [want], url);
    }
  });

  it("only a tls_broken_hosts host skips verification, through Node, with its encoding headers dropped", async () => {
    const g = guards();
    const f = fakeRoute("https://broken.gov.mn/news");
    await guardRoute(f.route, g);
    assert.deepEqual(f.did, ["fulfill"]);
    assert.deepEqual(g.exemptCalls, ["https://broken.gov.mn/news"]);
    assert.deepEqual(f.fulfilled()?.headers, { "content-type": "text/html" });
  });

  it("a fetch that fails aborts that request instead of throwing out of the route handler", async () => {
    const errors: string[] = [];
    const f = fakeRoute("https://news.gov.mn/xhr");
    f.route.fetch = async () => {
      throw new Error("Target page, context or browser has been closed");
    };
    await guardRoute(f.route, guards({ onError: (u) => errors.push(u) }));
    assert.deepEqual(f.did, ["abort:failed"]);
    assert.deepEqual(errors, ["https://news.gov.mn/xhr"]);
  });

  it("data: URLs stay in the browser", async () => {
    const f = fakeRoute("data:text/plain,hi");
    await guardRoute(f.route, guards());
    assert.deepEqual(f.did, ["continue"]);
  });
});

describe("Chromium no longer skips certificates for every host", () => {
  it("crawl.ts launches without --ignore-certificate-errors and blocks Service Workers", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(new URL("../src/lib/scraper/crawl.ts", import.meta.url), "utf8");
    assert.ok(!src.includes('"--ignore-certificate-errors"'));
    assert.ok(src.includes("guardRoute(route, routeGuards)"));
    assert.ok(src.includes('serviceWorkers = "block"'));
  });
});
