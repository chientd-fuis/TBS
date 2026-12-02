"use client";
import type { ReactNode } from "react";
import { ColumnToggle } from "@/components/ColumnToggle";

/*
 * Ẩn / hiện cột các bảng ở Bảng chấm công (gọn trên điện thoại). n = thứ tự cột (bắt đầu từ 1) – khớp đúng thứ tự <th> của bảng.
 * Lựa chọn nhớ trên từng máy.
 */

/** Tổng hợp tháng: Nhân viên (1 – bấm tên xem chi tiết) · Giờ công tính lương (5) luôn hiện. */
const SUMMARY = [
  { n: 2, label: "Giờ thực tế" },
  { n: 3, label: "Giờ chấm công" },
  { n: 4, label: "Chênh" },
  { n: 6, label: "Ngày công" },
  { n: 7, label: "Đi muộn" },
  { n: 8, label: "Về sớm" },
  { n: 9, label: "Quên check-out" },
  { n: 10, label: "Chấm hộ" },
] as const;

export function SummaryColumns({ children }: { children: ReactNode }) {
  return (
    <ColumnToggle cols={SUMMARY} storageKey="tbs.att.summary.hiddenCols" keepNote="Nhân viên + Giờ công luôn hiện · bấm tên để xem chi tiết" minimalLabel="Chỉ tên + giờ công" presetShow={[6]}>
      {children}
    </ColumnToggle>
  );
}

/**
 * Danh sách lượt chấm công (components/AttendanceTable, bản admin): Ngày · Giờ Đến · Giờ Về · Tổng · Format · Giờ công · Ca · Cảnh báo · Ảnh · Ghi chú · thao tác.
 * select = có cột tích chọn ở đầu (xem 1 nhân viên) → các cột lùi 1.
 */
export function RowsColumns({ children, select = false }: { children: ReactNode; select?: boolean }) {
  const o = select ? 1 : 0;
  const cols = [
    { n: 2 + o, label: "Giờ Đến" },
    { n: 3 + o, label: "Giờ Về" },
    { n: 4 + o, label: "Tổng" },
    { n: 5 + o, label: "Format" },
    { n: 7 + o, label: "Ca" },
    { n: 8 + o, label: "Cảnh báo" },
    { n: 9 + o, label: "Ảnh" },
    { n: 10 + o, label: "Ghi chú" },
  ];
  return (
    <ColumnToggle
      cols={cols}
      storageKey={`tbs.att.rows${o}.hiddenCols`}
      keepNote="Ngày + Giờ công + thao tác luôn hiện"
      minimalLabel="Gọn cho điện thoại"
      presetShow={[2 + o, 3 + o, 8 + o]}
    >
      {children}
    </ColumnToggle>
  );
}

/** Tính lại giờ công: ô chọn (1) · Nhân viên (2) · Trạng thái (8) · thao tác (9) luôn hiện. */
const RECALC = [
  { n: 3, label: "Giờ thực tế" },
  { n: 4, label: "Giờ chấm công" },
  { n: 5, label: "Chênh" },
  { n: 6, label: "Dự kiến cộng" },
  { n: 7, label: "Sau tính lại" },
] as const;

export function RecalcColumns({ children }: { children: ReactNode }) {
  return (
    <ColumnToggle cols={RECALC} storageKey="tbs.att.recalc.hiddenCols" keepNote="Nhân viên + Trạng thái + nút luôn hiện" minimalLabel="Chỉ tên + chênh" presetShow={[5]}>
      {children}
    </ColumnToggle>
  );
}
