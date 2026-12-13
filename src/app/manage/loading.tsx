import { AdminSkeleton } from "@/components/Skeleton";

/** Khu Quản lý: đổi tab (hàng tab giữ nguyên ở layout) */
export default function Loading() {
  return <AdminSkeleton title={false} tiles={false} />;
}
