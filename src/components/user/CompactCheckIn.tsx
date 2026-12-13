"use client";
import { useEffect, useState } from "react";
import { Loader2, LogOut, ScanFace, Wifi } from "lucide-react";
import { Alert } from "@/components/ui";
import { cn, minutesVi } from "@/lib/format";
import type { CheckinLock } from "@/lib/auto-checkout";

/*
 * Thẻ chấm công – chế độ Gọn (Tài khoản → Màu giao diện).
 * Nền tối + cực quang trôi, đồng hồ số lăn, vành 60 vạch chạy đuổi, nút tròn phát sáng.
 * Trong ca: nút thành "bình nước" dâng theo tiến độ ca. Chấm xong: chớp sáng + sóng + nổ hạt + dấu tích.
 * Logic chấm công (GPS, chụp mặt, gửi) vẫn ở CheckInWidget – file này chỉ vẽ.
 */

const pad = (n: number) => String(n).padStart(2, "0");
const BURST = ["var(--color-primary)", "#3c9c54", "#f0b4a8", "#ffffff", "#e8590c", "#8ee0a2"];
const PARTICLES = Array.from({ length: 22 }, (_, i) => {
  const a = (i / 22) * Math.PI * 2;
  const r = 100 + (i % 4) * 20;
  return { dx: `${Math.round(Math.cos(a) * r)}px`, dy: `${Math.round(Math.sin(a) * r)}px`, size: 5 + (i % 3) * 3, round: i % 2 === 0, color: BURST[i % 6], delay: `${(i % 5) * 0.025}s` };
});
const TICKS = Array.from({ length: 60 }, (_, i) => i);
const initials = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .slice(-2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("");
const AVATAR = ["#f0b4a8", "#a9c4ea", "#fdf0c4"];

/** đồng hồ HH:MM:SS, mỗi chữ số là 1 cột 0–9 trượt lên khi đổi */
function RollClock({ ms }: { ms: number }) {
  const d = new Date(ms);
  const s = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  return (
    <span className="flex items-end font-black tabular-nums" aria-label={`Bây giờ ${s}`}>
      {s.split("").map((ch, i) => {
        const small = i >= 5;
        const h = small ? 18 : 30;
        if (ch === ":")
          return (
            <span key={i} className={cn("fx-loop animate-[tbs-blink_1s_steps(1)_infinite]", small ? "text-[15px] text-white/60" : "text-[28px]")} style={{ lineHeight: `${h}px` }} aria-hidden>
              :
            </span>
          );
        return (
          <span key={i} className="inline-block overflow-hidden" style={{ height: h, lineHeight: `${h}px`, fontSize: small ? 15 : 28 }} aria-hidden>
            <span className={cn("flex flex-col transition-transform duration-500 ease-[cubic-bezier(.5,1.6,.4,1)]", small && "text-white/60")} style={{ transform: `translateY(-${Number(ch) * h}px)` }}>
              {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => (
                <span key={n}>{n}</span>
              ))}
            </span>
          </span>
        );
      })}
    </span>
  );
}

