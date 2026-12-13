"use server";
import { track } from "@/lib/error-log";
import { isValidObjectId } from "mongoose";
import { revalidatePath } from "next/cache";
import { Expense, FixedCost, Settings, Store } from "@/lib/models";
import { assertAdmin, assertPerm } from "@/lib/guards";
import { adminActor } from "@/lib/admin-session";
import { audit } from "@/lib/audit";
import { connectDB } from "@/lib/db";
import { formatExpenseCaption, isCategory } from "@/lib/finance";
import { financeChatId, sendDailyReport, sendMonthlyReport, sendWeeklyReport } from "@/lib/finance-report";
import { sendTelegramText, telegramConfigured } from "@/lib/telegram";
import { isYmd, weekStartOf, weekdayVi } from "@/lib/time";
import { evalMoneyExpr } from "@/lib/revenue";
import { CASH_KINDS } from "@/lib/cashbook";
import { dec, errMsg, str, type FormState } from "./types";

async function assertOwner() {
  const a = await assertAdmin();
  if (a.kind !== "OWNER") throw new Error("Chỉ Admin Tổng được làm thao tác này");
  return a;
}

async function deleteExpense__(_: FormState, fd: FormData): Promise<FormState> {
  try {
    const admin = await assertPerm("finance.bills");
    await connectDB();
    const id = str(fd.get("id"));
    const e = await Expense.findById(id).lean();
    if (!e) return { error: "Không tìm thấy chi phí" };
    await Expense.deleteOne({ _id: id });
    await audit(adminActor(admin), "expense.delete", { type: "Expense", id }, e, null);
    const chat = await financeChatId();
    if (telegramConfigured() && chat) {
      const store = e.storeId ? await Store.findById(e.storeId).select("name").lean() : null;
      await sendTelegramText(
        chat,
        formatExpenseCaption({ ...e, weekday: weekdayVi(e.date), storeName: store?.name, by: adminActor(admin).name, deleted: true }),
      ).catch(() => null);
    }
    revalidatePath("/admin/finance", "layout");
    return { ok: true };
  } catch (e) {
    return errMsg(e);
  }
}

/** Thêm / sửa tiền thuê nhà của 1 cơ sở (chi phí cố định duy nhất) – tính mỗi tháng, chia đều theo ngày. */
async function saveFixedCost__(_: FormState, fd: FormData): Promise<FormState> {
  try {
    const admin = await assertPerm("finance.rent");
    await connectDB();
    const id = str(fd.get("id"));
    const category = "MAT_BANG";
    const amt = evalMoneyExpr(str(fd.get("amountPerMonth")));
    const scope = "STORE";
    const storeId = str(fd.get("storeId"));
    const allocation = "REVENUE";
    const startMonth = str(fd.get("startMonth"));
    const endMonth = str(fd.get("endMonth"));
    if (!amt.ok || amt.value <= 0) return { error: "Tiền thuê / tháng không hợp lệ" };
    if (!/^\d{4}-\d{2}$/.test(startMonth)) return { error: "Chọn tháng bắt đầu" };
    if (endMonth && (!/^\d{4}-\d{2}$/.test(endMonth) || endMonth < startMonth)) return { error: "Tháng kết thúc không hợp lệ" };
    const store = storeId ? await Store.findById(storeId).select("name").lean() : null;
    if (!store) return { error: "Chọn cơ sở" };
    const name = `Tiền thuê nhà ${store.name.replace(/^TBS\s*/i, "")}`;
    const customShares: never[] = [];
    // khoảng tháng không được chồng lên khoản thuê khác của cùng cơ sở
    const others = await FixedCost.find({ storeId, ...(id ? { _id: { $ne: id } } : {}) }).lean();
    const end = endMonth || "9999-12";
    const clash = others.find((o) => o.startMonth <= end && (o.endMonth || "9999-12") >= startMonth);
    if (clash)
      return { error: `Trùng thời gian với khoản thuê từ ${clash.startMonth}${clash.endMonth ? ` đến ${clash.endMonth}` : " (đang áp dụng)"} – đặt "Đến tháng" cho khoản cũ trước` };
    const doc = {
      name,
      category,
      amountPerMonth: amt.value,
      scope,
      storeId,
      allocation,
      customShares,
      startMonth,
      endMonth: endMonth || null,
      note: str(fd.get("note")) || undefined,
    };
    const actor = adminActor(admin);
    if (id) {
      const prev = await FixedCost.findById(id).lean();
      await FixedCost.updateOne({ _id: id }, { $set: doc });
      await audit(actor, "fixedCost.update", { type: "FixedCost", id }, prev, doc);
    } else {
      const c = await FixedCost.create({ ...doc, createdBy: actor.name });
      await audit(actor, "fixedCost.create", { type: "FixedCost", id: String(c._id) }, null, doc);
    }
    revalidatePath("/admin/finance", "layout");
    return { ok: true };
  } catch (e) {
    return errMsg(e);
  }
}

