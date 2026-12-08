"use server";
import { revalidatePath } from "next/cache";
import { isValidObjectId } from "mongoose";
import { connectDB } from "@/lib/db";
import { AdminAccount, Settings, User } from "@/lib/models";
import { assertAdmin, assertPerm } from "@/lib/guards";
import { adminActor } from "@/lib/admin-session";
import { audit } from "@/lib/audit";
import { track } from "@/lib/error-log";
import { isOwnerEmail } from "@/lib/auth";
import { hashPassword, isLocalEmail, normUsername, pwError, tempPassword, usernameError } from "@/lib/password";
import { errMsg, type FormState } from "./types";

/*
 * Admin → Nhân viên → Tài khoản đăng nhập: tạo tên đăng nhập / mật khẩu (VD nhân viên bị lỗi Gmail), đặt lại mật khẩu,
 * tắt đăng nhập bằng mật khẩu, gắn Gmail cho tài khoản chỉ có tên đăng nhập. Quyền: sửa nhân viên.
 */

export type LoginActionResult = { ok?: boolean; error?: string; username?: string; password?: string };

/** Tạo tên đăng nhập (chưa có) hoặc đặt lại mật khẩu (đã có). Mật khẩu trống → tạo ngẫu nhiên. Trả lại mật khẩu để admin gửi nhân viên (chỉ lần này). */
async function adminSetLogin__(i: { userId: string; username?: string; password?: string; mustChange?: boolean }): Promise<LoginActionResult> {
  try {
    const admin = await assertPerm("employees.edit");
    if (!isValidObjectId(i?.userId)) return { error: "Không tìm thấy nhân viên" };
    await connectDB();
    const u = await User.findById(i.userId).select("email username noLogin name").lean();
    if (!u) return { error: "Không tìm thấy nhân viên" };
    if (u.noLogin) return { error: "Nhân viên này được tạo để nhập công (không đăng nhập)" };
    const username = u.username || normUsername(i.username);
    const uErr = u.username ? null : usernameError(username);
    if (uErr) return { error: uErr };
    if (!u.username && (await User.exists({ username, _id: { $ne: u._id } }))) return { error: `Tên đăng nhập “${username}” đã có người dùng` };
    const password = (i.password ?? "").trim() || tempPassword();
    const pErr = pwError(password);
    if (pErr) return { error: pErr };
    await User.updateOne(
      { _id: u._id },
      {
        $set: { username, passwordHash: await hashPassword(password), mustChangePassword: i.mustChange !== false, passwordChangedAt: new Date(), pwFails: 0 },
        $unset: { pwLockUntil: 1 },
      },
    );
    await audit(adminActor(admin), u.username ? "user.passwordReset" : "user.loginCreate", { type: "User", id: String(u._id) }, null, {
      username,
      mustChange: i.mustChange !== false,
    });
    revalidatePath(`/admin/employees/${u._id}`);
    revalidatePath("/admin/employees");
    return { ok: true, username, password };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

/** Tắt đăng nhập bằng mật khẩu (xoá tên đăng nhập + mật khẩu). Tài khoản chưa gắn Gmail thì không cho tắt (sẽ không vào được). */
async function adminDisableLogin__(userId: string): Promise<LoginActionResult> {
  try {
    const admin = await assertPerm("employees.edit");
    if (!isValidObjectId(userId)) return { error: "Không tìm thấy nhân viên" };
    await connectDB();
    const u = await User.findById(userId).select("email username").lean();
    if (!u?.username) return { error: "Nhân viên chưa có tên đăng nhập" };
    if (isLocalEmail(u.email)) return { error: "Nhân viên chưa gắn Gmail – tắt thì không đăng nhập được. Gắn Gmail trước." };
    await User.updateOne(
      { _id: u._id },
      { $unset: { username: 1, passwordHash: 1, pwLockUntil: 1 }, $set: { mustChangePassword: false, pwFails: 0, passwordChangedAt: new Date() } },
    );
    await audit(adminActor(admin), "user.loginDisable", { type: "User", id: String(u._id) }, { username: u.username }, null);
    revalidatePath(`/admin/employees/${u._id}`);
    revalidatePath("/admin/employees");
    return { ok: true };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

/** Gắn Gmail cho tài khoản chỉ có tên đăng nhập → sau này bấm "Đăng nhập bằng Google" là vào đúng hồ sơ này. */
async function adminLinkGmail__(userId: string, email: string): Promise<LoginActionResult> {
  try {
    const admin = await assertPerm("employees.edit");
    if (!isValidObjectId(userId)) return { error: "Không tìm thấy nhân viên" };
    const e = String(email ?? "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) || isLocalEmail(e)) return { error: "Gmail không hợp lệ" };
    await connectDB();
    const u = await User.findById(userId).select("email").lean();
    if (!u) return { error: "Không tìm thấy nhân viên" };
    if (!isLocalEmail(u.email)) return { error: "Nhân viên đã có Gmail – dùng “Chuyển sang tài khoản Gmail mới”" };
    if (isOwnerEmail(e) || (await AdminAccount.exists({ email: e }))) return { error: "Gmail này là tài khoản admin" };
    if (await User.exists({ email: e })) return { error: "Gmail này đã có hồ sơ nhân viên khác – dùng “Chuyển sang tài khoản Gmail mới” ở hồ sơ đó" };
    await User.updateOne({ _id: u._id }, { $set: { email: e } });
    await audit(adminActor(admin), "user.linkGmail", { type: "User", id: String(u._id) }, { email: u.email }, { email: e });
    revalidatePath(`/admin/employees/${u._id}`);
    revalidatePath("/admin/employees");
    return { ok: true };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

/** Cài đặt → cho phép nhân viên tự tạo tên đăng nhập / mật khẩu (Admin Tổng). */
async function saveUserSelfPassword__(_: FormState, fd: FormData): Promise<FormState> {
  try {
    const admin = await assertAdmin();
    if (admin.kind !== "OWNER") return { error: "Chỉ Admin Tổng được đổi cài đặt này" };
    const on = fd.get("userSelfPassword") === "on";
    await connectDB();
    await Settings.updateOne({ key: "main" }, { $set: { userSelfPassword: on } });
    await audit(adminActor(admin), "settings.userSelfPassword", { type: "Settings" }, null, { userSelfPassword: on });
    revalidatePath("/admin/settings");
    revalidatePath("/login");
    return { ok: true };
  } catch (e) {
    return errMsg(e);
  }
}

/* ---- Log lỗi hệ thống (lib/error-log.ts) ---- */
export async function adminSetLogin(...a: Parameters<typeof adminSetLogin__>) { return track("Admin › Tài khoản đăng nhập", "adminSetLogin", () => adminSetLogin__(...a)); }
export async function adminDisableLogin(...a: Parameters<typeof adminDisableLogin__>) { return track("Admin › Tài khoản đăng nhập", "adminDisableLogin", () => adminDisableLogin__(...a)); }
export async function adminLinkGmail(...a: Parameters<typeof adminLinkGmail__>) { return track("Admin › Tài khoản đăng nhập", "adminLinkGmail", () => adminLinkGmail__(...a)); }
export async function saveUserSelfPassword(...a: Parameters<typeof saveUserSelfPassword__>) { return track("Admin › Cài đặt", "saveUserSelfPassword", () => saveUserSelfPassword__(...a)); }
