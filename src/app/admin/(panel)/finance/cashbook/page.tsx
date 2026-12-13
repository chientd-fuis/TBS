import { requirePerm } from "@/lib/guards";
import { connectDB } from "@/lib/db";
import Link from "next/link";
import type { ReactNode } from "react";
import { AdminActivity, CashCount, CashTransfer, Expense, Payroll, PayrollItem, ShiftClosing, Store, User } from "@/lib/models";
import { recordView } from "@/lib/activity-server";
import { ADVANCE_CATEGORIES, CATEGORY_LABEL, isCountedExpense } from "@/lib/finance";
import { adminActor } from "@/lib/admin-session";
import { viDateTime } from "@/lib/time";
import { dayRevenueFromClosings } from "@/lib/revenue";
import {
  CASH_KINDS,
  cashKindOf,
  appPayout,
  monthRange,
  payrollEntries,
  periodOf,
  periodRange,
  rangeCashbook,
  splitByRange,
  type CashSide,
} from "@/lib/cashbook";
import { addDays, localDate, localMonth, nextMonth, prevMonth, viMonth } from "@/lib/time";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Badge, Card, Field, Input, Select } from "@/components/ui";
import { ActionForm } from "@/components/ActionForm";
import {
  deleteAdvance,
  deleteCashTransfer,
  saveAdvance,
  saveCashTransfer,
  settleAdvance,
  toggleTransferCounted,
} from "@/app/admin/actions/finance";
import { cn } from "@/lib/format";
import { can } from "@/lib/permissions";

export const dynamic = "force-dynamic";
const vnd = (n: number) => Math.round(n).toLocaleString("vi-VN");

/**
 * Sổ quỹ cả chuỗi theo KỲ (mặc định: ngày 11 tháng này → hết ngày 10 tháng sau) hoặc theo tháng (?view=month):
 * số dư cuối kỳ trước chuyển sang (tồn đọng) + phát sinh trong kỳ.
 * Số tồn luôn tính lại từ toàn bộ phiếu → sửa / xoá phiếu kỳ trước thì kỳ sau tự đổi theo.
 * Admin Tổng ghi / sửa / xoá phiếu mọi kỳ; admin được cấp quyền "Xem sổ quỹ" chỉ xem kỳ / tháng hiện tại.
 */
