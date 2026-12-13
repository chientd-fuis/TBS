import Link from "next/link";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/guards";
import { connectDB } from "@/lib/db";
import { ShiftClosing } from "@/lib/models";
import { loadPnl, loadStores } from "@/lib/finance-data";
import { emptyLine, type PnlLine } from "@/lib/finance";
import { addDays, localDate, localMonth, monthRange, nextMonth, prevMonth, viMonth, weekStartOf } from "@/lib/time";
import { cn } from "@/lib/format";
import BarChart, { type Point, type Series } from "./BarChart";

export const dynamic = "force-dynamic";

type Gran = "day" | "week" | "month" | "year";
const GRANS: { key: Gran; label: string }[] = [
  { key: "day", label: "Ngày" },
  { key: "week", label: "Tuần" },
  { key: "month", label: "Tháng" },
  { key: "year", label: "Năm" },
];
const WEEKS = 13;
const YEARS = 5;

// màu chuỗi cố định theo vai trò (bảng màu biểu đồ đã kiểm tra mù màu): xanh = chuỗi 1, cam = chuỗi 2; lãi âm = đỏ
const C1 = "#257de0";
const C2 = "#f47230";
const NEG = "#ec4647";

const vnd = (n: number) => Math.round(n).toLocaleString("vi-VN");
const signed = (n: number) => `${n < 0 ? "−" : ""}${vnd(Math.abs(n))}`;
const dm = (d: string) => `${d.slice(8)}/${d.slice(5, 7)}`;

