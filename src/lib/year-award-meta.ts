/*
 * Tổng kết năm – danh sách mục (dùng chung server + trình duyệt, không import gì chạy server).
 * Mọi mục đều có nút Công bố (kèm thưởng / công khai popup toàn nhân viên).
 * pos = mục tích cực · neg (pos: false) = mục "vinh danh cho vui": công bố dưới tên giải vui (fun), admin sửa được tên.
 */
export type YearCat = "ontime" | "hours" | "income" | "bonus" | "cashier" | "late" | "missout" | "penalty" | "loss";

export const YEAR_CATS: { key: YearCat; icon: string; title: string; hint: string; pos: boolean; fun?: string }[] = [
  { key: "ontime", icon: "⏰", title: "Đúng giờ nhất", hint: "Tỉ lệ ca vào đúng giờ (từ 20 ca trở lên)", pos: true },
  { key: "hours", icon: "💪", title: "Chăm chỉ nhất", hint: "Nhiều giờ công nhất cả năm", pos: true },
  { key: "income", icon: "💰", title: "Thu nhập cao nhất", hint: "Tổng thực nhận các bảng lương trong năm", pos: true },
  { key: "bonus", icon: "🎁", title: "Được thưởng nhiều nhất", hint: "Tổng tiền thưởng trong năm", pos: true },
  { key: "cashier", icon: "🧾", title: "Thu ngân chuẩn nhất", hint: "Chốt từ 10 ca trở lên, ít lệch két nhất", pos: true },
  { key: "late", icon: "🐢", title: "Đi muộn nhiều nhất", hint: "Số ca vào muộn", pos: false, fun: "Giải Rùa Vàng – đi muộn nhiều nhất" },
  { key: "missout", icon: "🚪", title: "Quên check-out nhiều nhất", hint: "Số lượt quên check-out", pos: false, fun: "Giải Quên Đường Về – quên check-out nhiều nhất" },
  { key: "penalty", icon: "⚠", title: "Bị phạt nhiều nhất", hint: "Tổng tiền phạt trong năm", pos: false, fun: "Giải Nhà Tài Trợ Quỹ Phạt" },
  { key: "loss", icon: "💸", title: "Thu ngân thất thoát nhiều nhất", hint: "Tổng tiền thiếu két chia theo ca người chốt", pos: false, fun: "Giải Két Bay – thất thoát nhiều nhất" },
];

export const yearCatOf = (k: string) => YEAR_CATS.find((c) => c.key === k);
/** Vinh danh riêng: admin tự tạo (tên + icon), chọn nhân viên bất kỳ – luôn áp dụng TOÀN CHUỖI */
export const isCustomCat = (k: string) => k.startsWith("custom:");

/** Số liệu cả năm của 1 nhân viên */
export type YearPerson = {
  userId: string;
  name: string;
  store: string;
  income: number; // thực nhận (bảng lương)
  bonus: number;
  penalty: number;
  hours: number;
  shifts: number;
  late: number;
  ontimePct: number | null; // null = dưới 20 ca
  missout: number;
  closings: number; // số ca chốt (thu ngân)
  loss: number; // tiền thiếu két (dương)
};

export type YearSummary = {
  year: string;
  scope: string;
  scopeName: string;
  totals: { income: number; bonus: number; penalty: number; hours: number; shifts: number; ontimePct: number | null; late: number; missout: number; loss: number };
  people: YearPerson[];
  /** xếp hạng từng mục: userId + dòng mô tả */
  ranks: Record<YearCat, { userId: string; name: string; line: string }[]>;
  awards: {
    category: string; // YearCat | custom:<id>
    title: string;
    icon: string;
    public: boolean;
    message: string;
    bonusMonth: string;
    publishedAt: string;
    publishedBy: string;
    winners: { userId: string; name: string; rank: number; bonus: number }[];
  }[];
};
