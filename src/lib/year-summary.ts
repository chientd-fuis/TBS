import { Types } from "mongoose";
import { connectDB } from "./db";
import { Attendance, BonusPenalty, PayrollItem, RevenueGap, ShiftClosing, Store, User, YearAward } from "./models";
import { payStoreFilter } from "./attendance";
import { isCustomCat, yearCatOf, type YearPerson, type YearSummary } from "./year-award-meta";

/*
 * Tổng kết năm (Bảng lương → Tổng kết năm): chỉ tính khi admin bấm "Xem tổng kết năm".
 *  - Lương: tổng thực nhận các dòng bảng lương trong năm · Thưởng / phạt: các khoản thưởng / phạt trong năm
 *  - Giờ công / số ca / đi muộn / quên check-out: chấm công đã xong trong năm
 *  - Thu ngân: số ca chốt + tiền thiếu két (yêu cầu bù doanh thu – phần chia cho từng ca người chốt)
 * scope "all" = cả chuỗi, còn lại = 1 cơ sở (theo cơ sở trả lương / cơ sở chốt ca).
 */
const MIN_SHIFTS_ONTIME = 20;
const MIN_CLOSINGS = 10;
const TOP = 10;

const vnd = (n: number) => `${Math.round(n).toLocaleString("vi-VN")}đ`;
const hrs = (n: number) => `${(Math.round(n * 10) / 10).toLocaleString("vi-VN")}h`;

