"use server";
import { track } from "@/lib/error-log";
import { goodsChatId } from "@/lib/goods-server";
import { revalidatePath } from "next/cache";
import { Store } from "@/lib/models";
import { assertAdmin, assertOwner, assertPerm } from "@/lib/guards";
import { adminActor } from "@/lib/admin-session";
import { audit } from "@/lib/audit";
import { deliverClosing } from "@/lib/closing";
import { sendTelegramText } from "@/lib/telegram";
import { errMsg, str, type FormState } from "./types";

async function resendClosing__(_: FormState, fd: FormData): Promise<FormState> {
  try {
    const admin = await assertAdmin();
    const id = str(fd.get("id"));
    const st = await deliverClosing(id);
    await audit(adminActor(admin), "closing.resend", { type: "ShiftClosing", id }, null, { status: st });
    revalidatePath("/admin/closings");
    revalidatePath("/admin/finance", "layout");
    return st === "SENT" ? { ok: true } : { error: "Gửi chưa được – xem lỗi ở cột Telegram" };
  } catch (e) {
    return errMsg(e);
  }
}

/** Gửi tin nhắn thử vào nhóm Telegram của cơ sở (kiểm tra bot token / chat ID). */
async function testTelegram__(_: FormState, fd: FormData): Promise<FormState> {
  try {
    await assertPerm("stores");
    const store = await Store.findById(str(fd.get("storeId"))).lean();
    const kind = str(fd.get("kind"));
    const chatId =
      kind === "attendance"
        ? store?.telegramAttendanceChatId || process.env.TELEGRAM_ATTENDANCE_CHAT_ID || ""
        : kind === "goods"
          ? goodsChatId(store)
          : str(fd.get("chatId")) || store?.telegramChatId || process.env.TELEGRAM_CHAT_ID || "";
    const what = kind === "attendance" ? "chấm công" : kind === "goods" ? "nhận hàng" : "chốt ca";
    await sendTelegramText(chatId, `✅ Tiệm Bơ Sầu – kết nối nhóm ${what} cho ${store?.name ?? "cơ sở"} thành công.`);
    return { ok: true };
  } catch (e) {
    return errMsg(e);
  }
}

/** Ghi lại doanh thu 1 ngày lên Google Sheet (admin bấm tay). */
async function syncDayRevenue__(_: FormState, fd: FormData): Promise<FormState> {
  try {
    const admin = await assertOwner();
    const storeId = str(fd.get("storeId"));
    const date = str(fd.get("date"));
    const { recomputeDay, syncDaySheet } = await import("@/lib/day-revenue");
    await recomputeDay(storeId, date);
    const st = await syncDaySheet(storeId, date);
    await audit(adminActor(admin), "revenue.sheetSync", { type: "Store", id: storeId }, null, { date, status: st });
    revalidatePath("/admin/closings");
    revalidatePath("/admin/finance", "layout");
    return st === "SENT" ? { ok: true } : { error: "Chưa ghi được – xem lỗi ở cột Google Sheet" };
  } catch (e) {
    return errMsg(e);
  }
}

/** Admin sửa số liệu doanh thu của 1 lượt chốt ca → cộng lại ngày (ngày đã ghi sheet thì ghi lại). */
async function editClosingRevenue__(_: FormState, fd: FormData): Promise<FormState> {
  try {
    const admin = await assertPerm("closing.edit");
    const id = str(fd.get("id"));
    const { ShiftClosing } = await import("@/lib/models");
    const { evalMoneyExpr, REVENUE_KEYS } = await import("@/lib/revenue");
    const { recomputeDay, syncDaySheet } = await import("@/lib/day-revenue");
    const c = await ShiftClosing.findById(id);
    if (!c) return { error: "Không tìm thấy lượt chốt ca" };
    const before = c.toObject().revenue;
    const revenue: Record<string, number | null> = {};
    const revenueInput: Record<string, string> = {};
    for (const k of REVENUE_KEYS) {
      const raw = str(fd.get(k));
      const r = evalMoneyExpr(raw);
      if (!r.ok) return { error: `Ô ${k} có khoản không có số tiền` };
      if (k !== "cp" && r.value < 0) return { error: "Số tiền không được âm" };
      revenue[k] = k === "dt" && !raw ? null : r.value; // DT máy để trống = chưa có
      revenueInput[k] = raw;
    }
    // NV đã tích "gồm tiền két": form admin hiện TM đã trừ két. Admin không đổi TM → giữ số đếm gốc + mức trừ két;
    // admin nhập TM khác → số admin nhập là số cuối cùng, bỏ trừ két.
    const ket = c.cashFloat || 0;
    const ketKept = !!ket && revenue.tm === (before?.tm ?? null);
    if (ketKept) revenueInput.tm = c.revenueInput?.tm || String((revenue.tm ?? 0) + ket);
    c.set({ revenue, revenueInput, revenueEditedBy: adminActor(admin).name, revenueEditedByOwner: admin.kind === "OWNER", ...(ket && !ketKept ? { cashFloat: 0 } : {}) });
    await c.save();
    await audit(adminActor(admin), "closing.revenue.edit", { type: "ShiftClosing", id }, before, revenue);
    const { wasSynced, changed } = await recomputeDay(c.storeId, c.workDate);
    if (wasSynced && changed) await syncDaySheet(c.storeId, c.workDate);
    revalidatePath("/admin/closings");
    revalidatePath("/admin/finance", "layout");
    return { ok: true };
  } catch (e) {
    return errMsg(e);
  }
}

