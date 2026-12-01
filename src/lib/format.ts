export function vnd(n: number | null | undefined) {
  return new Intl.NumberFormat("vi-VN").format(Math.round(n ?? 0)) + " ₫";
}
export function hoursVi(n: number | null | undefined) {
  if (n == null) return "";
  return new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 2 }).format(n);
}
/** Số phút cảnh báo (đi muộn / về sớm / làm thêm…): dưới 60 → "45'", từ 60 → "1H", "1H 30'", "2H 05'" */
export function minutesVi(m: number | null | undefined) {
  const v = Math.max(0, Math.round(m ?? 0));
  if (v < 60) return `${v}'`;
  const h = Math.floor(v / 60);
  const r = v % 60;
  return r ? `${h}H ${String(r).padStart(2, "0")}'` : `${h}H`;
}
export function cn(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(" ");
}

/** Giờ → "2h20" · −0.33 → "−0h20" (sign: thêm "+" khi dương). Dùng được cả server lẫn client. */
export const hmVi = (h: number, sign = false) => {
  const neg = h < -1e-9;
  const t = Math.round(Math.abs(h) * 60);
  return `${neg ? "−" : sign && t > 0 ? "+" : ""}${Math.floor(t / 60)}h${String(t % 60).padStart(2, "0")}`;
};
