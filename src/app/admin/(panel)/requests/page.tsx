import { requireAdmin } from "@/lib/guards";
import { can } from "@/lib/permissions";
import { AdjustmentRequest, Attendance, CoverRequest, PayrollFeedback, ProbationRequest, Store, User } from "@/lib/models";
import { resolveOvertime } from "../../actions/overtime";
import { resolveSupport } from "../../actions/support";
import { resolveProbation } from "../../actions/probation";
import { probationConfig, trialShiftLines } from "@/lib/probation";
import { extraKinds, hoursShort, OVERTIME_GRACE_MIN } from "@/lib/overtime";
import { adminDirectory, APPROVE_PERM } from "@/lib/admin-stores";
import { attendancesNear, attText, compareWarnings, dayAttendances, findOverlap, pickTarget, requestWindow } from "@/lib/adjustment";
import { findShiftFor } from "@/lib/attendance";
import { getSettings } from "@/lib/settings";
import { roundedHours } from "@/lib/calc";
import { localTime } from "@/lib/time";
import { resolveCover } from "../../actions/cover";
import { weekdayVi } from "@/lib/time";
import { viDate, viDateTime, viMonth } from "@/lib/time";
import { ActionForm } from "@/components/ActionForm";
import { ApproveRejectForm } from "@/components/ApproveRejectForm";
import { Badge, Card, Empty, Input, PageTitle } from "@/components/ui";
import { replyFeedback, resolveAdjustment } from "../../actions/ops";
import TimeInput from "@/components/TimeInput";
import RevenueGapCard from "./RevenueGapCard";
import UnpaidCard from "./UnpaidCard";

export const dynamic = "force-dynamic";

