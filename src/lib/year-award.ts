import { Types } from "mongoose";
import { connectDB } from "./db";
import { YearAward, YearAwardSeen } from "./models";
import { yearCatOf } from "./year-award-meta";

/** Mục tổng kết năm đã công khai (60 ngày gần đây) mà nhân viên chưa xem → popup ở app nhân viên. */
export type AwardPopupItem = {
  id: string;
  year: string;
  icon: string;
  title: string;
  winners: { name: string; rank: number }[];
  message: string;
  myBonus?: { amount: number; month: string };
};

export async function pendingYearAwards(user: { _id: Types.ObjectId; storeId?: Types.ObjectId | null }): Promise<AwardPopupItem[]> {
  await connectDB();
  const list = await YearAward.find({
    public: true,
    publishedAt: { $gte: new Date(Date.now() - 60 * 86400_000) },
    scope: { $in: ["all", ...(user.storeId ? [String(user.storeId)] : [])] },
  })
    .sort({ publishedAt: 1 })
    .lean();
  if (!list.length) return [];
  const seen = new Set((await YearAwardSeen.find({ userId: user._id, awardId: { $in: list.map((a) => a._id) } }).select("awardId").lean()).map((s) => String(s.awardId)));
  const me = String(user._id);
  return list
    .filter((a) => !seen.has(String(a._id)))
    .map((a) => {
      const cat = yearCatOf(a.category);
      const ws = (a.winners ?? []) as { userId?: unknown; name?: string | null; rank?: number | null; bonus?: number | null }[];
      const mine = ws.find((w) => String(w.userId) === me && (w.bonus ?? 0) > 0);
      return {
        id: String(a._id),
        year: a.year,
        icon: a.icon || cat?.icon || "🏆",
        title: a.title || cat?.title || "Vinh danh",
        winners: ws.map((w) => ({ name: w.name ?? "?", rank: w.rank ?? 0 })),
        message: a.message ?? "",
        ...(mine && a.bonusMonth ? { myBonus: { amount: mine.bonus ?? 0, month: a.bonusMonth } } : {}),
      };
    });
}

export async function markYearAwardsSeen(userId: Types.ObjectId, ids: string[]) {
  await connectDB();
  for (const id of ids.filter((x) => Types.ObjectId.isValid(x)).slice(0, 50))
    await YearAwardSeen.updateOne({ awardId: id, userId }, { $setOnInsert: { seenAt: new Date() } }, { upsert: true });
}
