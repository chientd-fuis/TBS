"use server";
import { track } from "@/lib/error-log";
import { revalidatePath } from "next/cache";
import { Types } from "mongoose";
import { connectDB } from "@/lib/db";
import { assertOwner, assertPerm } from "@/lib/guards";
import { adminActor } from "@/lib/admin-session";
import { audit } from "@/lib/audit";
import { BonusPenalty, User, YearAward, YearAwardSeen } from "@/lib/models";
import { isMonthLocked } from "@/lib/attendance";
import { computeYearSummary } from "@/lib/year-summary";
import { isCustomCat, yearCatOf, type YearSummary } from "@/lib/year-award-meta";

const YEAR_RE = /^\d{4}$/;
const MONTH_RE = /^\d{4}-\d{2}$/;

/** Bấm "Xem tổng kết năm" mới tính (không tải sẵn khi mở Bảng lương). */
async function loadYearSummary__(year: string, scope: string): Promise<{ data?: YearSummary; error?: string }> {
  await assertPerm("payroll");
  if (!YEAR_RE.test(year)) return { error: "Năm không hợp lệ" };
  if (scope !== "all" && !Types.ObjectId.isValid(scope)) return { error: "Cơ sở không hợp lệ" };
  return { data: await computeYearSummary(year, scope) };
}

export type PublishInput = {
  year: string;
  scope: string;
  category: string;
  winners: { userId: string; rank: number; bonus: number }[];
  bonusMonth: string;
  public: boolean;
  message: string;
  /** category "custom" = vinh danh riêng: tên + icon admin đặt, áp dụng toàn chuỗi */
  title?: string;
  icon?: string;
};

/**
 * Công bố 1 mục (chỉ Admin Tổng, chỉ mục tích cực): kèm thưởng → tạo khoản Thưởng vào bảng lương tháng đã chọn;
 * công khai → popup cho toàn nhân viên (cả chuỗi / nhân viên cơ sở đó), mỗi người thấy 1 lần.
 */
