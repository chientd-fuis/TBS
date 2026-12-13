import { generatePayroll } from "@/lib/payroll";
import Link from "next/link";
import { requireActiveUser } from "@/lib/guards";
import { BonusPenalty, Payroll, PayrollFeedback, PayrollItem, Store, type BpDetail, type ExtrasNote } from "@/lib/models";
import { localMonth, prevMonth, viDate, viMonth } from "@/lib/time";
import { hoursVi, vnd } from "@/lib/format";
import { MonthPicker } from "@/components/MonthPicker";
import { ActionForm } from "@/components/ActionForm";
import { Alert, Badge, Card, Textarea } from "@/components/ui";
import { submitPayrollFeedback } from "../actions";
import PayExplain from "@/components/user/PayExplain";
import { aiRemaining } from "@/lib/ai";
import { geminiConfigured } from "@/lib/ocr";
import CountUp from "@/components/user/CountUp";

export const dynamic = "force-dynamic";

export default async function PayrollPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const user = await requireActiveUser();
  const store = await Store.findById(user.storeId).lean();
  const tz = store?.timezone || "Asia/Ho_Chi_Minh";
  const { month: m } = await searchParams;
  const lastMonth = prevMonth(localMonth(new Date(), tz));
  // mở trang không chọn tháng → bảng lương MỚI NHẤT đã công bố cho mình (cả bảng công bố / đã trả, hoặc admin công bố riêng dòng của mình);
  // chưa có bảng nào công bố → tháng trước (hiện "chưa công bố")
  let latest: string | null = null;
  if (!/^\d{4}-\d{2}$/.test(m || "")) {
    const recent = await PayrollItem.find({ userId: user._id }).sort({ month: -1 }).limit(12).select("month payrollId publishedAt").lean();
    const status = new Map(
      (await Payroll.find({ _id: { $in: recent.map((r) => r.payrollId) } }).select("status").lean()).map((p) => [String(p._id), p.status]),
    );
    latest = recent.find((r) => !!r.publishedAt || ["PUBLISHED", "PAID"].includes(status.get(String(r.payrollId)) ?? ""))?.month ?? null;
  }
  const month = /^\d{4}-\d{2}$/.test(m || "") ? m! : (latest ?? lastMonth);
  let item = await PayrollItem.findOne({ userId: user._id, month }).lean();
  let payroll = item ? await Payroll.findById(item.payrollId).lean() : null;
  if (payroll && payroll.status !== "PAID" && (payroll.status === "PUBLISHED" || item?.publishedAt)) {
    // công bố = cho xem; số luôn theo dữ liệu mới nhất (dòng đã trả giữ nguyên)
    await generatePayroll(String(payroll.storeId), month);
    item = await PayrollItem.findOne({ userId: user._id, month }).lean();
    payroll = item ? await Payroll.findById(item.payrollId).lean() : null;
  }
  // cả bảng đã công bố, hoặc admin công bố riêng dòng của mình
  const visible = payroll && (payroll.status !== "DRAFT" || !!item?.publishedAt);
  // chi tiết thưởng / phạt theo dòng lương (bảng cũ chưa có chi tiết → dữ liệu hiện tại)
  const bps: { key: string; kind?: string | null; date: string; content?: string | null; amountVnd: number; attendanceId?: unknown }[] = !visible
    ? []
    : item.bpDetails
      ? (item.bpDetails as BpDetail[]).map((b, k) => ({ key: String(k), kind: b.kind, date: b.date ?? "", content: b.content, amountVnd: b.amountVnd ?? 0 }))
      : (await BonusPenalty.find({ userId: user._id, month }).sort({ date: 1 }).lean()).map((b) => ({ ...b, key: String(b._id) }));
  const explain = await aiRemaining("payExplain", `user:${user._id}`);
  const feedbacks = item ? await PayrollFeedback.find({ payrollItemId: item._id }).sort({ createdAt: -1 }).lean() : [];
  // chế độ Gọn: thẻ thực nhận (số đếm lên) + cột thực nhận 6 tháng đã công bố
  const compact = !!user.uiCompact;
  let hist: { month: string; net: number }[] = [];
  if (compact && visible) {
    const rows = await PayrollItem.find({ userId: user._id, month: { $lte: month } }).sort({ month: -1 }).limit(6).select("month netPay payrollId publishedAt").lean();
    const st = new Map((await Payroll.find({ _id: { $in: rows.map((r) => r.payrollId) } }).select("status").lean()).map((p) => [String(p._id), p.status]));
    hist = rows
      .filter((r) => !!r.publishedAt || (st.get(String(r.payrollId)) ?? "DRAFT") !== "DRAFT")
      .map((r) => ({ month: r.month, net: Math.max(0, r.netPay ?? 0) }))
      .reverse();
  }
  const histMax = Math.max(1, ...hist.map((h) => h.net));

  return (
    <>
      <div className="flex items-center justify-between">
        <h1 className="text-lg font-bold text-accent">Bảng lương</h1>
        <MonthPicker month={month} base="/payroll" />
      </div>
      {latest && latest < lastMonth && (
        <p className="rounded-xl bg-primary-light px-3 py-2 text-xs">
          Bảng lương tháng {viMonth(lastMonth)} chưa công bố – đang xem bảng mới nhất đã công bố (tháng {viMonth(latest)}).
        </p>
      )}
      {!visible || !item ? (
        <Alert tone="yellow">
          Bảng lương tháng {viMonth(month)} chưa được công bố. Bảng lương được công bố vào ngày 5 tháng sau (hoặc sớm hơn nếu admin công bố).
          <br />
          <Link href={`/history?month=${month}`} className="underline">Xem giờ công tạm tính →</Link>
        </Alert>
      ) : (
        <>
          {compact && (
            <section className="relative isolate overflow-hidden rounded-[28px] bg-[#1c0f09] p-4 text-[#fbf6e9] shadow-[0_14px_30px_rgba(28,15,9,.25)]">
              <span aria-hidden className="fx-loop absolute inset-y-0 left-0 -z-10 w-2/5 bg-gradient-to-r from-transparent via-primary/20 to-transparent animate-[tbs-sheen_3.6s_ease-in-out_1s_infinite]" />
              <span aria-hidden className="absolute -top-16 -right-10 -z-10 h-48 w-48 rounded-full bg-primary opacity-30 blur-[50px]" />
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-white/65">Thực nhận tháng {viMonth(month)}</span>
                <span className={`rounded-full px-2.5 py-1 text-[11px] font-extrabold ${payroll.status === "PAID" ? "bg-[#3c9c54]/25 text-[#8ee0a2]" : "bg-white/10 text-primary"}`}>
                  {payroll.status === "PAID" ? "Đã thanh toán" : "Đã công bố"}
                </span>
              </div>
              <div className="mt-1.5 flex items-center gap-2.5">
                <span aria-hidden className="fx-loop grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[radial-gradient(circle_at_35%_30%,#fff1a8,#f2b705_60%,#c98f00)] text-[15px] font-black text-[#7a4a00] animate-[tbs-coin_2.6s_ease-in-out_infinite]">
                  đ
                </span>
                <CountUp value={item.netPay} className="text-[34px] leading-tight font-black tracking-tight tabular-nums" />
              </div>
              <div className="mt-3 grid grid-cols-3 gap-2 text-center">
                <div className="rounded-2xl bg-white/[.07] p-2">
                  <div className="text-[10px] text-white/60">Giờ công</div>
                  <div className="text-sm font-extrabold">{hoursVi(item.totalHours)}h</div>
                </div>
                <div className="rounded-2xl bg-white/[.07] p-2">
                  <div className="text-[10px] text-white/60">Thưởng</div>
                  <div className="text-sm font-extrabold text-[#8ee0a2]">+{vnd(item.totalBonus)}</div>
                </div>
                <div className="rounded-2xl bg-white/[.07] p-2">
                  <div className="text-[10px] text-white/60">Phạt</div>
                  <div className="text-sm font-extrabold text-[#ff8a80]">−{vnd(item.totalPenalty)}</div>
                </div>
              </div>
              {hist.length > 1 && (
                <div className="mt-3">
                  <div className="flex h-16 items-end gap-2" role="img" aria-label={`Thực nhận ${hist.length} tháng gần nhất: ${hist.map((h) => `${viMonth(h.month)} ${vnd(h.net)}`).join(", ")}`}>
                    {hist.map((h, i) => (
                      <span key={h.month} className="flex h-full flex-1 flex-col justify-end">
                        <span
                          className={`origin-bottom rounded-t-md animate-[tbs-grow_.9s_cubic-bezier(.3,1.4,.4,1)_both] ${h.month === month ? "bg-primary" : "bg-white/20"}`}
                          style={{ height: `${Math.max(6, Math.round((h.net / histMax) * 100))}%`, animationDelay: `${i * 0.07}s` }}
                        />
                      </span>
                    ))}
                  </div>
                  <div className="mt-1 flex gap-2 text-center text-[10px] text-white/55" aria-hidden>
                    {hist.map((h) => (
                      <span key={h.month} className="flex-1">T{Number(h.month.slice(5))}</span>
                    ))}
                  </div>
                </div>
              )}
            </section>
          )}
          <Card title={`Tháng ${viMonth(month)}`} actions={<Badge tone={payroll.status === "PAID" ? "green" : "yellow"}>{payroll.status === "PAID" ? "Đã thanh toán" : "Đã công bố"}</Badge>}>
            <dl className="grid grid-cols-2 gap-y-2 text-sm">
              <dt>Giờ tính công</dt><dd className="text-right">{hoursVi(item.totalHours)} h</dd>
              {!!item.supportHours && (
                <>
                  <dt className="pl-3 text-xs text-ink/70">trong đó hỗ trợ</dt>
                  <dd className="text-right text-xs text-ink/70">{item.supportNote}</dd>
                </>
              )}
              {!!item.holidayHours && (
                <>
                  <dt className="pl-3 text-xs text-danger">trong đó làm ngày lễ</dt>
                  <dd className="text-right text-xs text-danger">{item.holidayNote}</dd>
                </>
              )}
              {item.payType === "FULLTIME" ? (
                <><dt>Lương cứng (Full-time)</dt><dd className="text-right">{vnd(item.monthlySalary ?? 0)} / tháng</dd></>
              ) : (
                <><dt>Lương giờ</dt><dd className="text-right">{vnd(item.hourlyWage)}</dd></>
              )}
              <dt>Lương cơ bản</dt><dd className="text-right">{vnd(item.basePay)}</dd>
              {!!item.holidayExtra && (
                <>
                  <dt className="pl-3 text-xs text-danger">gồm phụ trội ngày lễ</dt>
                  <dd className="text-right text-xs text-danger">+{vnd(item.holidayExtra)}</dd>
                </>
              )}
              <dt>Phụ cấp</dt><dd className="text-right">{vnd(item.allowance)}</dd>
              {(item.extrasNotes as ExtrasNote[] | undefined)?.filter((n) => n.field === "allowance").map((n, k) => (
                <dd key={`pc${k}`} className="col-span-2 -mt-1 text-right text-xs text-ink/60">+{vnd(n.amount ?? 0)} · {n.note}</dd>
              ))}
              <dt>Thưởng</dt><dd className="text-right text-bonus">+{vnd(item.totalBonus)}</dd>
              <dt>Phạt</dt><dd className="text-right text-danger">−{vnd(item.totalPenalty)}</dd>
              <dt>Tạm ứng</dt><dd className="text-right">−{vnd(item.advance)}</dd>
              <dt className="border-t border-line pt-2 text-base font-bold">Thực nhận</dt>
              <dd className="border-t border-line pt-2 text-right text-lg font-bold text-good">{vnd(item.netPay)}</dd>
            </dl>
            <p className="mt-2 text-xs text-ink/60">
              {item.paidAt ? "✅ Quán đã trả lương tháng này." : "Số liệu cập nhật theo chấm công, thưởng / phạt mới nhất – chốt khi quán trả lương."}
            </p>
          </Card>
          {/* AI giải thích lương – chỉ hiện khi Admin Tổng bật ở Cài đặt → AI */}
          {explain.enabled && geminiConfigured() && (
            <PayExplain month={month} netPay={vnd(item.netPay)} left={Number.isFinite(explain.left) ? explain.left : null} limit={explain.limit} />
          )}
          <Card title="Chi tiết thưởng / phạt">
            {bps.length === 0 ? (
              <p className="text-sm text-ink/60">Không có</p>
            ) : (
              <ul className="space-y-2 text-sm">
                {bps.map((b) => (
                  <li key={b.key} className="flex justify-between gap-2">
                    <span>
                      {viDate(b.date)} · {b.content}
                      {!!b.attendanceId && (
                        <Link href={`/history?month=${month}`} className="ml-1 text-xs text-accent underline">(xem chấm công)</Link>
                      )}
                    </span>
                    <span className={b.kind === "BONUS" ? "text-bonus" : "text-danger"}>
                      {b.kind === "BONUS" ? "+" : "−"}
                      {vnd(b.amountVnd)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card title="Phản hồi / khiếu nại">
            <ActionForm action={submitPayrollFeedback} submitLabel="Gửi phản hồi" buttonClassName="btn-shine" successText="Đã gửi phản hồi tới admin">
              <input type="hidden" name="itemId" value={String(item._id)} />
              <Textarea name="content" rows={2} placeholder="VD: Khoản phạt ngày 05/11 chưa đúng vì…" />
            </ActionForm>
            {feedbacks.map((f) => (
              <div key={String(f._id)} className="mt-3 rounded-xl bg-cream p-2 text-sm">
                <p>{f.content}</p>
                {f.adminReply ? <p className="text-xs text-good">Admin: {f.adminReply}</p> : <p className="text-xs text-ink/60">Chờ phản hồi</p>}
              </div>
            ))}
          </Card>
        </>
      )}
    </>
  );
}
