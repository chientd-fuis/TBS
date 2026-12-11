import { connectDB } from "./db";
import { Attendance, ClosingReminderSent, ShiftClosing, Store, User } from "./models";
import { sendTelegramText, telegramConfigured } from "./telegram";
import { addDays, DEFAULT_TZ, localDate, localTime, viDate, weekdayVi } from "./time";

/*
 * QUÊN CHỐT CA TỐI
 *  - Ngày "quên" = cơ sở có hoạt động (có người chấm công / đã chốt ca Sáng hoặc Chiều) nhưng chưa có lượt chốt ca Tối.
 *    Hôm nay chỉ tính khi đã qua 23:15 (giờ cơ sở). Ngày trước khi cơ sở bắt đầu chốt ca trên app không tính.
 *  - Tổng quan admin: các ngày quên trong 7 ngày gần nhất (eveningClosingGaps).
 *  - Nhóm Telegram chốt ca của cơ sở: 1 tin / cơ sở / ngày sau 23:15 (remindEveningClosing) – chạy bằng cron 23:15,
 *    kèm khi có người mở trang admin / chấm công (3 phút / lần), cron 01:00 gửi bù nếu lần trước bị lỡ.
 */

export const EVENING_CLOSING_DUE = "23:15";

export type EveningGap = { storeId: string; storeName: string; date: string; done: string[]; staff: string[] };

/** Các ngày quên chốt ca Tối, mới nhất trước. days = số ngày lùi lại (không tính hôm nay). */
export async function eveningClosingGaps(opts: { now?: Date; days?: number; storeIds?: string[] } = {}): Promise<EveningGap[]> {
  const now = opts.now ?? new Date();
  const days = opts.days ?? 7;
  await connectDB();
  const stores = await Store.find({ active: { $ne: false }, ...(opts.storeIds ? { _id: { $in: opts.storeIds } } : {}) })
    .select("name timezone")
    .lean();
  const out: EveningGap[] = [];
  for (const s of stores) {
    const tz = s.timezone || DEFAULT_TZ;
    const today = localDate(now, tz);
    const pastDue = localTime(now, tz).slice(0, 5) >= EVENING_CLOSING_DUE;
    const last = pastDue ? today : addDays(today, -1);
    const first = addDays(today, -days);
    if (last < first) continue;
    const [closings, atts, start] = await Promise.all([
      ShiftClosing.find({ storeId: s._id, workDate: { $gte: first, $lte: last } }).select("workDate shiftName").lean(),
      Attendance.find({ storeId: s._id, workDate: { $gte: first, $lte: last } }).select("workDate userId checkInAt").lean(),
      // ngày cơ sở bắt đầu chốt ca trên app (bỏ số nhập từ Google Sheet cũ)
      ShiftClosing.findOne({ storeId: s._id, "imported.source": { $ne: "SHEET" } }).sort({ workDate: 1 }).select("workDate").lean(),
    ]);
    if (!start) continue;
    const gapDays: { date: string; done: string[]; userIds: string[] }[] = [];
    for (let d = last; d >= first && d >= start.workDate; d = addDays(d, -1)) {
      const done = closings.filter((c) => c.workDate === d).map((c) => c.shiftName ?? "");
      if (done.includes("Tối")) continue;
      // người làm ca tối: vào ca từ 15:00
      const dayAtts = atts.filter((a) => a.workDate === d);
      if (!done.length && !dayAtts.length) continue; // không ai làm → không báo
      const evening = dayAtts.filter((a) => localTime(new Date(a.checkInAt), tz).slice(0, 5) >= "15:00");
      gapDays.push({ date: d, done, userIds: [...new Set(evening.map((a) => String(a.userId)))] });
    }
    if (!gapDays.length) continue;
    const users = await User.find({ _id: { $in: gapDays.flatMap((g) => g.userIds) } }).select("name").lean();
    const nameOf = new Map(users.map((u) => [String(u._id), u.name]));
    for (const g of gapDays)
      out.push({
        storeId: String(s._id),
        storeName: s.name.replace(/^TBS\s*/i, ""),
        date: g.date,
        done: ["Sáng", "Chiều"].filter((n) => g.done.includes(n)),
        staff: g.userIds.map((id) => nameOf.get(id) ?? "?"),
      });
  }
  return out.sort((a, b) => b.date.localeCompare(a.date) || a.storeName.localeCompare(b.storeName));
}