async function publishYearAward__(input: PublishInput): Promise<{ ok?: boolean; error?: string }> {
  const admin = await assertOwner();
  await connectDB();
  const custom = input.category === "custom";
  const builtin = yearCatOf(input.category);
  if (!custom && !builtin) return { error: "Mục này không công bố được" };
  if (!YEAR_RE.test(input.year)) return { error: "Năm không hợp lệ" };
  // mục có sẵn: admin sửa được tên giải (mục "cho vui" mặc định tên giải vui)
  const title = String(input.title ?? "").trim().slice(0, 60) || (custom ? "" : builtin!.title);
  if (custom && title.length < 2) return { error: "Nhập tên vinh danh" };
  const icon = custom ? String(input.icon ?? "").trim().slice(0, 8) || "🌟" : builtin!.icon;
  const cat = { key: custom ? `custom:${Date.now().toString(36)}` : builtin!.key, title, icon };
  const scope = custom ? "all" : input.scope; // vinh danh riêng: toàn chuỗi
  const winners = (input.winners ?? []).filter((w) => Types.ObjectId.isValid(w.userId)).slice(0, custom ? 30 : 10);
  if (!winners.length) return { error: "Chọn ít nhất 1 người được vinh danh" };
  const withBonus = winners.filter((w) => Math.round(Number(w.bonus) || 0) > 0);
  if (withBonus.some((w) => Number(w.bonus) < 0 || Number(w.bonus) > 100_000_000)) return { error: "Tiền thưởng không hợp lệ" };
  if (withBonus.length && !MONTH_RE.test(input.bonusMonth)) return { error: "Chọn tháng lương ghi khoản thưởng" };
  if (await YearAward.exists({ year: input.year, scope, category: cat.key })) return { error: "Mục này đã công bố – huỷ công bố trước nếu muốn làm lại" };

  const users = new Map((await User.find({ _id: { $in: winners.map((w) => w.userId) } }).select("name storeId").lean()).map((u) => [String(u._id), u]));
  // tháng lương đã trả → không thêm thưởng được
  for (const w of withBonus) {
    const u = users.get(w.userId);
    if (!u?.storeId) return { error: "Nhân viên không thuộc cơ sở nào" };
    if (await isMonthLocked(u.storeId, input.bonusMonth, u._id)) return { error: `Bảng lương tháng ${input.bonusMonth} của ${u.name} đã trả – chọn tháng khác` };
  }
  const actor = adminActor(admin);
  const saved = [];
  for (const w of winners) {
    const u = users.get(w.userId);
    if (!u) continue;
    const bonus = Math.round(Number(w.bonus) || 0);
    let bonusId: Types.ObjectId | undefined;
    if (bonus > 0) {
      const bp = await BonusPenalty.create({
        userId: u._id,
        storeId: u.storeId,
        kind: "BONUS",
        date: `${input.bonusMonth}-01`,
        month: input.bonusMonth,
        amountVnd: bonus,
        content: `Tổng kết năm ${input.year} – ${cat.title}${w.rank ? ` (hạng ${w.rank})` : ""}`.slice(0, 200),
        createdBy: actor.name,
      });
      bonusId = bp._id;
    }
    saved.push({ userId: u._id, name: u.name, rank: w.rank, bonus, bonusId });
  }
  await YearAward.create({
    year: input.year,
    scope,
    category: cat.key,
    ...(custom ? { title: cat.title, icon: cat.icon } : cat.title !== builtin!.title ? { title: cat.title } : {}),
    winners: saved,
    bonusMonth: withBonus.length ? input.bonusMonth : undefined,
    public: !!input.public,
    message: String(input.message ?? "").slice(0, 300),
    publishedAt: new Date(),
    publishedBy: actor.name,
  });
  await audit(actor, "yearAward.publish", { type: "YearAward", id: `${input.year}|${scope}|${cat.key}` }, null, {
    title: cat.title,
    winners: saved.map((s) => ({ name: s.name, rank: s.rank, bonus: s.bonus })),
    public: !!input.public,
  });
  revalidatePath("/admin/payroll");
  revalidatePath("/", "layout");
  return { ok: true };
}

/** Huỷ công bố: gỡ popup + xoá khoản thưởng đã tạo (tháng lương chưa trả). */
async function unpublishYearAward__(year: string, scope: string, category: string): Promise<{ ok?: boolean; error?: string; kept?: number }> {
  const admin = await assertOwner();
  await connectDB();
  // vinh danh riêng luôn lưu ở phạm vi toàn chuỗi
  const a = await YearAward.findOne({ year, scope: isCustomCat(category) ? "all" : scope, category });
  if (!a) return { error: "Mục này chưa công bố" };
  let kept = 0;
  for (const w of a.winners ?? []) {
    if (!w.bonusId) continue;
    const bp = await BonusPenalty.findById(w.bonusId).lean();
    if (!bp) continue;
    if (await isMonthLocked(bp.storeId, bp.month, bp.userId)) {
      kept++; // tháng đã trả lương → giữ khoản thưởng
      continue;
    }
    await BonusPenalty.deleteOne({ _id: bp._id });
  }
  await YearAwardSeen.deleteMany({ awardId: a._id });
  await a.deleteOne();
  await audit(adminActor(admin), "yearAward.unpublish", { type: "YearAward", id: `${year}|${scope}|${category}` }, null, { keptBonus: kept });
  revalidatePath("/admin/payroll");
  return { ok: true, kept };
}

/* ---- Log lỗi hệ thống (lib/error-log.ts) ---- */
export async function loadYearSummary(...a: Parameters<typeof loadYearSummary__>) { return track("Admin › Bảng lương", "loadYearSummary", () => loadYearSummary__(...a)); }
export async function publishYearAward(...a: Parameters<typeof publishYearAward__>) { return track("Admin › Bảng lương", "publishYearAward", () => publishYearAward__(...a)); }
export async function unpublishYearAward(...a: Parameters<typeof unpublishYearAward__>) { return track("Admin › Bảng lương", "unpublishYearAward", () => unpublishYearAward__(...a)); }
