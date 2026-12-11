import Link from "next/link";
import { isValidObjectId } from "mongoose";
import { requireOwner } from "@/lib/guards";
import { connectDB } from "@/lib/db";
import { CashCount, RevenuePickup, ShiftClosing, Store } from "@/lib/models";
import { dayRevenueFromClosings } from "@/lib/revenue";
import { mismatchText } from "@/lib/cashbook";
import { recountDayCash } from "@/app/admin/actions/finance";
import { ActionForm } from "@/components/ActionForm";
import Modal from "@/components/Modal";
import { Field, Input } from "@/components/ui";
import { dayVi } from "@/lib/goods";
import { localDate, localMonth, viDateTime } from "@/lib/time";
import { AutoFilterForm } from "@/components/AutoFilterForm";
import { MonthPicker } from "@/components/MonthPicker";
import { Card, Select } from "@/components/ui";
import CountCheck from "./CountCheck";
import CountColumns from "./CountColumns";
import { ClosingFixButton, MissingClosingRow } from "../../../closings/ClosingPopup";
import { closingPopupData, missingClosingDays } from "@/lib/closing-missing";

export const dynamic = "force-dynamic";
const vnd = (n: number | null | undefined) => (n == null ? "—" : Math.round(n).toLocaleString("vi-VN"));

type SP = { month?: string; store?: string; st?: string };

/**
 * Sổ quỹ → Đếm tiền: doanh thu từng ngày từng cơ sở; Admin Tổng đi lấy & đếm tiền mặt ngày nào thì tích ngày đó.
 * Tổng tiền mặt các ngày đã tích = "Thực tế đã lấy" ở ô Tiền mặt của sổ quỹ.
 */
