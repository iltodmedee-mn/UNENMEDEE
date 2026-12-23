import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { Badge, BadgeWithDot } from "@/components/base/badges/badges";
import { PageHeader } from "@/components/iltod/page-header";
import { TimeAgo } from "@/components/iltod/time-ago";
import { CATEGORY_LABEL } from "@/lib/format";
import { getSources, type SourceHealth } from "@/lib/queries";
import type { SourceCategory } from "@/lib/types";

export const metadata: Metadata = {
  title: "Эх сурвалжууд — хянаж буй төрийн сайтууд",
  alternates: { canonical: "/sources" },
  description: "ИЛ ТОД-ийн автоматаар хянаж буй бүх төрийн вэбсайт, тэдгээрийн төлөв.",
};

const ORDER: SourceCategory[] = ["portal", "ministry", "agency", "local"];

function Status({ s }: { s: SourceHealth }) {
  if (!s.isActive) return <Badge type="pill-color" color="gray" size="sm">Идэвхгүй</Badge>;
  if (!s.lastScrapedAt) return <BadgeWithDot type="pill-color" color="gray" size="sm">Хүлээгдэж буй</BadgeWithDot>;
  if (s.consecutiveFailures > 0)
    return (
      <BadgeWithDot type="pill-color" color="warning" size="sm">
        Хандаж чадсангүй ×{s.consecutiveFailures}
      </BadgeWithDot>
    );
  // A source the rotation has not reached for a week is not "fine": the scraper may have stopped.
  if (s.staleDays !== null && s.staleDays > 7)
    return (
      <BadgeWithDot type="pill-color" color="gray" size="sm">
        Удаан шалгаагүй ({s.staleDays} өдөр)
      </BadgeWithDot>
    );
  return <BadgeWithDot type="pill-color" color="success" size="sm">Хэвийн</BadgeWithDot>;
}

async function SourceTable() {
  const rows = await getSources();
  const active = rows.filter((r) => r.isActive);
  const healthyCount = active.filter((r) => r.lastScrapedAt && r.consecutiveFailures === 0 && (r.staleDays === null || r.staleDays <= 7) && r.spamBlockedCount === 0).length;
  const failingCount = active.filter((r) => r.consecutiveFailures > 0).length;
  const tlsBrokenCount = active.filter((r) => r.tlsBroken).length;
  const spamSitesCount = rows.filter((r) => r.spamBlockedCount > 0).length;
  const spamTotal = rows.reduce((sum, r) => sum + r.spamBlockedCount, 0);

  return (
    <div className="flex flex-col gap-10">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="min-w-0 rounded-2xl bg-primary p-4 ring-1 ring-line ring-inset">
          <p className="label-mono truncate text-tertiary">Хэвийн</p>
          <p className="num-mono mt-1 text-2xl font-semibold text-primary tabular-nums">{healthyCount}</p>
          <p className="mt-0.5 truncate text-xs text-tertiary">{active.length} идэвхтэй сайтаас</p>
        </div>
        <div className="min-w-0 rounded-2xl bg-primary p-4 ring-1 ring-line ring-inset">
          <p className="label-mono truncate text-tertiary">Хандаж чадсангүй</p>
          <p className="num-mono mt-1 text-2xl font-semibold text-primary tabular-nums">{failingCount}</p>
          <p className="mt-0.5 truncate text-xs text-tertiary">дараалсан алдаатай</p>
        </div>
        <div className="min-w-0 rounded-2xl bg-primary p-4 ring-1 ring-line ring-inset">
          <p className="label-mono truncate text-tertiary">SSL/TLS алдаатай</p>
          <p className="num-mono mt-1 text-2xl font-semibold text-primary tabular-nums">{tlsBrokenCount}</p>
          <p className="mt-0.5 truncate text-xs text-tertiary">гэрчилгээ буруу/дууссан</p>
        </div>
        <div className="min-w-0 rounded-2xl bg-primary p-4 ring-1 ring-line ring-inset">
          <p className="label-mono truncate text-tertiary">Спам илэрсэн</p>
          <p className="num-mono mt-1 text-2xl font-semibold text-primary tabular-nums">{spamSitesCount}</p>
          <p className="mt-0.5 truncate text-xs text-tertiary">{spamTotal > 0 ? `нийт ${spamTotal} хуудас хаасан` : "спам илрээгүй"}</p>
        </div>
      </div>

      {ORDER.map((cat) => {
        const group = rows.filter((r) => r.category === cat);
        if (!group.length) return null;
        return (
          <section key={cat} className="flex flex-col gap-3">
            <h2 className="text-lg font-semibold text-primary">
              {CATEGORY_LABEL[cat]} <span className="text-tertiary">({group.length})</span>
            </h2>
            <div className="overflow-x-auto rounded-2xl bg-primary ring-1 ring-line ring-inset">
              <table className="w-full min-w-[640px] text-left text-sm">
                <thead className="border-b border-line bg-secondary text-xs font-semibold text-tertiary">
                  <tr>
                    <th className="px-4 py-3">Байгууллага</th>
                    <th className="px-4 py-3">Домэйн</th>
                    <th className="px-4 py-3 text-right">Мэдээ</th>
                    <th className="px-4 py-3">Сүүлд шалгасан</th>
                    <th className="px-4 py-3">Төлөв</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line-soft">
                  {group.map((s) => (
                    <tr key={s.id} className="hover:bg-primary_hover">
                      <td className="px-4 py-3 font-medium text-primary">
                        {s.visibleCount > 0 ? (
                          <Link href={`/source/${s.domain}`} prefetch={false} className="hover:text-brand-secondary hover:underline">
                            {s.name}
                          </Link>
                        ) : (
                          s.name
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <a href={`https://${s.domain}`} target="_blank" rel="noreferrer" className="text-brand-secondary hover:underline">
                          {s.domain}
                        </a>
                      </td>
                      <td className="px-4 py-3 text-right text-secondary tabular-nums">{s.articleCount}</td>
                      <td className="px-4 py-3 text-tertiary">{s.lastScrapedAt ? <TimeAgo date={s.lastScrapedAt} /> : "—"}</td>
                      <td className="px-4 py-3" title={s.lastError ?? undefined}>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Status s={s} />
                          {s.tlsBroken && (
                            <Badge type="pill-color" color="orange" size="sm">
                              SSL алдаа
                            </Badge>
                          )}
                          {s.spamBlockedCount > 0 && (
                            <Badge type="pill-color" color="error" size="sm">
                              Спам ×{s.spamBlockedCount}
                            </Badge>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        );
      })}
    </div>
  );
}

export default function SourcesPage() {
  return (
    <>
      <PageHeader
        eyebrow="🏛️ Хяналт"
        title="Хянаж буй эх сурвалжууд"
        description="Яам, агентлаг, аймаг, хурлын вэбсайтуудыг robots.txt-г хүндэтгэн, нэг домэйнд 8 секундээс доошгүй завсартайгаар уншдаг. SSL/TLS гэрчилгээний алдаа болон хакердуулж орсон спам хуудсыг илрүүлж тэмдэглэдэг."
      />
      <Suspense fallback={<div className="h-96 animate-pulse rounded-2xl bg-primary ring-1 ring-line ring-inset" />}>
        <SourceTable />
      </Suspense>
    </>
  );
}