/** Yêu cầu điều chỉnh chấm công + phản hồi bảng lương của nhân viên */
export default async function RequestsPage() {
  const admin = await requireAdmin();
  const canAdj = can(admin, "adjustments"); // duyệt chấm công bù: Admin Tổng hoặc admin được cấp quyền
  const [covers, coversDone, reqs, done, fbs] = await Promise.all([
    CoverRequest.find({ status: "PENDING" }).sort({ date: 1 }).lean(),
    CoverRequest.find({ status: { $ne: "PENDING" } }).sort({ decidedAt: -1 }).limit(10).lean(),
    AdjustmentRequest.find({ status: "PENDING" }).sort({ createdAt: 1 }).lean(),
    AdjustmentRequest.find({ status: { $ne: "PENDING" } }).sort({ resolvedAt: -1 }).limit(15).lean(),
    PayrollFeedback.find().sort({ status: 1, createdAt: -1 }).limit(30).lean(),
  ]);
  // làm ngoài giờ (ra muộn > 30 phút / vào sớm / ngoài ca) chờ xác nhận + 10 cái vừa xử lý
  // mọi admin đều thấy; ai có quyền duyệt đều duyệt được – tên admin quản lý cơ sở chỉ để gắn trách nhiệm (dòng "Cần … xác nhận")
  const [ots, otsDone] = await Promise.all([
    Attendance.find({ "overtime.status": "PENDING" }).sort({ checkOutAt: 1 }).lean(),
    Attendance.find({ "overtime.status": { $in: ["APPROVED", "REJECTED"] } }).sort({ "overtime.decidedAt": -1 }).limit(10).lean(),
  ]);
  // hỗ trợ cơ sở chưa xếp ca (tự check-in ở cơ sở khác) chờ duyệt + 10 cái vừa xử lý
  const [sups, supsDone] = await Promise.all([
    Attendance.find({ "support.status": "PENDING" }).sort({ checkInAt: 1 }).lean(),
    Attendance.find({ "support.status": { $in: ["APPROVED", "REJECTED"] } }).sort({ "support.decidedAt": -1 }).limit(10).lean(),
  ]);
  // thử việc: hết 3 ca thử việc (Nhận / Không nhận) · hết tháng thử việc (Đồng ý 22k / Gia hạn)
  const [probs, probsDone, probCfg] = await Promise.all([
    ProbationRequest.find({ status: "PENDING" }).sort({ createdAt: 1 }).lean(),
    ProbationRequest.find({ status: { $ne: "PENDING" } }).sort({ decidedAt: -1 }).limit(10).lean(),
    probationConfig(),
  ]);
  const trialLines = new Map(await Promise.all(probs.filter((p) => p.kind === "TRIAL").map(async (p) => [String(p._id), await trialShiftLines(p.attendanceIds ?? [])] as const)));
  const ids = [...reqs, ...done, ...fbs, ...ots, ...otsDone, ...sups, ...supsDone, ...probs, ...probsDone]
    .map((r) => r.userId)
    .concat([...covers, ...coversDone].flatMap((c) => [c.fromUserId, c.toUserId]));
  const users = new Map((await User.find({ _id: { $in: ids } }).select("name").lean()).map((u) => [String(u._id), u.name]));
  const storeList = await Store.find().lean();
  const stores = new Map(storeList.map((s) => [String(s._id), s.name]));
  const tzOf = new Map(storeList.map((s) => [String(s._id), s.timezone || "Asia/Ho_Chi_Minh"]));
  const hm = (d: Date | null | undefined, storeId: unknown) => (d ? localTime(d, tzOf.get(String(storeId))).slice(0, 5) : "—");
  const st = await getSettings();
  const roundCfg = { stepHours: st.roundStepHours, graceMinutes: st.roundGraceMinutes, graceHourMinutes: st.roundGraceHourMinutes ?? st.roundGraceMinutes };
  // yêu cầu chấm công bù: các lượt app đã ghi trong ngày + lượt sẽ sửa (chọn sẵn theo giờ) + cảnh báo so với giờ app ghi
  const adjCtx = new Map(
    await Promise.all(
      reqs.map(async (r) => {
        const tz = tzOf.get(String(r.storeId)) || "Asia/Ho_Chi_Minh";
        const list = r.workDate ? await dayAttendances(r.userId, r.workDate) : [];
        const { reqIn, reqOut } = r.workDate ? requestWindow(r.workDate, r.checkInTime, r.checkOutTime, tz) : { reqIn: null, reqOut: null };
        // sửa giờ: đúng lượt đã chọn (null = lượt đã bị xoá) · chấm bù: thêm mới · kiểu cũ: đoán theo giờ
        const target =
          r.kind === "EDIT" ? (list.find((a) => String(a._id) === String(r.attendanceId)) ?? null) : r.kind === "MISSING" ? null : pickTarget(list, reqIn, reqOut);
        const warnings = r.kind === "MISSING" ? [] : r.kind === "EDIT" && !target ? [] : compareWarnings(target, reqIn, reqOut);
        // sửa giờ: lượt đã bị đổi sau khi nhân viên gửi (admin sửa / nhân viên tự check-out lại…)
        const changedSince =
          r.kind === "EDIT" && target && r.before
            ? String(target.checkInAt) !== String(r.before.checkInAt) || String(target.checkOutAt ?? "") !== String(r.before.checkOutAt ?? "")
            : false;
        // chấm bù: trùng lượt đã có (có thể vừa được chấm hộ) + ca được xếp khớp giờ xin
        const clash = r.kind === "MISSING" && reqIn && reqOut ? findOverlap(await attendancesNear(r.userId, reqIn, reqOut), reqIn, reqOut) : null;
        const shift = r.kind === "MISSING" && reqIn ? await findShiftFor(String(r.userId), reqIn, tz) : null;
        const reqHours = reqIn && reqOut ? roundedHours(reqIn, reqOut, roundCfg) : null;
        return [String(r._id), { tz, list, target, targetId: target ? String(target._id) : null, warnings, changedSince, clash, shift, reqHours }] as const;
      }),
    ),
  );
  // ai cần xác nhận (admin quản lý cơ sở có quyền duyệt) – yêu cầu của chính người đang xem thì tô cam
  const who = await adminDirectory();
  const me = admin.kind === "OWNER" ? "Admin Tổng" : admin.name;
  const Who = ({ storeId, perm }: { storeId: unknown; perm: string | null }) => {
    const names = who(storeId, perm);
    return <p className={`text-xs ${names.includes(me) ? "font-semibold text-warn" : "text-ink/60"}`}>👤 Cần {names.join(", ")} xác nhận</p>;
  };
  return (
    <>
      <PageTitle>Yêu cầu từ nhân viên</PageTitle>
      <UnpaidCard canDecide={can(admin, "revenue")} who={(storeId) => who(storeId, "revenue")} />
      <RevenueGapCard canDecide={can(admin, "revenue")} who={(storeId) => who(storeId, "revenue")} />
      {(probs.length > 0 || probsDone.length > 0) && (
        <Card title={`🟣 Thử việc chờ xác nhận (${probs.length})`} className="mb-4">
          <p className="mb-2 text-xs text-ink/60">
            <b>Hết 3 ca thử việc</b>: Nhận = làm tiếp{probCfg.monthOn ? " (vẫn thử việc 20k/h tới hết tháng thử việc)" : " – lên chính thức 22k/h từ ca thứ 4"}; Không nhận = cho nghỉ
            việc (khoá tài khoản), 3 ca thử việc vẫn trả theo giờ đã tính{probCfg.trialHalf ? " (50%)" : ""}. <b>Hết tháng thử việc</b>: Đồng ý = lương 22k/h từ ngày hết thử
            việc; Chưa = gia hạn thử việc thêm 1 tháng (hết tháng hỏi lại).
          </p>
          {probs.length === 0 ? (
            <Empty>Không có yêu cầu thử việc chờ xác nhận</Empty>
          ) : (
            <div className="space-y-3">
              {probs.map((p) => {
                const name = users.get(String(p.userId)) ?? "?";
                const trial = p.kind === "TRIAL";
                return (
                  <div key={String(p._id)} className="space-y-1 rounded-xl bg-violet-soft p-3 text-sm ring-1 ring-violet-line">
                    <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="rounded-full bg-violet-fg px-2 py-0.5 text-xs font-bold text-white">{trial ? "Hết 3 ca thử việc" : "Hết tháng thử việc"}</span>
                      <span>
                        <b>{name}</b> · {stores.get(String(p.storeId))} · {viDateTime(p.createdAt)}
                      </span>
                    </p>
                    {trial ? (
                      <ul className="space-y-0.5 text-xs">
                        {(trialLines.get(String(p._id)) ?? []).map((l) => (
                          <li key={l}>• {l}</li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-xs">
                        Thử việc {p.periodStart && viDate(p.periodStart)} → {p.periodEnd && viDate(p.periodEnd)} · đã làm <b>{p.shifts ?? 0} ca</b>
                      </p>
                    )}
                    <p className="font-semibold text-violet-fg">
                      {trial ? "Có nhận nhân viên làm tiếp không?" : `Áp dụng lương chính thức 22.000đ/giờ từ ${p.periodEnd ? viDate(p.periodEnd) : "ngày hết thử việc"}?`}
                    </p>
                    <Who storeId={p.storeId} perm={APPROVE_PERM.probation} />
                    <ApproveRejectForm
                      action={resolveProbation}
                      approveLabel={trial ? "Nhận" : "Đồng ý lương 22k"}
                      rejectLabel={trial ? "Không nhận" : "Chưa – gia hạn 1 tháng"}
                      rejectConfirm={trial ? `Không nhận ${name}? Tài khoản bị khoá (nghỉ việc), 3 ca thử việc vẫn tính lương theo giờ đã ghi.` : undefined}
                      placeholder="Ghi chú (tuỳ chọn)"
                    >
                      <input type="hidden" name="id" value={String(p._id)} />
                    </ApproveRejectForm>
                  </div>
                );
              })}
            </div>
          )}
          {probsDone.length > 0 && (
            <details className="mt-4 text-sm">
              <summary className="cursor-pointer text-accent">Đã xử lý gần đây</summary>
              <ul className="mt-2 space-y-1 text-xs">
                {probsDone.map((p) => (
                  <li key={String(p._id)}>
                    {users.get(String(p.userId))} · {p.kind === "TRIAL" ? "hết 3 ca thử việc" : "hết tháng thử việc"}{" "}
                    <Badge tone={p.status === "APPROVED" ? "green" : "red"}>
                      {p.kind === "TRIAL" ? (p.status === "APPROVED" ? "Nhận" : "Không nhận") : p.status === "APPROVED" ? "Lên 22k" : "Gia hạn"}
                    </Badge>{" "}
                    {p.decidedBy && <span className="text-ink/60">· {p.decidedBy}</span>}
                    {p.reply && <span className="text-ink/60"> – {p.reply}</span>}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </Card>
      )}
      <Card title={`⏱ Làm ngoài giờ chờ xác nhận (${ots.length})`} className="mb-4">
        <p id="ngoai-gio" className="mb-2 text-xs text-ink/60">
          Gồm: <b>ra muộn</b> quá giờ hết ca được xếp hơn {OVERTIME_GRACE_MIN} phút · <b>vào sớm</b> trước giờ ca làm tăng giờ công · <b>ngoài ca</b> (không được xếp ca).
          Mặc định <b>vẫn tính công</b> (đã cộng vào bảng lương). <b>Duyệt</b> = giữ nguyên. <b>Từ chối</b> = bỏ phần ngoài giờ: tính từ đầu ca / tới hết ca, lượt ngoài ca
          thành 0 giờ. Mỗi yêu cầu ghi tên admin quản lý cơ sở để gắn trách nhiệm – admin nào được cấp quyền cũng duyệt được.
        </p>
        {!canAdj && ots.length > 0 && <p className="mb-2 text-xs text-warn">Cần quyền &quot;Duyệt yêu cầu chấm công bù&quot; để xác nhận – bạn chỉ xem.</p>}
        {ots.length === 0 ? (
          <Empty>Không có giờ làm ngoài giờ chờ xác nhận</Empty>
        ) : (
          <div className="space-y-3">
            {ots.map((a) => (
              <div key={String(a._id)} className="rounded-xl bg-warn-soft p-3 text-sm ring-1 ring-warn-line">
                <p>
                  <b>{users.get(String(a.userId))}</b> · {stores.get(String(a.storeId))} · {weekdayVi(a.workDate)} {viDate(a.workDate)}
                </p>
                <p>
                  {a.overtime?.outOfShift ? (
                    <>
                      <b>Không được xếp ca</b>
                    </>
                  ) : (
                    <>
                      Ca được xếp <b>{a.overtime?.shiftLabel}</b>
                    </>
                  )}{" "}
                  · vào <b>{hm(a.checkInAt, a.storeId)}</b> → ra <b>{hm(a.checkOutAt, a.storeId)}</b>
                </p>
                {extraKinds(a.overtime ?? {}).map((k) => (
                  <p key={k} className="font-semibold text-warn">
                    ➕ {k}
                  </p>
                ))}
                <p className="text-xs text-ink/70">
                  Đang tính {a.roundedHours ?? 0}h công
                  {a.overtime?.deltaHours ? (
                    <>
                      {" "}
                      (gồm <b>+{hoursShort(a.overtime.deltaHours)}</b> ngoài giờ) · Từ chối →{" "}
                      {a.overtime.outOfShift ? "0 giờ" : `còn ${hoursShort(Math.max(0, (a.roundedHours ?? 0) - a.overtime.deltaHours))}`}
                    </>
                  ) : null}
                </p>
                <Who storeId={a.storeId} perm={APPROVE_PERM.overtime} />
                {canAdj && (
                  <ApproveRejectForm action={resolveOvertime} approveLabel={a.overtime?.outOfShift ? "Duyệt công ngoài ca" : "Duyệt ngoài giờ"} placeholder="Ghi chú (tuỳ chọn)">
                    <input type="hidden" name="id" value={String(a._id)} />
                  </ApproveRejectForm>
                )}
              </div>
            ))}
          </div>
        )}
        {otsDone.length > 0 && (
          <details className="mt-4 text-sm">
            <summary className="cursor-pointer text-accent">Đã xử lý gần đây</summary>
            <ul className="mt-2 space-y-1 text-xs">
              {otsDone.map((a) => (
                <li key={String(a._id)}>
                  {users.get(String(a.userId))} · {viDate(a.workDate)} · {extraKinds(a.overtime ?? {}).join(" · ") || "làm ngoài giờ"}{" "}
                  <Badge tone={a.overtime?.status === "APPROVED" ? "green" : "red"}>
                    {a.overtime?.status === "APPROVED" ? "Đã duyệt" : a.overtime?.outOfShift ? "Từ chối – 0 giờ" : "Từ chối – chỉ tính trong ca"}
                  </Badge>{" "}
                  {a.overtime?.decidedBy && <span className="text-ink/60">· {a.overtime.decidedBy}</span>}
                  {a.overtime?.reply && <span className="text-ink/60"> – {a.overtime.reply}</span>}
                </li>
              ))}
            </ul>
          </details>
        )}
      </Card>
      <Card title={`🏪 Hỗ trợ cơ sở chưa xếp ca (${sups.length})`} className="mb-4">
        <p id="ho-tro" className="mb-2 text-xs text-ink/60">
          Nhân viên tự check-in ở cơ sở khác cơ sở gốc khi chưa được xếp ca hỗ trợ. Mặc định <b>vẫn tính công</b> (lương do cơ sở gốc trả).{" "}
          <b>Duyệt</b> = giữ nguyên. <b>Từ chối</b> = lượt này 0 giờ. Lần sau xếp ca hỗ trợ trước thì không cần duyệt.
        </p>
        {!canAdj && sups.length > 0 && <p className="mb-2 text-xs text-warn">Cần quyền &quot;Duyệt yêu cầu chấm công bù&quot; để xác nhận – bạn chỉ xem.</p>}
        {sups.length === 0 ? (
          <Empty>Không có yêu cầu hỗ trợ cơ sở</Empty>
        ) : (
          <div className="space-y-3">
            {sups.map((a) => (
              <div key={String(a._id)} className="rounded-xl bg-warn-soft p-3 text-sm ring-1 ring-warn-line">
                <p>
                  <b>{users.get(String(a.userId))}</b> · {weekdayVi(a.workDate)} {viDate(a.workDate)}
                </p>
                <p>
                  Cơ sở gốc <b>{stores.get(String(a.homeStoreId ?? "")) ?? "?"}</b> → làm tại <b>{stores.get(String(a.storeId))}</b>
                </p>
                <p>
                  vào <b>{hm(a.checkInAt, a.storeId)}</b> → ra <b>{a.checkOutAt ? hm(a.checkOutAt, a.storeId) : a.status === "OPEN" ? "đang làm" : "quên check-out"}</b>
                  {a.checkOutAt ? <span className="text-xs text-ink/70"> · đang tính {a.roundedHours ?? 0}h công</span> : null}
                </p>
                <Who storeId={a.storeId} perm={APPROVE_PERM.support} />
                {canAdj && (
                  <ApproveRejectForm action={resolveSupport} approveLabel="Duyệt hỗ trợ" placeholder="Ghi chú (tuỳ chọn)">
                    <input type="hidden" name="id" value={String(a._id)} />
                  </ApproveRejectForm>
                )}
              </div>
            ))}
          </div>
        )}
        {supsDone.length > 0 && (
          <details className="mt-4 text-sm">
            <summary className="cursor-pointer text-accent">Đã xử lý gần đây</summary>
            <ul className="mt-2 space-y-1 text-xs">
              {supsDone.map((a) => (
                <li key={String(a._id)}>
                  {users.get(String(a.userId))} · {viDate(a.workDate)} · {stores.get(String(a.storeId))}{" "}
                  <Badge tone={a.support?.status === "APPROVED" ? "green" : "red"}>{a.support?.status === "APPROVED" ? "Đã duyệt" : "Từ chối – 0 giờ"}</Badge>{" "}
                  {a.support?.decidedBy && <span className="text-ink/60">· {a.support.decidedBy}</span>}
                  {a.support?.reply && <span className="text-ink/60"> – {a.support.reply}</span>}
                </li>
              ))}
            </ul>
          </details>
        )}
      </Card>
      <Card title={`Nhờ làm hộ / đổi ca chờ duyệt (${covers.length})`} className="mb-4">
        {covers.length === 0 ? (
          <Empty>Không có yêu cầu</Empty>
        ) : (
          <div className="space-y-3">
            {covers.map((c) => (
              <div key={String(c._id)} className={`rounded-xl p-3 text-sm ${c.kind === "SWAP" ? "bg-info-soft" : "bg-cream"}`}>
                {c.kind === "SWAP" ? (
                  <>
                    <p>
                      <Badge tone="blue">⇄ Đổi ca</Badge> <b>{users.get(String(c.fromUserId))}</b> ↔ <b>{users.get(String(c.toUserId))}</b>
                    </p>
                    <p>
                      <b>{users.get(String(c.fromUserId))}</b> đưa: {weekdayVi(c.date)} {viDate(c.date)} · Ca {c.shiftName} {c.startTime}–{c.endTime} · {stores.get(String(c.storeId))}
                    </p>
                    <p>
                      <b>{users.get(String(c.toUserId))}</b> đưa: {c.toDate && `${weekdayVi(c.toDate)} ${viDate(c.toDate)}`} · Ca {c.toShiftName} {c.toStartTime}–{c.toEndTime} ·{" "}
                      {stores.get(String(c.toStoreId ?? c.storeId))}
                    </p>
                    <p className="text-xs text-ink/60">Duyệt xong: 2 người hoán đổi ca cho nhau, lịch làm việc cập nhật ngay.</p>
                  </>
                ) : (
                  <>
                    <p>
                      <b>{users.get(String(c.fromUserId))}</b> nhờ <b>{users.get(String(c.toUserId))}</b> làm hộ
                    </p>
                    <p>
                      {weekdayVi(c.date)} {viDate(c.date)} · Ca {c.shiftName} {c.startTime}–{c.endTime} · {stores.get(String(c.storeId))}
                    </p>
                  </>
                )}
                {c.note && <p className="text-ink/70">Lời nhắn: {c.note}</p>}
                <p className="text-xs text-ink/50">Gửi {viDateTime(c.createdAt)}</p>
                <Who storeId={c.storeId} perm={APPROVE_PERM.cover} />
                <ApproveRejectForm action={resolveCover} approveLabel={c.kind === "SWAP" ? "Duyệt – đổi ca" : "Duyệt – chuyển ca"}>
                  <input type="hidden" name="id" value={String(c._id)} />
                </ApproveRejectForm>
              </div>
            ))}
          </div>
        )}
        {coversDone.length > 0 && (
          <details className="mt-4 text-sm">
            <summary className="cursor-pointer text-accent">Đã xử lý gần đây</summary>
            <ul className="mt-2 space-y-1">
              {coversDone.map((c) => (
                <li key={String(c._id)}>
                  {c.kind === "SWAP" ? (
                    <>
                      ⇄ {users.get(String(c.fromUserId))} ({viDate(c.date)} ca {c.shiftName}) ↔ {users.get(String(c.toUserId))} ({c.toDate ? viDate(c.toDate) : ""} ca {c.toShiftName}) ·{" "}
                    </>
                  ) : (
                    <>
                      {users.get(String(c.fromUserId))} → {users.get(String(c.toUserId))} · {viDate(c.date)} ca {c.shiftName} ·{" "}
                    </>
                  )}
                  <Badge tone={c.status === "APPROVED" ? "green" : c.status === "REJECTED" ? "red" : "gray"}>
                    {c.status === "APPROVED" ? "Đã duyệt" : c.status === "REJECTED" ? "Từ chối" : "Đã huỷ"}
                  </Badge>
                  {c.reply && <span className="text-ink/60"> – {c.reply}</span>}
                </li>
              ))}
            </ul>
          </details>
        )}
      </Card>
      <Card title={`Yêu cầu chấm công bù chờ duyệt (${reqs.length})`}>
        {!canAdj && reqs.length > 0 && (
          <p className="mb-2 text-xs text-warn">Chỉ Admin Tổng hoặc admin được Admin Tổng cấp quyền &quot;Duyệt yêu cầu chấm công bù&quot; mới duyệt được – bạn chỉ xem.</p>
        )}
        {reqs.length === 0 ? (
          <Empty>Không có yêu cầu</Empty>
        ) : (
          <div className="space-y-3">
            {reqs.map((r) => {
              const ctx = adjCtx.get(String(r._id))!;
              const kind = r.kind as "EDIT" | "MISSING" | undefined;
              const t = ctx.target;
              return (
              <div
                key={String(r._id)}
                className={`space-y-1 rounded-xl p-3 text-sm ${kind === "EDIT" ? "bg-info-soft ring-1 ring-info-line" : kind === "MISSING" ? "bg-violet-soft ring-1 ring-violet-line" : "bg-cream"}`}
              >
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  {kind && (
                    <span className={`rounded-full px-2 py-0.5 text-xs font-bold text-white ${kind === "EDIT" ? "bg-info-fg" : "bg-violet-fg"}`}>
                      {kind === "EDIT" ? "Sửa giờ lượt đã chấm" : "Chấm bù ca (quên chấm công)"}
                    </span>
                  )}
                  <span>
                    <b>{users.get(String(r.userId))}</b> · {stores.get(String(r.storeId))} · {r.workDate && `${weekdayVi(r.workDate)} ${viDate(r.workDate)}`}
                    {kind === "EDIT" && t?.shiftLabel ? ` · ${t.shiftLabel}` : ""}
                  </span>
                </p>
                <p className="text-xs text-ink/60">Gửi {viDateTime(r.createdAt)}</p>
                {kind === "EDIT" ? (
                  t ? (
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[300px] overflow-hidden rounded-lg bg-card text-sm ring-1 ring-info-line">
                        <thead>
                          <tr className="bg-info-soft text-left">
                            <th className="px-2 py-1.5 font-semibold"></th>
                            <th className="px-2 py-1.5 font-semibold">App đang ghi</th>
                            <th className="px-2 py-1.5 font-semibold">Nhân viên xin</th>
                          </tr>
                        </thead>
                        <tbody>
                          <tr className="border-t border-info-line">
                            <td className="px-2 py-1.5 text-ink/70">Giờ vào</td>
                            <td className="px-2 py-1.5">{hm(t.checkInAt, t.storeId)}</td>
                            <td className={`px-2 py-1.5 font-bold ${hm(t.checkInAt, t.storeId) !== r.checkInTime ? "text-warn" : ""}`}>{r.checkInTime}</td>
                          </tr>
                          <tr className="border-t border-info-line">
                            <td className="px-2 py-1.5 text-ink/70">Giờ ra</td>
                            <td className="px-2 py-1.5">{t.checkOutAt ? hm(t.checkOutAt, t.storeId) : <Badge tone="red">Quên check-out</Badge>}</td>
                            <td className={`px-2 py-1.5 font-bold ${(t.checkOutAt ? hm(t.checkOutAt, t.storeId) : "") !== r.checkOutTime ? "text-warn" : ""}`}>{r.checkOutTime}</td>
                          </tr>
                          <tr className="border-t border-info-line">
                            <td className="px-2 py-1.5 text-ink/70">Giờ công</td>
                            <td className="px-2 py-1.5">{hoursShort(t.roundedHours ?? 0)}</td>
                            <td className="px-2 py-1.5 font-bold">{ctx.reqHours != null ? hoursShort(ctx.reqHours) : "—"}</td>
                          </tr>
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <p className="font-semibold text-danger">Lượt chấm công nhân viên xin sửa đã bị xoá – hãy Từ chối yêu cầu này.</p>
                  )
                ) : kind === "MISSING" ? (
                  <p>
                    Thêm lượt mới: vào <b>{r.checkInTime}</b> → ra <b>{r.checkOutTime}</b>
                    {ctx.reqHours != null && <b> = {hoursShort(ctx.reqHours)}</b>}
                    {ctx.shift ? ` · ${ctx.shift.a.shiftName} ${ctx.shift.a.startTime}–${ctx.shift.a.endTime}` : ""}
                  </p>
                ) : (
                  <p>
                    NV xin ngày {r.workDate && viDate(r.workDate)}: vào <b>{r.checkInTime || "--"}</b> · ra <b>{r.checkOutTime || "--"}</b>
                  </p>
                )}
                <p className="text-ink/70">Lý do: {r.reason}</p>
                <div className="space-y-0.5 text-xs">
                  {kind === "EDIT" && ctx.changedSince && r.before && (
                    <p className="font-semibold text-danger">
                      ⚠ Lượt này đã bị thay đổi sau khi nhân viên gửi (lúc gửi: vào {hm(r.before.checkInAt, r.storeId)} → ra {r.before.checkOutAt ? hm(r.before.checkOutAt, r.storeId) : "quên"}) – xem lại trước khi duyệt
                    </p>
                  )}
                  {kind === "MISSING" &&
                    (ctx.clash ? (
                      <p className="font-semibold text-danger">
                        ⚠ Trùng lượt đã có: {ctx.clash.shiftLabel ?? "Ngoài ca"} {attText(ctx.clash, ctx.tz)} – sửa giờ cho khỏi trùng hoặc Từ chối
                      </p>
                    ) : (
                      <p className="font-semibold text-good">
                        {ctx.shift ? "Đúng ca được xếp" : "Không có ca được xếp → sau khi duyệt thành lượt ngoài ca (chờ xác nhận làm ngoài giờ)"} · không trùng lượt nào
                        {ctx.list.length ? ` (ngày này app đã có: ${ctx.list.map((a) => `${a.shiftLabel ?? "Ngoài ca"} ${attText(a, ctx.tz)}`).join("; ")})` : ""}
                      </p>
                    ))}
                  {!kind && <p className="font-semibold text-ink/70">App đang ghi ngày này: {ctx.list.length ? `${ctx.list.length} lượt` : "không có lượt nào"}</p>}
                  {ctx.warnings.map((w) => (
                    <p key={w} className="font-semibold text-warn">
                      ⚠ {w}
                    </p>
                  ))}
                </div>
                <Who storeId={r.storeId} perm={APPROVE_PERM.adjustment} />
                {canAdj && (
                <ApproveRejectForm action={resolveAdjustment} approveLabel={kind === "EDIT" ? "Duyệt – sửa lượt này" : kind === "MISSING" ? "Duyệt – thêm lượt" : "Duyệt & ghi nhận"}>
                  <input type="hidden" name="id" value={String(r._id)} />
                  {/* yêu cầu kiểu cũ: chọn lượt sẽ sửa (ngày làm 2 ca có nhiều lượt) – máy chọn sẵn theo giờ, admin đổi được */}
                  {(() => {
                    if (kind) return null;
                    return (
                      <fieldset className="space-y-1 rounded-lg bg-cream p-2 text-xs ring-1 ring-line">
                        <legend className="px-1 font-semibold text-accent">Duyệt sẽ sửa lượt:</legend>
                        {ctx.list.map((a) => (
                          <label key={String(a._id)} className="flex items-start gap-2">
                            <input type="radio" name="targetId" value={String(a._id)} defaultChecked={String(a._id) === ctx.targetId} className="mt-0.5 accent-secondary" />
                            <span>
                              {a.shiftLabel ? <b>{a.shiftLabel}</b> : <b>Ngoài ca</b>}: {attText(a, ctx.tz)}
                              {stores.get(String(a.storeId)) && String(a.storeId) !== String(r.storeId) && <span className="text-ink/50"> · {stores.get(String(a.storeId))}</span>}
                              {String(a._id) === ctx.targetId && <span className="ml-1 rounded bg-secondary px-1 text-[10px] font-bold text-white">chọn sẵn</span>}
                            </span>
                          </label>
                        ))}
                        <label className="flex items-start gap-2">
                          <input type="radio" name="targetId" value="new" defaultChecked={!ctx.targetId} className="mt-0.5 accent-secondary" />
                          <span>
                            <b>Thêm lượt mới</b> (quên cả check-in lẫn check-out ca này)
                            {!ctx.targetId && <span className="ml-1 rounded bg-secondary px-1 text-[10px] font-bold text-white">chọn sẵn</span>}
                          </span>
                        </label>
                      </fieldset>
                    );
                  })()}
                  <div className="flex flex-wrap items-center gap-2">
                    {kind && <span className="text-xs font-semibold text-ink/70">Admin chốt (sửa được):</span>}
                    <TimeInput name="inTime" defaultValue={r.checkInTime} className="flex-1" title="Giờ vào" required={!!kind} />
                    <TimeInput name="outTime" defaultValue={r.checkOutTime} className="flex-1" title="Giờ ra" required={!!kind} />
                  </div>
                  <label className="flex items-center gap-2 rounded-lg bg-violet-soft px-2 py-1.5 text-sm font-semibold ring-1 ring-violet-line">
                <input type="hidden" name="trialField" value="1" />
                <input type="checkbox" name="trial" defaultChecked={!!ctx.target?.trial} className="h-4 w-4 accent-secondary" />
                Ca thử việc <span className="text-xs font-normal text-ink/60">(tính 50% giờ công)</span>
              </label>
                  <p className="text-[11px] text-ink/60">Duyệt = tính đủ giờ đã chốt (kể cả ngoài giờ / ngoài ca), không phải xác nhận làm ngoài giờ lần nữa. Tích “Ca thử việc” = lượt này tính 50% giờ công.</p>
                </ApproveRejectForm>
                )}
              </div>
              );
            })}
          </div>
        )}
        {done.length > 0 && (
          <details className="mt-4 text-sm">
            <summary className="cursor-pointer text-accent">Đã xử lý gần đây</summary>
            <ul className="mt-2 space-y-1">
              {done.map((r) => (
                <li key={String(r._id)}>
                  <Badge tone={r.status === "APPROVED" ? "green" : r.status === "CANCELLED" ? "gray" : "red"}>
                    {r.status === "APPROVED" ? "Duyệt" : r.status === "CANCELLED" ? "NV huỷ" : "Từ chối"}
                  </Badge>{" "}
                  {r.kind === "EDIT" ? "Sửa giờ · " : r.kind === "MISSING" ? "Chấm bù · " : ""}
                  {users.get(String(r.userId))} · {r.workDate && viDate(r.workDate)} · {r.checkInTime || "--"} → {r.checkOutTime || "--"}
                  {r.status !== "CANCELLED" && ` · ${r.adminName ?? ""}`} {r.adminReply && `– ${r.adminReply}`}
                </li>
              ))}
            </ul>
          </details>
        )}
      </Card>
      <Card title="Phản hồi / khiếu nại bảng lương">
        {fbs.length === 0 ? (
          <Empty>Chưa có phản hồi</Empty>
        ) : (
          <div className="space-y-3">
            {fbs.map((f) => (
              <div key={String(f._id)} className="rounded-xl bg-cream p-3 text-sm">
                <p>
                  <b>{users.get(String(f.userId))}</b> · Tháng {f.month && viMonth(f.month)} ·{" "}
                  <Badge tone={f.status === "OPEN" ? "yellow" : "green"}>{f.status === "OPEN" ? "Chờ xử lý" : "Đã trả lời"}</Badge>
                </p>
                <p className="my-1">{f.content}</p>
                {f.adminReply ? (
                  <p className="text-good">↳ {f.adminName}: {f.adminReply}</p>
                ) : (
                  <ActionForm action={replyFeedback} submitLabel="Trả lời" variant="outline" successText="" className="flex items-end gap-1">
                    <input type="hidden" name="id" value={String(f._id)} />
                    <Input name="reply" placeholder="Nội dung trả lời" className="flex-1" />
                  </ActionForm>
                )}
              </div>
            ))}
          </div>
        )}
      </Card>
    </>
  );
}
