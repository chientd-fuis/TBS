import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/guards";
import { Logo } from "@/components/Logo";
import { Alert, Card } from "@/components/ui";
import { SignOutButton } from "@/components/user/AuthButtons";
import { ChangePasswordForm } from "@/components/user/PasswordForms";

/** Đăng nhập bằng mật khẩu tạm admin cấp → bắt đặt mật khẩu riêng trước khi vào app. */
export default async function SetPasswordPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!user.mustChangePassword || !user.username) redirect("/");
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center gap-4 p-6">
      <Logo size={96} />
      <Card className="w-full space-y-4">
        <div>
          <h1 className="text-lg font-bold text-accent">Đặt mật khẩu mới</h1>
          <p className="text-sm text-ink/70">
            Xin chào <b>{user.name || user.username}</b> · tên đăng nhập <b>{user.username}</b>
          </p>
        </div>
        <Alert tone="orange">Bạn đang dùng mật khẩu tạm do admin cấp. Đặt mật khẩu của riêng bạn để tiếp tục.</Alert>
        <ChangePasswordForm username={user.username} first />
      </Card>
      <SignOutButton />
    </main>
  );
}