/** Tổng quan tài chính: biểu đồ cột theo ngày / tuần / tháng / năm – toàn chuỗi hoặc 1 cơ sở. Chỉ Admin Tổng (như Lãi lỗ). */
export default async function FinanceOverviewPage({ searchParams }: { searchParams: Promise<{ store?: string; g?: string; month?: string; year?: string }> }) {
  const admin = await requireAdmin();
  if (admin.kind !== "OWNER") redirect("/admin/finance");
  const sp = await searchParams;
  const gran: Gran = GRANS.some((x) => x.key === sp.g) ? (sp.g as Gran) : "day";
  const today = localDate(new Date());
  const curMonth = localMonth(new Date());
  const curYear = today.slice(0, 4);
  const month = /^\d{4}-\d{2}$/.test(sp.month ?? "") && sp.month! <= curMonth ? sp.month! : curMonth;
  const year = /^\d{4}$/.test(sp.year ?? "") && sp.year! <= curYear ? sp.year! : curYear;

  // khoảng ngày + các cột
  await connectDB();
  let from: string;
  let to = today;
  if (gran === "day") {
    const r = monthRange(month);
    from = r.first;
    to = r.last < today ? r.last : today;
  } else if (gran === "week") {
    from = addDays(weekStartOf(today), -7 * (WEEKS - 1));
  } else if (gran === "month") {
    from = `${year}-01-01`;
    to = `${year}-12-31` < today ? `${year}-12-31` : today;
  } else {
    const first = await ShiftClosing.findOne({ "revenue.tm": { $ne: null } }).sort({ workDate: 1 }).select("workDate").lean();
    const y0 = Math.max(Number(first?.workDate?.slice(0, 4) ?? curYear), Number(curYear) - YEARS + 1);
    from = `${y0}-01-01`;
  }

  const stores = await loadStores({ from, to });
  const storeId = stores.some((s) => s._id === sp.store) ? sp.store! : "all";
  const { pnl, dates } = await loadPnl(from, to, stores);

  const keyOf = (d: string) => (gran === "day" ? d : gran === "week" ? weekStartOf(d) : gran === "month" ? d.slice(0, 7) : d.slice(0, 4));
  const buckets = new Map<string, PnlLine>();
  const add = (k: string, l: PnlLine) => {
    const b = buckets.get(k) ?? emptyLine();
    for (const f of Object.keys(b) as (keyof PnlLine)[]) b[f] += l[f] ?? 0;
    buckets.set(k, b);
  };
  // tạo sẵn đủ cột (kể cả kỳ chưa có số liệu)
  for (const d of dates) if (!buckets.has(keyOf(d))) buckets.set(keyOf(d), emptyLine());
  for (const d of dates) add(keyOf(d), storeId === "all" ? pnl.byDate[d] : (pnl.cells[`${d}|${storeId}`] ?? emptyLine()));
  if (gran === "month") for (let m = `${year}-01`; m <= `${year}-12`; m = nextMonth(m)) if (!buckets.has(m)) buckets.set(m, emptyLine()); // đủ 12 tháng

  const keys = [...buckets.keys()].sort();
  const labelOf = (k: string) => (gran === "day" ? k.slice(8) : gran === "week" ? dm(k) : gran === "month" ? `T${Number(k.slice(5))}` : k);
  const titleOf = (k: string) =>
    gran === "day" ? dm(k) + "/" + k.slice(0, 4) : gran === "week" ? `Tuần ${dm(k)} – ${dm(addDays(k, 6))}` : gran === "month" ? viMonth(k) : `Năm ${k}`;
  const chain = storeId === "all";
  const otherCost = (l: PnlLine) => l.direct + l.fixed + l.shared; // bill / CK + thuê nhà (+ chi phí chung khi xem cả chuỗi)
  const pts = (fn: (l: PnlLine) => number[]): Point[] => keys.map((k) => ({ label: labelOf(k), title: titleOf(k), values: fn(buckets.get(k)!) }));
  const one: Series[] = [{ label: "Số tiền", color: C1 }];

  const total = keys.reduce((t, k) => {
    const b = buckets.get(k)!;
    for (const f of Object.keys(t) as (keyof PnlLine)[]) t[f] += b[f];
    return t;
  }, emptyLine());
  const marginPct = total.revenue ? Math.round((total.profit / total.revenue) * 1000) / 10 : null;

  // liên kết bộ lọc
  const href = (p: { store?: string; g?: Gran; month?: string; year?: string }) => {
    const q = new URLSearchParams();
    const s = p.store ?? storeId;
    const g = p.g ?? gran;
    if (s !== "all") q.set("store", s);
    if (g !== "day") q.set("g", g);
    if (g === "day" && (p.month ?? month) !== curMonth) q.set("month", p.month ?? month);
    if (g === "month" && (p.year ?? year) !== curYear) q.set("year", p.year ?? year);
    const qs = q.toString();
    return `/admin/finance/overview${qs ? `?${qs}` : ""}`;
  };
  const pill = (on: boolean) => cn("rounded-lg px-3 py-1.5 text-sm whitespace-nowrap", on ? "bg-secondary font-bold text-white" : "text-ink/70 hover:bg-primary-light");
  const rangeText =
    gran === "day" ? viMonth(month) : gran === "week" ? `${WEEKS} tuần gần nhất (${dm(from)} – ${dm(to)})` : gran === "month" ? `Năm ${year}` : `${from.slice(0, 4)} – ${curYear}`;
  const prevNext =
    gran === "day"
      ? { prev: href({ month: prevMonth(month) }), next: month < curMonth ? href({ month: nextMonth(month) }) : null }
      : gran === "month"
        ? { prev: href({ year: String(Number(year) - 1) }), next: year < curYear ? href({ year: String(Number(year) + 1) }) : null }
        : null;

  return (
    <div className="space-y-4">
      {/* bộ lọc: cơ sở · kiểu xem · kỳ */}
      <div className="flex flex-wrap items-center gap-2">
        <nav className="flex gap-1 overflow-x-auto rounded-xl bg-card p-1 ring-1 ring-line" aria-label="Cơ sở">
          <Link href={href({ store: "all" })} className={pill(chain)}>Toàn chuỗi</Link>
          {stores.map((s) => (
            <Link key={s._id} href={href({ store: s._id })} className={pill(storeId === s._id)}>{s.short}</Link>
          ))}
        </nav>
        <nav className="flex gap-1 rounded-xl bg-card p-1 ring-1 ring-line" aria-label="Xem theo">
          {GRANS.map((x) => (
            <Link key={x.key} href={href({ g: x.key })} className={pill(gran === x.key)}>{x.label}</Link>
          ))}
        </nav>
        <div className="flex items-center gap-1 text-sm">
          {prevNext && <Link href={prevNext.prev} className="rounded-lg px-2 py-1.5 ring-1 ring-line hover:bg-primary-light" aria-label="Kỳ trước">‹</Link>}
          <span className="px-1 font-semibold">{rangeText}</span>
          {prevNext?.next && <Link href={prevNext.next} className="rounded-lg px-2 py-1.5 ring-1 ring-line hover:bg-primary-light" aria-label="Kỳ sau">›</Link>}
        </div>
      </div>

      {/* số tổng của khoảng đang xem */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          { label: "Doanh thu", value: vnd(total.revenue), cls: "" },
          { label: "Tổng chi phí", value: vnd(total.cost), cls: "" },
          { label: chain ? "Lãi" : "Lãi gộp cơ sở", value: signed(total.profit), cls: total.profit < 0 ? "text-danger" : "text-good" },
          { label: "Biên lãi", value: marginPct == null ? "–" : `${marginPct.toLocaleString("vi-VN")}%`, cls: (marginPct ?? 0) < 0 ? "text-danger" : "" },
        ].map((t) => (
          <div key={t.label} className="rounded-2xl bg-card p-4 ring-1 ring-line">
            <div className="text-xs text-ink/60">{t.label}</div>
            <div className={cn("mt-1 text-xl font-extrabold tabular-nums", t.cls)}>{t.value}</div>
          </div>
        ))}
      </div>
      {!chain && (
        <p className="text-xs text-ink/60">
          Xem 1 cơ sở: chỉ tính chi phí riêng của cơ sở (chi trong ca, lương, thuê nhà, phí sàn, bill gắn cơ sở) – chưa trừ chi phí chung của chuỗi.
        </p>
      )}

      <div className="grid gap-4 xl:grid-cols-2">
        <BarChart title="Doanh thu" hint="TM + TK + Grab + Shopee + chi phí két" series={one} data={pts((l) => [l.revenue])} />
        <BarChart title="Lãi" hint={chain ? "Doanh thu − toàn bộ chi phí" : "Lãi gộp cơ sở (chưa trừ chi phí chung)"} series={[{ label: "Lãi", color: C1, negColor: NEG }]} data={pts((l) => [l.profit])} />
        <BarChart title="Tổng chi phí" hint="Chi trong ca + lương + thuê nhà + bill / chuyển khoản + phí sàn" series={one} data={pts((l) => [l.cost])} />
        <BarChart title="Chi phí bill / chuyển khoản" hint={chain ? "Bill, chuyển khoản, thuê nhà, chi phí chung" : "Bill gắn cơ sở + thuê nhà"} series={one} data={pts((l) => [otherCost(l)])} />
        <BarChart title="Lương" hint="Lương ước tính theo giờ công, thưởng / phạt, phụ cấp" series={one} data={pts((l) => [l.labor])} />
        <BarChart title="Chi phí két" hint="Chi trong ca lấy từ két" series={one} data={pts((l) => [l.cashbox])} />
        <BarChart
          title="Tài khoản · Tiền mặt"
          series={[
            { label: "Tài khoản", color: C1 },
            { label: "Tiền mặt", color: C2 },
          ]}
          data={pts((l) => [l.tk, l.tm])}
        />
        <BarChart
          title="Grab · Shopee"
          series={[
            { label: "Grab", color: C1 },
            { label: "Shopee", color: C2 },
          ]}
          data={pts((l) => [l.grab, l.shopee])}
        />
      </div>
    </div>
  );
}
