import { AdminSkeleton } from "@/components/Skeleton";

/** Chuyển trang admin: hiện ngay khung chờ lấp lánh (menu + đầu trang giữ nguyên) */
export default function Loading() {
  return <AdminSkeleton />;
}