/** Kiểm tra quyền ghi Google Sheet + tab tháng hiện tại của cơ sở. */
async function testRevenueSheet__(_: FormState, fd: FormData): Promise<FormState> {
  try {
    await assertPerm("stores");
    const store = await Store.findById(str(fd.get("storeId"))).lean();
    if (!store) return { error: "Không tìm thấy cơ sở" };
    const { checkSheet } = await import("@/lib/sheets");
    const { localMonth } = await import("@/lib/time");
    const r = await checkSheet(store, localMonth(new Date(), store.timezone || undefined));
    if (!r.hasTab) return { error: `Kết nối được file "${r.title}" nhưng chưa có tab "${r.tab}" (đang có: ${r.tabs.join(", ")})` };
    return { ok: true };
  } catch (e) {
    const msg = (e as Error).message;
    if (/DECODER routines|unsupported|PEM|private key|invalid_grant/i.test(msg))
      return { error: "Private key của service account sai định dạng – dán lại (nên dùng biến GOOGLE_SA_JSON chứa nguyên file JSON)" };
    return { error: /permission|403/i.test(msg) ? "Service account chưa được share quyền chỉnh sửa file sheet" : msg };
  }
}

/** Xoá hẳn 1 lượt chốt ca → cộng lại doanh thu ngày (ngày đã ghi sheet thì ghi lại số mới). */
async function deleteClosing__(_: FormState, fd: FormData): Promise<FormState> {
  try {
    const admin = await assertPerm("closing.edit");
    const id = str(fd.get("id"));
    const { ShiftClosing, DayRevenue } = await import("@/lib/models");
    const { recomputeDay, syncDaySheet } = await import("@/lib/day-revenue");
    const c = await ShiftClosing.findById(id).lean();
    if (!c) return { error: "Không tìm thấy lượt chốt ca" };
    await ShiftClosing.deleteOne({ _id: id });
    await audit(adminActor(admin), "closing.delete", { type: "ShiftClosing", id }, c, null);
    const { day, wasSynced, changed } = await recomputeDay(c.storeId, c.workDate);
    if (wasSynced && changed) await syncDaySheet(c.storeId, c.workDate);
    else if (!day.closings && !wasSynced) await DayRevenue.deleteOne({ _id: day._id }); // ngày không còn lượt chốt nào
    revalidatePath("/admin/closings");
    revalidatePath("/admin/finance", "layout");
    return { ok: true };
  } catch (e) {
    return errMsg(e);
  }
}

/**
 * Admin bấm tay ghi Google Sheet từ 1 lượt chốt ca BẤT KỲ (Sáng / Chiều / Tối / ngoài ca).
 * Sheet ghi 1 dòng / ngày theo số LUỸ KẾ → ghi số của lượt chốt mới nhất trong ngày (đến thời điểm hiện tại).
 */
async function syncClosingSheet__(_: FormState, fd: FormData): Promise<FormState> {
  try {
    const admin = await assertAdmin();
    const id = str(fd.get("id"));
    const { ShiftClosing } = await import("@/lib/models");
    const { recomputeDay, syncDaySheet } = await import("@/lib/day-revenue");
    const c = await ShiftClosing.findById(id).select("storeId workDate shiftName revenue").lean();
    if (!c) return { error: "Không tìm thấy lượt chốt ca" };
    if (c.revenue?.tm == null) return { error: "Lượt chốt này chưa có số liệu doanh thu – bấm \"Sửa số liệu\" để nhập trước" };
    const { day } = await recomputeDay(c.storeId, c.workDate);
    const st = await syncDaySheet(c.storeId, c.workDate);
    await audit(adminActor(admin), "closing.sheetSync", { type: "ShiftClosing", id }, null, { date: c.workDate, shift: c.shiftName, lastShift: day.lastShift, status: st });
    revalidatePath("/admin/closings");
    revalidatePath("/admin/finance", "layout");
    if (st === "SENT") return { ok: true };
    const { DayRevenue } = await import("@/lib/models");
    const err = (await DayRevenue.findById(day._id).select("sheet").lean())?.sheet?.error;
    return { error: `Chưa ghi được${err ? `: ${err}` : ""}` };
  } catch (e) {
    return errMsg(e);
  }
}

/* ---- Log lỗi hệ thống (lib/error-log.ts): mọi lỗi của các thao tác trong file này ---- */
export async function resendClosing(...a: Parameters<typeof resendClosing__>) { return track("Admin › Chốt ca", "resendClosing", () => resendClosing__(...a)); }
export async function testTelegram(...a: Parameters<typeof testTelegram__>) { return track("Admin › Chốt ca", "testTelegram", () => testTelegram__(...a)); }
export async function syncDayRevenue(...a: Parameters<typeof syncDayRevenue__>) { return track("Admin › Chốt ca", "syncDayRevenue", () => syncDayRevenue__(...a)); }
export async function editClosingRevenue(...a: Parameters<typeof editClosingRevenue__>) { return track("Admin › Chốt ca", "editClosingRevenue", () => editClosingRevenue__(...a)); }
export async function testRevenueSheet(...a: Parameters<typeof testRevenueSheet__>) { return track("Admin › Chốt ca", "testRevenueSheet", () => testRevenueSheet__(...a)); }
export async function deleteClosing(...a: Parameters<typeof deleteClosing__>) { return track("Admin › Chốt ca", "deleteClosing", () => deleteClosing__(...a)); }
export async function syncClosingSheet(...a: Parameters<typeof syncClosingSheet__>) { return track("Admin › Chốt ca", "syncClosingSheet", () => syncClosingSheet__(...a)); }
