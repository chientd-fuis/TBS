"use client";
import Link from "next/link";
import { CalendarDays, Clock, ScanFace, UserRound, Wallet } from "lucide-react";
import { cn } from "@/lib/format";
import { useNavGoing } from "@/components/useNavGoing";

const items = [
  { href: "/", label: "Chấm công", icon: ScanFace },
  { href: "/history", label: "Lịch sử", icon: Clock },
  { href: "/schedule", label: "Lịch ca", icon: CalendarDays },
  { href: "/payroll", label: "Bảng lương", icon: Wallet },
  { href: "/account", label: "Tài khoản", icon: UserRound },
];

const isActive = (href: string, path: string) => (href === "/" ? path === "/" || path.startsWith("/closing") : path.startsWith(href));

/**
 * Menu dưới. Chạm tab → tab sáng lên ngay (useNavGoing), trang mới hiện khung chờ lấp lánh (loading.tsx) tới khi tải xong.
 * compact (chế độ hoạt ảnh): thanh nổi bo tròn, khối sáng trượt theo tab đang chọn.
 */
export default function BottomNav({ compact = false }: { compact?: boolean }) {
  const { shown, go } = useNavGoing();
  const activeIdx = items.findIndex((i) => isActive(i.href, shown));

  if (compact)
    return (
      <nav className="fixed inset-x-0 bottom-0 z-20 px-3 pb-[calc(env(safe-area-inset-bottom)+10px)]">
        <ul className="tbs-pill relative mx-auto grid h-16 max-w-lg grid-cols-5 rounded-3xl shadow-[0_12px_30px_rgba(43,26,20,.35)]">
          {activeIdx >= 0 && (
            <li
              aria-hidden
              className="pointer-events-none absolute top-2 h-12 rounded-2xl bg-primary transition-[left] duration-500 ease-[cubic-bezier(.5,1.5,.4,1)]"
              style={{ width: "calc(20% - 12px)", left: `calc(${activeIdx * 20}% + 6px)` }}
            />
          )}
          {items.map(({ href, label, icon: Icon }, i) => {
            const active = i === activeIdx;
            return (
              <li key={href} className="relative">
                <Link
                  href={href}
                  onClick={(e) => go(href, e)}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "flex h-16 flex-col items-center justify-center gap-0.5 text-[10px] font-bold transition-[color,transform] duration-300 active:scale-90",
                    active ? "text-on-primary" : "text-white/65 hover:text-white",
                  )}
                >
                  <Icon size={20} className={cn("transition-transform duration-300", active && "scale-110")} />
                  {label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    );

  return (
    <nav className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-card pb-[env(safe-area-inset-bottom)]">
      <ul className="mx-auto grid max-w-lg grid-cols-5">
        {items.map(({ href, label, icon: Icon }, i) => {
          const active = i === activeIdx;
          return (
            <li key={href}>
              <Link
                href={href}
                onClick={(e) => go(href, e)}
                aria-current={active ? "page" : undefined}
                className={cn("flex flex-col items-center gap-0.5 py-2 text-[11px] transition-transform active:scale-95", active ? "font-bold text-accent" : "text-ink/60")}
              >
                <span className={cn("rounded-full px-3 py-1 transition-colors duration-200", active && "bg-primary text-on-primary")}>
                  <Icon size={20} />
                </span>
                {label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
