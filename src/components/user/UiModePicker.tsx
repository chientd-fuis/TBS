"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { LayoutPanelTop } from "lucide-react";
import { cn } from "@/lib/format";
import { THEME_ROOT_ID, uiClass, type UiMotion } from "@/lib/themes";

type Save = (input: { compact?: boolean; motion?: string }) => Promise<{ ok?: boolean; error?: string }>;

const MOTIONS: { id: UiMotion; label: string; hint: string }[] = [
  { id: "FULL", label: "Đầy đủ", hint: "Vòng sáng, sóng, hoa giấy, số lăn" },
  { id: "LIGHT", label: "Nhẹ", hint: "Chỉ chuyển cảnh nhẹ – hợp máy yếu, tiết kiệm pin" },
  { id: "OFF", label: "Tắt", hint: "Không hiệu ứng chuyển động" },
];

/** đổi class trên khung app ngay khi chạm (không chờ tải lại) */
function apply(compact: boolean, motion: UiMotion) {
  const el = document.getElementById(THEME_ROOT_ID);
  if (!el) return;
  for (const c of ["ui-compact", "motion-light", "motion-off"]) el.classList.remove(c);
  for (const c of uiClass({ uiCompact: compact, uiMotion: motion }).split(" ").filter(Boolean)) el.classList.add(c);
}

/** Tài khoản → Màu giao diện: công tắc Chế độ Gọn + mức hiệu ứng. Lưu theo tài khoản. */
export default function UiModePicker({ compact: c0, motion: m0, save }: { compact: boolean; motion: UiMotion; save: Save }) {
  const router = useRouter();
  const [compact, setCompact] = useState(c0);
  const [motion, setMotion] = useState<UiMotion>(m0);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();

  const commit = (next: { compact: boolean; motion: UiMotion }, prev: { compact: boolean; motion: UiMotion }) => {
    setError("");
    apply(next.compact, next.motion);
    if (navigator.vibrate) navigator.vibrate(10);
    start(async () => {
      const r: { ok?: boolean; error?: string } = await save({ compact: next.compact, motion: next.motion }).catch(() => ({ error: "Mất kết nối mạng – chưa lưu được, thử lại." }));
      if (r?.ok) router.refresh();
      else {
        setCompact(prev.compact);
        setMotion(prev.motion);
        apply(prev.compact, prev.motion);
        setError(r?.error || "Chưa lưu được – thử lại");
      }
    });
  };
  const idx = MOTIONS.findIndex((m) => m.id === motion);

  return (
    <div className="mt-4 space-y-4 border-t border-line pt-4">
      <div className="flex items-center gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl tbs-pill text-white">
          <LayoutPanelTop size={20} aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <div id="ui-compact-label" className="text-[15px] font-bold">Chế độ hoạt ảnh</div>
          <div className="text-xs text-ink/60">{compact ? "Bật · đầu trang thấp, chấm công nổi bật, menu thanh nổi" : "Tắt · giao diện đầy đủ như cũ"}</div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={compact}
          aria-labelledby="ui-compact-label"
          disabled={pending}
          onClick={() => {
            const prev = { compact, motion };
            setCompact(!compact);
            commit({ compact: !compact, motion }, prev);
          }}
          className={cn("relative h-8 w-14 shrink-0 rounded-full transition-colors", compact ? "bg-secondary" : "bg-line-strong")}
        >
          <span
            className="absolute top-1 h-6 w-6 rounded-full bg-white shadow transition-[left] duration-300 ease-[cubic-bezier(.5,1.7,.4,1)]"
            style={{ left: compact ? 28 : 4 }}
          />
        </button>
      </div>

      <div>
        <div className="text-[15px] font-bold">Hiệu ứng chuyển động</div>
        <div className="text-xs text-ink/60">{MOTIONS[idx].hint}</div>
        <div className="relative mt-2 grid grid-cols-3 rounded-xl bg-muted p-1" role="radiogroup" aria-label="Hiệu ứng chuyển động">
          <span
            className="absolute top-1 bottom-1 rounded-lg tbs-pill transition-[left] duration-300 ease-[cubic-bezier(.5,1.5,.4,1)]"
            style={{ width: "calc((100% - 8px) / 3)", left: `calc(4px + ${idx} * (100% - 8px) / 3)` }}
            aria-hidden
          />
          {MOTIONS.map((m) => (
            <button
              key={m.id}
              type="button"
              role="radio"
              aria-checked={m.id === motion}
              disabled={pending}
              onClick={() => {
                if (m.id === motion) return;
                const prev = { compact, motion };
                setMotion(m.id);
                commit({ compact, motion: m.id }, prev);
              }}
              className={cn("relative h-10 text-sm font-bold transition-colors", m.id === motion ? "text-white" : "text-ink/70")}
            >
              {m.label}
            </button>
          ))}
        </div>
      </div>
      {error && <p className="text-sm text-danger">{error}</p>}
    </div>
  );
}
