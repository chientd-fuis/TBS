"use server";
import { revalidatePath } from "next/cache";
import { isValidObjectId } from "mongoose";
import { connectDB } from "@/lib/db";
import { Settings, User } from "@/lib/models";
import { assertAdmin, assertPerm } from "@/lib/guards";
import { adminActor } from "@/lib/admin-session";
import { audit } from "@/lib/audit";
import { track } from "@/lib/error-log";
import { applyUserMonth, cancelUserMonth, previewUserMonth, recalcConfig, recalcMonthNow } from "@/lib/hours-recalc-server";
import { localMonth } from "@/lib/time";
import { RECALC_MODES, recalcLimits, type RecalcMode } from "@/lib/hours-recalc";
import { getSettings } from "@/lib/settings";
import { dec, errMsg, num, str, type FormState } from "./types";

/*
 * Bảng chấm công → Tính lại giờ công (từng người / hàng loạt) + Cài đặt tự động.
 * Công thức: lib/hours-recalc.ts · ghi DB: lib/hours-recalc-server.ts
 */

export type RecalcActionResult = { ok?: boolean; error?: string; done?: number; locked?: number; short?: string[] };

/** op "apply": tính lại (bỏ cờ Huỷ) · op "cancel": huỷ, giờ công về số chấm công gốc. Quyền: chấm hộ / sửa chấm công. */
async function recalcHours__(i: {
  storeId: string;
  month: string;
  userIds: string[];
  op: "apply" | "cancel";
  /** mức riêng cho các nhân viên này trong tháng: {…} = đặt · null = bỏ (về cài đặt chung) · không truyền = giữ nguyên */
  custom?: { threshold: number; maxShort: number } | null;
}): Promise<RecalcActionResult> {
  try {
    const admin = await assertPerm("attendance.edit");
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(i?.month ?? "")) return { error: "Tháng không hợp lệ" };
    if (i.custom) {
      const threshold = Math.round(Number(i.custom.threshold) * 100) / 100;
      const maxShort = Number(i.custom.maxShort);
      const lim = recalcLimits((await getSettings()).roundStepHours);
      const hv = (n: number) => String(n).replace(".", ",");
      if (!(threshold >= lim.minThreshold && threshold <= lim.maxThreshold)) return { error: `Ngưỡng chênh phải từ ${hv(lim.minThreshold)}h tới ${lim.maxThreshold}h` };
      if (!Number.isInteger(maxShort) || maxShort < 1 || maxShort > lim.maxShort) return { error: `Số phút thiếu phải từ 1 tới ${lim.maxShort} phút` };
      i.custom = { threshold, maxShort };
    }
    if (!isValidObjectId(i.storeId)) return { error: "Chọn cơ sở" };
    const ids = [...new Set((i.userIds ?? []).map(String))].filter((x) => isValidObjectId(x));
    if (!ids.length) return { error: "Chưa chọn nhân viên nào" };
    if (ids.length > 200) return { error: "Tối đa 200 nhân viên / lần" };
    await connectDB();
    // chỉ nhân viên thuộc cơ sở đang xem
    const users = await User.find({ _id: { $in: ids }, storeId: i.storeId }).select("name").lean();
    if (users.length !== ids.length) return { error: "Có nhân viên không thuộc cơ sở này – tải lại trang" };
    const actor = adminActor(admin);
    const conf = await recalcConfig();
    let done = 0;
    let locked = 0;
    const short: string[] = [];
    const log: { name: string; before?: number; after?: number }[] = [];
    for (const u of users) {
      const r = i.op === "cancel" ? await cancelUserMonth(u._id, i.month, actor.name) : await applyUserMonth(u._id, i.month, { by: actor.name, manual: true, conf, custom: i.custom });
      if (r.status === "locked") {
        locked++;
        continue;
      }
      done++;
      if (r.plan && !r.plan.enough) short.push(u.name);
      log.push({ name: u.name, before: r.plan?.before, after: r.plan?.after });
    }
    await audit(actor, i.op === "cancel" ? "attendance.hoursRecalc.cancel" : "attendance.hoursRecalc", { type: "Store", id: i.storeId }, null, {
      month: i.month,
      users: log,
      ...(i.custom !== undefined ? { custom: i.custom ?? "mặc định" } : {}),
    });
    revalidatePath("/admin/attendance");
    revalidatePath("/admin/payroll");
    if (!done && locked) return { error: "Tháng này đã trả lương – không tính lại được" };
    return { ok: true, done, locked, short };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

/** Cài đặt → Tự động tính lại giờ công (Admin Tổng). */
async function saveHoursRecalc__(_: FormState, fd: FormData): Promise<FormState> {
  try {
    const admin = await assertAdmin();
    if (admin.kind !== "OWNER") return { error: "Chỉ Admin Tổng được đổi cài đặt này" };
    const mode = str(fd.get("mode")) as RecalcMode;
    if (!RECALC_MODES.some((m) => m.v === mode)) return { error: "Chọn khi nào tự tính" };
    const threshold = Math.round(dec(fd.get("threshold"), 1) * 100) / 100;
    const maxShort = num(fd.get("maxShort"), 23);
    await connectDB();
    const lim = recalcLimits((await getSettings()).roundStepHours);
    const hv = (n: number) => String(n).replace(".", ",");
    if (!(threshold >= lim.minThreshold && threshold <= lim.maxThreshold))
      return { error: `Ngưỡng chênh phải từ ${hv(lim.minThreshold)}h (1 bước làm tròn) tới ${lim.maxThreshold}h` };
    if (!Number.isInteger(maxShort) || maxShort < 1 || maxShort > lim.maxShort)
      return { error: `Số phút thiếu phải từ 1 tới ${lim.maxShort} phút (dưới 1 bước làm tròn)` };
    const data = { hoursRecalcMode: mode, hoursRecalcThreshold: threshold, hoursRecalcMaxShort: maxShort };
    const before = await Settings.findOne({ key: "main" }).select("hoursRecalcMode hoursRecalcThreshold hoursRecalcMaxShort").lean();
    await Settings.updateOne({ key: "main" }, { $set: data });
    await audit(adminActor(admin), "settings.hoursRecalc", { type: "Settings" }, before, data);
    revalidatePath("/admin/settings");
    revalidatePath("/admin/attendance");
    return { ok: true };
  } catch (e) {
    return errMsg(e);
  }
}

/** Kết quả xem trước 1 nhân viên (bảng Tính lại giờ công – nháp, chưa ghi). */
export type RecalcPreview = { ok?: boolean; error?: string; added?: number; after?: number; gapAfter?: number; picks?: number; enough?: boolean; needed?: boolean; pickIds?: string[] };

/** Xem trước với mức riêng – chỉ đọc, không ghi DB (bảng Tính lại giờ công: thay đổi chỉ lưu khi bấm Lưu). */
async function previewRecalc__(i: { storeId: string; month: string; userId: string; custom: { threshold: number; maxShort: number } | null }): Promise<RecalcPreview> {
  try {
    await assertPerm("attendance.edit");
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(i?.month ?? "")) return { error: "Tháng không hợp lệ" };
    if (!isValidObjectId(i.userId) || !isValidObjectId(i.storeId)) return { error: "Nhân viên không hợp lệ" };
    await connectDB();
    if (!(await User.exists({ _id: i.userId, storeId: i.storeId }))) return { error: "Nhân viên không thuộc cơ sở này – tải lại trang" };
    let custom = i.custom;
    if (custom) {
      const lim = recalcLimits((await getSettings()).roundStepHours);
      const t = Math.round(Number(custom.threshold) * 100) / 100;
      const m = Number(custom.maxShort);
      if (!(t >= lim.minThreshold && t <= lim.maxThreshold) || !Number.isInteger(m) || m < 1 || m > lim.maxShort) return { error: "Mức riêng ngoài khoảng cho phép" };
      custom = { threshold: t, maxShort: m };
    }
    const p = await previewUserMonth(i.userId, i.month, custom);
    return { ok: true, added: p.added, after: p.after, gapAfter: p.gapAfter, picks: p.picks.length, enough: p.enough, needed: p.needed, pickIds: p.picks.map((x) => x.id) };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

/**
 * LƯU các thay đổi nháp của bảng Tính lại giờ công (1 lần): mỗi nhân viên 1 thao tác
 * (apply: tính lại, kèm mức riêng nếu có · cancel: huỷ). Gộp theo cùng thao tác + cùng mức riêng để ghi nhật ký gọn.
 */
async function saveRecalcDraft__(i: {
  storeId: string;
  month: string;
  items: { userId: string; op: "apply" | "cancel"; custom?: { threshold: number; maxShort: number } | null }[];
}): Promise<RecalcActionResult> {
  const items = Array.isArray(i?.items) ? i.items.slice(0, 300) : [];
  if (!items.length) return { error: "Chưa có thay đổi nào" };
  const groups = new Map<string, { op: "apply" | "cancel"; custom?: { threshold: number; maxShort: number } | null; ids: string[] }>();
  for (const it of items) {
    const k = `${it.op}|${it.custom === undefined ? "keep" : JSON.stringify(it.custom)}`;
    if (!groups.has(k)) groups.set(k, { op: it.op, ...(it.custom !== undefined ? { custom: it.custom } : {}), ids: [] });
    groups.get(k)!.ids.push(String(it.userId));
  }
  const out: Required<Pick<RecalcActionResult, "done" | "locked" | "short">> = { done: 0, locked: 0, short: [] };
  const errors: string[] = [];
  for (const g of groups.values()) {
    const r = await recalcHours__({ storeId: i.storeId, month: i.month, userIds: g.ids, op: g.op, ...(g.custom !== undefined ? { custom: g.custom } : {}) });
    if (r.error) errors.push(r.error);
    out.done += r.done ?? 0;
    out.locked += r.locked ?? 0;
    out.short.push(...(r.short ?? []));
  }
  if (errors.length && !out.done) return { error: errors[0] };
  return { ok: true, ...out, ...(errors.length ? { error: errors.join("; ") } : {}) };
}

export type RecalcNowResult = { ok?: boolean; error?: string; users?: number; changed?: number; added?: number; locked?: number; cancelled?: number };

/** Cài đặt → Tính lại ngay cả tháng (tháng hiện tại / tháng chưa trả lương) cho mọi nhân viên. */
async function recalcHoursNow__(month: string): Promise<RecalcNowResult> {
  try {
    const admin = await assertPerm("attendance.edit");
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month ?? "")) return { error: "Tháng không hợp lệ" };
    if (month > localMonth(new Date(), "Asia/Ho_Chi_Minh")) return { error: "Không tính lại tháng tương lai" };
    await connectDB();
    const actor = adminActor(admin);
    const r = await recalcMonthNow(month, actor.name);
    await audit(actor, "attendance.hoursRecalc", { type: "Settings" }, null, { month, all: true, ...r });
    revalidatePath("/admin/attendance");
    revalidatePath("/admin/payroll");
    revalidatePath("/admin/settings");
    return { ok: true, ...r };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

/* ---- Log lỗi hệ thống (lib/error-log.ts): mọi lỗi của các thao tác trong file này ---- */
export async function recalcHours(...a: Parameters<typeof recalcHours__>) { return track("Admin › Tính lại giờ công", "recalcHours", () => recalcHours__(...a)); }
export async function previewRecalc(...a: Parameters<typeof previewRecalc__>) { return track("Admin › Tính lại giờ công", "previewRecalc", () => previewRecalc__(...a)); }
export async function saveRecalcDraft(...a: Parameters<typeof saveRecalcDraft__>) { return track("Admin › Tính lại giờ công", "saveRecalcDraft", () => saveRecalcDraft__(...a)); }
export async function recalcHoursNow(...a: Parameters<typeof recalcHoursNow__>) { return track("Admin › Tính lại giờ công", "recalcHoursNow", () => recalcHoursNow__(...a)); }
export async function saveHoursRecalc(...a: Parameters<typeof saveHoursRecalc__>) { return track("Admin › Tính lại giờ công", "saveHoursRecalc", () => saveHoursRecalc__(...a)); }
