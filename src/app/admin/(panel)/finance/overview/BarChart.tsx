"use client";
import { useState } from "react";
import { cn } from "@/lib/format";

/*
 * Biểu đồ cột (HTML thuần, co giãn theo bề ngang): 1 hoặc 2 chuỗi cạnh nhau, hỗ trợ số âm (lãi lỗ).
 * Rê chuột / chạm / Tab vào cột → tooltip số tiền; "Xem bảng số" để đọc chính xác.
 */
export type Series = { label: string; color: string; negColor?: string };
export type Point = { label: string; title: string; values: number[] };

const vnd = (n: number) => Math.round(n).toLocaleString("vi-VN");
const signed = (n: number) => `${n < 0 ? "−" : ""}${vnd(Math.abs(n))}`;
/** số gọn cho trục: 1,2 tỷ · 12,5tr · 850k */
export function compact(n: number) {
  const a = Math.abs(n);
  const s = n < 0 ? "−" : "";
  const f = (x: number) => (Math.round(x * 10) / 10).toLocaleString("vi-VN");
  if (a >= 1e9) return `${s}${f(a / 1e9)} tỷ`;
  if (a >= 1e6) return `${s}${f(a / 1e6)}tr`;
  if (a >= 1e3) return `${s}${Math.round(a / 1e3)}k`;
  return `${s}${Math.round(a)}`;
}

function niceStep(range: number, ticks = 4) {
  if (range <= 0) return 1;
  const raw = range / ticks;
  const p = 10 ** Math.floor(Math.log10(raw));
  const m = raw / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * p;
}

