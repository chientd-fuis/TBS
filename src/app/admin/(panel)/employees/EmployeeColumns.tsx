"use client";
import type { ReactNode } from "react";
import { ColumnToggle } from "@/components/ColumnToggle";

/** Ẩn / hiện cột danh sách nhân viên: "Họ tên" (1) và cột Sửa / Chi tiết (8) luôn hiện. */
const COLS = [
  { n: 2, label: "Email" },
  { n: 3, label: "SĐT" },
  { n: 4, label: "Cơ sở" },
  { n: 5, label: "Đã làm" },
  { n: 6, label: "Lương" },
  { n: 7, label: "Trạng thái" },
] as const;

export default function EmployeeColumns({ children }: { children: ReactNode }) {
  return (
    <ColumnToggle cols={COLS} storageKey="tbs.employees.hiddenCols2" keepNote="Họ tên + nút Sửa / Chi tiết luôn hiện" minimalLabel="Chỉ họ tên">
      {children}
    </ColumnToggle>
  );
}