export async function computeYearSummary(year: string, scope: string): Promise<YearSummary> {
  await connectDB();
  const sid = scope !== "all" && Types.ObjectId.isValid(scope) ? new Types.ObjectId(scope) : null;
  const from = `${year}-01-01`;
  const to = `${year}-12-31`;
  const months = { $gte: `${year}-01`, $lte: `${year}-12` };
  const [items, bps, atts, closings, gaps, stores] = await Promise.all([
    PayrollItem.find({ month: months, ...(sid ? { storeId: sid } : {}) }).select("userId netPay").lean(),
    BonusPenalty.find({ month: months, ...(sid ? { storeId: sid } : {}) }).select("userId kind amountVnd").lean(),
    Attendance.find({ workDate: { $gte: from, $lte: to }, status: { $in: ["COMPLETED", "MISSING_CHECKOUT"] }, ...(sid ? payStoreFilter(sid) : {}) })
      .select("userId roundedHours lateMinutes missedCheckout status")
      .lean(),
    ShiftClosing.find({ workDate: { $gte: from, $lte: to }, userId: { $ne: null }, "revenue.tm": { $ne: null }, "imported.source": { $ne: "SHEET" }, ...(sid ? { storeId: sid } : {}) })
      .select("userId")
      .lean(),
    RevenueGap.find({ date: { $gte: from, $lte: to }, ...(sid ? { storeId: sid } : {}) }).select("parts").lean(),
    Store.find().select("name").lean(),
  ]);

  const map = new Map<string, YearPerson>();
  const P = (id: unknown) => {
    const k = String(id);
    let p = map.get(k);
    if (!p) {
      p = { userId: k, name: "", store: "", income: 0, bonus: 0, penalty: 0, hours: 0, shifts: 0, late: 0, ontimePct: null, missout: 0, closings: 0, loss: 0 };
      map.set(k, p);
    }
    return p;
  };
  for (const i of items) P(i.userId).income += i.netPay ?? 0;
  for (const b of bps) {
    if (b.kind === "BONUS") P(b.userId).bonus += b.amountVnd ?? 0;
    else P(b.userId).penalty += b.amountVnd ?? 0;
  }
  for (const a of atts) {
    const p = P(a.userId);
    p.shifts++;
    p.hours += a.roundedHours ?? 0;
    if ((a.lateMinutes ?? 0) > 0) p.late++;
    if (a.missedCheckout || a.status === "MISSING_CHECKOUT") p.missout++;
  }
  for (const c of closings) P(c.userId).closings++;
  for (const g of gaps) for (const part of g.parts ?? []) if (part.userId && (part.amount ?? 0) < 0) P(part.userId).loss += -(part.amount ?? 0);

  // tên + cơ sở; bỏ hồ sơ của admin (không xét vinh danh)
  const users = await User.find({ _id: { $in: [...map.keys()].filter((k) => Types.ObjectId.isValid(k)) } }).select("name storeId adminStaff").lean();
  const storeName = new Map(stores.map((s) => [String(s._id), s.name.replace(/^TBS\s*/i, "")]));
  const people: YearPerson[] = [];
  for (const u of users) {
    if (u.adminStaff) continue;
    const p = map.get(String(u._id))!;
    p.name = u.name || "?";
    p.store = storeName.get(String(u.storeId)) ?? "";
    p.hours = Math.round(p.hours * 100) / 100;
    p.ontimePct = p.shifts >= MIN_SHIFTS_ONTIME ? Math.round(((p.shifts - p.late) / p.shifts) * 1000) / 10 : null;
    people.push(p);
  }
  people.sort((a, b) => a.name.localeCompare(b.name));

  const top = (xs: YearPerson[], sort: (a: YearPerson, b: YearPerson) => number, line: (p: YearPerson) => string) =>
    [...xs].sort(sort).slice(0, TOP).map((p) => ({ userId: p.userId, name: p.name, line: line(p) }));
  const ranks: YearSummary["ranks"] = {
    ontime: top(people.filter((p) => p.ontimePct != null), (a, b) => b.ontimePct! - a.ontimePct! || b.shifts - a.shifts, (p) => `${p.ontimePct!.toLocaleString("vi-VN")}% · ${p.late}/${p.shifts} ca muộn`),
    hours: top(people.filter((p) => p.hours > 0), (a, b) => b.hours - a.hours, (p) => `${hrs(p.hours)} · ${p.shifts} ca`),
    income: top(people.filter((p) => p.income > 0), (a, b) => b.income - a.income, (p) => vnd(p.income)),
    bonus: top(people.filter((p) => p.bonus > 0), (a, b) => b.bonus - a.bonus, (p) => vnd(p.bonus)),
    cashier: top(people.filter((p) => p.closings >= MIN_CLOSINGS), (a, b) => a.loss / a.closings - b.loss / b.closings || b.closings - a.closings, (p) => `${p.closings} ca chốt · lệch ${vnd(p.loss)}`),
    late: top(people.filter((p) => p.late > 0), (a, b) => b.late - a.late, (p) => `${p.late}/${p.shifts} ca muộn`),
    missout: top(people.filter((p) => p.missout > 0), (a, b) => b.missout - a.missout, (p) => `${p.missout} lần`),
    penalty: top(people.filter((p) => p.penalty > 0), (a, b) => b.penalty - a.penalty, (p) => vnd(p.penalty)),
    loss: top(people.filter((p) => p.loss > 0), (a, b) => b.loss - a.loss, (p) => `${vnd(p.loss)} · ${p.closings} ca chốt`),
  };
  const sum = (k: keyof YearPerson) => people.reduce((t, p) => t + (Number(p[k]) || 0), 0);
  const shifts = sum("shifts");
  const late = sum("late");
  // mục theo phạm vi đang xem + vinh danh riêng (luôn toàn chuỗi)
  const awards = await YearAward.find({ year, $or: [{ scope }, { scope: "all", category: /^custom:/ }] }).sort({ publishedAt: 1 }).lean();
  return {
    year,
    scope,
    scopeName: sid ? (storeName.get(String(sid)) ?? "?") : "Cả chuỗi",
    totals: {
      income: sum("income"),
      bonus: sum("bonus"),
      penalty: sum("penalty"),
      hours: Math.round(sum("hours")),
      shifts,
      ontimePct: shifts ? Math.round(((shifts - late) / shifts) * 1000) / 10 : null,
      late,
      missout: sum("missout"),
      loss: sum("loss"),
    },
    people,
    ranks,
    awards: awards
      .filter((a) => isCustomCat(a.category) || yearCatOf(a.category))
      .map((a) => ({
        category: a.category,
        title: a.title || yearCatOf(a.category)?.title || "",
        icon: a.icon || yearCatOf(a.category)?.icon || "🏆",
        public: !!a.public,
        message: a.message ?? "",
        bonusMonth: a.bonusMonth ?? "",
        publishedAt: a.publishedAt ? a.publishedAt.toISOString() : "",
        publishedBy: a.publishedBy ?? "",
        winners: ((a.winners ?? []) as { userId?: unknown; name?: string | null; rank?: number | null; bonus?: number | null }[]).map((w) => ({ userId: String(w.userId), name: w.name ?? "", rank: w.rank ?? 0, bonus: w.bonus ?? 0 })),
      })),
  };
}
