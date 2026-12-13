import type { ReactNode } from "react";
import { formatDuration } from "@/lib/calc";
import { hoursVi, minutesVi } from "@/lib/format";
import { localTime, viDate, weekdayVi } from "@/lib/time";
import { Badge, Empty } from "@/components/ui";
import AttEditButton from "@/components/user/AttEditButton";
import ClampNote from "@/components/ClampNote";
import { autoApplied } from "@/lib/hours-recalc";

export type AttRow = {
  _id: unknown;
  workDate: string;
  checkInAt: Date;
  checkOutAt?: Date | null;
  totalHours?: number | null;
  roundedHours?: number | null;
  lateMinutes?: number | null;
  earlyMinutes?: number | null;
  shiftLabel?: string | null;
  outOfShift?: boolean | null;
  status: string;
  source?: string | null;
  createdByAdminName?: string | null;
  manualReason?: string | null;
  note?: string | null;
  staffNote?: string | null;
  extraHours?: number | null;
  /** Tính lại giờ công: app tự cộng (+0,5h) cho ca thiếu ít phút tới mốc làm tròn – đã gồm trong roundedHours */
  autoPlus?: number | null;
  autoBase?: number | null;
  checkInPhotoId?: string | null;
  checkOutPhotoId?: string | null;
  checkInPendingPhotoId?: unknown;
  checkOutPendingPhotoId?: unknown;
  /** "Hỗ trợ tại X" / "Hỗ trợ từ Y" – xem lib/support.labelSupport */
  supportLabel?: string;
  /** ca thử việc (3 ca đầu của nhân viên thử việc) · hệ số giờ công (0,5 = 50%) */
  trial?: boolean | null;
  payFactor?: number | null;
  /** làm ngoài giờ / ngoài ca chờ admin xác nhận (lib/overtime.ts) */
  overtime?: { status?: string | null; deltaHours?: number | null; outOfShift?: boolean | null } | null;
};
const trialText = (r: AttRow) => `Ca thử việc${r.payFactor != null && r.payFactor < 1 ? ` · tính ${Math.round(r.payFactor * 100)}% giờ công` : ""}`;

/** Nhãn ngắn ở cột Cảnh báo thay cho câu ghi chú dài: "Ngoài ca +5h · chờ duyệt" */
function OvertimeBadge({ ot }: { ot: NonNullable<AttRow["overtime"]> }) {
  if (!ot.status) return null;
  const what = `${ot.outOfShift ? "Ngoài ca" : "Ngoài giờ"}${ot.deltaHours ? ` +${hoursVi(ot.deltaHours)}h` : ""}`;
  if (ot.status === "PENDING") return <Badge tone="orange">{what} · chờ duyệt</Badge>;
  if (ot.status === "APPROVED") return <Badge tone="green">{what} · đã duyệt</Badge>;
  if (ot.status === "REJECTED") return <Badge tone="red">{what} · không duyệt</Badge>;
  return null;
}
/** ghi chú tự sinh lúc check-out "… chờ admin xác nhận (mặc định vẫn tính)" – nhãn ở cột Cảnh báo đã nói, không lặp lại */
const autoOvertimeNote = (r: AttRow) => r.overtime?.status === "PENDING" && !!r.staffNote?.includes("chờ admin xác nhận");

