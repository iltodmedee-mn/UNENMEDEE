import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { ApprovedBudget } from "@/components/iltod/approved-budget";
import {
  BudgetLaw,
  billions,
  mnt,
  TOP_GOVERNORS,
} from "@/components/iltod/budget-law";
import {
  LAW_2027 as L,
  LAW_SOURCE,
  LOCAL,
  SPENDING,
  bySpending,
  governorLabel,
  localRows,
  spendingGap,
  spendingSum,
} from "@/lib/budget/law-2027";

const sum = (xs: number[]) =>
  Math.round(xs.reduce((s, x) => s + x, 0) * 10) / 10;

describe("2027 budget law tables", () => {
  it("has the law's 36 rows, numbered 1..36, each adding up to its total", () => {
    assert.equal(SPENDING.length, 36);
    assert.deepEqual(
      SPENDING.map((g) => g.no),
      Array.from({ length: 36 }, (_, i) => i + 1),
    );
    for (const g of SPENDING)
      assert.equal(
        Math.round((g.current + g.capital + (g.foreign ?? 0)) * 10) / 10,
        g.total,
        g.name,
      );
    const finance = SPENDING.find((g) => g.name === "Сангийн сайд")!;
    assert.equal(finance.interest, 1_572_696.8);
    assert.ok(finance.interest! < finance.current);
  });

  it("states the gap between article 6.1's rows and article 7's total", () => {
    assert.equal(spendingSum(), 30_463_122.0);
    assert.equal(spendingGap(), 524_152.3);
    const html = renderToStaticMarkup(createElement(BudgetLaw));
    assert.ok(html.includes("хууль энэ зөрүүг тайлбарлаагүй"));
    assert.ok(html.includes(mnt(spendingGap())));
  });

  it("the aimag tables add up to the totals printed under them (within rounding)", () => {
    const close = (a: number, b: number) => Math.abs(a - b) <= 0.15;
    assert.ok(close(sum(LOCAL.map((r) => r.support ?? 0)), L.supportTotal));
    assert.ok(close(sum(LOCAL.map((r) => r.toCentre ?? 0)), L.toCentreTotal));
    assert.ok(close(sum(LOCAL.map((r) => r.localFund ?? 0)), L.localFundTotal));
    assert.equal(LOCAL.length, 22);
    assert.equal(LOCAL.filter((r) => r.support).length, 14);
    assert.equal(LOCAL.filter((r) => r.toCentre).length, 8);
  });

  it("orders rows and labels the two deputy prime ministers by row number", () => {
    const rows = bySpending();
    assert.equal(rows[0].name, "Боловсролын сайд");
    assert.equal(rows[1].name, "Гэр бүл, хөдөлмөр, нийгмийн хамгааллын сайд");
    const twins = SPENDING.filter((g) => g.name === "Монгол Улсын Шадар сайд");
    assert.deepEqual(twins.map(governorLabel), [
      "Шадар сайд (хуулийн 19-р мөр)",
      "Шадар сайд (хуулийн 20-р мөр)",
    ]);
    assert.equal(governorLabel(rows[0]), "Боловсролын сайд");
    const local = localRows();
    assert.equal(local[0].name, "Өмнөговь");
    assert.equal(local[1].name, "Улаанбаатар");
    assert.equal(local.length, 22);
  });

  it("formats the figures a reader quotes", () => {
    assert.equal(mnt(7_106_346.3), "7.11 их наяд ₮");
    assert.equal(mnt(770_722.7), "770.7 тэрбум ₮");
    assert.equal(billions(1_564_329.3), "1 564.3");
    assert.equal(billions(441.1), "0.4");
    assert.equal(billions(undefined), "—");
  });

  it("renders inside the 2027 card with every governor and the official source", () => {
    const html = renderToStaticMarkup(createElement(ApprovedBudget, {}));
    assert.ok(html.includes("Мөнгө хаашаа явах вэ?"));
    for (const g of SPENDING)
      assert.ok(html.includes(governorLabel(g)), g.name);
    assert.ok(html.includes(`(${36 - TOP_GOVERNORS} нэмэлт)`));
    assert.ok(html.includes("Өмнөговь"));
    assert.match(LAW_SOURCE.url, /^https:\/\/d\.parliament\.mn\//);
    assert.ok(html.includes(LAW_SOURCE.url));
    assert.ok(html.includes("хараахан"), "says annex 2 is not published");
  });
});
