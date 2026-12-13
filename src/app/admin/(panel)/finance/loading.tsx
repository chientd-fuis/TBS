import { AdminSkeleton } from "@/components/Skeleton";

/** Đổi tab trong Tài chính (tiêu đề + hàng tab giữ nguyên ở layout) */
export default function Loading() {
  return <AdminSkeleton title={false} />;
}
