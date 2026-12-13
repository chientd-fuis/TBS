"use client";
import { useState, useTransition } from "react";
import { AwardCard } from "@/components/AwardCard";
import type { AwardPopupItem } from "@/lib/year-award";
import { seenYearAwards } from "@/app/year-award-actions";

/** Popup vinh danh Tổng kết năm – nhiều mục thì bấm qua từng mục; bấm nút cuối = đã xem hết (không hiện lại). */
export default function YearAwardPopup({ items }: { items: AwardPopupItem[] }) {
  const [i, setI] = useState(0);
  const [open, setOpen] = useState(true);
  const [pending, start] = useTransition();
  if (!open || !items.length) return null;
  const a = items[i];
  const last = i === items.length - 1;
  const next = () => {
    if (!last) return setI(i + 1);
    start(async () => {
      await seenYearAwards(items.map((x) => x.id)).catch(() => null);
      setOpen(false);
    });
  };
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-shade/50 p-4">
      <div role="dialog" aria-modal="true" className="w-full max-w-sm space-y-3">
        <AwardCard year={a.year} icon={a.icon} title={a.title} winners={a.winners} message={a.message} myBonus={a.myBonus} />
        {items.length > 1 && (
          <p className="text-center text-xs font-semibold text-white">
            {i + 1} / {items.length}
          </p>
        )}
        <button type="button" onClick={next} disabled={pending} className="w-full rounded-2xl bg-primary py-3 text-base font-bold text-on-primary shadow-lg disabled:opacity-70">
          {last ? (pending ? "…" : "Tuyệt vời! 🎉") : "Tiếp ›"}
        </button>
      </div>
    </div>
  );
}
