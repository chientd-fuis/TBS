import Link from "next/link";
import { getSettings } from "@/lib/settings";
import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/guards";
import { Attendance, AttendanceArchive, Device, LoginLog, Payroll, PayrollItem, ProbationRequest, SalaryHistory, Store, User, WageHistory } from "@/lib/models";
import { seniorityStart, seniorityText } from "@/lib/seniority";
import { decrypt } from "@/lib/crypto";
import { hoursVi, vnd } from "@/lib/format";
import { localDate, localMonth, viDate, viDateTime, viMonth } from "@/lib/time";
import { PayTermsFields } from "@/components/PayTermsFields";
import { ActionForm } from "@/components/ActionForm";
import { Alert, Badge, Card, Field, Input, PageTitle, Select } from "@/components/ui";
import { DeviceActions } from "../../devices/DeviceActions";
import { probationAction, setDevicePolicy, setPayTerms, setStaffPerms, setWage, updateEmployee } from "../../../actions/people";
import { OFFICIAL_WAGE, PROBATION_WAGE, probationConfig, probationEnd, probationShifts, TRIAL_SHIFTS } from "@/lib/probation";
import { STAFF_PERMS } from "@/lib/permissions";
import TransferAccount from "./TransferAccount";
import LoginAccountCard from "./LoginAccountCard";
import { can } from "@/lib/permissions";
import { isLocalEmail, suggestUsername } from "@/lib/password";

export const dynamic = "force-dynamic";

