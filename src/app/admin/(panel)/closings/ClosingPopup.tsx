"use client";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import AddClosing from "./AddClosing";

export type ClosingPopupData = {
  stores: { id: string; name: string; staff: { id: string; name: string }[]; missing: string[] }[];
  ocrEnabled: boolean;
  today: string;
};

/** Popup chốt ca bù cho 1 ngày chưa chốt ca (mặc định ca Tối) – dùng ở Doanh thu và Đếm tiền. Lưu xong tự đóng + tải lại số. */
export default function ClosingPopup({ data, storeId, date, onClose }: { data: ClosingPopupData; storeId: string; date: string; onClose: () => void }) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", esc);
      document.body.style.overflow = prev;
    };
  }, [onClose]);
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-3 sm:p-6" onClick={onClose} role="dialog" aria-modal="true">
      <div className="w-full max-w-3xl" onClick={(e) => e.stopPropagation()}>
        <AddClosing
          key={`${storeId}|${date}`}
          stores={data.stores}
          existing={{}}
          today={data.today}
          ocrEnabled={data.ocrEnabled}
          preset={{ storeId, date }}
          onClose={onClose}
          onSaved={onClose}
        />
      </div>
    </div>,
    document.body,
  );
}

/** Nút nhỏ "Chốt bù ca Tối" trong 1 ô của bảng server → popup chốt ca bù (mặc định ca Tối). */
export function ClosingFixButton({ data, storeId, date, label = "Chốt bù ca Tối" }: { data: ClosingPopupData; storeId: string; date: string; label?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="rounded-md bg-danger px-1.5 py-0.5 text-[11px] font-semibold text-white hover:bg-danger/85">
        {label}
      </button>
      {open && <ClosingPopup data={data} storeId={storeId} date={date} onClose={() => setOpen(false)} />}
    </>
  );
}

/**
 * Dòng đỏ "chưa chốt ca" trong bảng server (Đếm tiền): bấm → popup chốt ca bù.
 * Đủ ô như dòng thường (ô 1 ngày, ô 2 thông báo, `rest` ô trống) → ẩn / hiện cột không làm lệch bảng.
 */
export function MissingClosingRow({ data, storeId, date, label, sub, rest }: { data: ClosingPopupData; storeId: string; date: string; label: string; sub?: string; rest: number }) {
  const [open, setOpen] = useState(false);
  return (
    <tr onClick={() => !open && setOpen(true)} className="cursor-pointer bg-bad-bg hover:bg-bad-bg/70" title="Bấm để chốt ca bù">
      <td className="whitespace-nowrap font-semibold text-danger">
        {label}
        {sub && <div className="text-xs font-normal text-ink/60">{sub}</div>}
      </td>
      <td className="whitespace-nowrap text-right text-sm font-semibold text-danger">
        ⚠ Chưa chốt ca – bấm chốt bù
        {open && <ClosingPopup data={data} storeId={storeId} date={date} onClose={() => setOpen(false)} />}
      </td>
      {Array.from({ length: rest }, (_, i) => (
        <td key={i} />
      ))}
    </tr>
  );
}
