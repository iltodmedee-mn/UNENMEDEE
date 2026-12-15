import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { impactHtml } from "@/lib/video/impact-html";
import { amountWords, PERSON_CHARGE, weighsOrAccuses } from "@/lib/video/money-video";
import { IMPACT_MAX_CHARS, impactNarration, type ImpactStory, impactVideoSpec, spokenText, verifyImpactSpec } from "@/lib/video/impact-video";
import { facebookVideoText, instagramVideoCaption, threadsVideoText, type ImpactVideoMeta } from "@/lib/video/posts";
import { kindsFor } from "@/lib/video/schedule";
import { THREADS_MAX, threadsLength } from "@/lib/social/threads";
import { buildTimeline } from "@/lib/video/timing";

// Real stories of Oct 2026 (production rows), as stored.
const pension: ImpactStory = {
  id: 2015,
  slug: "tetgever-600",
  title: "Нийгмийн халамжийн тэтгэвэр 11-р сарын 1-нээс 600 мянган төгрөг болж нэмэгдэнэ",
  impact: {
    who: null,
    when: "2026 оны 11 дүгээр сарын 01-нээс",
    action: null,
    change: "Сар бүр авах тэтгэвэр, тэтгэмжийн хэмжээ нэмэгдэж, зарим бүлгийнхэн 600 мянган төгрөг хүртэл авна.",
  },
  sourceName: "Хөдөлмөр, нийгмийн хамгааллын яам",
  day: "2026-10-29",
  topic: "social",
};

describe("spokenText: the forms a speech model misreads become words", () => {
  it("dates, month ordinals, decimals before a scale word, separators, leading zeros", () => {
    assert.equal(spokenText("2026-11-01-нээс"), "2026 оны арван нэгдүгээр сарын 1-нээс");
    assert.equal(spokenText("10-р сарын 28-наас"), "аравдугаар сарын 28-наас");
    assert.equal(spokenText("2026 оны 11 дүгээр сарын 01-нээс"), "2026 оны арван нэгдүгээр сарын 1-нээс");
    assert.equal(spokenText("170.1 тэрбум ₮ зарцуулна"), "зуун дал гаруй тэрбум төгрөг зарцуулна");
    assert.equal(spokenText("100,000₮ хүртэл"), "100000 төгрөг хүртэл");
    assert.equal(spokenText("91 хувьд хүрлээ"), "91 хувьд хүрлээ");
    assert.equal(spokenText("2026 оны 1 250.5 тэрбум"), "2026 оны нэг их наяд хоёр зуун тавин нэгэн тэрбум", "audit B-6");
    assert.equal(spokenText("10-р сарын 1 100 айл"), "аравдугаар сарын 1 100 айл", "a day after a month stays a day");
    // A grouped amount after "сарын" / "өдрийн" is one number, as after "оны" (audit B-6).
    assert.equal(spokenText("11-р сарын 1 250.5 тэрбум"), "арван нэгдүгээр сарын нэг их наяд хоёр зуун тавин нэгэн тэрбум");
    assert.equal(spokenText("Өнөөдрийн 1 250 сая"), spokenText("Өнөөдрийн 1250 сая"));
    // A father's initial is not said (it came out as "энэ Учрал", Dec 2026); abbreviations stay.
    assert.equal(spokenText("Ерөнхий сайд Н.Учрал, Г. Занданшатар нар"), "Ерөнхий сайд Учрал, Занданшатар нар");
    assert.equal(spokenText("ТӨХК, Ж.Г.-ийн"), "ТӨХК, Ж.Г.-ийн");
  });

  it("verifyImpactSpec refuses a split grouped amount and accepts a comma-grouped one", () => {
    const spec = impactVideoSpec(pension)!;
    const say = (text: string) => verifyImpactSpec({ ...spec, sentences: [{ ...spec.sentences[0], say: text }, ...spec.sentences.slice(1)] });
    assert.ok(say("сарын 1 250 тэрбум төгрөг").some((p) => p.includes("split")), "a space-split group");
    assert.ok(say("сарын 1 хоёр зуун тавин тэрбум").some((p) => p.includes("split")), "a digit left before words");
    assert.deepEqual(say(spokenText("Төсөвт 1,250 сая төгрөг нэмнэ")), [], "a comma group becomes one number");
    assert.deepEqual(say(spokenText("10-р сарын 1 100 айл")), [], "a day and a count stay apart");
  });

  it("says УИХ in full, with its case ending", () => {
    assert.equal(spokenText("УИХ баталлаа"), "Улсын Их Хурал баталлаа");
    assert.equal(spokenText("УИХ-ын чуулган эхэллээ"), "Улсын Их Хурлын чуулган эхэллээ");
    assert.equal(spokenText("УИХ-аас баталсан хууль"), "Улсын Их Хурлаас баталсан хууль");
    assert.equal(spokenText("төслийг УИХ-д өргөн барилаа"), "төслийг Улсын Их Хуралд өргөн барилаа");
    assert.equal(spokenText("УИХ-ыг тараах"), "Улсын Их Хурлыг тараах");
    assert.equal(spokenText("УИХ-тай хамтран"), "Улсын Их Хуралтай хамтран");
    assert.equal(spokenText("УИХ-ийн гишүүн"), "Улсын Их Хурлын гишүүн");
    assert.equal(spokenText("УИХ-ынхан"), "Улсын Их Хурлынхан");
    assert.equal(spokenText("УИХАЙ"), "УИХАЙ");
  });
});

