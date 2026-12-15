import {
  LAW_2027 as L,
  LAW_SOURCE,
  bySpending,
  governorLabel,
  localRows,
  spendingGap,
  spendingSum,
  type Governor,
} from "@/lib/budget/law-2027";
import { formatMntShort, formatNumber } from "@/lib/format";
import { POPULATION } from "@/lib/per-person";

/** How many governors show before "Бүгдийг харах". */
export const TOP_GOVERNORS = 8;

/** сая ₮ → "7.11 их наяд ₮" / "770.7 тэрбум ₮". */
export const mnt = (million: number): string => formatMntShort(million * 1e6);

/** сая ₮ → тэрбум with one decimal for the aimag table ("1 564.3"), "—" when the law has no row. */
export function billions(million: number | undefined): string {
  if (!million) return "—";
  const sign = million < 0 ? "-" : "";
  const [int, dec] = (Math.abs(million) / 1000).toFixed(1).split(".");
  return `${sign}${formatNumber(Number(int))}.${dec}`;
}

/** Share of the 36 rows' sum, one decimal. */
export function sharePct(million: number): string {
  return ((million / spendingSum()) * 100).toFixed(1);
}

function GovernorBar({ g, max }: { g: Governor; max: number }) {
  const capital = g.capital + (g.foreign ?? 0);
  // Sub-lines drop the "₮": the total next to them carries it.
  const m = (x: number) => mnt(x).replace(/ ₮$/u, "");
  const parts = [
    g.interest ? `Урсгал ${m(g.current)}, үүнээс зээлийн хүү ${m(g.interest)}` : `Урсгал ${m(g.current)}`,
    `хөрөнгө ${m(g.capital)}`,
    ...(g.foreign ? [`гадаад зээл, тусламжаас ${m(g.foreign)}`] : []),
  ];
  const sub = parts.join(" · ");
  return (
    <li className="flex flex-col gap-1">
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="min-w-0 text-secondary">
          {governorLabel(g)}
          <span className="block text-xs text-tertiary">{sub}</span>
        </span>
        <span className="shrink-0 text-right font-semibold text-primary tabular-nums">
          {mnt(g.total)}{" "}
          <span className="font-normal text-tertiary">
            · {sharePct(g.total)}%
          </span>
        </span>
      </div>
      <div
        className="flex h-2 overflow-hidden rounded-full bg-secondary"
        aria-hidden
      >
        <div
          className="h-2 bg-[var(--series-1)]"
          style={{ width: `${(g.current / max) * 100}%` }}
        />
        <div
          className="h-2 bg-[var(--series-2)]"
          style={{ width: `${(capital / max) * 100}%` }}
        />
      </div>
    </li>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 border-t border-line-soft pt-2">
      <p className="text-xs text-tertiary">{label}</p>
      <p className="num-mono text-base text-primary">{value}</p>
    </div>
  );
}

/**
 * "Мөнгө хаашаа явах вэ?": the 2027 budget law's own tables inside the "2027 оны төсөв" card
 * (Dec 2026, the owner's pick from a mockup). Spending by budget governor (art. 6.1), per aimag
 * (art. 14–16) and the debt lines (art. 9–12), from `law-2027.ts`. Server markup; the full list of
 * governors sits in a native <details>, so no client JS.
 */
