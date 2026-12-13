"use client";
import { useEffect, useState } from "react";

/** Số tiền đếm lên từ 0 (chế độ Gọn). Mức hiệu ứng "Tắt" / máy bật Giảm chuyển động → hiện số luôn. */
export default function CountUp({ value, duration = 1100, className }: { value: number; duration?: number; className?: string }) {
  const [shown, setShown] = useState(value);
  useEffect(() => {
    const off =
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ||
      !!document.querySelector(".motion-off, .motion-light");
    if (off || !value) {
      setShown(value);
      return;
    }
    let raf = 0;
    const t0 = performance.now();
    const tick = (t: number) => {
      const k = Math.min(1, (t - t0) / duration);
      setShown(Math.round(value * (1 - Math.pow(1 - k, 4))));
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    setShown(0);
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, duration]);
  return (
    <span className={className} aria-label={Math.round(value).toLocaleString("vi-VN")}>
      <span aria-hidden>{shown.toLocaleString("vi-VN")}</span>
    </span>
  );
}
