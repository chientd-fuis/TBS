import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionEmail, isAdminEmail, isOwnerEmail } from "@/lib/auth";
import { Logo } from "@/components/Logo";
import { Alert, Card } from "@/components/ui";
import { GoogleSignIn, SignOutButton } from "@/components/user/AuthButtons";
import { PasswordLogin } from "@/components/user/PasswordForms";
import { getSettings } from "@/lib/settings";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const email = await getSessionEmail();
  const { error } = await searchParams;
  // Không tự chuyển trang khi có lỗi (VD tài khoản nghỉ việc) → tránh vòng lặp /login ⇄ /
  if (email && !error) redirect(isOwnerEmail(email) ? "/admin" : (await isAdminEmail(email)) ? "/admin/login" : "/");
  // nhân viên tự đăng ký bằng tên đăng nhập: Cài đặt bật mới hiện link
  const selfPw = (await getSettings()).userSelfPassword === true;
  const relogin = error === "pwchanged";
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center gap-6 p-6">
      <Logo size={160} />
      <div className="text-center">
        <h1 className="text-2xl font-bold text-accent">Tiệm Bơ Sầu</h1>
        <p className="text-ink/70">Chấm công bằng khuôn mặt</p>
      </div>
      <Card className="w-full space-y-4">
        {error === "inactive" && (
          <Alert tone="red">Tài khoản {email} đã ngừng hoạt động. Liên hệ admin nếu đây là nhầm lẫn.</Alert>
        )}
        {relogin && <Alert tone="orange">Mật khẩu vừa được đổi – đăng nhập lại.</Alert>}
        {email && error && !relogin ? (
          <SignOutButton />
        ) : (
          <>
            <GoogleSignIn />
            <div className="flex items-center gap-3 text-xs text-ink/60">
              <span className="h-px flex-1 bg-line" />
              hoặc
              <span className="h-px flex-1 bg-line" />
            </div>
            <PasswordLogin />
            <div className="flex flex-wrap justify-between gap-2 text-sm">
              {selfPw ? (
                <Link href="/register" className="font-semibold text-accent underline">
                  Đăng ký tài khoản mới
                </Link>
              ) : (
                <span />
              )}
              <details className="text-right">
                <summary className="cursor-pointer text-accent underline">Quên mật khẩu?</summary>
                <p className="mt-1 max-w-60 text-left text-xs text-ink/70">
                  Nhắn quản lý / admin đặt lại mật khẩu tạm. Tài khoản có gắn Gmail thì vẫn đăng nhập được bằng nút Google.
                </p>
              </details>
            </div>
          </>
        )}
        <p className="text-center text-xs text-ink/60">Lần đầu đăng nhập, bạn sẽ đăng ký vào cơ sở làm việc và chờ admin duyệt.</p>
      </Card>
      <Link href="/admin/login" className="text-sm text-accent underline">
        Đăng nhập trang quản lý
      </Link>
    </main>
  );
}
