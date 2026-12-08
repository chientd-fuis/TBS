import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionEmail } from "@/lib/auth";
import { getSettings } from "@/lib/settings";
import { Logo } from "@/components/Logo";
import { Card } from "@/components/ui";
import { CreateLoginForm } from "@/components/user/PasswordForms";

/** Nhân viên tự đăng ký bằng tên đăng nhập + mật khẩu – chỉ khi Cài đặt cho phép (mặc định tắt). */
export default async function RegisterPage() {
  if ((await getSettings()).userSelfPassword !== true) redirect("/login");
  if (await getSessionEmail()) redirect("/");
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center gap-4 p-6">
      <Logo size={96} />
      <Card className="w-full space-y-4">
        <div>
          <h1 className="text-lg font-bold text-accent">Đăng ký tài khoản</h1>
          <ol className="mt-1 list-decimal space-y-0.5 pl-5 text-xs text-ink/70">
            <li>Tạo tên đăng nhập & mật khẩu</li>
            <li>Điền thông tin, chọn cơ sở</li>
            <li>Chờ admin duyệt</li>
          </ol>
        </div>
        <CreateLoginForm mode="register" />
        <p className="text-center text-sm">
          Đã có tài khoản?{" "}
          <Link href="/login" className="font-semibold text-accent underline">
            Đăng nhập
          </Link>
        </p>
      </Card>
      <p className="text-center text-xs text-ink/60">Có Gmail thì nên đăng nhập bằng Google ở trang trước – không cần nhớ mật khẩu.</p>
    </main>
  );
}
