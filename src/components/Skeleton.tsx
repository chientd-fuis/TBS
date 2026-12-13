import { cn } from "@/lib/format";

/*
 * Khung chờ lấp lánh (shimmer) – dùng trong các file loading.tsx: chuyển tab là hiện NGAY khung trang mới
 * thay vì đứng yên ở trang cũ chờ server. Màu theo theme (globals.css .tbs-skel), tự tắt lấp lánh khi
 * mức hiệu ứng "Tắt" / máy bật Giảm chuyển động. Hiện mờ dần (.tbs-loading). Lọc / đổi tham số trên CÙNG trang không hiện khung chờ (giữ nội dung cũ + vạch tiến trình).
 */

export function Skel({ className, style }: { className?: string; style?: React.CSSProperties }) {
  return <div aria-hidden className={cn("tbs-skel", className)} style={style} />;
}

/** khung ngoài: báo trình đọc màn hình "Đang tải" */
function Frame({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div role="status" aria-live="polite" aria-busy="true" className={cn("tbs-loading", className)}>
      <span className="sr-only">Đang tải…</span>
      {children}
    </div>
  );
}

/** vài dòng danh sách (ô vuông + 2 dòng chữ + số bên phải) */
function Rows({ n = 4 }: { n?: number }) {
  return (
    <div className="space-y-3">
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className="flex items-center gap-3">
          <Skel className="h-10 w-10 shrink-0 rounded-xl" />
          <div className="min-w-0 flex-1 space-y-1.5">
            <Skel className="h-3.5 rounded-md" style={{ width: `${70 - (i % 3) * 12}%` }} />
            <Skel className="h-3 w-1/3 rounded-md" />
          </div>
          <Skel className="h-4 w-14 shrink-0 rounded-md" />
        </div>
      ))}
    </div>
  );
}

function CardBox({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn("rounded-2xl bg-card p-4 ring-1 ring-line", className)}>{children}</div>;
}

export type UserSkeletonKind = "home" | "list" | "cards" | "form" | "grid" | "chat" | "plain";

/** App nhân viên – theo dáng từng trang để chuyển cảnh liền mạch */
export function UserSkeleton({ kind = "list" }: { kind?: UserSkeletonKind }) {
  return (
    <Frame className="space-y-3">
      {kind === "plain" ? (
        <CardBox className="space-y-3">
          <Skel className="h-5 w-40 rounded-md" />
          <Skel className="h-3.5 rounded-md" />
          <Skel className="h-3.5 w-11/12 rounded-md" />
          <Skel className="h-3.5 w-4/5 rounded-md" />
          <Rows n={3} />
        </CardBox>
      ) : kind === "home" ? (
        <>
          {/* thẻ chấm công: chế độ hoạt ảnh → khối tối (globals.css .ui-compact .tbs-skel-hero) */}
          <div className="tbs-skel tbs-skel-hero flex h-[22rem] flex-col items-center justify-center gap-3 rounded-[30px]" aria-hidden>
            <span className="tbs-skel-orb h-36 w-36 rounded-full" />
          </div>
          <div className="grid grid-cols-3 gap-2">
            <Skel className="h-14 rounded-2xl" />
            <Skel className="h-14 rounded-2xl" />
            <Skel className="h-14 rounded-2xl" />
          </div>
          <CardBox>
            <Skel className="mb-3 h-4 w-24 rounded-md" />
            <Rows n={2} />
          </CardBox>
        </>
      ) : (
        <>
          <div className="flex items-center justify-between gap-3">
            <Skel className="h-6 w-36 rounded-lg" />
            <Skel className="h-9 w-28 rounded-xl" />
          </div>
          {kind === "list" && (
            <>
              <div className="grid grid-cols-3 gap-2">
                <Skel className="tbs-skel-hero h-[4.5rem] rounded-2xl" />
                <Skel className="tbs-skel-hero h-[4.5rem] rounded-2xl" />
                <Skel className="tbs-skel-hero h-[4.5rem] rounded-2xl" />
              </div>
              <CardBox>
                <Rows n={5} />
              </CardBox>
            </>
          )}
          {kind === "cards" && (
            <>
              <Skel className="tbs-skel-hero h-44 rounded-[28px]" />
              <CardBox>
                <Rows n={4} />
              </CardBox>
              <CardBox>
                <Rows n={2} />
              </CardBox>
            </>
          )}
          {kind === "grid" && (
            <>
              <Skel className="h-11 rounded-2xl" />
              <Skel className="h-12 rounded-2xl" />
              <CardBox className="space-y-2">
                <div className="grid grid-cols-7 gap-1.5">
                  {Array.from({ length: 21 }, (_, i) => (
                    <Skel key={i} className="h-12 rounded-lg" />
                  ))}
                </div>
              </CardBox>
            </>
          )}
          {kind === "form" && (
            <CardBox className="space-y-4">
              {Array.from({ length: 4 }, (_, i) => (
                <div key={i} className="space-y-1.5">
                  <Skel className="h-3.5 w-28 rounded-md" />
                  <Skel className="h-10 rounded-xl" />
                </div>
              ))}
              <Skel className="h-12 rounded-xl" />
            </CardBox>
          )}
          {kind === "chat" && (
            <CardBox className="space-y-3">
              <Skel className="h-12 w-3/4 rounded-2xl" />
              <Skel className="ml-auto h-10 w-1/2 rounded-2xl" />
              <Skel className="h-16 w-4/5 rounded-2xl" />
              <Skel className="mt-6 h-11 rounded-xl" />
            </CardBox>
          )}
        </>
      )}
    </Frame>
  );
}

/** Trang admin / khu Quản lý: tiêu đề + hàng lọc + ô số + bảng */
export function AdminSkeleton({ title = true, tiles = true, rows = 8 }: { title?: boolean; tiles?: boolean; rows?: number }) {
  return (
    <Frame className="space-y-4">
      {title && (
        <div className="space-y-2">
          <Skel className="h-7 w-48 rounded-lg" />
          <Skel className="h-4 w-72 max-w-full rounded-md" />
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <Skel className="h-9 w-40 rounded-xl" />
        <Skel className="h-9 w-28 rounded-xl" />
        <Skel className="h-9 w-24 rounded-xl" />
      </div>
      {tiles && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {Array.from({ length: 4 }, (_, i) => (
            <CardBox key={i} className="space-y-2">
              <Skel className="h-3.5 w-20 rounded-md" />
              <Skel className="h-6 w-28 rounded-lg" />
            </CardBox>
          ))}
        </div>
      )}
      <CardBox className="space-y-3">
        <Skel className="h-8 rounded-lg" />
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className="flex gap-3">
            <Skel className="h-5 flex-[2] rounded-md" />
            <Skel className="h-5 flex-1 rounded-md" />
            <Skel className="h-5 flex-1 rounded-md" />
            <Skel className="hidden h-5 flex-1 rounded-md sm:block" />
          </div>
        ))}
      </CardBox>
    </Frame>
  );
}