export default function BarChart({ title, hint, series, data, height = 180 }: { title: string; hint?: string; series: Series[]; data: Point[]; height?: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const all = data.flatMap((d) => d.values);
  const maxV = Math.max(0, ...all);
  const minV = Math.min(0, ...all);
  const step = niceStep(maxV - minV || 1);
  const top = Math.ceil(maxV / step) * step || step;
  const bottom = Math.floor(minV / step) * step;
  const range = top - bottom;
  const ticks: number[] = [];
  for (let v = bottom; v <= top + step / 2; v += step) ticks.push(v);
  const y = (v: number) => ((v - bottom) / range) * 100; // % từ đáy
  const zero = y(0);
  const totals = series.map((_, i) => data.reduce((s, d) => s + (d.values[i] ?? 0), 0));
  const every = data.length > 16 ? Math.ceil(data.length / 10) : 1; // nhãn trục X thưa bớt khi nhiều cột
  const empty = !all.some((v) => v !== 0);

  return (
    <section className="rounded-2xl bg-card p-4 ring-1 ring-line">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
        <div>
          <h3 className="text-sm font-bold text-accent">{title}</h3>
          {hint && <p className="text-xs text-ink/60">{hint}</p>}
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-right">
          {series.map((s, i) => (
            <div key={s.label} className="text-xs text-ink/60">
              {series.length > 1 && <span className="mr-1 inline-block h-2.5 w-2.5 rounded-sm align-middle" style={{ background: s.color }} aria-hidden />}
              {series.length > 1 ? s.label : "Tổng"}: <b className="text-sm text-ink tabular-nums">{signed(totals[i])}</b>
            </div>
          ))}
        </div>
      </div>

      {empty ? (
        <p className="py-10 text-center text-sm text-ink/50">Chưa có số liệu trong khoảng này.</p>
      ) : (
        <div className="mt-5 flex gap-2">
          {/* trục Y */}
          <div className="relative w-11 shrink-0 text-right text-[10px] text-ink/60 tabular-nums" style={{ height }}>
            {ticks.map((t) => (
              <span key={t} className="absolute right-0 translate-y-1/2 leading-none" style={{ bottom: `${y(t)}%` }}>
                {compact(t)}
              </span>
            ))}
          </div>
          <div className="min-w-0 flex-1">
            <div className="relative" style={{ height }} onMouseLeave={() => setHover(null)}>
              {ticks.map((t) => (
                <span key={t} className={cn("absolute inset-x-0 border-t", t === 0 ? "border-ink/30" : "border-line")} style={{ bottom: `${y(t)}%` }} aria-hidden />
              ))}
              <div className="absolute inset-0 flex">
                {data.map((d, i) => (
                  <button
                    key={d.label + i}
                    type="button"
                    className="group relative block h-full min-w-0 flex-1 p-0 outline-none"
                    onMouseEnter={() => setHover(i)}
                    onFocus={() => setHover(i)}
                    onBlur={() => setHover(null)}
                    onClick={() => setHover(hover === i ? null : i)}
                    aria-label={`${d.title}: ${series.map((s, k) => `${s.label} ${signed(d.values[k] ?? 0)}`).join(", ")}`}
                  >
                    <span className={cn("absolute inset-y-0 inset-x-px top-0 rounded-md", hover === i ? "bg-ink/5" : "group-focus-visible:bg-ink/5")} aria-hidden />
                    <span className="absolute inset-0 flex justify-center gap-0.5 px-[12%]" aria-hidden>
                      {series.map((s, k) => {
                        const v = d.values[k] ?? 0;
                        const h = Math.abs(y(v) - zero);
                        return (
                          <span key={s.label} className="relative h-full max-w-6 flex-1">
                            <span
                              className="absolute inset-x-0 transition-[height,bottom] duration-500"
                              style={{
                                bottom: `${v >= 0 ? zero : zero - h}%`,
                                height: `${h}%`,
                                minHeight: v ? 1 : 0,
                                background: v < 0 && s.negColor ? s.negColor : s.color,
                                borderRadius: v >= 0 ? "4px 4px 0 0" : "0 0 4px 4px",
                              }}
                            />
                          </span>
                        );
                      })}
                    </span>
                    {hover === i && (
                      <span
                        className={cn(
                          "pointer-events-none absolute bottom-full z-10 mb-1 w-max max-w-56 rounded-lg bg-ink px-2.5 py-1.5 text-left text-xs text-cream shadow-lg",
                          i < data.length / 3 ? "left-0" : i > (data.length * 2) / 3 ? "right-0" : "left-1/2 -translate-x-1/2",
                        )}
                      >
                        <b className="block">{d.title}</b>
                        {series.map((s, k) => (
                          <span key={s.label} className="flex items-center gap-1.5 tabular-nums">
                            <span className="inline-block h-2 w-2 rounded-sm" style={{ background: (d.values[k] ?? 0) < 0 && s.negColor ? s.negColor : s.color }} />
                            {s.label}: <b>{signed(d.values[k] ?? 0)}</b>
                          </span>
                        ))}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            </div>
            {/* trục X */}
            <div className="mt-1 flex text-[10px] text-ink/60" aria-hidden>
              {data.map((d, i) => (
                <span key={d.label + i} className="min-w-0 flex-1 truncate text-center">
                  {i % every === 0 ? d.label : ""}
                </span>
              ))}
            </div>
          </div>
        </div>
      )}

      {!empty && (
        <details className="mt-2 text-xs">
          <summary className="cursor-pointer text-ink/60 select-none">Xem bảng số</summary>
          <div className="mt-2 max-h-64 overflow-auto rounded-lg ring-1 ring-line">
            <table className="w-full text-right tabular-nums">
              <thead className="sticky top-0 bg-muted">
                <tr>
                  <th className="px-2 py-1 text-left">Kỳ</th>
                  {series.map((s) => (
                    <th key={s.label} className="px-2 py-1">{s.label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.map((d, i) => (
                  <tr key={d.label + i} className="border-t border-line">
                    <td className="px-2 py-1 text-left">{d.title}</td>
                    {series.map((s, k) => (
                      <td key={s.label} className={cn("px-2 py-1", (d.values[k] ?? 0) < 0 && "text-danger")}>{signed(d.values[k] ?? 0)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </section>
  );
}
