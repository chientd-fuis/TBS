import { UserSkeleton } from "@/components/Skeleton";

/** Chuyển trang trong app nhân viên: hiện ngay khung chờ (trang chủ chấm công + mọi trang chưa có khung riêng) */
export default function Loading() {
  return <UserSkeleton kind="home" />;
}