async function deleteFixedCost__(_: FormState, fd: FormData): Promise<FormState> {
  try {
    const admin = await assertPerm("finance.rent");
    await connectDB();
    const id = str(fd.get("id"));
    const prev = await FixedCost.findById(id).lean();
    await FixedCost.deleteOne({ _id: id });
    await audit(adminActor(admin), "fixedCost.delete", { type: "FixedCost", id }, prev, null);
    revalidatePath("/admin/finance", "layout");
    return { ok: true };
  } catch (e) {
    return errMsg(e);
  }
}

/** Cài đặt tài chính (Admin Tổng): nhóm Telegram, bật/tắt báo cáo, % phí sàn từng cơ sở. */
async function saveFinanceSettings__(_: FormState, fd: FormData): Promise<FormState> {
  try {
    const admin = await assertPerm("finance.settings");
    await connectDB();
    const set = {
      financeChatId: str(fd.get("financeChatId")),
      financeReportDaily: fd.get("financeReportDaily") === "on",
      financeReportWeekly: fd.get("financeReportWeekly") === "on",
      financeReportMonthly: fd.get("financeReportMonthly") === "on",
      financeAiComment: fd.get("financeAiComment") === "on",
    };
    if (set.financeChatId && !/^-?\d+$/.test(set.financeChatId)) return { error: "Chat ID chỉ gồm số (nhóm thường bắt đầu bằng -100…)" };
    await Settings.updateOne({ key: "main" }, { $set: set });
    for (const s of await Store.find().select("_id").lean()) {
      const g = dec(fd.get(`grab_${s._id}`), -1);
      const sh = dec(fd.get(`shopee_${s._id}`), -1);
      if (g < 0 || g > 100 || sh < 0 || sh > 100) return { error: "Phí sàn phải từ 0 đến 100%" };
      await Store.updateOne({ _id: s._id }, { $set: { grabFeePct: g, shopeeFeePct: sh } });
    }
    await audit(adminActor(admin), "finance.settings", { type: "Settings", id: "main" }, null, set);
    revalidatePath("/admin/finance", "layout");
    return { ok: true };
  } catch (e) {
    return errMsg(e);
  }
}

async function testFinanceTelegram__(_: FormState, fd: FormData): Promise<FormState> {
  try {
    await assertPerm("finance.settings");
    const chat = str(fd.get("chatId")) || (await financeChatId());
    await sendTelegramText(chat, "✅ Tiệm Bơ Sầu – kết nối nhóm Quản lý doanh thu thành công.");
    return { ok: true };
  } catch (e) {
    return errMsg(e);
  }
}

/** Gửi ngay 1 báo cáo (gửi lại kể cả đã gửi). */
async function sendReportNow__(_: FormState, fd: FormData): Promise<FormState> {
  try {
    await assertOwner();
    const kind = str(fd.get("kind"));
    const date = str(fd.get("date"));
    if (!isYmd(date)) return { error: "Chọn ngày" };
    const st =
      kind === "weekly" ? await sendWeeklyReport(weekStartOf(date), true) : kind === "monthly" ? await sendMonthlyReport(date.slice(0, 7), true) : await sendDailyReport(date, true);
    if (st === "DISABLED") return { error: "Chưa cấu hình bot Telegram hoặc chat ID nhóm Quản lý doanh thu" };
    if (st === "FAILED") return { error: "Gửi lỗi – kiểm tra bot đã ở trong nhóm chưa" };
    return { ok: true };
  } catch (e) {
    return errMsg(e);
  }
}

