import Link from "next/link";
import { cn } from "@/lib/format";

/** Nhóm tab dạng thanh – khối nền trượt tới tab đang chọn (chế độ Gọn). Các tab là link (server component). */
export default function SlideTabs({ items, dark = false, className }: { items: { href: string; label: string; on: boolean }[]; dark?: boolean; className?: string }) {
  const idx = Math.max(0, items.findIndex((i) => i.on));
  const n = items.length;
  return (
    <nav className={cn("relative grid rounded-2xl bg-muted p-1 text-sm", className)} style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}>
      <span
        aria-hidden
        className={cn("absolute top-1 bottom-1 rounded-xl shadow-sm transition-[left] duration-500 ease-[cubic-bezier(.5,1.5,.4,1)]", dark ? "tbs-pill" : "bg-card")}
        style={{ width: `calc((100% - 8px) / ${n})`, left: `calc(4px + ${idx} * (100% - 8px) / ${n})` }}
      />
      {items.map((t) => (
        <Link
          key={t.href + t.label}
          href={t.href}
          aria-current={t.on ? "page" : undefined}
          className={cn("relative rounded-xl py-2 text-center font-bold transition-colors duration-300", t.on ? (dark ? "text-white" : "text-ink") : "text-ink/60")}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
