import type { NextAuthOptions } from "next-auth";
import GoogleProvider from "next-auth/providers/google";
import CredentialsProvider from "next-auth/providers/credentials";
import { normUsername, PW_LOCK_MINUTES, PW_MAX_FAILS, verifyPassword } from "./password";
import { getServerSession } from "next-auth";
import { connectDB } from "./db";
import { AdminAccount, AdminLoginLog, Settings, User } from "./models";

export function isOwnerEmail(email?: string | null) {
  const owner = (process.env.OWNER_EMAIL || "").toLowerCase().trim();
  return !!email && !!owner && email.toLowerCase() === owner;
}

/** Gmail là admin (Admin Tổng / admin đang hoạt động) → đăng nhập xong luôn vào trang quản lý. */
export async function isAdminEmail(email?: string | null) {
  if (!email) return false;
  if (isOwnerEmail(email)) return true;
  await connectDB();
  return !!(await AdminAccount.exists({ email: email.toLowerCase(), status: "ACTIVE" }));
}

/**
 * Gmail admin có bị chặn khỏi app nhân viên không (kể cả khi có hồ sơ nhân viên adminStaff để có dòng bảng lương).
 *  - Admin: tick riêng từng tài khoản ở Quản lý admin (AdminAccount.userApp); tài khoản cũ chưa đặt → theo Settings.adminUserApp.
 *  - Admin Tổng: Cài đặt → "Cho phép chính Admin Tổng vào app nhân viên" (Settings.ownerUserApp).
 * Nhân viên cần quản lý dùng role quản lý ở app User.
 */
export async function userAppBlocked(email?: string | null) {
  if (!email) return false;
  await connectDB();
  if (isOwnerEmail(email)) {
    const s = await Settings.findOne({ key: "main" }).select("ownerUserApp").lean();
    return s?.ownerUserApp !== true;
  }
  const acc = await AdminAccount.findOne({ email: email.toLowerCase(), status: "ACTIVE" }).select("userApp").lean();
  if (!acc) return false; // không phải admin đang hoạt động → nhân viên bình thường
  if (typeof acc.userApp === "boolean") return !acc.userApp;
  const s = await Settings.findOne({ key: "main" }).select("adminUserApp").lean();
  return s?.adminUserApp !== true;
}

export const authOptions: NextAuthOptions = {
  providers: [
    GoogleProvider({
      clientId: process.env.GOOGLE_CLIENT_ID || "",
      clientSecret: process.env.GOOGLE_CLIENT_SECRET || "",
    }),
    // tên đăng nhập / mật khẩu (lib/password.ts) – trả về email của hồ sơ → phần còn lại y như đăng nhập Gmail
    CredentialsProvider({
      id: "password",
      name: "Tên đăng nhập",
      credentials: { username: { type: "text" }, password: { type: "password" } },
      async authorize(c) {
        const username = normUsername(c?.username);
        const pw = String(c?.password ?? "");
        if (!username || !pw) throw new Error("Nhập tên đăng nhập và mật khẩu");
        await connectDB();
        const u = await User.findOne({ username }).select("email passwordHash pwFails pwLockUntil status name").lean();
        if (!u?.passwordHash) throw new Error("Sai tên đăng nhập hoặc mật khẩu");
        const now = Date.now();
        if (u.pwLockUntil && u.pwLockUntil.getTime() > now) {
          const m = Math.ceil((u.pwLockUntil.getTime() - now) / 60_000);
          throw new Error(`Sai quá ${PW_MAX_FAILS} lần – tạm khoá, thử lại sau ${m} phút`);
        }
        if (!(await verifyPassword(pw, u.passwordHash))) {
          const fails = (u.pwFails || 0) + 1;
          if (fails >= PW_MAX_FAILS) {
            await User.updateOne({ _id: u._id }, { $set: { pwFails: 0, pwLockUntil: new Date(now + PW_LOCK_MINUTES * 60_000) } });
            throw new Error(`Sai quá ${PW_MAX_FAILS} lần – tạm khoá ${PW_LOCK_MINUTES} phút`);
          }
          await User.updateOne({ _id: u._id }, { $set: { pwFails: fails } });
          throw new Error(`Sai tên đăng nhập hoặc mật khẩu. Còn ${PW_MAX_FAILS - fails} lần thử.`);
        }
        await User.updateOne({ _id: u._id }, { $set: { pwFails: 0 }, $unset: { pwLockUntil: 1 } });
        return { id: String(u._id), email: u.email, name: u.name || username };
      },
    }),
  ],
  session: { strategy: "jwt", maxAge: 30 * 24 * 3600 },
  pages: { signIn: "/login" },
  callbacks: {
    // phiên đăng nhập bằng mật khẩu: nhớ lúc đăng nhập → đổi mật khẩu sau đó thì phiên cũ hết hiệu lực (lib/guards.ts)
    async jwt({ token, account }) {
      if (account?.provider === "password") token.pwAt = Date.now();
      else if (account) delete token.pwAt;
      return token;
    },
    async session({ session, token }) {
      (session as { pwAt?: number }).pwAt = typeof token.pwAt === "number" ? token.pwAt : undefined;
      return session;
    },
    async signIn({ user, account }) {
      if (!user.email) return false;
      if (account?.provider === "password") return true; // hồ sơ đã có sẵn (authorize)
      // Admin Tổng không phải nhân viên → không tạo User
      await connectDB();
      if (isOwnerEmail(user.email)) {
        await AdminLoginLog.create({ kind: "OWNER", displayName: user.email, success: true }).catch(() => {});
        return true;
      }
      // Gmail của admin (Admin Tổng đã thêm) → không tự tạo hồ sơ nhân viên (nếu vừa là nhân viên thì vẫn cập nhật ảnh / tên)
      const isAdmin = !!(await AdminAccount.exists({ email: user.email.toLowerCase() }));
      await User.updateOne(
        { email: user.email.toLowerCase() },
        {
          $set: { googleName: user.name, avatar: user.image },
          $setOnInsert: { email: user.email.toLowerCase(), status: "NEW" },
        },
        { upsert: !isAdmin },
      );
      return true;
    },
  },
};

/** Lúc đăng nhập bằng mật khẩu (ms) – undefined = đăng nhập Google. */
export async function getSessionPwAt() {
  const s = await getServerSession(authOptions);
  return (s as { pwAt?: number } | null)?.pwAt;
}

export async function getSessionEmail() {
  const s = await getServerSession(authOptions);
  return s?.user?.email?.toLowerCase() ?? null;
}