/** Bảng chấm công theo mẫu: Ngày | Giờ Đến | Giờ Về | Tổng | Format | Giờ tính công | Ca | Cảnh báo | Ảnh | Ghi chú (spec 5) */
export function AttendanceTable({
  rows,
  tz,
  actions,
  staffView = false,
  select,
  totals = false,
  staffEdit,
}: {
  rows: AttRow[];
  tz: string;
  actions?: (r: AttRow) => ReactNode;
  /** trang nhân viên: cột Ghi chú chỉ hiện ghi chú admin để lại */
  staffView?: boolean;
  /** cột tích chọn (xoá hàng loạt): ô thuộc form formId; header = ô "chọn tất cả" */
  select?: { formId: string; header?: ReactNode; disabled?: boolean };
  /** dòng tổng cuối bảng: tổng giờ thực tế · tổng giờ tính công · chênh */
  totals?: boolean;
  /** trang nhân viên: lượt bấm được để gửi yêu cầu sửa giờ (nhãn Quên check-out / Đi muộn / Về sớm) · lượt đã gửi, chờ duyệt */
  staffEdit?: { editable: Set<string>; pending: Set<string> };
}) {
  if (!rows.length) return <Empty>Chưa có dữ liệu chấm công</Empty>;
  return (
    <div className="max-h-[70vh] overflow-auto rounded-xl ring-1 ring-line">
      <table className="tbs">
        <thead>
          <tr>
            {select && <th className="w-8 text-center">{select.header}</th>}
            <th>Ngày</th>
            <th>Giờ Đến</th>
            <th>Giờ Về</th>
            {/* trang nhân viên (Lịch sử): ẩn Tổng / Format / Ảnh cho gọn – chỉ cần giờ đến, giờ về, giờ công */}
            {!staffView && <th className="text-right">Tổng</th>}
            {!staffView && <th>Format</th>}
            <th className="text-right">Giờ công</th>
            <th>Ca</th>
            <th>Cảnh báo</th>
            {!staffView && <th>Ảnh</th>}
            <th>Ghi chú</th>
            {actions && <th></th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const id = String(r._id);
            const cls =
              r.status === "MISSING_CHECKOUT"
                ? "row-missing"
                : r.lateMinutes || r.earlyMinutes
                  ? "row-late"
                  : r.source === "ADMIN_MANUAL"
                    ? "row-manual"
                    : "";
            const hasIn = !!(r.checkInPhotoId || r.checkInPendingPhotoId);
            const hasOut = !!(r.checkOutPhotoId || r.checkOutPendingPhotoId);
            return (
              <tr key={id} className={cls}>
                {select && (
                  <td className="text-center">
                    <input type="checkbox" name="ids" value={id} form={select.formId} disabled={select.disabled} aria-label="Chọn lượt này" className="h-4 w-4 accent-[#c0392b]" />
                  </td>
                )}
                <td className="whitespace-nowrap">{staffView ? `${viDate(r.workDate).slice(0, 5)} (${weekdayVi(r.workDate).replace("Chủ Nhật", "CN").replace("Thứ ", "T")})` : viDate(r.workDate)}</td>
                <td>{localTime(r.checkInAt, tz)}</td>
                <td>{r.checkOutAt ? localTime(r.checkOutAt, tz) : ""}</td>
                {!staffView && <td className="text-right">{hoursVi(r.totalHours)}</td>}
                {!staffView && <td>{r.checkOutAt ? formatDuration(r.checkInAt, r.checkOutAt) : ""}</td>}
                <td className="text-right font-bold">
                  {hoursVi(r.roundedHours)}
                  {!!r.extraHours && <span className="block text-[10px] font-semibold text-good" title="Admin cộng thêm cho ca này">gồm +{hoursVi(r.extraHours)}h</span>}
                  {!staffView && autoApplied(r) && (
                    <span className="block text-[10px] font-semibold text-[#c62828]" title="Tính lại giờ công: ca chỉ thiếu vài phút tới mốc làm tròn được cộng thêm">
                      gồm +{hoursVi(r.autoPlus)}h bù làm tròn
                    </span>
                  )}
                  {r.trial && r.payFactor != null && r.payFactor < 1 && (
                    <span className="block text-[10px] font-semibold text-violet-fg" title={trialText(r)}>
                      thử việc {Math.round(r.payFactor * 100)}%
                    </span>
                  )}
                </td>
                <td className="whitespace-nowrap text-xs">{r.shiftLabel || (r.outOfShift ? <Badge>Ngoài ca</Badge> : "")}</td>
                <td className="space-x-1 whitespace-nowrap">
                  {(() => {
                    const warn = !!r.lateMinutes || !!r.earlyMinutes || r.status === "MISSING_CHECKOUT";
                    const badges = (
                      <>
                        {!!r.lateMinutes && <Badge tone="orange">Đi muộn {minutesVi(r.lateMinutes)}</Badge>}
                        {!!r.earlyMinutes && <Badge tone="orange">Về sớm {minutesVi(r.earlyMinutes)}</Badge>}
                        {r.status === "MISSING_CHECKOUT" && <Badge tone="red">Quên check-out</Badge>}
                      </>
                    );
                    // nhân viên: bấm nhãn cảnh báo → popup gửi yêu cầu sửa giờ đúng lượt này
                    if (staffEdit?.pending.has(id))
                      return (
                        <>
                          {badges} <Badge tone="yellow">Đã gửi sửa · chờ duyệt</Badge>
                        </>
                      );
                    if (warn && staffEdit?.editable.has(id)) return <AttEditButton id={id}>{badges}</AttEditButton>;
                    return badges;
                  })()}
                  {r.overtime && <OvertimeBadge ot={r.overtime} />}
                  {r.status === "OPEN" && <Badge tone="yellow">Đang trong ca</Badge>}
                </td>
                {!staffView && (
                  <td className="whitespace-nowrap text-xs">
                    {hasIn && (
                      <a className="text-accent underline" href={`/api/photo?att=${id}&dir=in`} target="_blank">
                        in
                      </a>
                    )}{" "}
                    {hasOut && (
                      <a className="text-accent underline" href={`/api/photo?att=${id}&dir=out`} target="_blank">
                        out
                      </a>
                    )}
                  </td>
                )}
                {staffView ? (
                  <td className="text-xs">
                    {/* cột rộng cố định, ghi chú dài gọn 2 dòng (chạm Xem thêm) → không kéo cao / vỡ bảng trên điện thoại */}
                    <div className="w-44">
                      {r.trial && (
                        <span className="mb-0.5 block">
                          <Badge tone="pink">{trialText(r)}</Badge>
                        </span>
                      )}
                      {r.staffNote && !autoOvertimeNote(r) && <ClampNote>{r.staffNote}</ClampNote>}
                    </div>
                  </td>
                ) : (
                <td className="text-xs">
                  <div className="w-56">
                    {r.trial && <><Badge tone="pink">{trialText(r)}</Badge>{" "}</>}
                    {r.supportLabel && <><Badge tone="blue">⇄ {r.supportLabel}</Badge>{" "}</>}
                    {r.source === "ADMIN_MANUAL" && (
                      <span>
                        <Badge tone="green">Chấm hộ</Badge> bởi {r.createdByAdminName}: {r.manualReason}
                      </span>
                    )}
                    {r.source === "REQUEST" && <Badge tone="pink">Theo yêu cầu điều chỉnh</Badge>}
                    {r.note && <ClampNote className="mt-0.5">{r.note}</ClampNote>}
                    {r.staffNote && <ClampNote className="mt-0.5 text-good">📝 Cho NV: {r.staffNote}</ClampNote>}
                  </div>
                </td>
                )}
                {actions && <td className="whitespace-nowrap">{actions(r)}</td>}
              </tr>
            );
          })}
        </tbody>
        {totals &&
          (() => {
            const s = summarize(rows);
            const diff = Math.round((s.totalRounded - s.totalActual) * 100) / 100;
            return (
              <tfoot>
                {/* viết đủ từng ô theo cột (không gộp) → ẩn cột (ColumnToggle) vẫn thẳng hàng */}
                <tr className="bg-primary-light font-bold">
                  {select && <td></td>}
                  <td className="whitespace-normal">Tổng (đã check-out)</td>
                  <td></td>
                  <td></td>
                  {!staffView && <td className="text-right" title="Tổng giờ thực tế">{hoursVi(s.totalActual)}</td>}
                  {!staffView && <td></td>}
                  <td className="text-right" title="Tổng giờ tính công">
                    {hoursVi(s.totalRounded)}
                    <span className={`block text-[11px] font-semibold whitespace-nowrap ${diff > 0 ? "text-good" : diff < 0 ? "text-danger" : "text-ink/60"}`}>
                      chênh {diff > 0 ? "+" : diff < 0 ? "−" : ""}
                      {hoursVi(Math.abs(diff))}h
                    </span>
                  </td>
                  <td></td>
                  <td></td>
                  {!staffView && <td></td>}
                  <td></td>
                  {actions && <td></td>}
                </tr>
              </tfoot>
            );
          })()}
      </table>
    </div>
  );
}

export function summarize(rows: AttRow[]) {
  const done = rows.filter((r) => r.status === "COMPLETED");
  return {
    totalRounded: Math.round(done.reduce((s, r) => s + (r.roundedHours || 0), 0) * 100) / 100,
    /** tổng giờ thực tế (giờ ra − giờ vào, chưa làm tròn) của lượt đã check-out */
    totalActual: Math.round(done.reduce((s, r) => s + (r.totalHours || 0), 0) * 100) / 100,
    workDays: new Set(done.map((r) => r.workDate)).size,
    /** phần app tự cộng (Tính lại giờ công) – đã gồm trong totalRounded */
    autoAdded: Math.round(done.filter((r) => autoApplied(r)).reduce((s, r) => s + (r.autoPlus || 0), 0) * 100) / 100,
    autoCount: done.filter((r) => autoApplied(r)).length,
    late: rows.filter((r) => (r.lateMinutes || 0) > 0).length,
    early: rows.filter((r) => (r.earlyMinutes || 0) > 0).length,
    missing: rows.filter((r) => r.status === "MISSING_CHECKOUT").length,
    manual: rows.filter((r) => r.source === "ADMIN_MANUAL").length,
  };
}
