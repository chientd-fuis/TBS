"use client";
import { useState, useTransition } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import { Alert, Button } from "@/components/ui";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { cn } from "@/lib/format";
import type { RecalcMonthOption } from "@/lib/hours-recalc-server";
import { recalcHoursNow, type RecalcNowResult } from "../../actions/hours-recalc";

const mv = (m: string) => `${m.slice(5, 7)}/${m.slice(0, 4)}`;
const hv = (n: number) => String(Math.round(n * 100) / 100).replace(".", ",");

/** Cài đặt → Tính lại giờ công → "Tính lại ngay" cho tháng hiện tại / tháng chưa trả lương (mọi nhân viên). */
export default function RecalcNowForm({ months, disabled }: { months: RecalcMonthOption[]; disabled?: boolean }) {
  const open = months.filter((m) => m.paid !== "all");
  const [month, setMonth] = useState(open[0]?.month ?? "");
  const [ask, setAsk] = useState(false);
  const [res, setRes] = useState<RecalcNowResult | null>(null);
  const [pending, start] = useTransition();

  const run = () =>
    start(async () => {
      setAsk(false);
      setRes(await recalcHoursNow(month));
    });

  return (
    <div className="mt-4 space-y-2 border-t border-line pt-3">
      <p className="text-sm font-semibold">Tính lại ngay</p>
      <p className="text-xs text-ink/60">Không cần chờ lịch tự động – tính lại luôn cho mọi nhân viên có chấm công trong tháng đã chọn.</p>
      <div className="flex flex-wrap gap-2">
        {months.map((m) => {
          const locked = m.paid === "all";
          return (
            <button
              key={m.month}
              type="button"
              disabled={disabled || locked || pending}
              onClick={() => setMonth(m.month)}
              aria-pressed={month === m.month}
              className={cn(
                "min-h-11 rounded-xl px-3 py-1.5 text-left text-sm ring-1",
                month === m.month && !locked ? "bg-primary font-bold text-on-primary ring-primary" : "bg-card ring-line-strong",
                locked && "cursor-not-allowed opacity-50",
              )}
            >
              Tháng {mv(m.month)}
              <span className="block text-[11px] font-normal">
                {m.current ? "Hiện tại" : locked ? "Đã trả lương" : m.paid === "some" ? "Trả lương 1 phần" : "Chưa trả lương"}
              </span>
            </button>
          );
        })}
      </div>
      <Button type="button" onClick={() => setAsk(true)} disabled={disabled || pending || !month} className="w-full sm:w-auto">
        {pending ? <Loader2 size={16} className="animate-spin" /> : <RefreshCw size={16} />} Tính lại ngay tháng {month ? mv(month) : ""}
      </Button>
      {disabled && <p className="text-xs text-ink/60">Cần quyền sửa chấm công để tính lại.</p>}
      {res?.error && <Alert tone="red">{res.error}</Alert>}
      {res?.ok && (
        <Alert tone="green">
          Đã tính lại {res.users} nhân viên: <b>{res.changed}</b> người được cộng / chỉnh giờ{res.added ? ` (tổng +${hv(res.added)}h)` : ""}
          {res.locked ? ` · ${res.locked} người đã trả lương – bỏ qua` : ""}
          {res.cancelled ? ` · ${res.cancelled} người admin đã Huỷ – bỏ qua` : ""}.
        </Alert>
      )}
      <ConfirmDialog
        open={ask}
        title={`Tính lại giờ công tháng ${mv(month)}?`}
        confirmLabel="Tính lại"
        busy={pending}
        onCancel={() => setAsk(false)}
        onConfirm={run}
      >
        <p>Áp dụng cho mọi nhân viên có chấm công trong tháng, theo ngưỡng đang lưu. Người đã trả lương hoặc đã bị admin Huỷ tính lại sẽ được bỏ qua.</p>
      </ConfirmDialog>
    </div>
  );
}