/* ===== Sổ quỹ: nộp tiền mặt vào tài khoản / rút tài khoản ra tiền mặt (chỉ Admin Tổng – doanh thu không đổi) ===== */
async function saveCashTransfer__(_: FormState, fd: FormData): Promise<FormState> {
  try {
    const admin = await assertOwner();
    await connectDB();
    const { CashTransfer } = await import("@/lib/models");
    const storeId = str(fd.get("storeId"));
    const date = str(fd.get("date"));
    const k = CASH_KINDS.find((x) => x.value === str(fd.get("kind")));
    const amt = evalMoneyExpr(str(fd.get("amount")));
    if (storeId && !(isValidObjectId(storeId) && (await Store.exists({ _id: storeId })))) return { error: "Chọn cơ sở" };
    if (!isYmd(date)) return { error: "Chọn ngày" };
    if (!k) return { error: "Chọn loại phiếu" };
    if (!amt.ok || amt.value <= 0) return { error: "Số tiền không hợp lệ" };
    const doc = {
      ...(storeId ? { storeId } : {}),
      date,
      month: date.slice(0, 7),
      kind: k.kind,
      ...(k.account ? { account: k.account } : {}),
      amount: Math.round(amt.value),
      ...(k.value === "ADD_TM" && fd.get("counted") ? { counted: true } : {}),
      note: str(fd.get("note")).slice(0, 200),
      createdBy: adminActor(admin).name,
    };
    // sửa phiếu (kể cả tháng trước) → số tồn các tháng sau tự tính lại (sổ quỹ tính từ toàn bộ phiếu)
    const id = str(fd.get("id"));
    if (id) {
      const old = isValidObjectId(id) ? await CashTransfer.findById(id).lean() : null;
      if (!old || (old.kind !== "TAKE" && old.kind !== "ADD")) return { error: "Không tìm thấy phiếu" };
      if (k.kind !== "TAKE" && k.kind !== "ADD") return { error: "Chọn loại phiếu" };
      const counted = k.value === "ADD_TM" && !!fd.get("counted");
      const { counted: _c, createdBy: _b, ...set } = doc as typeof doc & { counted?: boolean };
      await CashTransfer.updateOne(
        { _id: id },
        { $set: { ...set, ...(counted ? { counted: true } : {}) }, $unset: { ...(counted ? {} : { counted: 1 }), ...(storeId ? {} : { storeId: 1 }) } },
      );
      await audit(adminActor(admin), "cash.transfer.update", { type: "CashTransfer", id }, old, doc);
      revalidatePath("/admin/finance", "layout");
      return { ok: true };
    }
    const c = await CashTransfer.create(doc);
    await audit(adminActor(admin), "cash.transfer.create", { type: "CashTransfer", id: String(c._id) }, null, doc);
    revalidatePath("/admin/finance", "layout");
    return { ok: true };
  } catch (e) {
    return errMsg(e);
  }
}

async function deleteCashTransfer__(_: FormState, fd: FormData): Promise<FormState> {
  try {
    const admin = await assertOwner();
    await connectDB();
    const { CashTransfer } = await import("@/lib/models");
    const c = await CashTransfer.findById(str(fd.get("id"))).lean();
    if (!c) return { error: "Không tìm thấy phiếu" };
    await CashTransfer.deleteOne({ _id: c._id });
    await audit(adminActor(admin), "cash.transfer.delete", { type: "CashTransfer", id: String(c._id) }, c, null);
    revalidatePath("/admin/finance", "layout");
    return { ok: true };
  } catch (e) {
    return errMsg(e);
  }
}

