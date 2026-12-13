"use server";
import { track } from "@/lib/error-log";
import { requireActiveUser } from "@/lib/guards";
import { markYearAwardsSeen } from "@/lib/year-award";

/** Nhân viên đóng popup tổng kết năm → không hiện lại các mục này */
async function seenYearAwards__(ids: string[]) {
  const user = await requireActiveUser();
  await markYearAwardsSeen(user._id, Array.isArray(ids) ? ids.map(String) : []);
  return { ok: true };
}

export async function seenYearAwards(...a: Parameters<typeof seenYearAwards__>) { return track("Tổng kết năm", "seenYearAwards", () => seenYearAwards__(...a)); }