export default async function CashbookPage({ searchParams }: { searchParams: Promise<{ month?: string; p?: string; view?: string }> }) {
  const admin = await requirePerm("finance.cashbook");
  const owner = admin.kind === "OWNER";
  const sp = await searchParams;
  const byMonth = sp.view === "month";
  const todayYmd = localDate(new Date());
  // khoá đang xem: kỳ → tháng bắt đầu kỳ ("2026-11" = 11/11 – 10/12) · tháng → "2026-11"
  const curKey = byMonth ? localMonth(new Date()) : periodOf(todayYmd);
  const pickMonth = owner; // chỉ Admin Tổng chọn / xem kỳ / tháng cũ
  const want = byMonth ? sp.month : sp.p;
  const key = pickMonth && /^\d{4}-\d{2}$/.test(want ?? "") && want! < curKey ? want! : curKey;
  const range = byMonth ? monthRange(key) : periodRange(key);
  const isNow = key === curKey;
  const dm = (ymd: string) => `${ymd.slice(8)}/${ymd.slice(5, 7)}`;
  // nhãn kỳ: "11/11 – 10/12/2026" · tháng: "tháng 11/2026"
  const rangeLabel = byMonth ? `tháng ${viMonth(key)}` : `kỳ ${dm(range.start)} – ${dm(range.end)}/${range.end.slice(0, 4)}`;
  const short = byMonth ? "tháng" : "kỳ";
  // số tồn = số dư hết ngày trước ngày bắt đầu
  const prevEnd = dm(addDays(range.start, -1));
  const qs = (k: string, extra: Record<string, string> = {}) => {
    const u = new URLSearchParams(byMonth ? { view: "month", month: k, ...extra } : { p: k, ...extra });
    return `/admin/finance/cashbook?${u.toString()}`;
  };
  // số tiền thực tế đã lấy (Đếm tiền): Admin Tổng + admin được cấp quyền
  // chi tiết (đã lấy / chưa lấy) kèm luôn số thực tế; trang Đếm tiền chỉ Admin Tổng
  const seeCountDetail = can(admin, "finance.cashcount.detail");
  const seeCount = seeCountDetail || can(admin, "finance.cashcount");
  await connectDB();
  // admin vào xem → lịch sử hoạt động (Admin Tổng biết ai đã xem; gộp các lần tải lại trong 30 phút)
  if (!owner) await recordView(adminActor(admin), "cash.view", byMonth ? { month: key } : { from: range.start, to: range.end });
  // Admin Tổng: ai đã xem sổ quỹ 7 ngày gần đây
  const viewers = owner
    ? await AdminActivity.find({ action: "cash.view" }).sort({ createdAt: -1 }).limit(30).select("adminName summary createdAt").lean()
    : [];
  const [stores, closings, bills, all, payrolls, payItems, counts, advanceDocs] = await Promise.all([
    Store.find().select("name grabFeePct shopeeFeePct").lean(),
    ShiftClosing.find({ "revenue.tm": { $ne: null }, "imported.noCashbook": { $ne: true } })
      .select("storeId workDate shiftName createdAt revenue")
      .lean(),
    // bill Admin Tổng trả / chuyển khoản (bill lấy tiền két đã nằm trong tiền mặt chốt ca → không trừ lại).
    // Theo ô "Tính vào chi phí" của bill (trống = theo mục: Lương mặc định không tính – đã có bảng lương, tránh trừ 2 lần)
    // phiếu chi (ADVANCE) không trừ theo ngày chi – chỉ trừ khi tất toán (xem advances bên dưới)
    Expense.find({ paidFrom: { $nin: ["CASHBOX", "ADVANCE"] } })
      .select("amount date category paidFrom countInCost")
      .lean()
      .then((xs) => xs.filter(isCountedExpense)),
    CashTransfer.find().sort({ date: -1, createdAt: -1 }).lean(),
    Payroll.find({ $or: [{ status: "PAID" }, { paidAt: { $ne: null } }] }).select("storeId month status paidAt").lean(),
    PayrollItem.find({ paidAt: { $ne: null } }).select("payrollId userId userName netPay paidAt").lean(),
    CashCount.find().select("storeId date").lean(),
    Expense.find({ paidFrom: "ADVANCE" }).select("amount date category items settle createdBy").sort({ date: -1, createdAt: -1 }).lean(),
  ]);
  // phiếu chi đã tất toán → trừ TM / TK vào ngày tất toán
  const advances = advanceDocs
    .filter((e) => (e.settle?.account === "TM" || e.settle?.account === "TK") && e.settle?.date)
    .map((e) => ({ date: e.settle!.date!, amount: e.amount, account: e.settle!.account! }));
  const unsettled = advanceDocs.filter((e) => !e.settle?.account);
  const unsettledSum = unsettled.reduce((s, e) => s + e.amount, 0);
  // lương đã trả → phiếu "Thanh toán lương tháng xx" (tự sinh, trừ tài khoản)
  const payUsers = new Map(
    (await User.find({ _id: { $in: payItems.map((i) => i.userId) } }).select("name status").lean()).map((u) => [String(u._id), u]),
  );
  const storeShort = new Map(stores.map((s) => [String(s._id), s.name.replace(/^TBS\s*/i, "")]));
  const pays = payrollEntries(
    payrolls.map((p) => ({ id: String(p._id), month: p.month, store: storeShort.get(String(p.storeId)) ?? "", status: p.status, paidAt: p.paidAt })),
    payItems.map((i) => {
      const u = payUsers.get(String(i.userId));
      return { payrollId: String(i.payrollId), netPay: i.netPay ?? 0, paidAt: i.paidAt, name: i.userName || u?.name || "", quit: u?.status === "INACTIVE" };
    }),
    (d) => localDate(d),
  );
  // Doanh thu / chốt ca KHÔNG bao giờ đổi theo phiếu. Mọi phiếu chỉ cộng / trừ vào tổng sổ quỹ:
  //  - Nộp TM → TK / Rút TK → TM: phiếu công khai – admin xem được sổ quỹ đều thấy lịch sử.
  //  - Rút lãi / Bổ sung vốn: chỉ Admin Tổng thấy lịch sử.
  const moves = all.filter((t) => t.kind === "TAKE" || t.kind === "ADD");
  const slips = all.filter((t) => t.kind === "DEPOSIT" || t.kind === "WITHDRAW");
  const feeOf = new Map(stores.map((s) => [String(s._id), s]));
  // luôn tính cả doanh thu hôm nay (ca đã chốt)
  const revClosings = closings;
  const fund = rangeCashbook({
    range,
    // Grab / Shopee: hãng trừ phí sàn rồi chuyển về tài khoản
    revenue: dayRevenueFromClosings(revClosings).map((r) => ({ ...r, app: appPayout(r.grab, r.shopee, { grab: feeOf.get(r.storeId)?.grabFeePct, shopee: feeOf.get(r.storeId)?.shopeeFeePct }) })),
    bills,
    moves: [...moves, ...slips],
    payroll: pays,
    advances,
  });
  // Đếm tiền: tiền mặt các ngày đã đi lấy & đếm (số chốt ca gốc của ngày đó)
  const counted = new Set(counts.map((c) => `${c.storeId}|${c.date}`));
  const dayRows = splitByRange(dayRevenueFromClosings(revClosings), range);
  const isTaken = (r: { storeId: string; date: string }) => counted.has(`${r.storeId}|${r.date}`);
  const sumTm = (xs: { tm: number }[]) => xs.reduce((s, r) => s + r.tm, 0);
  // danh sách phiếu nộp / rút: hiện tất cả (mới nhất trước), không lọc theo kỳ / tháng – số dư vẫn tính theo kỳ đang xem
  const monthSlips = slips;
  // Tiền mặt luỹ kế đến hết kỳ đang xem (số dư sổ quỹ cũng luỹ kế):
  //  - đã đếm: các ngày đã tích ở Đếm tiền (số chốt ca, đã sửa theo số đếm nếu có)
  //  - các mục sổ quỹ ở ô Tiền mặt (rút, bổ sung vốn, nộp / rút TM ↔ TK, phiếu chi tất toán TM) = số dư − toàn bộ doanh thu TM
  //  Tiền mặt thực tế = đã đếm ± các mục · Chưa lấy = sổ quỹ − thực tế = đúng tổng tiền các ngày chưa đếm ở các cơ sở
  //  Hiển thị theo kỳ (không để số luỹ kế phình to): thực tế tồn cuối kỳ trước + đã đếm trong kỳ ± các mục trong kỳ.
  const allDays = [...dayRows.before, ...dayRows.within];
  const notTakenDays = allDays.filter((r) => !isTaken(r));
  const notTakenTm = sumTm(notTakenDays);
  const openReal = sumTm(dayRows.before.filter(isTaken)) + (fund.opening.tm - sumTm(dayRows.before));
  const countedTm = sumTm(dayRows.within.filter(isTaken));
  const tmMovesNet = fund.tm.balance - fund.opening.tm - sumTm(dayRows.within);
  const realTm = openReal + countedTm + tmMovesNet;
  const pendingTm = fund.tm.balance - realTm; // = notTakenTm
  const nameOf = new Map(
    stores.map((s) => [String(s._id), s.name.replace(/^TBS\s*/i, "")]),
  );
  const today = localDate(new Date());
  // Lịch sử ghi phiếu + chi tiết 2 ô: Admin Tổng cấp quyền xem toàn bộ / 7 ngày gần nhất; không có → chỉ thấy 2 số dư
  const histAll = can(admin, "finance.cashbook.history");
  const hist7 = !histAll && can(admin, "finance.cashbook.history7");
  const showHist = histAll || hist7;
  const since = hist7 ? addDays(today, -6) : "";
  const histPays = splitByRange(pays, range).within.filter((p) => p.date >= since);
  // rút lãi / bổ sung vốn: chỉ Admin Tổng thấy
  const histMoves = owner ? splitByRange(moves, range).within : [];
  // ngày mặc định khi ghi phiếu: hôm nay; xem kỳ / tháng cũ → ngày cuối kỳ đó
  const defDate = isNow ? today : byMonth ? addDays(`${nextMonth(key)}-01`, -1) : range.end;
  // link Đếm tiền (theo tháng): kỳ → tháng của ngày cuối đang tính (hôm nay / cuối kỳ cũ)
  const countMonth = byMonth ? key : (isNow ? today : range.end).slice(0, 7);
  const prevKey = prevMonth(key);
  const nextKey = nextMonth(key);
  const tabCls = (on: boolean) => cn("rounded-lg px-2.5 py-1 text-sm font-semibold", on ? "bg-secondary text-white" : "text-ink/70 hover:bg-primary-light");

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {/* mặc định theo kỳ 11 → 10; tuỳ chọn xem theo tháng dương lịch */}
        <div className="inline-flex items-center gap-1 rounded-xl bg-card p-1 ring-1 ring-line">
          <Link href="/admin/finance/cashbook" className={tabCls(!byMonth)} title="Từ ngày 11 tháng này đến hết ngày 10 tháng sau">
            Theo kỳ (11 → 10)
          </Link>
          <Link href="/admin/finance/cashbook?view=month" className={tabCls(byMonth)}>
            Theo tháng
          </Link>
        </div>
        {pickMonth ? (
          <div className="inline-flex items-center gap-1 rounded-xl bg-card p-1 ring-1 ring-line">
            <Link href={qs(prevKey)} className="rounded-lg p-1.5 hover:bg-primary-light" aria-label={`${short} trước`}>
              <ChevronLeft size={18} />
            </Link>
            <span className="min-w-36 text-center text-sm font-semibold first-letter:uppercase">{rangeLabel}</span>
            {isNow ? (
              <span className="p-1.5 opacity-30" aria-hidden>
                <ChevronRight size={18} />
              </span>
            ) : (
              <Link href={qs(nextKey)} className="rounded-lg p-1.5 hover:bg-primary-light" aria-label={`${short} sau`}>
                <ChevronRight size={18} />
              </Link>
            )}
          </div>
        ) : (
          <span className="text-sm font-semibold first-letter:uppercase">{rangeLabel}</span>
        )}
        {pickMonth && !isNow && (
          <Link href={byMonth ? "/admin/finance/cashbook?view=month" : "/admin/finance/cashbook"} className="text-xs font-semibold text-accent underline">
            Về {short} này
          </Link>
        )}
      </div>
      <Card title={`💰 Sổ quỹ cả chuỗi – ${isNow ? "tiền đang có đến hôm nay" : `số dư cuối ${rangeLabel}`}`}>
        <div className="grid gap-3 sm:grid-cols-2">
          <FundBox
            title="🏦 Tài khoản"
            side={fund.tk}
            rows={!showHist ? [] : [
              // admin khác: không thấy dòng nộp / rút – phiếu trong kỳ cộng / trừ thẳng vào số tồn
              [`Tồn đọng đến ${prevEnd}`, owner ? fund.opening.tk : fund.opening.tk + fund.tk.transferIn - fund.tk.transferOut, 1],
              ["Doanh thu tài khoản", fund.tk.revenue, 1],
              ["Grab / Shopee (đã trừ phí sàn)", fund.tk.app, 1],
              ["Bill chuyển khoản", fund.tk.bills, -1],
              ["Thanh toán lương", fund.tk.payroll, -1],
              ["Phiếu chi (tất toán)", fund.tk.advance, -1],
              ...(owner
                ? ([["Nộp TM → TK", fund.tk.transferIn, 1], ["Rút TK → TM", fund.tk.transferOut, -1], ["Rút lãi", fund.tk.take, -1], ["Bổ sung vốn", fund.tk.add, 1]] as [string, number, 1 | -1][])
                : []),
            ]}
          />
          <FundBox
            title="💵 Tiền mặt"
            side={fund.tm}
            sub={owner ? realTm : undefined}
            rows={!showHist ? [] : [
              [`Tiền mặt tồn đến ${prevEnd}`, owner ? fund.opening.tm : fund.opening.tm - fund.tm.transferOut + fund.tm.transferIn, 1],
              ["Doanh thu tiền mặt", fund.tm.revenue, 1],
              ["Phiếu chi (tất toán)", fund.tm.advance, -1],
              ...(owner
                ? ([["Nộp TM → TK", fund.tm.transferOut, -1], ["Rút TK → TM", fund.tm.transferIn, 1], ["Đã rút", fund.tm.take, -1], ["Bổ sung vốn", fund.tm.add, 1]] as [string, number, 1 | -1][])
                : []),
            ]}
            extra={
              // chi tiết tiền mặt thực tế / chưa lấy: chỉ Admin Tổng
              owner && <div className="mt-2 border-t border-dashed border-line-strong pt-2 text-xs">
                <div className="flex items-center justify-between gap-2 text-ink/60">
                  <span title="Tiền mặt thực tế cuối kỳ trước (chuyển sang kỳ này)">Thực tế tồn đến {prevEnd}</span>
                  <span className="tabular-nums">{vnd(openReal)}</span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-ink/70" title="Tiền mặt các ngày trong kỳ đã qua cơ sở lấy về và đếm (tích ở Đếm tiền)">✓ Tiền đã đếm trong {short} ({dm(range.start)} – {dm(range.end)})</span>
                  <b className="tabular-nums text-good">{vnd(countedTm)}</b>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-ink/70" title="Các mục trong kỳ ở ô Tiền mặt: đã rút, bổ sung vốn, nộp / rút TM ↔ TK, phiếu chi tất toán bằng tiền mặt">± Các mục sổ quỹ trong {short} (rút, vốn, nộp / rút, phiếu chi)</span>
                  <b className={cn("tabular-nums", tmMovesNet < 0 ? "text-danger" : "text-good")}>
                    {tmMovesNet < 0 ? "−" : "+"}
                    {vnd(Math.abs(tmMovesNet))}
                  </b>
                </div>
                <div className="flex items-center justify-between gap-2 border-t border-line pt-1">
                  <span className="font-semibold">= Tiền mặt thực tế</span>
                  <b className="tabular-nums">{vnd(realTm)}</b>
                </div>
                <div className="mt-1 flex items-center justify-between gap-2 border-t border-dashed border-line-strong pt-1">
                  <span className="text-ink/70" title="Sổ quỹ − tiền mặt thực tế = tổng tiền mặt các ngày chưa đếm còn ở các cơ sở">
                    Chưa lấy = sổ quỹ − thực tế ({notTakenDays.length} ngày chưa đếm)
                  </span>
                  <b className="tabular-nums text-warn">{vnd(pendingTm)}</b>
                </div>
                {pendingTm !== notTakenTm && (
                  <p className="text-danger">⚠ Lệch với tổng tiền chưa đếm ở các cơ sở ({vnd(notTakenTm)})</p>
                )}
                {owner && (
                <Link href={`/admin/finance/cashbook/count?month=${countMonth}`} className="mt-1.5 inline-flex items-center gap-1 rounded-lg bg-card px-2.5 py-1 font-semibold text-accent ring-1 ring-line-strong hover:bg-primary-light">
                  🧮 Đếm tiền →
                </Link>
                )}
              </div>
            }
          />
        </div>
        <p className="mt-2 text-[11px] text-ink/50">
          {byMonth ? "Theo tháng dương lịch." : "Kỳ tính từ ngày 11 tháng này đến hết ngày 10 tháng sau."} Số dư cuối {short} trước tự chuyển sang {short} sau (tồn đọng); sửa phiếu
          {" "}{short} trước thì số tồn {short} sau đổi theo. Tất cả cơ sở. Tiền mặt chốt
          ca đã trừ chi phí két; bill trả bằng tiền két không trừ lại.
          {owner &&
            " Tiền có sẵn lúc bắt đầu dùng app → ghi 1 phiếu “Bổ sung vốn”. "}
        </p>
      </Card>

      {/* Phiếu nộp TM → TK / rút TK → TM: chỉ Admin Tổng xem / ghi / xoá. Không đổi doanh thu / chốt ca. */}
      {owner && (
      <Card title={`🔁 Phiếu nộp / rút TM ↔ TK · tất cả (${monthSlips.length})`}>
        <p className="mb-2 text-xs text-ink/60">
          Chỉ cộng / trừ vào tổng Tài khoản và Tiền mặt của sổ quỹ ở trên – doanh thu, chốt ca không đổi.
        </p>
        {owner && (
          <ActionForm action={saveCashTransfer} submitLabel="Ghi phiếu" successText="Đã ghi" className="mb-3 space-y-2">
            <div className="grid grid-cols-2 gap-2 lg:grid-cols-[15rem_10rem_9rem_1fr] lg:items-end">
              <Field label="Loại">
                <Select name="kind" defaultValue="DEPOSIT">
                  {CASH_KINDS.filter((k) => k.kind === "DEPOSIT" || k.kind === "WITHDRAW").map((k) => (
                    <option key={k.value} value={k.value}>
                      {k.label}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Ngày">
                <Input type="date" name="date" defaultValue={defDate} max={today} required />
              </Field>
              <Field label="Số tiền">
                <Input name="amount" inputMode="numeric" required placeholder="5tr / 5000000" className="text-right" />
              </Field>
              <div className="col-span-2 lg:col-span-1">
                <Field label="Ghi chú">
                  <Input name="note" placeholder="Tuỳ chọn" />
                </Field>
              </div>
            </div>
          </ActionForm>
        )}
        {!monthSlips.length ? (
          <p className="text-sm text-ink/50">Chưa có phiếu nộp / rút nào.</p>
        ) : (
          <ul className="divide-y divide-line text-sm">
            {monthSlips.map((t) => (
              <li key={String(t._id)} className="flex flex-wrap items-center gap-2 py-1.5">
                <span className="w-20 tabular-nums">
                  {t.date.slice(8)}/{t.date.slice(5, 7)}/{t.date.slice(2, 4)}
                </span>
                <Badge tone={t.kind === "DEPOSIT" ? "blue" : "yellow"}>{t.kind === "DEPOSIT" ? "TM → TK" : "TK → TM"}</Badge>
                <b className="tabular-nums">{vnd(t.amount)}</b>
                {t.storeId && <span className="text-xs text-ink/50">{nameOf.get(String(t.storeId))}</span>}
                <span className="min-w-0 flex-1 truncate text-xs text-ink/60">
                  {t.note}
                  {t.createdBy ? ` · ${t.createdBy}` : ""}
                </span>
                {owner && (
                  <ActionForm
                    action={deleteCashTransfer}
                    submitLabel="Xoá"
                    variant="ghost"
                    successText=""
                    confirm={`Xoá phiếu ${vnd(t.amount)} ngày ${t.date.slice(8)}/${t.date.slice(5, 7)}?`}
                  >
                    <input type="hidden" name="id" value={String(t._id)} />
                  </ActionForm>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
      )}

      {/* Phiếu chi: admin chi trước bằng tiền túi, cuối kỳ tất toán (trừ TM / TK). Tính vào chi phí theo ngày chi. Chỉ Admin Tổng. */}
      {owner && (
        <Card title={`🧾 Phiếu chi · admin chi trước (${advanceDocs.length})`}>
          <p className="mb-2 text-xs text-ink/60">
            Admin bỏ tiền túi chi trước, cuối kỳ tất toán. Tính vào chi phí theo ngày chi; sổ quỹ chỉ trừ khi tất toán – chọn{" "}
            <b>Tiền mặt</b> trừ ô Tiền mặt, <b>Tài khoản</b> trừ ô Tài khoản (vào ngày tất toán).
            {unsettled.length > 0 && (
              <>
                {" "}
                Chưa tất toán: <b className="text-warn">{vnd(unsettledSum)}</b> ({unsettled.length} phiếu).
              </>
            )}
          </p>
          <ActionForm action={saveAdvance} submitLabel="Ghi phiếu chi" successText="Đã ghi" className="mb-3 space-y-2">
            <AdvanceFields date={defDate} max={today} />
          </ActionForm>
          {!advanceDocs.length ? (
            <p className="text-sm text-ink/50">Chưa có phiếu chi nào.</p>
          ) : (
            <ul className="divide-y divide-line text-sm">
              {advanceDocs.map((e) => {
                const id = String(e._id);
                const st = e.settle?.account ? e.settle : null;
                return (
                  <li key={id} className="flex flex-wrap items-center gap-2 py-1.5">
                    <span className="w-20 tabular-nums">
                      {e.date.slice(8)}/{e.date.slice(5, 7)}/{e.date.slice(2, 4)}
                    </span>
                    <Badge tone="pink">{CATEGORY_LABEL[e.category] ?? e.category}</Badge>
                    <b className="tabular-nums">{vnd(e.amount)}</b>
                    <span className="min-w-0 flex-1 truncate text-xs text-ink/60">
                      {e.items}
                      {e.createdBy ? ` · ${e.createdBy}` : ""}
                    </span>
                    {st ? (
                      <>
                        <Badge tone="green">
                          ✓ Đã tất toán · {st.account === "TM" ? "Tiền mặt" : "Tài khoản"}
                          {st.date ? ` · ${st.date.slice(8)}/${st.date.slice(5, 7)}` : ""}
                        </Badge>
                        <ActionForm action={settleAdvance} submitLabel="Huỷ tất toán" variant="ghost" successText="" confirm="Huỷ tất toán phiếu chi này?" buttonClassName="!px-2 !py-0.5 text-xs">
                          <input type="hidden" name="id" value={id} />
                          <input type="hidden" name="account" value="" />
                        </ActionForm>
                      </>
                    ) : (
                      <ActionForm action={settleAdvance} submitLabel="Tất toán" successText="Đã tất toán" className="flex flex-wrap items-center gap-1.5" buttonClassName="!px-2.5 !py-1 text-xs">
                        <input type="hidden" name="id" value={id} />
                        <Badge tone="orange">Chưa tất toán</Badge>
                        <Select name="account" defaultValue="TM" className="!w-auto !py-1 text-xs">
                          <option value="TM">Trừ tiền mặt</option>
                          <option value="TK">Trừ tài khoản</option>
                        </Select>
                        <Input type="date" name="date" defaultValue={today} max={today} required className="!w-auto !py-1 text-xs" />
                      </ActionForm>
                    )}
                    <details className="w-auto open:w-full">
                      <summary className="cursor-pointer list-none text-xs font-semibold text-accent underline">Sửa</summary>
                      <ActionForm action={saveAdvance} submitLabel="Lưu phiếu" successText="Đã sửa" className="mt-2 space-y-2 rounded-xl bg-cream p-2 ring-1 ring-line">
                        <input type="hidden" name="id" value={id} />
                        <AdvanceFields date={e.date} max={today} category={e.category} amount={String(e.amount)} note={e.items ?? ""} />
                      </ActionForm>
                    </details>
                    <ActionForm action={deleteAdvance} submitLabel="Xoá" variant="ghost" successText="" confirm={`Xoá phiếu chi ${vnd(e.amount)} ngày ${e.date.slice(8)}/${e.date.slice(5, 7)}?`}>
                      <input type="hidden" name="id" value={id} />
                    </ActionForm>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      )}

      {(owner || (showHist && histPays.length > 0)) && (
      <Card title={owner ? `Rút lãi / bổ sung vốn · ${rangeLabel}` : `Thanh toán lương · ${rangeLabel}${hist7 ? " · 7 ngày gần nhất" : ""}`}>
        {owner && (
          <ActionForm
            action={saveCashTransfer}
            submitLabel="Ghi phiếu"
            successText="Đã ghi"
            className="mb-3 space-y-2"
          >
            <CashFields date={defDate} max={today} />
          </ActionForm>
        )}
        {histPays.length > 0 && (
          <div className="mb-3">
            <p className="text-xs font-semibold text-ink/60">Thanh toán lương – tự ghi khi bảng lương “Đã trả” (trừ tài khoản)</p>
            <ul className="divide-y divide-line text-sm">
              {histPays.slice(0, 60).map((p, i) => (
                <li key={i} className="flex flex-wrap items-center gap-2 py-1.5">
                  <span className="w-20 tabular-nums">{p.date.slice(8)}/{p.date.slice(5, 7)}/{p.date.slice(2, 4)}</span>
                  <Badge tone="red">Lương</Badge>
                  <b className="tabular-nums">−{vnd(p.amount)}</b>
                  <span className="min-w-0 flex-1 text-xs text-ink/60">{p.note}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {!owner ? null : !histMoves.length ? (
          <p className="text-sm text-ink/50">Chưa có phiếu nào.</p>
        ) : (
          <ul className="divide-y divide-line text-sm">
            {histMoves.slice(0, 200).map((t) => {
              const k = cashKindOf(t);
              const out = t.kind === "TAKE";
              return (
                <li
                  key={String(t._id)}
                  className="flex flex-wrap items-center gap-2 py-1.5"
                >
                  <span className="w-20 tabular-nums">
                    {t.date.slice(8)}/{t.date.slice(5, 7)}/{t.date.slice(2, 4)}
                  </span>
                  <Badge
                    tone={out ? "red" : t.kind === "ADD" ? "green" : "blue"}
                  >
                    {k?.short ?? t.kind}
                  </Badge>
                  <b className="tabular-nums">
                    {out ? "−" : t.kind === "ADD" ? "+" : ""}
                    {vnd(t.amount)}
                  </b>
                  {t.storeId && (
                    <span className="text-xs text-ink/50">
                      {nameOf.get(String(t.storeId))}
                    </span>
                  )}
                  {t.kind === "ADD" && t.account === "TM" && seeCountDetail && (
                    owner ? (
                      <ActionForm action={toggleTransferCounted} submitLabel={t.counted ? "✓ Đã lấy" : "Chưa lấy"} variant={t.counted ? "outline" : "ghost"} successText="" className="inline-block" buttonClassName="!px-2 !py-0.5 text-xs">
                        <input type="hidden" name="id" value={String(t._id)} />
                      </ActionForm>
                    ) : (
                      <span className="text-xs text-ink/50">{t.counted ? "✓ Đã lấy" : "Chưa lấy"}</span>
                    )
                  )}
                  <span className="min-w-0 flex-1 truncate text-xs text-ink/60">
                    {t.note}
                  </span>
                  {owner && (
                    <details className="w-auto open:w-full">
                      <summary className="cursor-pointer list-none text-xs font-semibold text-accent underline">Sửa</summary>
                      <ActionForm action={saveCashTransfer} submitLabel="Lưu phiếu" successText="Đã sửa" className="mt-2 space-y-2 rounded-xl bg-cream p-2 ring-1 ring-line">
                        <input type="hidden" name="id" value={String(t._id)} />
                        <CashFields kind={k?.value} date={t.date} max={today} amount={String(t.amount)} note={t.note ?? ""} counted={!!t.counted} />
                      </ActionForm>
                    </details>
                  )}
                  {owner && (
                    <ActionForm
                      action={deleteCashTransfer}
                      submitLabel="Xoá"
                      variant="ghost"
                      successText=""
                      confirm={`Xoá phiếu ${vnd(t.amount)} ngày ${t.date.slice(8)}/${t.date.slice(5, 7)}?`}
                    >
                      <input type="hidden" name="id" value={String(t._id)} />
                    </ActionForm>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Card>
      )}

      {owner && (
        <Card title={`👀 Admin đã xem sổ quỹ · 7 ngày (${viewers.length})`}>
          {!viewers.length ? (
            <p className="text-sm text-ink/50">Chưa admin nào vào xem.</p>
          ) : (
            <ul className="divide-y divide-line text-sm">
              {viewers.map((v) => (
                <li key={String(v._id)} className="flex flex-wrap items-center gap-x-2 py-1.5">
                  <span className="w-28 tabular-nums text-xs text-ink/60">{viDateTime(v.createdAt)}</span>
                  <b>{v.adminName}</b>
                  {v.summary && <span className="text-xs text-ink/60">xem {v.summary}</span>}
                </li>
              ))}
            </ul>
          )}
          <p className="mt-2 text-[11px] text-ink/50">
            Mở lại nhiều lần trong 30 phút chỉ ghi 1 dòng. Xem thêm ở{" "}
            <Link href="/admin/activity" className="text-accent underline">Lịch sử hoạt động</Link>.
          </p>
        </Card>
      )}
    </div>
  );
}

/** Các ô của phiếu chi (ghi mới / sửa) */
function AdvanceFields({ date, max, category = "QUANG_CAO", amount, note }: { date: string; max: string; category?: string; amount?: string; note?: string }) {
  return (
    <div className="grid grid-cols-2 gap-2 lg:grid-cols-[12rem_10rem_9rem_1fr] lg:items-end">
      <Field label="Mục chi">
        <Select name="category" defaultValue={category}>
          {ADVANCE_CATEGORIES.map((c) => (
            <option key={c.key} value={c.key}>
              {c.label}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Ngày chi">
        <Input type="date" name="date" defaultValue={date} max={max} required />
      </Field>
      <Field label="Số tiền">
        <Input name="amount" inputMode="numeric" required defaultValue={amount} placeholder="5tr / 5000000" className="text-right" />
      </Field>
      <div className="col-span-2 lg:col-span-1">
        <Field label="Ghi chú">
          <Input name="note" defaultValue={note} placeholder="Tuỳ chọn" />
        </Field>
      </div>
    </div>
  );
}

/** Các ô của phiếu sổ quỹ (ghi mới / sửa) */
function CashFields({ kind = "TAKE_TK", date, max, amount, note, counted }: { kind?: string; date: string; max: string; amount?: string; note?: string; counted?: boolean }) {
  return (
    <>
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-[15rem_10rem_9rem_1fr] lg:items-end">
        <div className="col-span-2 lg:col-span-1">
          <Field label="Loại">
            <Select name="kind" defaultValue={kind}>
              {CASH_KINDS.filter((k) => k.kind === "TAKE" || k.kind === "ADD").map((k) => (
                <option key={k.value} value={k.value}>
                  {k.label}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Field label="Ngày">
          <Input type="date" name="date" defaultValue={date} max={max} required />
        </Field>
        <Field label="Số tiền">
          <Input name="amount" inputMode="numeric" required defaultValue={amount} placeholder="5tr / 5000000" className="text-right" />
        </Field>
        <div className="col-span-2 lg:col-span-1">
          <Field label="Ghi chú">
            <Input name="note" defaultValue={note} placeholder="Tuỳ chọn" />
          </Field>
        </div>
      </div>
      <label className="flex items-center gap-2 text-xs text-ink/70">
        <input type="checkbox" name="counted" defaultChecked={counted} className="h-4 w-4" />
        Bổ sung vốn tiền mặt: đã lấy (cộng vào tiền thực tế đang cầm)
      </label>
    </>
  );
}

/** 1 ô số dư: số lớn + các khoản cộng / trừ để soát */
function FundBox({
  title,
  side,
  rows,
  extra,
  sub,
}: {
  title: string;
  side: CashSide;
  rows: [string, number, 1 | -1][];
  extra?: ReactNode;
  /** số nhỏ, mờ cạnh số dư (tiền mặt thực tế đang cầm) */
  sub?: number;
}) {
  return (
    <div className="rounded-2xl bg-cream p-3 ring-1 ring-line">
      <p className="text-sm font-bold text-accent">{title}</p>
      <p
        className={cn(
          "text-2xl font-bold tabular-nums",
          side.balance < 0 && "text-danger",
        )}
      >
        {vnd(side.balance)}
        {sub != null && (
          <span className="ml-2 align-baseline text-sm font-semibold text-ink/45" title="Tiền mặt thực tế = tiền đã đếm ± các mục sổ quỹ ở ô Tiền mặt">
            {vnd(sub)}
          </span>
        )}
      </p>
      <dl className="mt-2 grid grid-cols-[1fr_auto] gap-x-3 gap-y-0.5 text-xs">
        {rows
          .filter(([, v], i) => i < 2 || v)
          .map(([label, raw, k]) => [label, raw * k] as const)
          .map(([label, v]) => (
            <div key={label} className="contents">
              <dt className="text-ink/60">{label}</dt>
              <dd
                className={cn(
                  "text-right tabular-nums",
                  v < 0 ? "text-danger" : "text-good",
                )}
              >
                {v < 0 ? "−" : "+"}
                {vnd(Math.abs(v))}
              </dd>
            </div>
          ))}
      </dl>
      {extra}
    </div>
  );
}