export function BudgetLaw() {
  const rows = bySpending();
  const max = rows[0].total;
  const top3 = rows.slice(0, 3).reduce((s, g) => s + g.total, 0);
  const education = rows.find((g) => g.name === "Боловсролын сайд")!;
  const local = localRows();
  const biggest = local[0];
  return (
    <section
      id="law"
      className="flex flex-col gap-3 border-t border-line pt-4"
      aria-labelledby="law-title"
    >
      <h3 id="law-title" className="text-lg font-semibold text-primary">
        Мөнгө хаашаа явах вэ?{" "}
        <span className="text-sm font-normal text-tertiary">· хуулиар</span>
      </h3>
      <p className="text-sm text-secondary">
        Улсын төсвийн хуулиар{" "}
        <strong className="text-primary">{rows.length} байгууллага</strong> 2027
        онд нийт <strong className="text-primary">{mnt(spendingSum())}</strong>{" "}
        зарцуулах эрх авсан. Үүний {Math.round((top3 / spendingSum()) * 100)}%
        нь эхний 3 яаманд очно.
      </p>
      <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-tertiary">
        <span className="flex items-center gap-1.5">
          <span
            className="size-2.5 rounded-sm bg-[var(--series-1)]"
            aria-hidden
          />
          Урсгал (цалин, тэтгэмж, үйл ажиллагаа)
        </span>
        <span className="flex items-center gap-1.5">
          <span
            className="size-2.5 rounded-sm bg-[var(--series-2)]"
            aria-hidden
          />
          Хөрөнгө (барилга, тоног төхөөрөмж)
        </span>
      </p>
      <ol className="flex flex-col gap-3">
        {rows.slice(0, TOP_GOVERNORS).map((g) => (
          <GovernorBar key={g.no} g={g} max={max} />
        ))}
      </ol>
      <details>
        <summary className="cursor-pointer text-sm font-semibold text-brand-secondary">
          Бүх {rows.length} байгууллагыг харах ({rows.length - TOP_GOVERNORS}{" "}
          нэмэлт)
        </summary>
        <ol className="mt-3 flex flex-col gap-3">
          {rows.slice(TOP_GOVERNORS).map((g) => (
            <GovernorBar key={g.no} g={g} max={max} />
          ))}
        </ol>
      </details>

      <div className="flex flex-col gap-1 rounded-2xl bg-secondary p-4">
        <p className="label-mono text-tertiary">Хүн бүрт хуваавал</p>
        <p className="num-mono text-[2rem] leading-tight text-primary">
          {((education.total * 1e6) / POPULATION.count / 1e6).toFixed(1)} сая ₮
        </p>
        <p className="text-sm text-secondary">
          боловсролд нэг хүнд ногдох нь ({(POPULATION.count / 1e6).toFixed(2)}{" "}
          сая хүн, {POPULATION.source}, {POPULATION.year}).
        </p>
      </div>
      <p className="text-xs text-tertiary">
        Хуулийн 7-р зүйлд улсын төсвийн зарлагыг {mnt(L.expenditure)} гэжээ.{" "}
        {rows.length} мөрийн нийлбэр үүнээс {mnt(spendingGap())}-аар их; хууль
        энэ зөрүүг тайлбарлаагүй. Улсын төсөв нь дээрх 41.6 их наядын нэгдсэн
        төсвийн нэг хэсэг: нийгмийн даатгал, эрүүл мэндийн даатгалын сан, орон
        нутгийн төсөв тусдаа.
      </p>

      <h4 className="pt-2 text-sm font-semibold text-primary">
        Аймаг, хот бүр
      </h4>
      <p className="text-sm text-secondary">
        {biggest.name} улсын төсөвт{" "}
        <strong className="text-primary">{mnt(biggest.toCentre!)}</strong>{" "}
        төвлөрүүлнэ: {local.filter((r) => r.toCentre).length} аймаг, хотын
        нийлбэрийн {Math.round((biggest.toCentre! / L.toCentreTotal) * 100)}%.{" "}
        {local.filter((r) => r.support).length} аймаг улсаас санхүүгийн дэмжлэг
        авна.
      </p>
      <div className="overflow-x-auto">
        <table className="w-full text-sm tabular-nums">
          <thead>
            <tr className="label-mono text-tertiary">
              <th scope="col" className="py-1.5 pr-2 text-left font-normal">
                Аймаг, хот
              </th>
              <th scope="col" className="px-1 py-1.5 text-right font-normal">
                Улсаас авах
              </th>
              <th scope="col" className="px-1 py-1.5 text-right font-normal">
                Улсад өгөх
              </th>
              <th scope="col" className="py-1.5 pl-1 text-right font-normal">
                ОНХС
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line-soft">
            {local.map((r) => (
              <tr key={r.name}>
                <th
                  scope="row"
                  className="py-1.5 pr-2 text-left font-normal text-secondary"
                >
                  {r.name}
                </th>
                <td className="px-1 py-1.5 text-right text-primary">
                  {billions(r.support)}
                </td>
                <td className="px-1 py-1.5 text-right text-primary">
                  {billions(r.toCentre)}
                </td>
                <td className="py-1.5 pl-1 text-right text-primary">
                  {billions(r.localFund)}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t border-line font-semibold text-primary">
              <th scope="row" className="py-1.5 pr-2 text-left">
                Нийт
              </th>
              <td className="px-1 py-1.5 text-right">
                {billions(L.supportTotal)}
              </td>
              <td className="px-1 py-1.5 text-right">
                {billions(L.toCentreTotal)}
              </td>
              <td className="py-1.5 pl-1 text-right">
                {billions(L.localFundTotal)}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
      <p className="text-xs text-tertiary">
        Тэрбум ₮. Улсаас авах: санхүүгийн дэмжлэг (14-р зүйл). Улсад өгөх: улсын
        төсөвт төвлөрүүлэх орлого (15-р зүйл). ОНХС: Орон нутгийн хөгжлийн санд
        олгох шилжүүлэг (16-р зүйл).
      </p>

      <h4 className="pt-2 text-sm font-semibold text-primary">
        Өр, зээл, хадгаламж
      </h4>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
        <Fact label="Өрийн үндсэн төлбөр" value={mnt(L.principal)} />
        <Fact label="Шинэ зээллэг, дээд тал нь" value={mnt(L.newBorrowing)} />
        <Fact
          label="Гадаад төслийн зээл, дээд тал нь"
          value={mnt(L.projectLoans)}
        />
        <Fact
          label="Засгийн газрын баталгаа, дээд тал нь"
          value={mnt(L.guarantees)}
        />
        <Fact label="Тогтворжуулалтын санд хийх" value={mnt(L.stabilityFund)} />
        <Fact
          label="Хөрөнгө оруулалтын төсөл, арга хэмжээ"
          value={mnt(L.investment)}
        />
      </div>
      <p className="text-xs text-tertiary">
        Тогтворжуулалтын сангийн үлдэгдэл 2026.08.28-нд{" "}
        {mnt(L.stabilityFundBalance)}. Хөрөнгө оруулалтын төслүүдийн эцсийн
        жагсаалт (хуулийн 2-р хавсралт) d.parliament.mn-д хараахан тавигдаагүй.
      </p>
      <p className="text-xs text-tertiary">
        Эх сурвалж:{" "}
        <a
          href={LAW_SOURCE.url}
          target="_blank"
          rel="noreferrer"
          className="font-semibold text-brand-secondary hover:underline"
        >
          {LAW_SOURCE.label}
        </a>
      </p>
    </section>
  );
}
