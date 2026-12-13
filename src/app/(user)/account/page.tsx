import { requireActiveUser } from "@/lib/guards";
import { Device, Store } from "@/lib/models";
import { decrypt } from "@/lib/crypto";
import { vnd } from "@/lib/format";
import { viDateTime } from "@/lib/time";
import { Badge, Card, Field, Input } from "@/components/ui";
import { ActionForm } from "@/components/ActionForm";
import { updateMyProfile } from "../actions";
import { SignOutButton } from "@/components/user/AuthButtons";
import ThemePicker from "@/components/user/ThemePicker";
import { isThemeId } from "@/lib/themes";
import { setMyTheme, setMyUi } from "../actions";
import UiModePicker from "@/components/user/UiModePicker";
import { getSettings } from "@/lib/settings";
import { isLocalEmail } from "@/lib/password";
import { ChangePasswordForm, CreateLoginForm } from "@/components/user/PasswordForms";

export default async function AccountPage() {
  const user = await requireActiveUser();
  const store = await Store.findById(user.storeId).lean();
  const devices = await Device.find({ userId: user._id }).sort({ lastSeenAt: -1 }).lean();
  const acc = decrypt(user.bankAccountEnc);
  const settings = await getSettings();
  const pv = settings.privacyVersion ?? 0;
  const gmail = isLocalEmail(user.email) ? null : user.email;
  const hasPw = !!(user.username && user.passwordHash);
  return (
    <>
      <Card title="Màu giao diện">
        <ThemePicker current={isThemeId(user.theme) ? user.theme : "default"} locked={!!user.probation} save={setMyTheme} />
        <UiModePicker compact={!!user.uiCompact} motion={user.uiMotion === "LIGHT" || user.uiMotion === "OFF" ? user.uiMotion : "FULL"} save={setMyUi} />
      </Card>
      <Card title="Thông tin cá nhân">
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
          {gmail && <><dt className="text-ink/60">Email</dt><dd className="break-all">{gmail}</dd></>}
          <dt className="text-ink/60">Cơ sở</dt><dd>{store?.name}</dd>
          {user.payType === "FULLTIME" ? (
            <><dt className="text-ink/60">Lương cứng</dt><dd>{vnd(user.monthlySalary)} / tháng</dd></>
          ) : (
            <><dt className="text-ink/60">Lương giờ</dt><dd>{vnd(user.hourlyWage)}</dd></>
          )}
        </dl>
        <ActionForm action={updateMyProfile} submitLabel="Lưu thông tin" successText="Đã lưu thông tin" className="mt-4 space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Họ tên"><Input name="name" defaultValue={user.name} required minLength={2} maxLength={80} autoComplete="name" /></Field>
            <Field label="Số điện thoại"><Input name="phone" type="tel" inputMode="tel" defaultValue={user.phone} required autoComplete="tel" /></Field>
            <Field label="Ngân hàng"><Input name="bankName" defaultValue={user.bankName} maxLength={60} placeholder="VD Vietcombank" /></Field>
            <Field label="Số tài khoản"><Input name="bankAccount" inputMode="numeric" defaultValue={acc} maxLength={30} autoComplete="off" /></Field>
          </div>
        </ActionForm>
        <p className="mt-2 text-xs text-ink/60">Email, cơ sở và lương giờ do admin quản lý.</p>
      </Card>
      <Card title="🔑 Đăng nhập & bảo mật">
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
          <dt className="text-ink/60">Google</dt>
          <dd className="break-all">{gmail ? <span className="font-semibold text-good">✓ {gmail}</span> : <span className="text-ink/60">Chưa liên kết (nhờ admin gắn Gmail)</span>}</dd>
          <dt className="text-ink/60">Tên đăng nhập</dt>
          <dd>{hasPw ? <span className="font-semibold text-good">✓ {user.username}</span> : <span className="text-ink/60">Chưa có</span>}</dd>
        </dl>
        <div className="mt-4">
          {hasPw ? (
            <details>
              <summary className="cursor-pointer font-semibold text-accent">Đổi mật khẩu</summary>
              <div className="mt-3"><ChangePasswordForm username={user.username!} /></div>
            </details>
          ) : settings.userSelfPassword === true ? (
            <details>
              <summary className="cursor-pointer font-semibold text-accent">Tạo tên đăng nhập & mật khẩu (dự phòng khi Google lỗi)</summary>
              <div className="mt-3"><CreateLoginForm mode="add" /></div>
            </details>
          ) : (
            <p className="text-xs text-ink/60">Nếu không đăng nhập được bằng Google, nhờ admin tạo tên đăng nhập & mật khẩu cho bạn.</p>
          )}
        </div>
      </Card>
      <Card title="Thiết bị">
        <ul className="space-y-2 text-sm">
          {devices.map((d) => (
            <li key={String(d._id)} className="flex items-center justify-between gap-2">
              <span>
                {d.model || d.os} · {d.browser}
                <span className="block text-xs text-ink/60">Lần cuối: {viDateTime(d.lastSeenAt)}</span>
              </span>
              <Badge tone={d.status === "APPROVED" ? "green" : d.status === "PENDING" ? "yellow" : "red"}>
                {d.status === "APPROVED" ? "Đã duyệt" : d.status === "PENDING" ? "Chờ duyệt" : "Thu hồi"}
              </Badge>
            </li>
          ))}
        </ul>
      </Card>
      <Card title="🔒 Quyền riêng tư">
        <dl className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-2 text-sm">
          <dt>Chính sách quyền riêng tư</dt>
          <dd><a href="/privacy" className="font-bold text-accent underline">Xem{pv ? ` (v${pv})` : ""}</a></dd>
          <dt>Đồng ý xử lý dữ liệu</dt>
          <dd className={user.privacyConsentAt ? "font-bold text-good" : "text-ink/60"}>
            {user.privacyConsentAt ? `✓ ${viDateTime(user.privacyConsentAt)}${user.privacyVersion ? ` · v${user.privacyVersion}` : ""}` : "—"}
          </dd>
          <dt>Ảnh khuôn mặt & vị trí</dt>
          <dd className={user.consentFaceAt ? "font-bold text-good" : "text-ink/60"}>{user.consentFaceAt ? `✓ ${viDateTime(user.consentFaceAt)}` : "—"}</dd>
        </dl>
        <p className="mt-2 text-xs text-ink/60">Muốn rút lại đồng ý hoặc xin xoá dữ liệu: báo người phụ trách ghi trong Chính sách. Rút đồng ý ảnh & vị trí thì không chấm công trên app được.</p>
      </Card>
      <div className="text-center"><SignOutButton /></div>
    </>
  );
}
