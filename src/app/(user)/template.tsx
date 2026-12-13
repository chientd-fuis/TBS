/**
 * Bọc nội dung từng trang – template tạo lại mỗi lần chuyển trang
 * → chế độ Gọn: các khối của trang mới hiện lần lượt (globals.css .ui-compact .tbs-tpl).
 */
export default function Template({ children }: { children: React.ReactNode }) {
  return <div className="tbs-tpl space-y-4">{children}</div>;
}