export default async function CashCountPage({ searchParams }: { searchParams: Promise<SP> }) {
  // Đếm tiền: chỉ Admin Tổng
  const admin = await requireOwner();
  const owner = admin.kind === "OWNER";
  const sp = await searchParams;
  const month = /^\d{4}-\d{2}$/.test(sp.month ?? "") ? sp.month! : localMonth(new Date());
  const storeId = sp.store && isValidObjectId(sp.store) ? sp.store : "";
  const st = sp.st === "no" || sp.st === "yes" ? sp.st : "";
  await connectDB();
  const sq = storeId ? { storeId } : {};
  const dateQ = { $gte: `${month}-01`, $lte: `${month}-31` };
  const [stores, closings, counts, picks] = await Promise.all([
    Store.find().select("name active").sort({ name: 1 }).lean(),
    ShiftClosing.find({ ...sq, workDate: dateQ, "revenue.tm": { $ne: null }, "imported.noCashbook": { $ne: true } })
      .select("storeId workDate shiftName createdAt revenue cashMismatch")
      .lean(),
    CashCount.find({ ...sq, date: dateQ }).lean(),
    // menu Doanh thu: ngày đã tick "đã lấy doanh thu" (chưa đếm) → tích xanh sau ngày
    RevenuePickup.find({ ...sq, date: dateQ }).lean(),
  ]);
  const pickOf = new Map(picks.map((p) => [`${p.storeId}|${p.date}`, p]));
  const nameOf = new Map(stores.map((s) => [String(s._id), s.name.replace(/^TBS\s*/i, "")]));
  // cảnh báo tiền mặt không khớp (lưu trên ca chốt cuối ngày)
  const misOf = new Map<string, number>();
  for (const c of closings) if (c.cashMismatch?.diff) misOf.set(`${c.storeId}|${c.workDate}`, c.cashMismatch.diff);
  const countOf = new Map(counts.map((c) => [`${c.storeId}|${c.date}`, c]));
  // số chốt ca gốc – phiếu nộp / rút không trừ vào ngày (chỉ cộng vào tổng Sổ quỹ)
  const allRows = dayRevenueFromClosings(closings)
    .map((r) => ({ ...r, count: countOf.get(`${r.storeId}|${r.date}`), mis: misOf.get(`${r.storeId}|${r.date}`) ?? 0 }))
    .sort((a, b) => b.date.localeCompare(a.date) || (nameOf.get(a.storeId) ?? "").localeCompare(nameOf.get(b.storeId) ?? ""));
  const rows = allRows.filter((r) => (st === "yes" ? r.count : st === "no" ? !r.count : true));
  // ngày chưa chốt ca nào (cơ sở đang hoạt động) → dòng đỏ, bấm → popup chốt ca bù. Lọc "Đã đếm" thì không hiện.
  const liveStores = stores.filter((s) => s.active !== false && (!storeId || String(s._id) === storeId));
  const [missing, popupBase] = await Promise.all([
    st === "yes" ? Promise.resolve([]) : missingClosingDays(month, liveStores),
    closingPopupData(liveStores.map((s) => String(s._id)), `admin:${admin.accountId ?? "owner"}`),
  ]);
  const popup = { ...popupBase, today: localDate(new Date()) };
  // ngày đã qua mà ca chốt cuối không phải ca Tối → dòng đỏ (tiền mặt mới là số tạm tính tới ca trước)
  const noEvening = (r: { date: string; lastShift: string }) => r.date < popup.today && r.lastShift !== "Tối";
  type Item = { kind: "row"; r: (typeof rows)[number] } | { kind: "miss"; m: (typeof missing)[number] };
  const items: Item[] = [...rows.map((r) => ({ kind: "row" as const, r })), ...missing.map((m) => ({ kind: "miss" as const, m }))].sort((a, b) => {
    const [da, sa] = a.kind === "row" ? [a.r.date, a.r.storeId] : [a.m.date, a.m.storeId];
    const [db, sb] = b.kind === "row" ? [b.r.date, b.r.storeId] : [b.m.date, b.m.storeId];
    return db.localeCompare(da) || (nameOf.get(sa) ?? "").localeCompare(nameOf.get(sb) ?? "");
  });
  const sumTm = (xs: typeof allRows) => xs.reduce((s, r) => s + r.tm, 0);
  const done = allRows.filter((r) => r.count);

  return (
    <div className="space-y-4">
      <Link href="/admin/finance/cashbook" className="inline-flex text-sm text-accent underline">
        ← Sổ quỹ
      </Link>
      <Card title="🧮 Đếm tiền">
        <p className="mb-3 text-xs text-ink/60">
          Đi qua cửa hàng lấy tiền mặt về đếm xong thì tích ngày đó. Tổng tiền mặt các ngày đã tích = <b>“Thực tế đã lấy”</b> ở ô Tiền mặt của sổ quỹ. <b className="text-danger">Dòng đỏ</b> = ngày chưa chốt ca nào hoặc chưa chốt ca Tối (tiền mặt mới tạm tính tới ca trước) – bấm để chốt ca bù (mặc định ca Tối).
          Sau ngày: <b className="font-black text-secondary">✓</b> xanh = đã lấy doanh thu (tích ở menu Doanh thu) nhưng có thể chưa đếm ·{" "}
          <b className="font-black text-danger">✗</b> đỏ = chưa lấy.
          Tiền mặt ở đây là số chốt ca cuối ngày (đã trừ chi phí két), khớp với menu Doanh thu. Phiếu nộp / rút tài khoản không trừ vào từng ngày mà chỉ tính vào tổng Sổ quỹ.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <MonthPicker month={month} base="/admin/finance/cashbook/count" params={{ store: storeId || undefined, st: st || undefined }} />
          <AutoFilterForm className="flex w-full min-w-0 items-center gap-2 sm:w-auto">
            <input type="hidden" name="month" value={month} />
            <Select name="store" defaultValue={storeId} className="min-w-0 flex-1 sm:w-44">
              <option value="">Tất cả cơ sở</option>
              {stores.map((s) => (
                <option key={String(s._id)} value={String(s._id)}>
                  {s.name}
                </option>
              ))}
            </Select>
            <Select name="st" defaultValue={st} className="min-w-0 flex-1 sm:w-36">
              <option value="">Mọi ngày</option>
              <option value="no">Chưa đếm</option>
              <option value="yes">Đã đếm</option>
            </Select>
          </AutoFilterForm>
        </div>
        <div className="mt-3 grid grid-cols-3 gap-2 text-center text-xs">
          <div className="rounded-xl bg-cream p-2 ring-1 ring-line">
            <div className="text-ink/60">Tiền mặt tháng</div>
            <b className="text-sm tabular-nums">{vnd(sumTm(allRows))}</b>
          </div>
          <div className="rounded-xl bg-cream p-2 ring-1 ring-line">
            <div className="text-ink/60">✓ Đã lấy ({done.length})</div>
            <b className="text-sm tabular-nums text-good">{vnd(sumTm(done))}</b>
          </div>
          <div className="rounded-xl bg-cream p-2 ring-1 ring-line">
            <div className="text-ink/60">Chưa lấy ({allRows.length - done.length})</div>
            <b className="text-sm tabular-nums text-warn">{vnd(sumTm(allRows) - sumTm(done))}</b>
          </div>
        </div>
        <CountColumns>
          {!items.length ? (
            <p className="mt-3 text-sm text-ink/50">Không có ngày nào.</p>
          ) : (
            <div className="mt-3 overflow-x-auto">
              <table className="tbs text-sm">
                <thead>
                  <tr>
                    <th>Ngày</th>
                    <th className="text-right">Tiền mặt</th>
                    <th className="text-right">DT máy</th>
                    <th className="text-right">Tài khoản</th>
                    <th className="text-right">Chi tiêu</th>
                    <th className="text-right">Grab</th>
                    <th className="text-right">Shopee</th>
                    <th className="text-center">Đã đếm</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((it) => it.kind === "miss" ? (
                    <MissingClosingRow
                      key={it.m.key}
                      data={popup}
                      storeId={it.m.storeId}
                      date={it.m.date}
                      label={dayVi(it.m.date)}
                      sub={storeId ? undefined : it.m.storeName}
                      rest={6}
                    />
                  ) : (({ r }) => (
                    <tr key={`${r.storeId}|${r.date}`} className={noEvening(r) ? "bg-bad-bg" : r.count ? "bg-secondary/5" : ""}>
                      <td className="whitespace-nowrap">
                        {dayVi(r.date)}
                        {(() => {
                          const p = pickOf.get(`${r.storeId}|${r.date}`);
                          return p ? (
                            <span title={`Đã lấy doanh thu (chưa đếm) – tích ở menu Doanh thu${p.by ? ` · ${p.by}` : ""}${p.createdAt ? ` · ${viDateTime(p.createdAt)}` : ""}`}>
                              <span className="ml-1 text-base leading-none font-black text-secondary" aria-label="Đã lấy doanh thu">✓</span>
                            </span>
                          ) : (
                            <span title="Chưa lấy doanh thu (chưa tích ở menu Doanh thu)">
                              <span className="ml-1 text-base leading-none font-black text-danger" aria-label="Chưa lấy doanh thu">✗</span>
                            </span>
                          );
                        })()}
                        {!storeId && <div className="text-xs text-ink/60">{nameOf.get(r.storeId)}</div>}
                        {noEvening(r) && (
                          <div className="mt-0.5 flex flex-wrap items-center gap-1 text-xs font-semibold text-danger">
                            ⚠ Chưa chốt ca Tối{r.lastShift ? ` (mới tới ca ${r.lastShift})` : ""}
                            <ClosingFixButton data={popup} storeId={r.storeId} date={r.date} />
                          </div>
                        )}
                      </td>
                      <td className="text-right tabular-nums">
                        <div className="flex items-center justify-end gap-1">
                          <b>{vnd(r.tm)}</b>
                          {owner && (
                            <Modal label="✎" title={`Sửa tiền mặt đếm thực tế – ${nameOf.get(r.storeId) ?? ""} ${dayVi(r.date)}`} className="rounded-md px-1.5 py-0.5 text-xs text-accent hover:bg-primary-light">
                              <ActionForm action={recountDayCash} submitLabel="Lưu" successText="Đã sửa tiền mặt" className="space-y-2">
                                <input type="hidden" name="storeId" value={r.storeId} />
                                <input type="hidden" name="date" value={r.date} />
                                <p className="text-xs text-ink/60">
                                  Tiền mặt theo chốt ca: <b>{vnd(r.tm)}</b>. Nhập số đếm thực tế → sửa tiền mặt của ca chốt cuối ngày, hiện cảnh báo
                                  “Tiền mặt không khớp: Thiếu / Thừa …” cho mọi admin, và tích luôn “đã đếm”.
                                </p>
                                <Field label="Tiền mặt đếm thực tế">
                                  <Input name="counted" defaultValue={vnd(r.tm)} inputMode="numeric" required className="text-right" />
                                </Field>
                              </ActionForm>
                            </Modal>
                          )}
                        </div>
                        {r.mis ? <div className="text-xs font-bold text-danger">⚠ Không khớp: {mismatchText(r.mis)}</div> : null}
                      </td>
                      <td className="text-right tabular-nums">{vnd(r.dt)}</td>
                      <td className="text-right tabular-nums">{vnd(r.tk)}</td>
                      <td className="text-right tabular-nums">{vnd(r.cp)}</td>
                      <td className="text-right tabular-nums">{vnd(r.grab)}</td>
                      <td className="text-right tabular-nums">{vnd(r.shopee)}</td>
                      <td className="text-center">
                        {owner ? (
                          <CountCheck
                            storeId={r.storeId}
                            date={r.date}
                            counted={!!r.count}
                            title={r.count ? `Đã đếm lúc ${viDateTime(r.count.countedAt)}${r.count.countedBy ? ` · ${r.count.countedBy}` : ""}` : "Tích khi đã lấy & đếm tiền mặt ngày này"}
                          />
                        ) : r.count ? (
                          <span className="font-bold text-good" title={`Đã đếm lúc ${viDateTime(r.count.countedAt)}`}>✓</span>
                        ) : (
                          <span className="text-ink/30">—</span>
                        )}
                      </td>
                    </tr>
                  ))(it))}
                </tbody>
              </table>
            </div>
          )}
        </CountColumns>
      </Card>
    </div>
  );
}