describe("impactVideoSpec", () => {
  it("a named person on one card and a dismissal on another never become a video (audit B-5)", () => {
    const named = { ...pension, title: "Б.Батболд сайдын тушаалаар 600 мянган төгрөг олгоно", impact: { ...pension.impact!, change: "Тэргүүн дэд сайдыг албан тушаалаас нь чөлөөлнө." } };
    assert.equal(impactVideoSpec(named), null);
    assert.equal(impactVideoSpec({ ...pension, impact: { ...pension.impact!, who: "Хүрэлсүх Ухнаа", change: "Албан тушаалаас нь чөлөөлнө." } }), null, "a full name with no charge verb next to it");
    assert.ok(impactVideoSpec(pension), "an ordinary decision still makes a video");
    assert.ok(PERSON_CHARGE.test("торгох"), "every form of торго- is a charge word");
  });

  it("reads a decision the way the site's «Танд хамаатай юу?» block does", () => {
    const spec = impactVideoSpec(pension);
    assert.ok(spec);
    assert.equal(spec.key, "impact:2015");
    assert.deepEqual(
      spec.cards.map((c) => c.scene),
      ["change", "when"],
    );
    assert.deepEqual(
      spec.sentences.map((s) => s.scene),
      ["hook", "change", "when", "cta"],
    );
    assert.match(spec.source, /Товчлол: AI/);
    assert.match(spec.source, /Дуу: AI/);
    assert.deepEqual(verifyImpactSpec(spec), []);
    assert.ok(impactNarration(spec).length <= IMPACT_MAX_CHARS);
    assert.match(impactNarration(spec), /арван нэгдүгээр сарын/);
    assert.match(spec.sentences[0].caption, /\*600\*/);
  });

  it("tells the story like a news creator: greeting, what happened, who and what changes, source, sign-off", () => {
    const spec = impactVideoSpec({
      ...pension,
      impact: { ...pension.impact!, who: "Нийгмийн халамжийн тэтгэвэр авагчид" },
      sourceName: "Монгол Улсын Засгийн газар (gov.mn)",
      summary: [
        "Засгийн газар нийгмийн халамжийн тэтгэврийн хэмжээг нэмэгдүүлэх тогтоол баталлаа.",
        "Зарим бүлгийн иргэд сар бүр 600 мянган төгрөг хүртэл авна.",
        "Тогтоол 11 дүгээр сарын 1-нээс хэрэгжинэ.",
      ],
    })!;
    assert.ok(spec);
    assert.equal(spec.cards[0].scene, "what");
    assert.equal(spec.cards[0].text, "Засгийн газар нийгмийн халамжийн тэтгэврийн хэмжээг нэмэгдүүлэх тогтоол баталлаа. Зарим бүлгийн иргэд сар бүр 600 мянган төгрөг хүртэл авна.");
    assert.match(spec.sentences[0].say, /^Сайн байна уу, Ил тод мэдээ\./);
    assert.equal(spec.sentences.at(-1)!.say, "Эх сурвалж нь Монгол Улсын Засгийн газар. Энэ бол Ил тод мэдээ.");
    assert.ok(!spec.source.includes("gov.mn"));
    assert.deepEqual(verifyImpactSpec(spec), []);
    assert.ok(impactNarration(spec).length <= IMPACT_MAX_CHARS);
    // A story with only a summary still makes a video; a summary naming a charge never does.
    const plain = impactVideoSpec({ ...pension, impact: null, summary: ["Улсын валютын нөөц 10-р сарын эцэст 8.76 тэрбум ам.долларт хүрсэн байна."] });
    assert.deepEqual(plain?.cards.map((c) => c.scene), ["what"]);
    assert.equal(impactVideoSpec({ ...pension, summary: ["Албан тушаалтныг авлигын хэргээр шүүхэд шилжүүллээ."] }), null);
    // A card text the story does not hold is refused.
    assert.ok(verifyImpactSpec({ ...spec, cards: [{ ...spec.cards[0], text: "Зохиосон өгүүлбэр." }, ...spec.cards.slice(1)] }).length > 0);
  });

  it("refuses a headline that weighs or accuses and a field naming a charge", () => {
    assert.equal(impactVideoSpec({ ...pension, title: "Төсвийн зарлага 9-ээс 43.5 их наяд ₮ болж өссөн ч иргэдийн орлого 62% л өссөн" }), null);
    assert.equal(impactVideoSpec({ ...pension, title: "Уул уурхайн тусгай зөвшөөрөлд авлигын эрсдэл илэрч, 11 зөвлөмж өглөө" }), null);
    assert.equal(impactVideoSpec({ ...pension, impact: { ...pension.impact!, change: "Хууль бус шан авсан нь илэрлээ" } }), null);
  });

  it("refuses a named person next to a violation, guilt, a case or a dismissal (Audit 6 C1)", () => {
    const heads = [
      "Сайд Б.Бат хууль зөрчсөн гэж ҮАГ дүгнэв",
      "Шүүх Б.Батыг гэм буруутайд тооцов",
      "Сайдад эрүүгийн хэрэг үүсгэв",
      "Д.Ганмаа хариуцлага тооцож, чөлөөллөө",
    ];
    for (const title of heads) assert.equal(impactVideoSpec({ ...pension, title }), null, title);
    assert.equal(impactVideoSpec({ ...pension, summary: ["Сайд Б.Бат хууль зөрчсөн гэж дүгнэжээ."] }), null);
    for (const t of ["Дарга нарт хариуцлага тооцож, 3 хүнийг албан тушаалаас нь чөлөөлөв", "Шалгалтаар 12 тэрбумын зөрчил илэрлээ", "Сайд Б.Бат компанийг 5 тэрбумаар торгов"]) {
      assert.equal(weighsOrAccuses(t), true, t);
    }
    assert.equal(weighsOrAccuses("Зөрчилгүй байгууллагад урамшуулал олгоно"), false);
  });

  it("needs what changes and one more answer", () => {
    assert.equal(impactVideoSpec({ ...pension, impact: null }), null);
    assert.equal(impactVideoSpec({ ...pension, impact: { who: null, when: null, action: null, change: "Өөрчлөгдөнө." } }), null);
    assert.equal(impactVideoSpec({ ...pension, impact: { who: "Бүх иргэд", when: null, action: null, change: null } }), null);
  });

  it("refuses a narration too long for one video", () => {
    const long = "Үйлчилгээний нөхцөл, мэдээлэл ил тод, ойлгомжтой болж, хэрэглэгчдийн эрх хамгаалагдана. ".repeat(5);
    assert.equal(impactVideoSpec({ ...pension, impact: { who: "Бүх иргэд", when: null, action: null, change: long } }), null);
  });

  it("puts its texts on the page as data, never as markup", () => {
    const spec = impactVideoSpec({ ...pension, impact: { ...pension.impact!, who: "<img src=x onerror=alert(1)>" } })!;
    const tl = buildTimeline(
      spec.sentences.map((s) => s.scene),
      spec.sentences.map((_, i) => i * 4),
      { duration: 20, tail: 19.5 },
      null,
    );
    const html = impactHtml(spec, tl, { fontsDir: "/f", logo: "/l.png" });
    assert.ok(!html.includes("<img src=x"));
    assert.equal(tl.pause, 0);
  });
});