/** Nội dung tin Telegram (thuần). */
export function eveningReminderText(g: EveningGap) {
  return [
    `⚠️ CHƯA CHỐT CA TỐI`,
    `📅 Ngày: ${viDate(g.date).slice(0, 5)} (${weekdayVi(g.date)})`,
    `🏪 Cơ sở: ${g.storeName}`,
    `Đã quá ${EVENING_CLOSING_DUE} nhưng chưa có ai chốt ca Tối.${g.done.length ? ` Đã chốt: ${g.done.join(", ")}.` : ""}`,
    g.staff.length ? `👥 Làm ca tối: ${g.staff.join(", ")}` : "",
    `👉 Thu ngân ca tối vào app → Chốt ca ngay.`,
    `#quenchotca`,
  ]
    .filter(Boolean)
    .join("\n");
}

/**
 * Báo nhóm Telegram chốt ca của cơ sở: hôm nay (sau 23:15) chưa chốt ca Tối. Trước 06:00 báo bù cho hôm qua (cron lỡ).
 * Mỗi cơ sở + ngày chỉ báo 1 lần (ClosingReminderSent). Không ném lỗi.
 */
export async function remindEveningClosing(now = new Date()) {
  if (!telegramConfigured()) return { sent: 0, skipped: "telegram" };
  const gaps = await eveningClosingGaps({ now, days: 1 });
  await connectDB();
  const stores = new Map(
    (await Store.find({ _id: { $in: gaps.map((g) => g.storeId) } }).select("timezone telegramChatId").lean()).map((s) => [String(s._id), s]),
  );
  let sent = 0;
  const errors: string[] = [];
  for (const g of gaps) {
    const s = stores.get(g.storeId);
    const tz = s?.timezone || DEFAULT_TZ;
    const today = localDate(now, tz);
    const hm = localTime(now, tz).slice(0, 5);
    // hôm nay: sau 23:15 · hôm qua: chỉ báo bù trước 06:00 (không báo tin cũ vào ban ngày)
    if (!(g.date === today || (g.date === addDays(today, -1) && hm < "06:00"))) continue;
    const chatId = s?.telegramChatId || process.env.TELEGRAM_CHAT_ID || "";
    if (!chatId) continue;
    // nhận phần gửi (cron + người mở app chạy song song → không gửi trùng)
    const claimed = await ClosingReminderSent.create({ storeId: g.storeId, date: g.date }).then(
      () => true,
      () => false,
    );
    if (!claimed) continue;
    try {
      await sendTelegramText(chatId, eveningReminderText(g));
      sent++;
    } catch (e) {
      // gửi lỗi → bỏ dấu để lần sau gửi lại
      await ClosingReminderSent.deleteOne({ storeId: g.storeId, date: g.date }).catch(() => {});
      errors.push(`${g.storeName} ${g.date}: ${(e as Error).message}`);
    }
  }
  return { sent, ...(errors.length ? { error: errors.join("; ") } : {}) };
}

let lastRun = 0;
/** Chạy kèm khi có người mở trang admin / chấm công – tối đa 1 lần / 3 phút mỗi máy chủ, chỉ từ 23:15 tới 06:00, không ném lỗi. */
export async function maybeRemindEveningClosing() {
  const hm = localTime(new Date(), DEFAULT_TZ).slice(0, 5);
  if (!(hm >= EVENING_CLOSING_DUE || hm < "06:00")) return;
  if (Date.now() - lastRun < 3 * 60_000) return;
  lastRun = Date.now();
  await remindEveningClosing().catch((e: Error) => console.error("[eveningClosing]", e.message));
}
