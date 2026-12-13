"use client";
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";

/**
 * Tab sáng lên NGAY khi chạm (không chờ trang mới tải xong) → thao tác trên điện thoại thấy mượt.
 *  - shown: đường dẫn để tô tab đang chọn (= trang đang tới, hoặc trang hiện tại)
 *  - go(href, e): gọi trong onClick của link tab (bỏ qua Ctrl/Cmd/Shift + click = mở tab mới)
 * Trang mới hiện (pathname đổi) → về theo trang thật; mạng treo 15 giây → tự bỏ.
 */
export function useNavGoing() {
  const path = usePathname();
  const [going, setGoing] = useState<string | null>(null);
  useEffect(() => setGoing(null), [path]);
  useEffect(() => {
    if (!going) return;
    const t = window.setTimeout(() => setGoing(null), 15_000);
    return () => window.clearTimeout(t);
  }, [going]);
  const go = (href: string, e?: { metaKey?: boolean; ctrlKey?: boolean; shiftKey?: boolean; altKey?: boolean; button?: number }) => {
    if (e && (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || (e.button ?? 0) !== 0)) return; // mở tab mới → trang này không đổi
    const p = href.split(/[?#]/)[0];
    if (p !== path) setGoing(p);
  };
  return { path, shown: going ?? path, going: !!going, go };
}
