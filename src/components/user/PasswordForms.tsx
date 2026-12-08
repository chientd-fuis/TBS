"use client";
import { useEffect, useState, useTransition } from "react";
import { signIn } from "next-auth/react";
import { Eye, EyeOff, Loader2 } from "lucide-react";
import { Alert, Button, Field, Input } from "@/components/ui";
import { cn } from "@/lib/format";
import { changeMyPassword, checkUsername, createMyLogin, registerWithPassword, setFirstPassword } from "@/app/password-actions";

/* Form đăng nhập / đăng ký / đổi mật khẩu bằng tên đăng nhập (lib/password.ts). */

const PW_HINT = "Ít nhất 6 ký tự (chữ, số tuỳ ý). Mật khẩu được mã hoá – admin cũng không xem được.";

/** đăng nhập lại bằng mật khẩu (sau khi đổi mật khẩu → phiên mới, không bị đăng xuất) */
async function passwordSignIn(username: string, password: string) {
  const r = await signIn("password", { username, password, redirect: false });
  return r?.error ? (r.error === "CredentialsSignin" ? "Sai tên đăng nhập hoặc mật khẩu" : r.error) : null;
}

function PwInput(p: { name: string; autoComplete: string; value: string; onChange: (v: string) => void }) {
  const [show, setShow] = useState(false);
  return (
    <span className="relative flex">
      <Input
        name={p.name}
        type={show ? "text" : "password"}
        autoComplete={p.autoComplete}
        value={p.value}
        onChange={(e) => p.onChange(e.target.value)}
        className="pr-12"
        required
      />
      <button
        type="button"
        onClick={() => setShow(!show)}
        aria-label={show ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
        className="absolute top-0 right-0 flex h-full w-11 items-center justify-center text-ink/60"
      >
        {show ? <EyeOff size={18} /> : <Eye size={18} />}
      </button>
    </span>
  );
}

/** Màn đăng nhập: tên đăng nhập + mật khẩu (dưới nút Google). */
export function PasswordLogin() {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          setError(null);
          const err = await passwordSignIn(username, password);
          if (err) setError(err);
          else window.location.href = "/login";
        });
      }}
    >
      <Field label="Tên đăng nhập">
        <Input name="username" autoComplete="username" autoCapitalize="none" value={username} onChange={(e) => setUsername(e.target.value)} required />
      </Field>
      <Field label="Mật khẩu">
        <PwInput name="password" autoComplete="current-password" value={password} onChange={setPassword} />
      </Field>
      {error && <Alert tone="red">{error}</Alert>}
      <Button type="submit" disabled={pending} className="w-full py-3 text-base">
        {pending && <Loader2 size={16} className="animate-spin" />} Đăng nhập
      </Button>
    </form>
  );
}

function UsernameField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [check, setCheck] = useState<{ ok: boolean; message: string } | null>(null);
  useEffect(() => {
    if (value.trim().length < 4) return setCheck(null);
    const t = setTimeout(() => checkUsername(value).then(setCheck).catch(() => setCheck(null)), 400);
    return () => clearTimeout(t);
  }, [value]);
  return (
    <Field label="Tên đăng nhập" hint="4–30 ký tự: chữ thường không dấu, số, dấu chấm hoặc gạch dưới. Không đổi được sau khi tạo.">
      <Input name="username" autoComplete="username" autoCapitalize="none" value={value} onChange={(e) => onChange(e.target.value.toLowerCase())} required />
      {check && <span className={cn("block text-xs font-semibold", check.ok ? "text-good" : "text-danger")}>{check.ok ? "✓ " : ""}{check.message}</span>}
    </Field>
  );
}

/** Tạo tên đăng nhập + mật khẩu: đăng ký mới (mode register) hoặc tài khoản Gmail tự thêm (mode add). */
export function CreateLoginForm({ mode }: { mode: "register" | "add" }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [msg, setMsg] = useState<{ tone: "red" | "green"; text: string } | null>(null);
  const [pending, start] = useTransition();
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          setMsg(null);
          const r = await (mode === "register" ? registerWithPassword : createMyLogin)({ username, password, confirm });
          if (r.error) return setMsg({ tone: "red", text: r.error });
          if (mode === "add") {
            setMsg({ tone: "green", text: `Đã tạo tên đăng nhập ${r.username}` });
            return;
          }
          const err = await passwordSignIn(r.username!, password);
          if (err) return setMsg({ tone: "red", text: err });
          window.location.href = "/onboarding";
        });
      }}
    >
      <UsernameField value={username} onChange={setUsername} />
      <Field label="Mật khẩu" hint={PW_HINT}>
        <PwInput name="password" autoComplete="new-password" value={password} onChange={setPassword} />
      </Field>
      <Field label="Nhập lại mật khẩu">
        <PwInput name="confirm" autoComplete="new-password" value={confirm} onChange={setConfirm} />
      </Field>
      {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
      <Button type="submit" disabled={pending} className="w-full py-3">
        {pending && <Loader2 size={16} className="animate-spin" />} {mode === "register" ? "Tạo tài khoản & tiếp tục" : "Tạo tên đăng nhập"}
      </Button>
    </form>
  );
}

/** Đổi mật khẩu (Tài khoản) hoặc đặt mật khẩu lần đầu (mật khẩu tạm admin cấp – first). */
export function ChangePasswordForm({ username, first }: { username: string; first?: boolean }) {
  const [current, setCurrent] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [msg, setMsg] = useState<{ tone: "red" | "green"; text: string } | null>(null);
  const [pending, start] = useTransition();
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          setMsg(null);
          const r = first ? await setFirstPassword({ password, confirm }) : await changeMyPassword({ current, password, confirm });
          if (r.error) return setMsg({ tone: "red", text: r.error });
          // phiên mới bằng mật khẩu mới (máy khác đang dùng mật khẩu cũ sẽ bị đăng xuất)
          await passwordSignIn(username, password);
          if (first) {
            window.location.href = "/";
            return;
          }
          setCurrent("");
          setPassword("");
          setConfirm("");
          setMsg({ tone: "green", text: "Đã đổi mật khẩu" });
        });
      }}
    >
      {!first && (
        <Field label="Mật khẩu hiện tại">
          <PwInput name="current" autoComplete="current-password" value={current} onChange={setCurrent} />
        </Field>
      )}
      <Field label="Mật khẩu mới" hint={first ? "Ít nhất 6 ký tự, khác mật khẩu tạm." : "Ít nhất 6 ký tự."}>
        <PwInput name="password" autoComplete="new-password" value={password} onChange={setPassword} />
      </Field>
      <Field label="Nhập lại mật khẩu mới">
        <PwInput name="confirm" autoComplete="new-password" value={confirm} onChange={setConfirm} />
      </Field>
      {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
      <Button type="submit" disabled={pending} className="w-full py-3">
        {pending && <Loader2 size={16} className="animate-spin" />} {first ? "Lưu mật khẩu & vào app" : "Lưu mật khẩu mới"}
      </Button>
      {!first && <p className="text-xs text-ink/60">Đổi xong, các máy khác đang đăng nhập bằng mật khẩu cũ sẽ bị đăng xuất.</p>}
    </form>
  );
}
