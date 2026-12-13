"use client";
import Link from "next/link";
import { cn } from "@/lib/format";
import { useNavGoing } from "@/components/useNavGoing";
import LinkPending from "@/components/LinkPending";

export default function ManageTabs({ tabs }: { tabs: { href: string; label: string }[] }) {
  // chạm tab → sáng ngay, trang mới hiện khung chờ (manage/loading.tsx)
  const { shown, go } = useNavGoing();
  return (
    <nav className="flex gap-1 overflow-x-auto rounded-xl bg-card p-1 ring-1 ring-line">
      {tabs.map((t) => (
        <Link
          key={t.href}
          href={t.href}
          onClick={(e) => go(t.href, e)}
          aria-current={shown.startsWith(t.href) ? "page" : undefined}
          className={cn("relative shrink-0 rounded-lg px-3 py-1.5 text-sm whitespace-nowrap transition-colors duration-200", shown.startsWith(t.href) ? "bg-secondary font-bold text-white" : "text-ink/70 hover:bg-primary-light")}
        >
          {t.label}
          <LinkPending />
        </Link>
      ))}
    </nav>
  );
}
