import { Types } from "mongoose";
import { connectDB } from "./db";
import { DayRevenue, ShiftClosing, ShiftTemplate, Store } from "./models";
import { dayClosing, REVENUE_KEYS, sumRevenue, type Revenue } from "./revenue";
import { sheetsConfigured, writeDayRow } from "./sheets";
import { DEFAULT_TZ, localDate } from "./time";

type Id = string | Types.ObjectId;

/** Ca đang chốt có phải ca cuối ngày của cơ sở không (ca mẫu đang dùng có giờ bắt đầu muộn nhất). */
export async function isDayEndShift(storeId: Id, shiftStart?: string | null) {
  if (!shiftStart) return false;
  const last = await ShiftTemplate.findOne({ storeId, active: true }).sort({ startTime: -1 }).select("startTime").lean();
  return !!last && shiftStart >= last.startTime;
}

/** Phiên bản cách tính doanh thu ngày – đổi số này để cron tự tính lại dữ liệu cũ. 2 = luỹ kế (lấy ca Tối). */
export const DAY_CALC_VERSION = 2;

/**
 * Doanh thu 1 ngày từ các lượt chốt ca. Chốt ca là số LUỸ KẾ (ca Chiều gồm ca Sáng, ca Tối = cả ngày)
 * → doanh thu ngày = lượt chốt ca muộn nhất (Tối; chưa chốt Tối thì ca gần nhất). Số đổi so với lần đã ghi sheet → chờ ghi lại.
 */
/**
 * quiet: dữ liệu import tháng cũ → không tạo yêu cầu bù doanh thu / cảnh báo đơn chưa thanh toán, không ghi ngược lên sheet.
 * byAdmin: admin sửa / nhập bù / xoá / import → số đổi thì đánh dấu MANUAL (chờ admin bấm "Ghi lại sheet"), cron KHÔNG tự ghi.
 */
export async function recomputeDay(storeId: Id, date: string, opts: { quiet?: boolean; byAdmin?: boolean } = {}) {
  await connectDB();
  const list = await ShiftClosing.find({ storeId, workDate: date, "revenue.tm": { $ne: null } })
    .sort({ createdAt: 1 })
    .select("revenue revenueInput note shiftName employeeName createdAt")
    .lean();
  const last = dayClosing(list);
  const total = sumRevenue(last ? [(last.revenue ?? {}) as Partial<Revenue>] : []);
  const dtMissing = !!last && last.revenue?.dt == null;
  // Ghi chú ngày (cột J): chi tiết thu chi (nếu có mô tả) + ghi chú của từng ca
  const note = [
    ...list
      .map((c) => {
        const who = c.shiftName ? `Ca ${c.shiftName}` : c.employeeName;
        const tc = c.revenueInput?.cp && /[a-zA-ZÀ-ỹ]/.test(c.revenueInput.cp) ? `TC: ${c.revenueInput.cp}` : "";
        const parts = [c === last && c.revenue?.dt == null ? "chưa có DT máy" : "", tc, c.note].filter(Boolean);
        return parts.length ? `${who}: ${parts.join("; ")}` : "";
      })
      .filter(Boolean),
  ]
    .join(" | ")
    .slice(0, 500);
  const prev = await DayRevenue.findOne({ storeId, date }).lean();
  const changed = !prev || REVENUE_KEYS.some((k) => (prev[k] ?? 0) !== total[k]) || (prev.note ?? "") !== note;
  const lastShift = last?.shiftName ?? "";
  const day = await DayRevenue.findOneAndUpdate(
    { storeId, date },
    {
      $set: {
        month: date.slice(0, 7),
        ...total,
        closings: list.length,
        lastShift,
        dtMissing,
        calcVersion: DAY_CALC_VERSION,
        note,
        // ngày mới → chờ ghi sheet; đã ghi (SENT) mà số đổi → ghi lại.
        // Không dùng $setOnInsert cho cùng path: $set + $setOnInsert "sheet.status" → MongoDB báo conflict, cả lệnh fail
        ...(opts.quiet
          ? { "sheet.status": "SENT", "sheet.range": "(import từ Google Sheet)" }
          : opts.byAdmin
            ? !prev || changed
              ? { "sheet.status": "MANUAL" }
              : {}
            : !prev || (changed && prev.sheet?.status === "SENT") ? { "sheet.status": "PENDING" } : {}),
      },
    },
    { upsert: true, returnDocument: "after" },
  ).lean();
  // ngày thiếu tiền → tạo / cập nhật yêu cầu bù doanh thu (chốt ca, admin sửa DT máy, import KiotViet đều đi qua đây)
  if (opts.quiet) return { day: day!, wasSynced: prev?.sheet?.status === "SENT", changed };
  const { syncRevenueGap } = await import("./revenue-gap");
  await syncRevenueGap(storeId, date);
  // ghi chú "25k chưa TT"… → cảnh báo đơn chưa thanh toán
  const { syncUnpaidOrders } = await import("./unpaid-order");
  await syncUnpaidOrders(storeId, date);
  return { day: day!, wasSynced: prev?.sheet?.status === "SENT", changed };
}

