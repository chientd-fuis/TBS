"use client";
import { useLinkStatus } from "next/link";
import { cn } from "@/lib/format";

/** Đặt BÊN TRONG <Link> (link cần class relative): đang chờ trang mới → chấm nhỏ nhấp nháy ở góc (Next.js useLinkStatus) */
export default function LinkPending({ className }: { className?: string }) {
  const { pending } = useLinkStatus();
  return <span aria-hidden className={cn("pointer-events-none absolute top-1 right-1 h-1.5 w-1.5 rounded-full bg-current transition-opacity duration-200", pending ? "animate-pulse opacity-80" : "opacity-0", className)} />;
}
