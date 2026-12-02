import { ChevronDown, Settings2 } from "lucide-react";
import { ActionForm } from "@/components/ActionForm";
import { Field, Input } from "@/components/ui";
import { RECALC_MODES, type RecalcMode } from "@/lib/hours-recalc";
import type { RecalcMonthOption } from "@/lib/hours-recalc-server";
import { saveHoursRecalc } from "../../actions/hours-recalc";
import RecalcNowForm from "./RecalcNowForm";

const hv = (n: number) => String(n).replace(".", ",");

/**
 * Bảng chấm công → Tính lại giờ công → panel "Cài đặt tự động tính lại" (đóng / mở).
 * Admin Tổng sửa; admin khác chỉ xem. Ngưỡng chênh (giờ) và số phút thiếu nhập tự do trong khoảng hợp lệ.
 */
export default function RecalcSettings({
  mode,
  threshold,
  maxShort,
  limits,
  isOwner,
  last,
  months,
  canRun,
}: {
  mode: RecalcMode;
  threshold: number;
  maxShort: number;
  /** khoảng hợp lệ theo bước làm tròn đang cài (lib/hours-recalc.ts → recalcLimits) */
  limits: { minThreshold: number; maxThreshold: number; maxShort: number };
  isOwner: boolean;
  last?: string;
  months: RecalcMonthOption[];
  /** quyền sửa chấm công → được bấm Tính lại ngay */
  canRun: boolean;
}) {
  const modeLabel = RECALC_MODES.find((m) => m.v === mode)?.label ?? "";
  return (
    <details id="tinh-lai-gio-cong" className="group mb-3 scroll-mt-20 rounded-xl bg-cream ring-1 ring-line">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-3 py-2 text-sm [&::-webkit-details-marker]:hidden">
        <Settings2 size={16} className="shrink-0 text-accent" />
        <span className="flex-1">
          <b>Cài đặt tự động tính lại</b>
          <span className="block text-xs text-ink/60">
            {modeLabel} · chênh &gt; {hv(threshold)}h · ca thiếu ≤ {maxShort} phút
          </span>
        </span>
        <ChevronDown size={18} className="shrink-0 text-ink/60 transition-transform group-open:rotate-180" />
      </summary>
      <div className="space-y-3 border-t border-line px-3 pt-3 pb-3">
        <ActionForm action={saveHoursRecalc} submitLabel="Lưu cài đặt" successText="Đã lưu">
          <fieldset disabled={!isOwner} className="space-y-3">
            <div className="space-y-2">
              <p className="text-sm font-semibold">Khi nào tự tính</p>
              {RECALC_MODES.map((m) => (
                <label key={m.v} className={`flex items-start gap-2 rounded-xl px-3 py-2 text-sm ${m.v === "monthEnd" ? "bg-ok-soft ring-1 ring-ok-line" : "bg-card ring-1 ring-line"}`}>
                  <input type="radio" name="mode" value={m.v} defaultChecked={mode === m.v} className="mt-1 h-4 w-4 accent-secondary" />
                  <span>
                    <b>{m.label}</b>
                    {m.v === "monthEnd" && <span className="ml-1 rounded-full bg-secondary-dark px-2 py-0.5 text-[10px] font-semibold text-white">Mặc định</span>}
                    <span className="block text-xs text-ink/60">{m.hint}</span>
                  </span>
                </label>
              ))}
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Bắt đầu tính khi chênh lớn hơn (giờ)" hint={`Từ ${hv(limits.minThreshold)} tới ${limits.maxThreshold}h · tính tới khi chênh còn ≤ số này`}>
                <Input
                  type="number"
                  name="threshold"
                  inputMode="decimal"
                  step="0.25"
                  min={limits.minThreshold}
                  max={limits.maxThreshold}
                  defaultValue={threshold}
                  required
                />
              </Field>
              <Field label="Chỉ cộng ca thiếu tối đa (phút)" hint={`1 – ${limits.maxShort} phút tới mốc làm tròn kế tiếp (VD 4h53' thiếu 7' tới 5h)`}>
                <Input type="number" name="maxShort" inputMode="numeric" step="1" min={1} max={limits.maxShort} defaultValue={maxShort} required />
              </Field>
            </div>
            <p className="rounded-xl bg-card px-3 py-2 text-xs text-ink/70">
              Luôn giữ: không cộng quá giờ thực tế · không trừ giờ · bỏ qua ca thử việc, ca admin đã cộng tay · không đụng tháng đã trả lương · người admin bấm Huỷ thì
              tự động bỏ qua trong tháng đó. Mỗi ca cộng đúng 1 bước làm tròn.
            </p>
            {!isOwner && <p className="text-xs text-ink/60">Chỉ Admin Tổng được đổi cài đặt này.</p>}
          </fieldset>
        </ActionForm>
        <RecalcNowForm months={months} disabled={!canRun} />
        {last && <p className="text-xs text-ink/60">Lần tính gần nhất: {last}</p>}
      </div>
    </details>
  );
}
