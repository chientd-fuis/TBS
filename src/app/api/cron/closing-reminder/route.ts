import { NextResponse } from "next/server";
import { isCronAuthorized } from "@/lib/cron";
import { connectDB } from "@/lib/db";
import { remindEveningClosing } from "@/lib/closing-reminder";
import { logError } from "@/lib/error-log";

export const preferredRegion = "sin1";
export const maxDuration = 60;

/**
 * 23:15 giờ VN (vercel.json): cơ sở có hoạt động hôm nay mà chưa chốt ca Tối → báo nhóm Telegram chốt ca (1 lần / ngày).
 * Gói Hobby có thể chạy lệch trong giờ: chạy trước 23:15 thì không báo – lần chạy kèm khi mở app / cron 01:00 báo bù.
 */
export async function GET(req: Request) {
  if (!isCronAuthorized(req)) return new NextResponse("Unauthorized", { status: 401 });
  await connectDB();
  const r = await remindEveningClosing().catch((e: Error) => ({ sent: 0, error: e.message }));
  if ("error" in r && r.error) logError({ level: "error", source: "system", area: "Nhắc chốt ca Tối (cron)", fn: "remindEveningClosing", message: String(r.error) });
  return NextResponse.json(r);
}
