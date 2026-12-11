import { Types } from "mongoose";
import { ShiftClosing, Store, User } from "./models";
import { addDays, localDate, monthRange } from "./time";
import { ocrConfigured } from "./ocr";
import { aiPhotoOn } from "./ai-photo";
import { aiAllowed } from "./ai";

/** Ngày cơ sở không có lượt chốt ca nào (cả 3 ca) – key giống dòng bảng doanh thu: `${date}|${storeId}` */
export type MissingDay = { key: string; date: string; storeId: string; storeName: string };

/**
 * Ngày chưa chốt ca trong tháng: từ ngày 1 (không trước ngày cơ sở bắt đầu chốt ca trên app) tới hôm qua,
 * cơ sở không có lượt chốt ca nào có số tiền. Hôm nay đang trong ngày → không tính.
 */
export async function missingClosingDays(month: string, stores: { _id: unknown; name: string }[]): Promise<MissingDay[]> {
  const { first, last } = monthRange(month);
  const yesterday = addDays(localDate(new Date()), -1);
  const end = last < yesterday ? last : yesterday;
  if (end < first || !stores.length) return [];
  const ids = stores.map((s) => new Types.ObjectId(String(s._id)));
  const [have, starts] = await Promise.all([
    ShiftClosing.find({ storeId: { $in: ids }, workDate: { $gte: first, $lte: end }, "revenue.tm": { $ne: null } }).select("storeId workDate").lean(),
    // ngày cơ sở bắt đầu chốt ca trên app (bỏ số nhập từ Google Sheet cũ)
    ShiftClosing.aggregate<{ _id: unknown; d: string }>([
      { $match: { storeId: { $in: ids }, "imported.source": { $ne: "SHEET" } } },
      { $group: { _id: "$storeId", d: { $min: "$workDate" } } },
    ]),
  ]);
  const done = new Set(have.map((c) => `${c.workDate}|${c.storeId}`));
  const startOf = new Map(starts.map((x) => [String(x._id), x.d]));
  const out: MissingDay[] = [];
  for (const s of stores) {
    const id = String(s._id);
    const start = startOf.get(id);
    if (!start) continue; // cơ sở chưa từng chốt ca trên app
    for (let d = end; d >= first && d >= start; d = addDays(d, -1))
      if (!done.has(`${d}|${id}`)) out.push({ key: `${d}|${id}`, date: d, storeId: id, storeName: s.name.replace(/^TBS\s*/i, "") });
  }
  return out;
}

/** Dữ liệu popup chốt ca bù (form AddClosing): nhân viên từng cơ sở + có AI đọc ảnh không. */
export async function closingPopupData(storeIds: string[], adminKey: string) {
  const [stores, staff] = await Promise.all([
    Store.find({ _id: { $in: storeIds } }).select("name").lean(),
    User.find({ status: "ACTIVE", storeId: { $in: storeIds } }).select("name storeId").sort({ name: 1 }).lean(),
  ]);
  return {
    stores: stores.map((s) => ({
      id: String(s._id),
      name: s.name,
      missing: [] as string[],
      staff: staff.filter((u) => String(u.storeId) === String(s._id)).map((u) => ({ id: String(u._id), name: u.name })),
    })),
    ocrEnabled: ocrConfigured() && (await aiPhotoOn("closing")) && (await aiAllowed("closingOcr", adminKey)),
  };
}
