import { randomBytes, randomInt, scrypt as scryptCb, timingSafeEqual } from "crypto";
import { promisify } from "util";

/*
 * ĐĂNG NHẬP BẰNG TÊN ĐĂNG NHẬP / MẬT KHẨU (song song Gmail).
 *  - Mật khẩu lưu dạng mã hoá một chiều (scrypt + salt ngẫu nhiên) – không ai xem lại được, kể cả admin.
 *  - Nhân viên tự đăng ký (không có Gmail) → email nội bộ <username>@tk.tiembosau.local để mọi chỗ dùng email (phiên đăng nhập,
 *    hồ sơ, quyền) chạy như cũ. Admin "Gắn Gmail" sau → đổi email nội bộ thành Gmail thật (cùng 1 hồ sơ).
 */

const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;

export const PW_MIN = 6;
export const PW_MAX = 100;
export const USERNAME_RE = /^[a-z0-9._]{4,30}$/;
export const USERNAME_HINT = "4–30 ký tự: chữ thường không dấu, số, dấu chấm hoặc gạch dưới";
/** sai liên tiếp N lần → khoá M phút */
export const PW_MAX_FAILS = 5;
export const PW_LOCK_MINUTES = 15;

const LOCAL_DOMAIN = "@tk.tiembosau.local";
export const localEmailOf = (username: string) => `${username}${LOCAL_DOMAIN}`;
/** email nội bộ (tài khoản chỉ có tên đăng nhập, chưa gắn Gmail) */
export const isLocalEmail = (email?: string | null) => !!email && email.toLowerCase().endsWith(LOCAL_DOMAIN);

export const normUsername = (v: unknown) => String(v ?? "").trim().toLowerCase();

/** Lỗi khi đặt mật khẩu mới (null = hợp lệ). */
export function pwError(pw: string, confirm?: string) {
  if (pw.length < PW_MIN) return `Mật khẩu ít nhất ${PW_MIN} ký tự`;
  if (pw.length > PW_MAX) return "Mật khẩu quá dài";
  if (confirm !== undefined && pw !== confirm) return "Nhập lại mật khẩu không khớp";
  return null;
}
export function usernameError(u: string) {
  if (!USERNAME_RE.test(u)) return `Tên đăng nhập: ${USERNAME_HINT}`;
  if (/^[._]|[._]$|\.\./.test(u)) return "Tên đăng nhập không bắt đầu / kết thúc bằng dấu chấm, gạch dưới";
  return null;
}

/** "scrypt$<salt hex>$<hash hex>" */
export async function hashPassword(pw: string) {
  const salt = randomBytes(16);
  const h = await scrypt(pw, salt, 64);
  return `scrypt$${salt.toString("hex")}$${h.toString("hex")}`;
}

export async function verifyPassword(pw: string, stored?: string | null) {
  if (!stored) return false;
  const [kind, saltHex, hashHex] = stored.split("$");
  if (kind !== "scrypt" || !saltHex || !hashHex) return false;
  const want = Buffer.from(hashHex, "hex");
  const got = await scrypt(pw, Buffer.from(saltHex, "hex"), want.length);
  return got.length === want.length && timingSafeEqual(got, want);
}

/** Mật khẩu tạm admin cấp: tbs-xxxx (dễ đọc qua tin nhắn) */
export function tempPassword() {
  return `tbs-${randomInt(1000, 10000)}`;
}

/** Gợi ý tên đăng nhập từ Gmail / họ tên. */
export function suggestUsername(email?: string | null, name?: string | null) {
  const base = (email && !isLocalEmail(email) ? email.split("@")[0] : name || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/gi, "d")
    .toLowerCase()
    .replace(/\s+/g, ".")
    .replace(/[^a-z0-9._]/g, "")
    .replace(/^[._]+|[._]+$/g, "")
    .slice(0, 30);
  return base.length >= 4 ? base : "";
}