describe("impact video posts", () => {
  const meta: ImpactVideoMeta = {
    kind: "impact",
    articleId: 2015,
    headline: pension.title,
    who: "Тэтгэвэр авагчид",
    change: pension.impact!.change!,
    when: pension.impact!.when,
    action: null,
    sourceName: pension.sourceName,
    topic: "social",
    link: "iltodmedee.mn/article/tetgever-600",
  };
  it("say who, what, when, the source and that the summary is AI", () => {
    const fb = facebookVideoText(meta, "https://iltodmedee.mn");
    assert.match(fb, /👥 Хэнд: Тэтгэвэр авагчид/);
    assert.match(fb, /📅 Хэзээнээс:/);
    assert.match(fb, /Товчлолыг AI эх мэдээнээс хийсэн/);
    assert.ok(!/коммент|хамаатай юу\?/i.test(fb), "a news sign-off, no ask");
    assert.match(fb, /https:\/\/iltodmedee\.mn\/article\/tetgever-600/);
    assert.match(instagramVideoCaption(meta), /bio-д/);
    assert.ok(threadsLength(threadsVideoText(meta, "https://iltodmedee.mn")) <= THREADS_MAX);
  });
});

describe("kindsFor", () => {
  it("both slots tell a fresh story first, a price video only when none qualifies; no money video", () => {
    assert.deepEqual(kindsFor("impact"), ["impact", "prices"]);
    assert.deepEqual(kindsFor("prices"), ["prices", "impact"]);
  });
});

