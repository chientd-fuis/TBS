/*
 * Tổng kết năm – danh sách mục (dùng chung server + trình duyệt, không import gì chạy server).
 * pos = mục tích cực: có nút Công bố (kèm thưởng / công khai popup toàn nhân viên).
 * neg = mục tiêu cực: chỉ admin xem, không công bố (tránh làm nhân viên mất mặt).
 */
export type YearCat = "ontime" | "hours" | "income" | "bonus" | "cashier" | "late" | "missout" | "penalty" | "loss";

export const YEAR_CATS: { key: YearCat; icon: string; title: string; hint: string; pos: boolean }[] = [
  { key: "ontime", icon: "⏰", title: "Đúng giờ nhất", hint: "Tỉ lệ ca vào đúng giờ (từ 20 ca trở lên)", pos: true },
  { key: "hours", icon: "💪", title: "Chăm chỉ nhất", hint: "Nhiều giờ công nhất cả năm", pos: true },
  { key: "income", icon: "💰", title: "Thu nhập cao nhất", hint: "Tổng thực nhận các bảng lương trong năm", pos: true },
  { key: "bonus", icon: "🎁", title: "Được thưởng nhiều nhất", hint: "Tổng tiền thưởng trong năm", pos: true },
  { key: "cashier", icon: "🧾", title: "Thu ngân chuẩn nhất", hint: "Chốt từ 10 ca trở lên, ít lệch két nhất", pos: true },
  { key: "late", icon: "🐢", title: "Đi muộn nhiều nhất", hint: "Số ca vào muộn", pos: false },
  { key: "missout", icon: "🚪", title: "Quên check-out nhiều nhất", hint: "Số lượt quên check-out", pos: false },
  { key: "penalty", icon: "⚠", title: "Bị phạt nhiều nhất", hint: "Tổng tiền phạt trong năm", pos: false },
  { key: "loss", icon: "💸", title: "Thu ngân thất thoát nhiều nhất", hint: "Tổng tiền thiếu két chia theo ca người chốt", pos: false },
];

export const yearCatOf = (k: string) => YEAR_CATS.find((c) => c.key === k);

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
    category: YearCat;
    public: boolean;
    message: string;
    bonusMonth: string;
    publishedAt: string;
    publishedBy: string;
    winners: { userId: string; name: string; rank: number; bonus: number }[];
  }[];
};