function friendly(e: unknown) {
  const msg = (e as { message?: string }).message ?? String(e);
  if (/DECODER routines|unsupported|PEM|private key|invalid_grant/i.test(msg))
    return "Private key của service account sai định dạng – dán lại theo hướng dẫn (nên dùng GOOGLE_SA_JSON)";
  if (/does not have permission|PERMISSION_DENIED|403/i.test(msg)) return "Service account chưa được share quyền chỉnh sửa file sheet";
  if (/Unable to parse range/i.test(msg)) return "Không ghi được vào tab tháng này (VD tab T11) – kiểm tra tab trong sheet";
  if (/Requested entity was not found|404/i.test(msg)) return "Không tìm thấy file Google Sheet – kiểm tra link";
  return msg.slice(0, 300);
}

/** Ghi 1 ngày lên Google Sheet của cơ sở. */
export async function syncDaySheet(storeId: Id, date: string) {
  await connectDB();
  const [store, day] = await Promise.all([Store.findById(storeId).lean(), DayRevenue.findOne({ storeId, date })]);
  if (!store || !day) return "FAILED" as const;
  if (!store.revenueSheetId || !sheetsConfigured()) {
    day.set("sheet", {
      ...day.toObject().sheet,
      status: "DISABLED",
      error: !sheetsConfigured() ? "Chưa cấu hình service account Google" : "Cơ sở chưa gắn Google Sheet doanh thu",
    });
    await day.save();
    return "DISABLED" as const;
  }
  try {
    const range = await writeDayRow(store, date, { dt: day.dt, tm: day.tm, tk: day.tk, cp: day.cp, grab: day.grab ?? 0, shopee: day.shopee }, day.note ?? "");
    day.set("sheet", { status: "SENT", error: "", range, attempts: (day.sheet?.attempts ?? 0) + 1, syncedAt: new Date() });
  } catch (e) {
    day.set("sheet", { ...day.toObject().sheet, status: "FAILED", error: friendly(e), attempts: (day.sheet?.attempts ?? 0) + 1 });
  }
  await day.save();
  return day.sheet!.status as "SENT" | "FAILED";
}

/**
 * Sau mỗi lượt chốt: lưu DB (tính lại doanh thu ngày). Nhân viên chốt ca Tối → tự ghi Google Sheet; ca Sáng/Chiều chỉ lưu DB.
 * Admin nhập bù (byAdmin) → không tự ghi, chờ admin bấm "Ghi lại sheet".
 */
export async function afterClosing(storeId: Id, date: string, isDayEnd: boolean, opts: { byAdmin?: boolean } = {}) {
  await recomputeDay(storeId, date, opts);
  if (isDayEnd && !opts.byAdmin) return syncDaySheet(storeId, date);
  return null;
}

/** Cron: ghi lại các ngày đã chốt ca Tối mà lần ghi sheet lúc chốt bị lỗi (mạng, quyền…). */
export async function syncPendingDays(limit = 30) {
  await connectDB();
  const today = localDate(new Date(), DEFAULT_TZ);
  const list = await DayRevenue.find({
    date: { $lt: today },
    lastShift: "Tối", // chỉ ngày đã chốt ca Tối mới ghi sheet (ghi lại nếu lần ghi lúc chốt bị lỗi)
    "sheet.status": { $in: ["PENDING", "FAILED"] },
    "sheet.attempts": { $not: { $gte: 10 } },
  })
    .sort({ date: 1 })
    .limit(limit)
    .select("storeId date")
    .lean();
  let ok = 0;
  for (const d of list) if ((await syncDaySheet(d.storeId, d.date)) === "SENT") ok++;
  return ok;
}

/** Tính lại các ngày còn theo cách tính cũ (cộng dồn 3 ca) → ghi lại Google Sheet nếu số đổi. Chạy dần mỗi lần cron. */
export async function migrateDayCalc(limit = 200) {
  await connectDB();
  const old = await DayRevenue.find({ calcVersion: { $ne: DAY_CALC_VERSION } }).sort({ date: -1 }).limit(limit).select("storeId date").lean();
  let n = 0;
  for (const d of old) {
    const { wasSynced, changed } = await recomputeDay(d.storeId, d.date);
    if (wasSynced && changed) await syncDaySheet(d.storeId, d.date).catch(() => null);
    n++;
  }
  return n;
}