/**
 * Phiếu chi (sổ quỹ): admin bỏ tiền túi chi trước (quảng cáo, phát sinh ca, thuế, sửa chữa), cuối kỳ tất toán.
 * Lưu là 1 khoản chi phí (Expense, paidFrom ADVANCE) → tính vào chi phí lãi lỗ theo ngày chi;
 * sổ quỹ chỉ trừ TM / TK khi đã tất toán (ngày tất toán). Chỉ Admin Tổng.
 */
async function saveAdvance__(_: FormState, fd: FormData): Promise<FormState> {
  try {
    const admin = await assertOwner();
    await connectDB();
    const { ADVANCE_CATEGORIES } = await import("@/lib/finance");
    const date = str(fd.get("date"));
    const category = str(fd.get("category"));
    const amt = evalMoneyExpr(str(fd.get("amount")));
    if (!isYmd(date)) return { error: "Chọn ngày" };
    if (!ADVANCE_CATEGORIES.some((c) => c.key === category)) return { error: "Chọn mục chi" };
    if (!amt.ok || amt.value <= 0) return { error: "Số tiền không hợp lệ" };
    const doc = {
      date,
      month: date.slice(0, 7),
      amount: Math.round(amt.value),
      category,
      items: str(fd.get("note")).slice(0, 300) || undefined,
      scope: "SHARED",
      allocation: "REVENUE",
      paidFrom: "ADVANCE",
      countInCost: true,
    };
    const actor = adminActor(admin);
    const id = str(fd.get("id"));
    if (id) {
      const old = isValidObjectId(id) ? await Expense.findById(id).lean() : null;
      if (!old || old.paidFrom !== "ADVANCE") return { error: "Không tìm thấy phiếu chi" };
      await Expense.updateOne({ _id: id }, { $set: { ...doc, updatedBy: actor.name } });
      await audit(actor, "expense.update", { type: "Expense", id }, old, doc);
    } else {
      const c = await Expense.create({ ...doc, createdBy: actor.name, telegram: { status: "DISABLED" } });
      await audit(actor, "expense.create", { type: "Expense", id: String(c._id) }, null, doc);
    }
    revalidatePath("/admin/finance", "layout");
    return { ok: true };
  } catch (e) {
    return errMsg(e);
  }
}

/** Tất toán phiếu chi: trả lại admin từ tiền mặt (TM) / tài khoản (TK) vào ngày chọn · account trống = huỷ tất toán. */
async function settleAdvance__(_: FormState, fd: FormData): Promise<FormState> {
  try {
    const admin = await assertOwner();
    await connectDB();
    const id = str(fd.get("id"));
    const account = str(fd.get("account"));
    const date = str(fd.get("date"));
    const old = isValidObjectId(id) ? await Expense.findById(id).lean() : null;
    if (!old || old.paidFrom !== "ADVANCE") return { error: "Không tìm thấy phiếu chi" };
    const actor = adminActor(admin);
    if (!account) {
      await Expense.updateOne({ _id: id }, { $unset: { settle: 1 } });
    } else {
      if (account !== "TM" && account !== "TK") return { error: "Chọn tiền mặt hoặc tài khoản" };
      if (!isYmd(date)) return { error: "Chọn ngày tất toán" };
      await Expense.updateOne({ _id: id }, { $set: { settle: { account, date, by: actor.name } } });
    }
    await audit(actor, "expense.update", { type: "Expense", id }, { settle: old.settle ?? null }, { settle: account ? { account, date } : null });
    revalidatePath("/admin/finance", "layout");
    return { ok: true };
  } catch (e) {
    return errMsg(e);
  }
}

async function deleteAdvance__(_: FormState, fd: FormData): Promise<FormState> {
  try {
    const admin = await assertOwner();
    await connectDB();
    const id = str(fd.get("id"));
    const old = isValidObjectId(id) ? await Expense.findById(id).lean() : null;
    if (!old || old.paidFrom !== "ADVANCE") return { error: "Không tìm thấy phiếu chi" };
    await Expense.deleteOne({ _id: id });
    await audit(adminActor(admin), "expense.delete", { type: "Expense", id }, old, null);
    revalidatePath("/admin/finance", "layout");
    return { ok: true };
  } catch (e) {
    return errMsg(e);
  }
}

