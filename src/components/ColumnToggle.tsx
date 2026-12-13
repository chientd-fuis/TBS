"use client";
import { useEffect, useState, type ReactNode } from "react";
import { cn } from "@/lib/format";

/**
 * Ẩn / hiện cột của bảng bên trong (cho mobile dễ nhìn). cols = các cột được phép ẩn (n = thứ tự cột, bắt đầu từ 1);
 * cột không có trong cols luôn hiện. Ẩn bằng CSS nth-child → không đụng bảng server; nhớ lựa chọn trên máy này (storageKey).
 * Ô gộp cột (colSpan) không bị ẩn → dòng nào cần thẳng hàng thì viết đủ ô (cả dòng tổng ở tfoot).
 */
export function ColumnToggle({
  cols,
  storageKey,
  keepNote,
  minimalLabel,
  presetShow = [],
  defaultHidden = [],
  extra,
  children,
}: {
  cols: readonly { n: number; label: string }[];
  storageKey: string;
  /** VD "Tên + Thực nhận luôn hiện" */
  keepNote: string;
  /** nút gọn: ẩn hết các cột ẩn được (trừ presetShow), VD "Chỉ tên + thực nhận" */
  minimalLabel: string;
  /** cột vẫn hiện khi bấm nút gọn (VD bảng lương: Chuyển khoản) */
  presetShow?: number[];
  /** cột ẩn sẵn khi máy này chưa chọn lần nào */
  defaultHidden?: number[];
  /** bộ lọc khác đặt cùng hàng nút (VD "Ẩn NV 0đ / đã nghỉ") */
  extra?: ReactNode;
  children: ReactNode;
}) {
  const all = cols.map((c) => c.n);
  const [hidden, setHidden] = useState<number[]>(defaultHidden);
  const [open, setOpen] = useState(false);
  const scope = `ct-${storageKey.replace(/[^a-z0-9]/gi, "")}`;
  useEffect(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      const v = raw == null ? defaultHidden : JSON.parse(raw);
      if (Array.isArray(v)) setHidden(v.filter((n) => all.includes(n)));
    } catch {}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageKey]);
  const save = (v: number[]) => {
    setHidden(v);
    try {
      localStorage.setItem(storageKey, JSON.stringify(v));
    } catch {}
  };
  const toggle = (n: number) => save(hidden.includes(n) ? hidden.filter((x) => x !== n) : [...hidden, n]);
  const presetHidden = all.filter((n) => !presetShow.includes(n));
  const minimal = hidden.length === presetHidden.length && presetHidden.every((n) => hidden.includes(n));
  // :not(td th / td td) → bỏ qua bảng con lồng trong ô (VD chi tiết ca mở ra dưới 1 dòng)
  const css = hidden
    .map(
      (n) =>
        `.${scope} thead th:nth-child(${n}):not(td th), .${scope} tbody tr > td:nth-child(${n}):not([colspan]):not(td td), .${scope} tfoot tr > td:nth-child(${n}):not([colspan]):not(td td) { display: none; }`,
    )
    .join("\n");

  return (
    <div className={scope}>
      {css && <style>{css}</style>}
      {/* mb-3: tách hàng nút khỏi tiêu đề bảng (không bọc children – giữ nguyên bố cục / cuộn của bảng) */}
      <div className="mt-3 mb-3 flex flex-wrap items-center gap-2 text-sm">
        <button type="button" onClick={() => setOpen((o) => !o)} className="rounded-xl bg-card px-3 py-1.5 font-semibold ring-1 ring-line-strong hover:bg-primary-light">
          👁 Ẩn / hiện cột{hidden.length ? ` (đang ẩn ${hidden.length})` : ""}
        </button>
        <button
          type="button"
          onClick={() => save(minimal ? [] : presetHidden)}
          className={cn("rounded-xl px-3 py-1.5 ring-1", minimal ? "bg-secondary font-semibold text-white ring-secondary" : "bg-card ring-line-strong hover:bg-primary-light")}
        >
          {minimal ? "Hiện đủ cột" : minimalLabel}
        </button>
        {extra}
      </div>
      {open && (
        <div className="mb-3 flex flex-wrap gap-1.5 rounded-xl bg-cream p-2 text-sm">
          {cols.map((c) => {
            const on = !hidden.includes(c.n);
            return (
              <button
                key={c.n}
                type="button"
                onClick={() => toggle(c.n)}
                className={cn("rounded-lg px-2.5 py-1 ring-1", on ? "bg-card font-semibold ring-line-strong" : "bg-transparent text-ink/50 line-through ring-transparent")}
              >
                {on ? "☑" : "☐"} {c.label}
              </button>
            );
          })}
          <span className="self-center text-xs text-ink/50">{keepNote}</span>
        </div>
      )}
      {children}
    </div>
  );
}
