import Link from "next/link";
import { requirePerm } from "@/lib/guards";
import { connectDB } from "@/lib/db";
import { Store } from "@/lib/models";
import { loadDailyRevenueRows } from "@/lib/daily-revenue-rows";
import { closingPopupData, missingClosingDays } from "@/lib/closing-missing";
import { localDate, localMonth } from "@/lib/time";
import { MonthPicker } from "@/components/MonthPicker";
import { Card } from "@/components/ui";
import { cn } from "@/lib/format";
import { diffTone } from "@/lib/revenue";
import DailyRevenueTable, { type DayRow } from "./DailyRevenueTable";

export const dynamic = "force-dynamic";
const vnd = (n: number) => Math.round(n).toLocaleString("vi-VN");

/**
 * Doanh thu theo ngày = số chốt ca TỐI (chốt ca là luỹ kế: Chiều gồm Sáng, Tối = cả ngày).
 * Chưa chốt Tối → tạm tính theo ca chốt gần nhất. Bấm dòng → chi tiết 3 ca.
 */
export default async function DailyRevenuePage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string; store?: string }>;
}) {
  const admin = await requirePerm("finance.revenue"); // Admin Tổng hoặc admin được cấp quyền XEM
  await connectDB();
  const sp = await searchParams;
  const month = /^\d{4}-\d{2}$/.test(sp.month ?? "")
    ? sp.month!
    : localMonth(new Date());
  const stores = await Store.find({ active: { $ne: false } })
    .sort({ createdAt: 1 })
    .lean();
  const shown = sp.store
    ? stores.filter((s) => String(s._id) === sp.store)
    : stores;
  const owner = admin.kind === "OWNER";
  // dòng bảng dùng chung với menu Doanh thu (lib/daily-revenue-rows) → 2 nơi luôn khớp số
  const [{ rows }, missing, popup] = await Promise.all([
    loadDailyRevenueRows({ month, stores, shown }),
    missingClosingDays(month, shown),
    closingPopupData(shown.map((s) => String(s._id)), `admin:${admin.accountId ?? "owner"}`),
  ]);

  // tổng hợp theo cơ sở
  const sumOf = (rs: DayRow[]) => ({
    thu: rs.reduce((s, r) => s + r.thu, 0),
    tk: rs.reduce((s, r) => s + r.tk, 0),
    tm: rs.reduce((s, r) => s + r.tm, 0),
    sg: rs.reduce((s, r) => s + r.sg, 0),
    ket: rs.reduce((s, r) => s + r.ket, 0),
    dtm: rs.reduce((s, r) => s + (r.dtm ?? 0), 0),
    diff: rs.reduce((s, r) => s + (r.diff ?? 0), 0),
    days: rs.length,
    open: rs.filter((r) => !r.final).length,
  });
  // doanh thu = số chốt ca gốc; phiếu nộp / rút ghi & xem ở Sổ quỹ
  const card = (name: string, rs: DayRow[]) => ({ name, ...sumOf(rs) });
  const cards = [
    ...shown.map((s) => card(s.name, rows.filter((r) => r.storeId === String(s._id)))),
    ...(shown.length > 1 ? [card("Cả chuỗi", rows)] : []),
  ];
  const today = localDate(new Date());

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <MonthPicker
          month={month}
          base="/admin/finance/revenue"
          params={{ store: sp.store }}
        />
        <div className="flex flex-wrap gap-1.5 text-sm">
          {[
            { id: "", name: "Tất cả" },
            ...stores.map((s) => ({
              id: String(s._id),
              name: s.name.replace(/^TBS\s*/i, ""),
            })),
          ].map((s) => (
            <Link
              key={s.id || "all"}
              href={`/admin/finance/revenue?month=${month}${s.id ? `&store=${s.id}` : ""}`}
              className={cn(
                "rounded-lg px-3 py-1.5",
                (sp.store ?? "") === s.id
                  ? "bg-secondary font-bold text-white"
                  : "bg-card text-ink/70 ring-1 ring-line hover:bg-primary-light",
              )}
            >
              {s.name}
            </Link>
          ))}
        </div>
      </div>

      <div
        className={cn(
          "grid gap-3",
          cards.length > 2 ? "sm:grid-cols-2 xl:grid-cols-4" : "sm:grid-cols-2",
        )}
      >
        {cards.map((c) => (
          <Card
            key={c.name}
            className={cn(
              "p-3",
              c.name === "Cả chuỗi" && "ring-2 ring-secondary/40",
            )}
          >
            <p className="text-sm font-bold text-accent">{c.name}</p>
            <p className="mt-1 text-xs text-ink/60">Tổng doanh thu thật</p>
            <p className="text-xl font-bold tabular-nums">{vnd(c.thu)}</p>
            <dl className="mt-2 grid grid-cols-[1fr_auto] gap-x-3 gap-y-0.5 text-sm">
              <dt className="text-ink/60">Tài khoản</dt>
              <dd className="text-right tabular-nums">{vnd(c.tk)}</dd>
              <dt className="text-ink/60">Tiền mặt</dt>
              <dd className="text-right tabular-nums">{vnd(c.tm)}</dd>
              <dt className="text-ink/60">Shopee / Grab</dt>
              <dd className="text-right tabular-nums">{vnd(c.sg)}</dd>
              <dt className="text-ink/60">Chi phí két</dt>
              <dd className="text-right tabular-nums text-ink/60">
                {vnd(c.ket)}
              </dd>
              <dt className="text-ink/60">DT máy</dt>
              <dd className="text-right tabular-nums">{vnd(c.dtm)}</dd>
              <dt className="text-ink/60">Âm / Dương</dt>
              <dd
                className={cn(
                  "text-right font-semibold tabular-nums",
                  diffTone(c.diff),
                )}
              >
                {c.diff > 0 ? "+" : ""}
                {vnd(c.diff)}
              </dd>
            </dl>
            <p className="mt-1 text-[11px] text-ink/50">
              {c.days} ngày có chốt ca
              {c.open ? ` · ${c.open} ngày chưa chốt Tối` : ""}
            </p>
          </Card>
        ))}
      </div>


      <Card>
        <p className="mb-3 text-xs text-ink/60">
          Chốt ca là số <b>luỹ kế</b>: ca Chiều đã gồm ca Sáng, ca Tối = cả
          ngày. Doanh thu thật = TK + TM + Shopee/Grab + Két; Âm/Dương = DT thật − DT máy: <b>âm = thiếu tiền</b> (ra đơn thừa chưa huỷ, thu thiếu, mất tiền, thối sai…), <b>dương = thừa tiền</b> (bán chưa ra đơn, cọc, khách trả nợ…). Doanh thu ngày = số chốt ca <b>Tối</b> (chưa chốt Tối → tạm
          tính theo ca chốt gần nhất). Bấm vào dòng để xem 3 ca.
        </p>
        <DailyRevenueTable
          rows={rows}
          today={today}
          canEdit={admin.kind === "OWNER"}
          missing={missing}
          popup={{ ...popup, today }}
        />
      </Card>
    </div>
  );
}