export default function CompactCheckIn({
  isCheckOut,
  locked,
  busy,
  busyText,
  disabled,
  onStart,
  openNow,
  openAt,
  shift,
  storeName,
  dateLabel,
  supportNote,
  capNote,
  coworkers,
  wifiNames,
  showWifi,
  faceMode,
  celebrate,
  deviceLoading,
}: {
  isCheckOut: boolean;
  locked: CheckinLock | null;
  busy: boolean;
  busyText: string;
  disabled: boolean;
  onStart: () => void;
  openNow: string | null;
  openAt: number | null;
  shift: { name: string; start: string; end: string; startMs: number } | null;
  storeName: string;
  dateLabel?: string;
  supportNote?: string;
  capNote?: string;
  coworkers: { name: string; inAt?: string | null }[];
  wifiNames: string[];
  showWifi: boolean;
  faceMode: boolean;
  /** vừa chấm xong → hiệu ứng ăn mừng (đổi số mỗi lần) */
  celebrate: number;
  deviceLoading: boolean;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);
  const [party, setParty] = useState(false);
  useEffect(() => {
    if (!celebrate) return;
    setParty(true);
    const t = window.setTimeout(() => setParty(false), 1400);
    return () => window.clearTimeout(t);
  }, [celebrate]);

  const inShift = isCheckOut && !locked;
  const worked = inShift && openAt ? Math.max(0, Math.floor((now - openAt) / 1000)) : 0;
  const toStart = shift ? Math.ceil((shift.startMs - now) / 60_000) : null;
  // tiến độ ca (mực nước + số vạch sáng)
  let level = 40;
  if (shift) {
    const [sh, sm] = shift.start.split(":").map(Number);
    const [eh, em] = shift.end.split(":").map(Number);
    const dur = ((eh * 60 + em - (sh * 60 + sm) + 1440) % 1440 || 1440) * 60_000;
    level = Math.round(((now - shift.startMs) / dur) * 100);
  }
  level = Math.min(92, Math.max(14, level));
  const lit = Math.round((level / 100) * 60);

  const hint = locked
    ? ""
    : inShift
      ? openNow
        ? `Vào lúc ${openNow.slice(0, 5)}`
        : ""
      : toStart != null && toStart > 0
        ? `Còn ${minutesVi(toStart)}`
        : toStart != null && toStart < 0
          ? `Quá giờ vào ${minutesVi(-toStart)}`
          : "";
  const hintCls = inShift ? "text-[#8ee0a2]" : toStart != null && toStart < 0 ? "text-[#ff8a80]" : "text-[#ffb27a]";

  return (
    <section className="relative isolate overflow-hidden rounded-[30px] bg-[#1c0f09] px-4 pt-4 pb-3.5 text-[#fbf6e9] shadow-[0_14px_30px_rgba(28,15,9,.25)]">
      {/* cực quang trôi */}
      <span
        className="fx-loop absolute -top-10 -left-16 -z-10 h-56 w-56 rounded-full opacity-55 blur-[50px] transition-colors duration-1000 animate-[tbs-aur1_9s_ease-in-out_infinite]"
        style={{ background: inShift ? "#3c9c54" : "var(--color-primary)" }}
        aria-hidden
      />
      <span
        className="fx-loop absolute -right-16 bottom-2 -z-10 h-52 w-52 rounded-full opacity-45 blur-[55px] transition-colors duration-1000 animate-[tbs-aur2_11s_ease-in-out_infinite]"
        style={{ background: inShift ? "#1f8a46" : "#e8590c" }}
        aria-hidden
      />
      {party && <span className="pointer-events-none absolute inset-0 z-20 bg-white animate-[tbs-flash_.6s_ease-out_forwards]" aria-hidden />}

      <div className="flex items-center justify-between gap-2">
        <span
          className={cn(
            "flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-bold transition-colors duration-500",
            inShift ? "bg-[#3c9c54]/25 text-[#8ee0a2]" : "bg-white/10 text-primary",
          )}
        >
          <span className={cn("fx-loop h-1.5 w-1.5 rounded-full animate-[tbs-blink_1.4s_infinite]", inShift ? "bg-[#8ee0a2]" : "bg-primary")} aria-hidden />
          {inShift ? "Đang trong ca" : "Chưa check-in"}
        </span>
        <RollClock ms={now} />
      </div>
      <div className="mt-1.5 flex items-baseline gap-2">
        <span className="min-w-0 truncate text-[13px] text-white/60">
          {storeName}
          {dateLabel ? ` · ${dateLabel}` : ""}
        </span>
        {hint && <span className={cn("ml-auto shrink-0 text-xs font-bold", hintCls)}>{hint}</span>}
      </div>
      {shift ? (
        <p className="mt-0.5 text-lg font-extrabold">
          Ca {shift.name} · {shift.start} – {shift.end}
        </p>
      ) : (
        <p className="mt-0.5 text-sm text-white/70">Hôm nay bạn không có ca được xếp</p>
      )}

      {(supportNote || (capNote && openNow) || locked) && (
        <div className="mt-2 space-y-2 text-left">
          {supportNote && <Alert tone="blue">⇄ {supportNote}</Alert>}
          {capNote && openNow && <Alert tone="yellow">⏰ {capNote}</Alert>}
          {locked && (
            <Alert tone={locked.kind === "auto" ? "blue" : "yellow"}>
              {locked.kind === "auto" ? "🤖 " : "🌙 "}
              {locked.message}
            </Alert>
          )}
        </div>
      )}

      {/* vòng chấm công */}
      <div className="relative grid h-[262px] place-items-center">
        {TICKS.map((i) => {
          const big = i % 5 === 0;
          return (
            <span
              key={i}
              aria-hidden
              className={cn("absolute top-1/2 left-1/2 rounded-sm transition-colors duration-500", !inShift && !locked && "fx-loop")}
              style={{
                width: big ? 3 : 2,
                height: big ? 11 : 6,
                marginLeft: big ? -1.5 : -1,
                marginTop: big ? -5.5 : -3,
                transform: `rotate(${i * 6}deg) translateY(-112px)`,
                background: inShift && i < lit ? "#8ee0a2" : "rgb(255 255 255 / .13)",
                animation: !inShift && !locked ? `tbs-chase 2.4s linear ${(i * 0.04).toFixed(2)}s infinite` : undefined,
              }}
            />
          );
        })}
        <span
          aria-hidden
          className="fx-loop absolute h-[196px] w-[196px] rounded-full border-[1.5px] border-dashed transition-colors duration-500 animate-[tbs-spin-r_18s_linear_infinite]"
          style={{ borderColor: inShift ? "rgb(142 224 162 / .35)" : "color-mix(in srgb, var(--color-primary) 35%, transparent)" }}
        />
        <span aria-hidden className="fx-loop absolute h-[214px] w-[214px] animate-[tbs-spin_7s_linear_infinite]">
          <span className="absolute -top-1 left-[103px] h-2 w-2 rounded-full" style={{ background: inShift ? "#8ee0a2" : "var(--color-primary)", boxShadow: `0 0 12px ${inShift ? "#8ee0a2" : "var(--color-primary)"}` }} />
        </span>
        <span aria-hidden className="fx-loop absolute h-[180px] w-[180px] animate-[tbs-spin-r_4.5s_linear_infinite]">
          <span className="absolute -bottom-[3px] left-[87px] h-1.5 w-1.5 rounded-full bg-white shadow-[0_0_10px_#fff]" />
        </span>
        {!inShift && !locked && !disabled && (
          <>
            <span aria-hidden className="fx-loop absolute h-[156px] w-[156px] rounded-full border-2 border-primary animate-[tbs-ripple_2.2s_ease-out_infinite]" />
            <span aria-hidden className="fx-loop absolute h-[156px] w-[156px] rounded-full border-2 border-primary animate-[tbs-ripple_2.2s_ease-out_1.1s_infinite]" />
          </>
        )}
        {party && (
          <>
            <span aria-hidden className="absolute h-40 w-40 rounded-full border-4 border-[#8ee0a2] animate-[tbs-shock_.8s_ease-out_forwards]" />
            <span aria-hidden className="absolute h-40 w-40 rounded-full border-2 border-primary animate-[tbs-shock_1s_.12s_ease-out_both]" />
          </>
        )}

        <button
          type="button"
          onClick={onStart}
          disabled={disabled}
          aria-disabled={!!locked || undefined}
          title={locked?.message}
          className={cn(
            "fx-loop relative h-[156px] w-[156px] overflow-hidden rounded-full transition-[transform,background,box-shadow] duration-300 active:scale-95 disabled:cursor-not-allowed disabled:opacity-60",
            !disabled && "animate-[tbs-breathe_2.6s_ease-in-out_infinite]",
            inShift ? "bg-[radial-gradient(circle_at_50%_30%,#3a7d4c,#14532d)] text-white shadow-[0_0_46px_rgba(76,184,102,.6)]" : "bg-primary text-on-primary shadow-[0_0_46px_color-mix(in_srgb,var(--color-primary)_60%,transparent)]",
          )}
        >
          {!inShift && <span aria-hidden className="absolute inset-0 bg-[radial-gradient(circle_at_50%_25%,rgb(255_255_255/.45),transparent_60%)]" />}
          {inShift && (
            <span aria-hidden className="absolute inset-x-0 bottom-0 transition-[height] duration-1000 ease-[cubic-bezier(.3,1.2,.4,1)]" style={{ height: `${level}%` }}>
              <svg viewBox="0 0 200 30" preserveAspectRatio="none" className="fx-loop absolute -top-3.5 left-0 h-4 w-[200%] animate-[tbs-wave_2.4s_linear_infinite]">
                <path d="M0 15 Q25 0 50 15 T100 15 T150 15 T200 15 V30 H0 Z" fill="#2fa65a" />
              </svg>
              <svg viewBox="0 0 200 30" preserveAspectRatio="none" className="fx-loop absolute -top-2.5 left-0 h-3 w-[200%] opacity-60 animate-[tbs-wave_3.6s_linear_infinite_reverse]">
                <path d="M0 15 Q25 0 50 15 T100 15 T150 15 T200 15 V30 H0 Z" fill="#8ee0a2" />
              </svg>
              <span className="absolute inset-0 bg-[#2fa65a]" />
            </span>
          )}
          <span className="relative flex h-full flex-col items-center justify-center gap-0.5">
            {busy ? (
              <>
                <Loader2 size={30} className="animate-spin" />
                <span className="px-3 text-sm font-extrabold">{busyText}</span>
              </>
            ) : inShift ? (
              <>
                <span className="text-[11px] font-bold opacity-90">Đã làm</span>
                <span className="text-[28px] font-black tabular-nums [text-shadow:0_2px_6px_rgba(0,0,0,.25)]">
                  {Math.floor(worked / 3600)}h {pad(Math.floor(worked / 60) % 60)}′{pad(worked % 60)}
                </span>
                <span className="flex items-center gap-1 rounded-full bg-black/20 px-2.5 py-0.5 text-[11px] font-extrabold tracking-wide">
                  <LogOut size={12} aria-hidden /> CHECK-OUT
                </span>
              </>
            ) : (
              <>
                {isCheckOut ? <LogOut size={30} aria-hidden /> : <ScanFace size={30} aria-hidden />}
                <span className="text-xl font-black tracking-wide">{isCheckOut ? "CHECK-OUT" : "CHECK-IN"}</span>
                <span className="text-[10px] font-semibold opacity-75">{faceMode ? "Chụp mặt & ghi nhận" : "Bấm để ghi nhận"}</span>
              </>
            )}
          </span>
        </button>

        {party && (
          <>
            {PARTICLES.map((p, i) => (
              <span
                key={i}
                aria-hidden
                className="absolute animate-[tbs-burst_1s_cubic-bezier(.1,.7,.3,1)_both]"
                style={{ width: p.size, height: p.size, borderRadius: p.round ? "50%" : 2, background: p.color, animationDelay: p.delay, ["--dx" as string]: p.dx, ["--dy" as string]: p.dy }}
              />
            ))}
            <svg width="56" height="56" viewBox="0 0 24 24" fill="none" stroke="#8ee0a2" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="absolute top-1.5 right-8 animate-[tbs-pop_.5s_both]">
              <circle cx="12" cy="12" r="10" strokeDasharray="64" strokeDashoffset="64" className="animate-[tbs-draw_.5s_.1s_forwards]" />
              <path d="M7.5 12.5l3 3 6-6.5" strokeDasharray="16" strokeDashoffset="16" className="animate-[tbs-draw_.35s_.45s_forwards]" />
            </svg>
          </>
        )}
      </div>

      {coworkers.length > 0 && (
        <div className="flex items-center gap-2 text-xs text-white/70">
          <span className="flex shrink-0">
            {coworkers.slice(0, 3).map((c, i) => (
              <span
                key={c.name + i}
                aria-hidden
                className="relative -ml-2 grid h-7 w-7 place-items-center rounded-full border-2 border-[#1c0f09] text-[10px] font-extrabold text-[#2b1a14] first:ml-0"
                style={{ background: AVATAR[i % 3] }}
              >
                {initials(c.name)}
                {c.inAt && <span className="fx-loop absolute -right-0.5 -bottom-0.5 h-2.5 w-2.5 rounded-full border-2 border-[#1c0f09] bg-[#3c9c54] animate-[tbs-blink_1.6s_infinite]" />}
              </span>
            ))}
          </span>
          <span className="min-w-0">
            Cùng ca: {coworkers.map((c) => c.name).join(", ")}
            {coworkers.some((c) => c.inAt) && (
              <b className="text-[#8ee0a2]"> · {coworkers.filter((c) => c.inAt).map((c) => `${c.name.split(" ").pop()} đã vào ${c.inAt}`).join(", ")}</b>
            )}
          </span>
        </div>
      )}
      {showWifi && wifiNames.length > 0 && (
        <p className="mt-2 flex items-center justify-center gap-1 text-xs text-white/60">
          <Wifi size={13} aria-hidden /> Bắt WiFi quán ({wifiNames.join(" / ")}) trước khi chấm
        </p>
      )}
      {deviceLoading && <p className="mt-1 text-center text-xs text-white/60">Đang kiểm tra thiết bị…</p>}
    </section>
  );
}
