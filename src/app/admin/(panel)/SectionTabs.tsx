"use client";
import Link from "next/link";
import { cn } from "@/lib/format";
import { useNavGoing } from "@/components/useNavGoing";
import LinkPending from "@/components/LinkPending";
import { activeLink, canSee, NAV } from "./nav-items";

/** Thanh tab đầu trang cho mục menu gộp nhiều trang (Cài đặt | Ca làm việc | Ngày lễ, Duyệt đăng ký | Thiết bị, Quản lý admin | Hoạt động admin). */
export default function SectionTabs({ counts, owner = false, perms = [], hide = [] }: { counts: Record<string, number>; owner?: boolean; perms?: string[]; hide?: string[] }) {
  // chạm tab → sáng ngay (trang đang tới), nội dung hiện khung chờ (admin/(panel)/loading.tsx)
  const { path, shown, go } = useNavGoing();
  const access = { owner, perms, hide };
  for (const g of NAV) {
    if (!g.tabs) continue;
    const links = g.links.filter((l) => canSee(l, access));
    const cur = activeLink(path, links);
    if (!cur || links.length < 2) continue;
    const sel = activeLink(shown, links) ?? cur;
    return (
      <nav className="flex flex-wrap gap-2">
        {links.map((l) => {
          const n = l.badge ? counts[l.badge] ?? 0 : 0;
          return (
            <Link
              key={l.href}
              href={l.href}
              onClick={(e) => go(l.href, e)}
              aria-current={l === sel ? "page" : undefined}
              className={cn(
                "relative flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-sm font-semibold ring-1 transition-colors duration-200",
                l === sel ? "bg-secondary text-white ring-secondary" : "bg-card text-ink ring-line-strong hover:bg-primary-light",
              )}
            >
              {l.label}
              {n > 0 && <span className="rounded-full bg-danger px-1.5 text-xs font-bold text-white">{n}</span>}
              <LinkPending />
            </Link>
          );
        })}
      </nav>
    );
  }
  return null;
}
