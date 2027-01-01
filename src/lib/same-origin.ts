import { PRODUCTION_URL, SITE_URL } from "@/lib/site";

function allowedOriginHosts(request: Request): Set<string> {
  const hosts = new Set<string>();
  for (const raw of [SITE_URL, PRODUCTION_URL]) {
    try {
      hosts.add(new URL(raw).host.toLowerCase());
    } catch {}
  }
  // Allow arbitrary Host in local dev/test without NEXT_PUBLIC_SITE_URL, never trusting x-forwarded-host.
  if (process.env.NODE_ENV !== "production") {
    const h = request.headers.get("host")?.trim().toLowerCase();
    if (h) hosts.add(h);
  }
  return hosts;
}

/**
 * True only when the caller proves same-origin intent: either an `Origin` matching our configured
 * site host (never trusting `x-forwarded-host` or standalone `request.url` = `0.0.0.0:3000`), or
 * `Sec-Fetch-Site: same-origin` when `Origin` is absent.
 */
export function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (origin) {
    try {
      return allowedOriginHosts(request).has(new URL(origin).host.toLowerCase());
    } catch {
      return false;
    }
  }
  return request.headers.get("sec-fetch-site") === "same-origin";
}
