"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { CalendarDays, Clock, ScanFace, UserRound, Wallet } from "lucide-react";
import { cn } from "@/lib/format";

const items = [
  { href: "/", label: "Chấm công", icon: ScanFace },
  { href: "/history", label: "Lịch sử", icon: Clock },
  { href: "/schedule", label: "Lịch ca", icon: CalendarDays },
  { href: "/payroll", label: "Bảng lương", icon: Wallet },
  { href: "/account", label: "Tài khoản", icon: UserRound },
];

const isActive = (href: string, path: string) => (href === "/" ? path === "/" || path.startsWith("/closing") : path.startsWith(href));

/**
 * Menu dưới. compact (chế độ Gọn): thanh nổi bo tròn, khối sáng trượt theo tab đang chọn.
 */
export default function BottomNav({ compact = false }: { compact?: boolean }) {
  const path = usePathname();
  const activeIdx = items.findIndex((i) => isActive(i.href, path));

  if (compact)
    return (
      <nav className="fixed inset-x-0 bottom-0 z-20 px-3 pb-[calc(env(safe-area-inset-bottom)+10px)]">
        <ul className="relative mx-auto grid h-16 max-w-lg grid-cols-5 tbs-pill rounded-3xl shadow-[0_12px_30px_rgba(43,26,20,.35)]">
          {activeIdx >= 0 && (
            <li
              aria-hidden
              className="tbs-nav-blob pointer-events-none absolute top-2 h-12 rounded-2xl bg-primary transition-[left] duration-500 ease-[cubic-bezier(.5,1.5,.4,1)]"
              style={{ width: "calc(20% - 12px)", left: `calc(${activeIdx * 20}% + 6px)` }}
            />
          )}
          {items.map(({ href, label, icon: Icon }, i) => {
            const active = i === activeIdx;
            return (
              <li key={href} className="relative">
                <Link
                  href={href}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "flex h-16 flex-col items-center justify-center gap-0.5 text-[10px] font-bold transition-colors duration-300",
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
        {items.map(({ href, label, icon: Icon }) => {
          const active = isActive(href, path);
          return (
            <li key={href}>
              <Link href={href} className={cn("flex flex-col items-center gap-0.5 py-2 text-[11px]", active ? "font-bold text-accent" : "text-ink/60")}>
                <span className={cn("rounded-full px-3 py-1", active && "bg-primary text-on-primary")}>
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