describe("spoken amounts equal the written ones (Nov 2026 audit)", () => {
  it("says decimal сая and тэрбум amounts exactly", () => {
    assert.equal(spokenText("Жилийн тэтгэмж 1.5 сая төгрөг болж өснө"), "Жилийн тэтгэмж нэг сая таван зуун мянга төгрөг болж өснө");
    assert.equal(spokenText("2,5 сая ₮"), "хоёр сая таван зуун мянга төгрөг");
    assert.equal(spokenText("0.4 сая төгрөг"), "дөрвөн зуун мянга төгрөг");
    assert.equal(spokenText("12,5 сая ₮"), "арван хоёр сая таван зуун мянга төгрөг");
    assert.equal(spokenText("1,250.5 сая ₮"), "нэг тэрбум хоёр зуун тавин нэгэн сая төгрөг");
    assert.equal(spokenText("9.9996 тэрбум ₮"), "арван тэрбум төгрөг");
    assert.equal(spokenText("7.5 их наяд ₮"), "долоон их наяд таван зуун тэрбум төгрөг");
  });
  it("never says zero for an amount above zero", () => {
    for (const v of [400_000, 999_999, 1_000_000, 1_499_999, 999_999_999, 1_000_000_000, 2_999_999_999_999]) assert.ok(!/тэг/.test(amountWords(v)), String(v));
  });
});

describe("Nov 2026 audit: voice and filters", () => {
  it("never merges a date's day with the next number", () => {
    assert.equal(spokenText("2026-11-01 100 айл"), "2026 оны арван нэгдүгээр сарын 1 100 айл");
    assert.equal(spokenText("11 дүгээр сарын 1 500 хүнд"), "арван нэгдүгээр сарын 1 500 хүнд");
    assert.equal(spokenText("2 500 000 төгрөг"), "2500000 төгрөг");
    assert.equal(spokenText("08:05 цагт сарын 01-нээс"), "08:05 цагт сарын 1-нээс");
  });
});
