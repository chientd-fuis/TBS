/** Đang tải: khung chờ lấp lánh (thay cho màn trắng) */
export default function Loading() {
  return (
    <div className="space-y-3" aria-busy="true" aria-label="Đang tải">
      <div className="tbs-skel h-7 w-40" />
      <div className="tbs-skel h-36 rounded-3xl" />
      <div className="tbs-skel h-20 rounded-2xl" />
      <div className="tbs-skel h-20 rounded-2xl" />
    </div>
  );
}