/** Sổ quỹ → Đếm tiền: tích / bỏ tích "đã lấy & đếm tiền mặt" ngày đó của cơ sở (Admin Tổng). */
async function setCashCount__(storeId: string, date: string, counted: boolean): Promise<FormState> {
  try {
    const admin = await assertOwner();
    if (!isValidObjectId(storeId) || !isYmd(date)) return { error: "Ngày / cơ sở không hợp lệ" };
    await connectDB();
    const { CashCount } = await import("@/lib/models");
    const actor = adminActor(admin);
    if (counted) await CashCount.updateOne({ storeId, date }, { $set: { countedAt: new Date(), countedBy: actor.name } }, { upsert: true });
    else await CashCount.deleteOne({ storeId, date });
    await audit(actor, counted ? "cash.count" : "cash.uncount", { type: "CashCount", id: `${storeId}|${date}` }, null, { storeId, date });
    revalidatePath("/admin/finance/cashbook", "layout");
    return { ok: true };
  } catch (e) {
    return errMsg(e);
  }
}

/** Bổ sung vốn tiền mặt: đánh dấu đã lấy / chưa lấy (cộng vào tiền thực tế đang cầm). */
async function toggleTransferCounted__(_: FormState, fd: FormData): Promise<FormState> {
  try {
    const admin = await assertOwner();
    await connectDB();
    const { CashTransfer } = await import("@/lib/models");
    const c = await CashTransfer.findById(str(fd.get("id"))).lean();
    if (!c || c.kind !== "ADD" || c.account !== "TM") return { error: "Chỉ phiếu bổ sung vốn tiền mặt" };
    const counted = !c.counted;
    await CashTransfer.updateOne({ _id: c._id }, counted ? { $set: { counted: true } } : { $unset: { counted: 1 } });
    await audit(adminActor(admin), counted ? "cash.count" : "cash.uncount", { type: "CashTransfer", id: String(c._id) }, null, { amount: c.amount, date: c.date });
    revalidatePath("/admin/finance", "layout");
    return { ok: true };
  } catch (e) {
    return errMsg(e);
  }
}

/**
 * Đếm tiền: tiền mặt đếm thực tế không khớp chốt ca → sửa tiền mặt ca chốt cuối ngày đó + lưu cảnh báo Thiếu / Thừa
 * (mọi admin thấy ở Chốt ca / Đếm tiền), đánh dấu luôn ngày đó đã đếm. Nhập lại đúng số chốt ca gốc = bỏ cảnh báo.
 */