export default async function EmployeeDetail({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ transferred?: string }> }) {
  const admin = await requireAdmin();
  const { id } = await params;
  const { transferred } = await searchParams;
  const u = await User.findById(id).lean().catch(() => null);
  const settings = await getSettings();
  const privacyVersion = settings.privacyVersion ?? 0;
  if (!u) notFound();
  const [stores, devices, wages, logs, others, salaries] = await Promise.all([
    Store.find().sort({ name: 1 }).lean(),
    Device.find({ userId: u._id }).sort({ lastSeenAt: -1 }).lean(),
    WageHistory.find({ userId: u._id }).sort({ effectiveFrom: -1 }).lean(),
    LoginLog.find({ userId: u._id }).sort({ createdAt: -1 }).limit(20).lean(),
    // ứng viên Gmail mới: tài khoản mới đăng nhập / chờ duyệt lên đầu
    User.find({ _id: { $ne: u._id } }).select("email name googleName status createdAt").sort({ createdAt: -1 }).limit(300).lean(),
    SalaryHistory.find({ userId: u._id }).sort({ effectiveMonth: -1, createdAt: -1 }).lean(),
  ]);
  // thâm niên: ngày bắt đầu sớm nhất (vào làm / ngày đi làm đầu tiên đã lưu / chấm công sớm nhất còn lại)
  const [firstAtt, archived, liveDays] = await Promise.all([
    Attendance.findOne({ userId: u._id }).sort({ workDate: 1 }).select("workDate").lean(),
    AttendanceArchive.aggregate<{ days: number; hours: number }>([{ $match: { userId: u._id } }, { $group: { _id: null, days: { $sum: "$days" }, hours: { $sum: "$hours" } } }]),
    Attendance.distinct("workDate", { userId: u._id }),
  ]);
  // Lịch sử theo tháng: giờ tính công / số ngày / số lượt (chấm công còn lưu + số tổng của tháng đã dọn)
  const [liveMonths, archMonths] = await Promise.all([
    Attendance.aggregate<{ _id: string; hours: number; shifts: number; days: string[] }>([
      { $match: { userId: u._id } },
      { $group: { _id: "$month", hours: { $sum: { $ifNull: ["$roundedHours", 0] } }, shifts: { $sum: 1 }, days: { $addToSet: "$workDate" } } },
    ]),
    AttendanceArchive.find({ userId: u._id }).select("month days shifts hours").lean(),
  ]);
  const monthMap = new Map<string, { hours: number; days: number; shifts: number; archived: boolean }>();
  for (const a of archMonths) monthMap.set(a.month, { hours: a.hours ?? 0, days: a.days ?? 0, shifts: a.shifts ?? 0, archived: true });
  for (const m of liveMonths) {
    const prev = monthMap.get(m._id);
    monthMap.set(m._id, { hours: (prev?.hours ?? 0) + m.hours, days: (prev?.days ?? 0) + m.days.length, shifts: (prev?.shifts ?? 0) + m.shifts, archived: false }); // còn lượt chi tiết → mở được bảng chấm công
  }
  // Tổng kết lương (quyền xem / sửa lương): từ các dòng bảng lương của nhân viên
  const seePay = admin.kind === "OWNER" || can(admin, "employees.pay");
  const payItems = seePay
    ? await PayrollItem.find({ userId: u._id }).select("payrollId month basePay allowance totalBonus totalPenalty advance netPay totalHours paidAt").lean()
    : [];
  const payrollPaid = new Set(
    (await Payroll.find({ _id: { $in: payItems.map((i) => i.payrollId) }, status: "PAID" }).select("_id").lean()).map((p) => String(p._id)),
  );
  const isPaid = (i: (typeof payItems)[number]) => !!i.paidAt || payrollPaid.has(String(i.payrollId));
  const sumPay = (k: "basePay" | "allowance" | "totalBonus" | "totalPenalty" | "advance" | "netPay", xs = payItems) => xs.reduce((t, i) => t + (i[k] ?? 0), 0);
  const paidItems = payItems.filter(isPaid);
  const unpaidItems = payItems.filter((i) => !isPaid(i));
  const payOfMonth = new Map<string, { net: number; paid: boolean }>();
  for (const i of payItems) {
    const p = payOfMonth.get(i.month);
    payOfMonth.set(i.month, { net: (p?.net ?? 0) + (i.netPay ?? 0), paid: (p?.paid ?? true) && isPaid(i) });
  }
  const months = [...monthMap.entries()].filter(([k]) => /^\d{4}-\d{2}$/.test(k)).sort((a, b) => b[0].localeCompare(a[0]));
  const startDay = seniorityStart([u.joinedAt ? localDate(new Date(u.joinedAt)) : null, u.firstWorkDate, firstAtt?.workDate]);
  const workDays = (archived[0]?.days ?? 0) + liveDays.length;
  const fulltime = u.payType === "FULLTIME";
  const probShifts = u.probation && u.probationStart ? await probationShifts(u._id, u.probationStart) : 0;
  // 3 ca thử việc / yêu cầu hết tháng thử việc đang chờ
  const [trialDone, pendingMonth, probCfg] = u.probation
    ? await Promise.all([
        u.trialStage === "ON" && u.probationStart ? Attendance.countDocuments({ userId: u._id, status: "COMPLETED", workDate: { $gte: u.probationStart } }) : 0,
        ProbationRequest.exists({ userId: u._id, kind: "MONTH", status: "PENDING" }),
        probationConfig(),
      ])
    : [0, null, { monthOn: true, trialHalf: true }];
  const rank = (st: string) => (st === "NEW" ? 0 : st === "PENDING" ? 1 : st === "REJECTED" ? 2 : 3);
  const candidates = others
    .sort((a, b) => rank(a.status) - rank(b.status))
    .map((o) => ({ id: String(o._id), email: o.email, name: o.name || o.googleName || "", status: o.status }));
  const acc = decrypt(u.bankAccountEnc);
  return (
    <>
      <PageTitle sub={u.noLogin ? "Không có tài khoản đăng nhập (admin tạo để nhập chấm công / tính lương)" : isLocalEmail(u.email) ? `Tên đăng nhập: ${u.username ?? "—"} · chưa gắn Gmail` : u.email}>
        <Link href="/admin/employees" className="text-sm font-normal underline">Nhân viên</Link> / {u.name}
        {u.status === "INACTIVE" && <span className="ml-2 inline-block rounded-full bg-mute-bg px-2.5 py-0.5 align-middle text-sm font-semibold text-mute-fg ring-1 ring-mute-line">Đã nghỉ việc</span>}
      </PageTitle>
      {transferred && <Alert tone="green">Đã chuyển toàn bộ dữ liệu từ tài khoản Gmail cũ sang {u.email} và xoá tài khoản cũ.</Alert>}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Thông tin cơ bản">
          <div className="mb-3 flex items-center gap-3">
            {u.avatar ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={u.avatar} alt="" className="h-16 w-16 rounded-full bg-cream object-cover" />
            ) : (
              <div className="flex h-16 w-16 items-center justify-center rounded-full bg-cream text-2xl font-bold">{u.name?.[0] ?? "?"}</div>
            )}
            <div className="text-xs text-ink/70">
              <p>Vào làm: {u.joinedAt ? viDateTime(u.joinedAt).slice(0, 10) : "—"}</p>
              {startDay && (
                <p>
                  Thâm niên: <b>{seniorityText(startDay, localDate(new Date()))}</b> (từ {viDate(startDay)}) · {workDays} ngày công
                </p>
              )}
              <p>Đồng ý ảnh & vị trí chấm công: {u.consentFaceAt ? viDateTime(u.consentFaceAt) : "—"}</p>
              <p>
                Chính sách quyền riêng tư:{" "}
                {(u.privacyVersion ?? 0) > 0 ? (
                  <b className={(u.privacyVersion ?? 0) >= privacyVersion ? "text-good" : "text-warn"}>
                    ✓ Đã đồng ý v{u.privacyVersion}
                    {u.privacyConsentAt ? ` · ${viDateTime(u.privacyConsentAt)}` : ""}
                    {(u.privacyVersion ?? 0) < privacyVersion ? ` – chưa đồng ý bản mới v${privacyVersion}` : ""}
                  </b>
                ) : privacyVersion > 0 ? (
                  <b className="text-red-700">Chưa đồng ý (chưa chấm công được)</b>
                ) : (
                  "—"
                )}
              </p>
            </div>
          </div>
          {/* lưu xong giữ giá trị vừa lưu (VD Trạng thái = Nghỉ việc), không reset về lúc mở trang */}
          <ActionForm action={updateEmployee} resetOnOk={false}>
            <input type="hidden" name="userId" value={String(u._id)} />
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Họ tên"><Input name="name" defaultValue={u.name} /></Field>
              <Field label="SĐT"><Input name="phone" defaultValue={u.phone} /></Field>
              <Field label="Ngân hàng"><Input name="bankName" defaultValue={u.bankName} /></Field>
              <Field label="Số tài khoản" hint="Để nguyên nếu không đổi"><Input name="bankAccount" defaultValue={acc} /></Field>
              <Field label="Cơ sở">
                <Select name="storeId" defaultValue={String(u.storeId || "")}>
                  {stores.map((s) => <option key={String(s._id)} value={String(s._id)}>{s.name}</option>)}
                </Select>
              </Field>
              <Field label="Trạng thái">
                <Select name="status" defaultValue={u.status}>
                  <option value="ACTIVE">Đang làm</option>
                  <option value="INACTIVE">Nghỉ việc</option>
                  {!["ACTIVE", "INACTIVE"].includes(u.status) && <option value={u.status}>{u.status}</option>}
                </Select>
              </Field>
            </div>
          </ActionForm>
        </Card>
        <Card
          title={u.probation ? (u.probationReview ? "🟣 Thử việc · cần xem xét" : "🟣 Đang thử việc") : "Thử việc"}
          className={u.probation ? "ring-2 ring-violet-line" : undefined}
        >
          {u.probation && u.probationStart ? (
            <div className="space-y-3 text-sm">
              <p>
                Bắt đầu <b>{viDate(u.probationStart)}</b> · hết tháng thử việc <b>{viDate(probationEnd(u.probationStart))}</b> · đã làm <b>{probShifts} ca</b>. Lương hiện tại{" "}
                {vnd(u.hourlyWage)}/giờ.
              </p>
              {u.trialStage === "ON" && (
                <Alert tone="pink">
                  Đang làm <b>3 ca thử việc</b>: xong {trialDone}/{TRIAL_SHIFTS} ca{probCfg.trialHalf ? " (tính 50% giờ công)" : ""}. Xong ca thứ 3 → gửi admin Nhận / Không nhận.
                </Alert>
              )}
              {u.trialStage === "PENDING" && (
                <Alert tone="orange">
                  Đã xong 3 ca thử việc – <b>chờ admin Nhận / Không nhận</b> ở{" "}
                  <Link href="/admin/requests" className="font-semibold underline">
                    Yêu cầu
                  </Link>
                  .
                </Alert>
              )}
              {pendingMonth && (
                <Alert tone="orange">
                  Hết tháng thử việc – <b>chờ admin xác nhận lên lương {vnd(OFFICIAL_WAGE)}/giờ</b> ở{" "}
                  <Link href="/admin/requests" className="font-semibold underline">
                    Yêu cầu
                  </Link>
                  .
                </Alert>
              )}
              <p className="text-xs text-ink/60">
                {probCfg.monthOn
                  ? `Hết tháng thử việc → hỏi admin áp dụng lương ${vnd(OFFICIAL_WAGE)}/giờ (Đồng ý / Chưa – gia hạn 1 tháng).`
                  : `Không có tháng thử việc: được nhận sau 3 ca là lên chính thức ${vnd(OFFICIAL_WAGE)}/giờ.`}{" "}
                Đang thử việc: không dùng Chốt ca / Nhận hàng / Tồn kho, app màu hồng tím.
              </p>
              <div className="flex flex-wrap items-end gap-2">
                <ActionForm action={probationAction} submitLabel="Chuyển chính thức" variant="secondary" successText="Đã chuyển chính thức" className="flex items-end gap-2">
                  <input type="hidden" name="userId" value={String(u._id)} />
                  <input type="hidden" name="op" value="official" />
                  <Field label="Lương giờ chính thức">
                    <Input name="hourlyWage" inputMode="numeric" placeholder={String(Math.max(OFFICIAL_WAGE, u.hourlyWage || 0))} className="w-32" />
                  </Field>
                </ActionForm>
                <ActionForm action={probationAction} submitLabel="Gia hạn thử việc 1 tháng" variant="outline" successText="Đã gia hạn" confirm={`Gia hạn thử việc cho ${u.name} thêm 1 tháng từ hôm nay?`}>
                  <input type="hidden" name="userId" value={String(u._id)} />
                  <input type="hidden" name="op" value="extend" />
                </ActionForm>
                <ActionForm action={probationAction} submitLabel="Bỏ thử việc (giữ lương)" variant="ghost" successText="Đã bỏ thử việc" confirm={`Bỏ thử việc cho ${u.name}, giữ nguyên lương ${vnd(u.hourlyWage)}/giờ?`}>
                  <input type="hidden" name="userId" value={String(u._id)} />
                  <input type="hidden" name="op" value="stop" />
                </ActionForm>
              </div>
            </div>
          ) : (
            <ActionForm action={probationAction} submitLabel="Đặt thử việc từ hôm nay" variant="outline" successText="Đã đặt thử việc" className="flex flex-wrap items-end gap-2">
              <input type="hidden" name="userId" value={String(u._id)} />
              <input type="hidden" name="op" value="start" />
              <Field label="Lương giờ thử việc" hint={`Trống = ${vnd(PROBATION_WAGE)}`}>
                <Input name="hourlyWage" inputMode="numeric" placeholder={String(PROBATION_WAGE)} className="w-32" />
              </Field>
            </ActionForm>
          )}
        </Card>
        <Card title={fulltime ? `Full-time · lương cứng ${vnd(u.monthlySalary)} / tháng · nghỉ có lương ${u.paidLeaveDays || 0} ngày` : "Hình thức lương: Part-time (lương giờ)"}>
          <p className="mb-2 text-xs text-ink/70">
            Full-time: lương cơ bản trong bảng lương = lương cứng / tháng (giờ chấm công vẫn được đếm để theo dõi, không nhân lương giờ, không nhân hệ số ngày lễ).
            Đổi hình thức / mức lương cứng áp dụng cho cả tháng chọn trở đi.
          </p>
          <ActionForm action={setPayTerms} submitLabel="Cập nhật hình thức lương" className="flex flex-wrap items-end gap-2">
            <input type="hidden" name="userId" value={String(u._id)} />
            <PayTermsFields defaultType={fulltime ? "FULLTIME" : "HOURLY"} defaultSalary={u.monthlySalary || 0} defaultLeave={u.paidLeaveDays || 0} hourly={false} month={localMonth(new Date())} />
          </ActionForm>
          {salaries.length > 0 && (
            <ul className="mt-3 space-y-1 text-sm">
              {salaries.map((h) => (
                <li key={String(h._id)}>
                  Từ tháng {viMonth(h.effectiveMonth)}: <b>{h.payType === "FULLTIME" ? `Full-time · ${vnd(h.monthlySalary ?? 0)} / tháng · nghỉ có lương ${h.paidLeaveDays ?? 0} ngày` : "Part-time (lương giờ)"}</b>{" "}
                  <span className="text-xs text-ink/60">({h.createdBy})</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title={`Lương giờ hiện tại: ${vnd(u.hourlyWage)}${fulltime ? " (không dùng khi Full-time)" : ""}`}>
          <ActionForm action={setWage} submitLabel="Cập nhật lương" className="flex flex-wrap items-end gap-2">
            <input type="hidden" name="userId" value={String(u._id)} />
            <Field label="Lương giờ mới (VND)"><Input name="hourlyWage" inputMode="numeric" required /></Field>
            <Field label="Hiệu lực từ ngày"><Input type="date" name="effectiveFrom" defaultValue={localDate(new Date())} /></Field>
          </ActionForm>
          <ul className="mt-3 space-y-1 text-sm">
            {wages.map((w) => (
              <li key={String(w._id)}>Từ {viDate(w.effectiveFrom)}: <b>{vnd(w.hourlyWage)}</b> <span className="text-xs text-ink/60">({w.createdBy})</span></li>
            ))}
          </ul>
        </Card>
        {seePay && (
          <Card title="💰 Tổng kết lương">
            {!payItems.length ? (
              <p className="text-sm text-ink/60">Chưa có bảng lương nào.</p>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-2 text-center text-xs sm:grid-cols-3">
                  {(
                    [
                      ["✓ Đã nhận lương", sumPay("netPay", paidItems), "text-good", `${paidItems.length} tháng đã trả`],
                      ["Chưa trả", sumPay("netPay", unpaidItems), "text-warn", `${unpaidItems.length} tháng (gồm bảng nháp)`],
                      ["Lương cơ bản", sumPay("basePay"), "", "theo giờ công / lương cứng"],
                      ["🎁 Thưởng", sumPay("totalBonus"), "text-good", ""],
                      ["⚠ Phạt", sumPay("totalPenalty"), "text-danger", ""],
                      ["Phụ cấp", sumPay("allowance"), "", ""],
                      ["Tạm ứng", sumPay("advance"), "text-ink/70", "đã trừ vào lương"],
                    ] as [string, number, string, string][]
                  ).map(([label, v, cls, sub]) => (
                    <div key={label} className="rounded-xl bg-cream p-2 ring-1 ring-line">
                      <div className="text-ink/60">{label}</div>
                      <b className={`text-sm tabular-nums ${cls}`}>{vnd(v)}</b>
                      {sub && <div className="text-[10px] text-ink/50">{sub}</div>}
                    </div>
                  ))}
                </div>
                <p className="mt-2 text-[11px] text-ink/50">
                  Tính từ {payItems.length} bảng lương (tháng hiện tại là bảng nháp, số còn đổi). Thực nhận = lương cơ bản + phụ cấp + thưởng − phạt − tạm ứng.
                </p>
              </>
            )}
          </Card>
        )}
        <Card title={`Lịch sử làm việc theo tháng (${months.length})`}>
          {!months.length ? (
            <p className="text-sm text-ink/60">Chưa có chấm công.</p>
          ) : (
            <ul className="divide-y divide-line text-sm">
              {months.map(([m, v]) => (
                <li key={m} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 py-1.5">
                  <b className="w-28">Tháng {viMonth(m)}</b>
                  <span>
                    <b className="tabular-nums">{hoursVi(Math.round(v.hours * 100) / 100)} giờ</b>
                    <span className="text-ink/60"> · {v.days} ngày · {v.shifts} lượt</span>
                  </span>
                  {seePay && payOfMonth.has(m) && (
                    <span className="text-xs" title={payOfMonth.get(m)!.paid ? "Đã trả lương" : "Chưa trả lương"}>
                      Lương <b className={payOfMonth.get(m)!.paid ? "text-good" : "text-warn"}>{vnd(payOfMonth.get(m)!.net)}</b>
                      {payOfMonth.get(m)!.paid ? " ✓" : ""}
                    </span>
                  )}
                  {v.archived ? (
                    <span className="ml-auto text-xs text-ink/50" title="Chấm công chi tiết tháng này đã được dọn – chỉ còn số tổng">đã dọn chi tiết</span>
                  ) : (
                    <Link className="ml-auto text-xs font-semibold text-accent underline" href={`/admin/attendance?store=${u.storeId ?? "all"}&user=${u._id}&month=${m}`}>
                      Chi tiết →
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title="Thiết bị">
          {(() => {
            const storeOff = stores.find((s) => String(s._id) === String(u.storeId))?.deviceCheck === false;
            return (
              <ActionForm action={setDevicePolicy} submitLabel="Lưu cài đặt thiết bị" successText="Đã lưu" className="mb-3 space-y-2 rounded-xl bg-cream p-3 text-sm">
                <input type="hidden" name="userId" value={String(u._id)} />
                <label className="flex items-start gap-2">
                  <input type="checkbox" name="deviceCheckOff" defaultChecked={!!u.deviceCheckOff} className="mt-0.5 accent-secondary" />
                  <span>
                    <b>Tắt nhận diện thiết bị</b> cho nhân viên này
                    <span className="block text-xs text-ink/60">Không cần duyệt thiết bị – dùng máy nào (kể cả máy dùng chung của quán) cũng chấm công / chốt ca được.</span>
                  </span>
                </label>
                <Field label="Số thiết bị tối đa" hint={`Trống = theo Cài đặt chung (${settings.maxDevicesPerUser} máy). Duyệt máy mới khi đã đủ → máy duyệt cũ nhất bị thu hồi.`}>
                  <Input name="maxDevices" type="number" min={1} max={20} defaultValue={u.maxDevices ?? ""} placeholder={String(settings.maxDevicesPerUser)} className="!w-28" />
                </Field>
                {storeOff && <p className="text-xs font-semibold text-warn">Cơ sở của nhân viên này đang tắt nhận diện thiết bị → không cần duyệt thiết bị dù ô trên không tích.</p>}
              </ActionForm>
            );
          })()}
          <ul className="space-y-3 text-sm">
            {devices.map((d) => (
              <li key={String(d._id)} className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  {d.model || d.os} · {d.browser}{" "}
                  <Badge tone={d.status === "APPROVED" ? "green" : d.status === "PENDING" ? "yellow" : "red"}>{d.status}</Badge>
                  <span className="block text-xs text-ink/60">Lần đầu {viDateTime(d.firstSeenAt)} · gần nhất {viDateTime(d.lastSeenAt)}</span>
                </span>
                <DeviceActions id={String(d._id)} status={d.status} stack={false} />
              </li>
            ))}
          </ul>
        </Card>
        <Card title="Lịch sử đăng nhập">
          <ul className="space-y-1 text-xs">
            {logs.map((l) => (
              <li key={String(l._id)}>{viDateTime(l.createdAt)} · IP {l.ip} · {l.deviceId?.slice(0, 8)}…</li>
            ))}
          </ul>
        </Card>
        <Card title="Quyền quản lý (nhân viên)">
          <ActionForm action={setStaffPerms} submitLabel="Lưu quyền" successText="Đã lưu" className="space-y-3 text-sm">
            <input type="hidden" name="userId" value={String(u._id)} />
            <p className="text-xs text-ink/70">
              Nhân viên được cấp quyền sẽ thấy nút <b>Quản lý</b> trong app. Mọi thao tác của họ được ghi lại ở <b>Tổng quan</b> của cơ sở đó.
            </p>
            <div className="space-y-1.5">
              {STAFF_PERMS.map((p) => (
                <label key={p.key} className="flex items-start gap-2">
                  <input type="checkbox" name="managerPerms" value={p.key} defaultChecked={u.managerPerms?.includes(p.key)} className="mt-0.5 accent-secondary" />
                  <span>
                    <b>{p.label}</b> <span className="text-xs text-ink/60">– {p.hint}</span>
                  </span>
                </label>
              ))}
            </div>
            <div>
              <p className="mb-1 text-xs font-semibold text-accent">Cơ sở được quản lý</p>
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                {stores.map((s) => {
                  const home = String(s._id) === String(u.storeId);
                  return (
                    <label key={String(s._id)} className="flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        name="managerStoreIds"
                        value={String(s._id)}
                        defaultChecked={home || (u.managerStoreIds ?? []).map(String).includes(String(s._id))}
                        disabled={home}
                        className="accent-secondary"
                      />
                      {s.name}
                      {home && <span className="text-xs text-ink/50">(cơ sở gốc)</span>}
                    </label>
                  );
                })}
              </div>
            </div>
          </ActionForm>
        </Card>
        {!u.noLogin && (
          <Card title="🔑 Tài khoản đăng nhập">
            <LoginAccountCard
              userId={String(u._id)}
              gmail={isLocalEmail(u.email) ? null : u.email}
              username={u.username ?? null}
              suggested={suggestUsername(u.email, u.name || u.googleName)}
              mustChange={!!u.mustChangePassword}
              locked={!!u.pwLockUntil && new Date(u.pwLockUntil).getTime() > Date.now()}
              canEdit={can(admin, "employees.edit")}
              appUrl={process.env.NEXTAUTH_URL ?? ""}
            />
          </Card>
        )}
        <Card title="Chuyển sang tài khoản Gmail mới">
          <TransferAccount fromId={String(u._id)} fromEmail={u.email} fromName={u.name || u.googleName || u.email} candidates={candidates} />
        </Card>
      </div>
    </>
  );
}
