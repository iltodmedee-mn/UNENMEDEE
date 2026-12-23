import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import robots from "@/app/robots";
import { extractWithCheerio } from "@/lib/scraper/extract-safe";
import { absoluteUrl, jsonLd, SITE_URL, xmlEscape } from "@/lib/site";
import { contentHash } from "@/lib/text";

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");

describe("site helpers", () => {
  it("builds absolute URLs on one host", () => {
    assert.equal(absoluteUrl("/article/x"), `${SITE_URL}/article/x`);
    assert.equal(absoluteUrl("data"), `${SITE_URL}/data`);
    assert.ok(!SITE_URL.endsWith("/"));
  });

  it("escapes JSON-LD so a title cannot close the script tag", () => {
    const out = jsonLd({ headline: "</script><script>alert(1)</script>" });
    assert.ok(!out.includes("<"));
    assert.deepEqual(JSON.parse(out), { headline: "</script><script>alert(1)</script>" });
  });

  it("escapes XML special characters", () => {
    assert.equal(xmlEscape(`Тендер <A & B> "1" 'x'`), "Тендер &lt;A &amp; B&gt; &quot;1&quot; &apos;x&apos;");
  });
});

describe("robots.txt", () => {
  it("allows everything except /admin, blocks AI/SEO scrapers and lists both sitemaps", () => {
    const r = robots();
    const rules = Array.isArray(r.rules) ? r.rules : [r.rules];
    const wildcard = rules.find((x) => x.userAgent === "*");
    assert.ok(wildcard, "wildcard rule present");
    assert.equal(wildcard.allow, "/");
    assert.deepEqual(wildcard.disallow, ["/admin", "/admin/"]);
    for (const bot of ["GPTBot", "ClaudeBot", "Bytespider", "CCBot", "AhrefsBot"]) {
      const blocked = rules.find((x) => x.userAgent === bot);
      assert.equal(blocked?.disallow, "/", `${bot} should be disallowed`);
    }
    assert.deepEqual(r.sitemap, [`${SITE_URL}/sitemap.xml`, `${SITE_URL}/news-sitemap.xml`]);
  });
});

describe("extractWithCheerio (fallback when jsdom cannot load)", () => {
  it("extracts title and paragraphs from a real ministry page", () => {
    const a = extractWithCheerio(fixture("mimr-article.html"));
    assert.ok(a, "article should be extracted");
    assert.ok(a.title.length > 5);
    assert.ok(a.text.length >= 200);
    assert.ok(!/<[a-z]+[\s>]/i.test(a.text), "no HTML left in text");
    assert.equal(a.hash, contentHash(a.text));
  });

  it("drops scripts and navigation and rejects pages with too little text", () => {
    const html = `<html><head><title>Гарчиг</title><script>var x = "secret";</script></head><body><nav><li>Нүүр</li></nav><main><p>Богино.</p></main></body></html>`;
    assert.equal(extractWithCheerio(html), null);
    const long = "Засгийн газрын хуралдаанаар төсвийн тодотголыг хэлэлцлээ. ".repeat(8);
    const ok = extractWithCheerio(html.replace("<p>Богино.</p>", `<h1>Төсвийн тодотголыг хэлэлцлээ</h1><p>${long}</p>`));
    assert.ok(ok);
    assert.equal(ok.title, "Төсвийн тодотголыг хэлэлцлээ");
    assert.ok(!ok.text.includes("secret") && !ok.text.includes("Нүүр"));
    // A one-word heading says nothing about the story: the first sentence is used instead.
    const short = extractWithCheerio(html.replace("<p>Богино.</p>", `<h1>Шийдвэр</h1><p>${long}</p>`));
    assert.equal(short?.title, "Засгийн газрын хуралдаанаар төсвийн тодотголыг хэлэлцлээ");
  });
});

describe("topic pages are one-subject pages for search", () => {
  it("every feed page has its own heading, intro and Latin spellings", async () => {
    const { FEED_FILTERS } = await import("@/lib/queries");
    const { topicSeo, topicTitle } = await import("@/lib/topic-seo");
    const headings = new Set<string>();
    for (const key of FEED_FILTERS.filter((f) => f !== "all")) {
      const seo = topicSeo(key);
      assert.ok(seo, `no search wording for /topic/${key}`);
      assert.ok(seo.intro.length > 40 && seo.latin.length > 0, key);
      assert.ok(/^[a-z ]+$/.test(seo.latin.join(" ")), `Latin spellings only: ${key}`);
      headings.add(seo.heading);
    }
    assert.equal(headings.size, new Set(FEED_FILTERS.filter((f) => f !== "all")).size, "headings are unique");
    assert.equal(topicTitle("politics", "Улс төр"), "Улс төрийн мэдээ — өнөөдрийн шинэ мэдээ");
  });

  it("the home title carries the Latin brand spelling", async () => {
    const { SITE_TITLE } = await import("@/lib/site");
    assert.match(SITE_TITLE, /iltodmedee/);
  });
});