async function recountDayCash__(_: FormState, fd: FormData): Promise<FormState> {
  try {
    const admin = await assertOwner();
    const storeId = str(fd.get("storeId"));
    const date = str(fd.get("date"));
    if (!isValidObjectId(storeId) || !isYmd(date)) return { error: "Ngày / cơ sở không hợp lệ" };
    const amt = evalMoneyExpr(str(fd.get("counted")));
    if (!amt.ok || amt.value < 0) return { error: "Số tiền không hợp lệ" };
    await connectDB();
    const { CashCount, ShiftClosing } = await import("@/lib/models");
    const { dayClosing } = await import("@/lib/revenue");
    const { recountCash, mismatchText } = await import("@/lib/cashbook");
    const { recomputeDay } = await import("@/lib/day-revenue");
    const list = await ShiftClosing.find({ storeId, workDate: date, "revenue.tm": { $ne: null } });
    const last = dayClosing(list);
    if (!last) return { error: "Ngày này chưa có chốt ca có tiền mặt" };
    // Đếm tiền hiện số chốt ca gốc (phiếu nộp / rút không trừ vào ngày) → số đếm = tiền mặt mới của ca cuối
    const closingTm = Number(last.revenue?.tm ?? 0);
    const prev = last.cashMismatch?.original;
    const r = recountCash({ counted: Math.round(amt.value), dayTm: closingTm, closingTm, original: typeof prev === "number" ? prev : null });
    const actor = adminActor(admin);
    last.set("revenue.tm", r.newTm);
    last.set("revenueInput.tm", r.newTm.toLocaleString("vi-VN"));
    last.set("cashFloat", 0); // đếm lại = số tiền mặt cuối cùng (không còn trừ két)
    if (r.diff) last.set("cashMismatch", { diff: r.diff, original: r.original, at: new Date(), by: actor.name });
    else last.set("cashMismatch", undefined);
    await last.save();
    await CashCount.updateOne({ storeId, date }, { $set: { countedAt: new Date(), countedBy: actor.name } }, { upsert: true });
    await audit(actor, "cash.recount", { type: "ShiftClosing", id: String(last._id) }, { tm: closingTm }, { tm: r.newTm, mismatch: mismatchText(r.diff) || "khớp" });
    await recomputeDay(last.storeId, date, { byAdmin: true }); // không tự ghi sheet – chờ bấm "Ghi lại sheet"
    revalidatePath("/admin/finance", "layout");
    revalidatePath("/admin/closings");
    return { ok: true };
  } catch (e) {
    return errMsg(e);
  }
}

/* ---- Log lỗi hệ thống (lib/error-log.ts): mọi lỗi của các thao tác trong file này ---- */
export async function deleteExpense(...a: Parameters<typeof deleteExpense__>) { return track("Admin › Tài chính", "deleteExpense", () => deleteExpense__(...a)); }
export async function saveFixedCost(...a: Parameters<typeof saveFixedCost__>) { return track("Admin › Tài chính", "saveFixedCost", () => saveFixedCost__(...a)); }
export async function deleteFixedCost(...a: Parameters<typeof deleteFixedCost__>) { return track("Admin › Tài chính", "deleteFixedCost", () => deleteFixedCost__(...a)); }
export async function saveFinanceSettings(...a: Parameters<typeof saveFinanceSettings__>) { return track("Admin › Tài chính", "saveFinanceSettings", () => saveFinanceSettings__(...a)); }
export async function testFinanceTelegram(...a: Parameters<typeof testFinanceTelegram__>) { return track("Admin › Tài chính", "testFinanceTelegram", () => testFinanceTelegram__(...a)); }
export async function sendReportNow(...a: Parameters<typeof sendReportNow__>) { return track("Admin › Tài chính", "sendReportNow", () => sendReportNow__(...a)); }
export async function saveCashTransfer(...a: Parameters<typeof saveCashTransfer__>) { return track("Admin › Tài chính", "saveCashTransfer", () => saveCashTransfer__(...a)); }
export async function deleteCashTransfer(...a: Parameters<typeof deleteCashTransfer__>) { return track("Admin › Tài chính", "deleteCashTransfer", () => deleteCashTransfer__(...a)); }
export async function saveAdvance(...a: Parameters<typeof saveAdvance__>) { return track("Admin › Tài chính", "saveAdvance", () => saveAdvance__(...a)); }
export async function settleAdvance(...a: Parameters<typeof settleAdvance__>) { return track("Admin › Tài chính", "settleAdvance", () => settleAdvance__(...a)); }
export async function deleteAdvance(...a: Parameters<typeof deleteAdvance__>) { return track("Admin › Tài chính", "deleteAdvance", () => deleteAdvance__(...a)); }
export async function setCashCount(...a: Parameters<typeof setCashCount__>) { return track("Admin › Tài chính", "setCashCount", () => setCashCount__(...a)); }
export async function toggleTransferCounted(...a: Parameters<typeof toggleTransferCounted__>) { return track("Admin › Tài chính", "toggleTransferCounted", () => toggleTransferCounted__(...a)); }
export async function recountDayCash(...a: Parameters<typeof recountDayCash__>) { return track("Admin › Tài chính", "recountDayCash", () => recountDayCash__(...a)); }
