import Link from "next/link";
import { can } from "@/lib/permissions";
import { latestAnomalyRun } from "@/lib/anomaly";
import { eveningClosingGaps } from "@/lib/closing-reminder";
import { requireAdmin } from "@/lib/guards";
import { AdjustmentRequest, APPROVED_SHIFT, Attendance, CoverRequest, Device, PayrollFeedback, ProbationRequest, RevenueGap, ShiftAssignment, ShiftReminder, ShiftTemplate, StaffActivity, Store, UnpaidOrder, User } from "@/lib/models";
import { liveBadges, type LiveBadge } from "@/lib/live-badges";
import { getSettings } from "@/lib/settings";
import { localDate, localMonth, localTime, viMonth, weekdayVi } from "@/lib/time";
import { estimateStorePay } from "@/lib/payroll";
import { weekWeatherAlerts } from "@/lib/forecast";
import { getAiConfig } from "@/lib/ai";
import { goodsEnabled } from "@/lib/goods-server";
import { hoursVi, minutesVi, vnd } from "@/lib/format";
import { shiftWindow } from "@/lib/attendance";
import { adminDirectory, APPROVE_PERM } from "@/lib/admin-stores";
import { Alert, Badge, Card, LinkButton, PageTitle } from "@/components/ui";
import { BellRing, ChevronRight, Package, Receipt } from "lucide-react";
import ActivityFeed from "./activity/ActivityFeed";
import { activityDays, loadActivities, loadSessions } from "./activity/data";
import { widgetShown } from "@/lib/dashboard-widgets";
import { adminDashHidden } from "@/lib/theme-server";

export const dynamic = "force-dynamic";

/** Dashboard hôm nay: ai đang trong ca, ai chưa đến, ai đi muộn (spec 7.3) */
export default async function Dashboard({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const admin = await requireAdmin();
  const { error } = await searchParams;
  // khối nào hiện: theo quyền + admin tự tắt bớt (Cài đặt → Trang Tổng quan hiển thị gì)
  const show = widgetShown(admin, await adminDashHidden(admin.email).catch(() => []));
  // nút Nhắc nhở: số nhắc nhở hôm nay
  const remindersToday = can(admin, "reminders") ? await ShiftReminder.countDocuments({ date: localDate(new Date()) }).catch(() => 0) : 0;
  const settings = await getSettings();
  // việc chờ xác nhận: loại theo cơ sở thì ghi rõ cần admin nào (Quản lý admin → Cơ sở quản lý), còn lại là việc chung
  const [pProbs, pCovers, pAdjs, pOts, pFb, pReg, pUsers, pDevices, who, storeNames, pGaps, pSups, pUnpaid] = await Promise.all([
    ProbationRequest.find({ status: "PENDING" }).select("storeId").lean(),
    CoverRequest.find({ status: "PENDING" }).select("storeId").lean(),
    AdjustmentRequest.find({ status: "PENDING" }).select("storeId").lean(),
    Attendance.find({ "overtime.status": "PENDING" }).select("storeId").lean(),
    PayrollFeedback.countDocuments({ status: "OPEN" }),
    ShiftAssignment.countDocuments({ status: "PENDING", date: { $gte: localDate(new Date()) } }),
    User.countDocuments({ status: "PENDING" }),
    Device.countDocuments({ status: "PENDING", userId: { $in: await User.find({ status: "ACTIVE" }).distinct("_id") } }),
    adminDirectory(),
    Store.find().select("name").lean().then((l) => new Map(l.map((s) => [String(s._id), s.name.replace(/^TBS\s*/i, "")]))),
    RevenueGap.find({ status: "PENDING" }).select("storeId").lean(), // bù doanh thu chờ duyệt
    Attendance.find({ "support.status": "PENDING" }).select("storeId").lean(), // hỗ trợ cơ sở chưa xếp ca
    UnpaidOrder.find({ status: { $in: ["OPEN", "ESCALATED"] } }).select("storeId status").lean(), // đơn chưa thanh toán
  ]);
  const me = admin.kind === "OWNER" ? "Admin Tổng" : admin.name;
  const byStore = (list: { storeId?: unknown }[]) => {
    const m = new Map<string, number>();
    for (const x of list) m.set(String(x.storeId), (m.get(String(x.storeId)) ?? 0) + 1);
    return [...m.entries()];
  };
  type Todo = { key: string; icon: string; n: number; text: string; href: string; store?: string; names?: string[] };
  const assigned: Todo[] = [
    ...byStore(pGaps).map(([sid, n]) => ({ key: `gap${sid}`, icon: "💸", n, text: "bù doanh thu (thiếu tiền → phạt)", href: "/admin/requests#bu-doanh-thu", store: storeNames.get(sid), names: who(sid, "revenue") })),
    ...byStore(pUnpaid.filter((u) => u.status === "ESCALATED")).map(([sid, n]) => ({ key: `upx${sid}`, icon: "⏰", n, text: "đơn chưa thanh toán quá 2 ngày (chờ phạt)", href: "/admin/requests#chua-thanh-toan", store: storeNames.get(sid), names: who(sid, "revenue") })),
    ...byStore(pUnpaid.filter((u) => u.status === "OPEN")).map(([sid, n]) => ({ key: `up${sid}`, icon: "🧾", n, text: "đơn chưa thanh toán – xác nhận khách đã trả", href: "/admin/requests#chua-thanh-toan", store: storeNames.get(sid), names: who(sid, "revenue") })),
    ...byStore(pProbs).map(([sid, n]) => ({ key: `pb${sid}`, icon: "🟣", n, text: "thử việc (nhận / lên lương)", href: "/admin/requests", store: storeNames.get(sid), names: who(sid, APPROVE_PERM.probation) })),
    ...byStore(pOts).map(([sid, n]) => ({ key: `ot${sid}`, icon: "⏱", n, text: "làm ngoài giờ / ngoài ca", href: "/admin/requests", store: storeNames.get(sid), names: who(sid, APPROVE_PERM.overtime) })),
    ...byStore(pSups).map(([sid, n]) => ({ key: `sp${sid}`, icon: "🏪", n, text: "hỗ trợ cơ sở chưa xếp ca", href: "/admin/requests#ho-tro", store: storeNames.get(sid), names: who(sid, APPROVE_PERM.support) })),
    ...byStore(pCovers).map(([sid, n]) => ({ key: `cv${sid}`, icon: "⇄", n, text: "đổi ca / nhờ làm hộ", href: "/admin/requests", store: storeNames.get(sid), names: who(sid, APPROVE_PERM.cover) })),
    ...byStore(pAdjs).map(([sid, n]) => ({ key: `aj${sid}`, icon: "🕘", n, text: "chấm công bù / chấm hộ", href: "/admin/requests", store: storeNames.get(sid), names: who(sid, APPROVE_PERM.adjustment) })),
  ];
  const general: Todo[] = [
    { key: "fb", icon: "💬", n: pFb, text: "phản hồi bảng lương", href: "/admin/requests" },
    { key: "reg", icon: "📅", n: pReg, text: "đăng ký ca", href: "/admin/schedule" },
    { key: "usr", icon: "👤", n: pUsers, text: "tài khoản mới", href: "/admin/approvals" },
    { key: "dev", icon: "📱", n: pDevices, text: "thiết bị mới", href: "/admin/devices" },
  ].filter((x) => x.n > 0);
  const todo = [...assigned, ...general];
  const todoTotal = todo.reduce((a, x) => a + x.n, 0);
  const stores = await Store.find({ active: true }).sort({ name: 1 }).lean();
  const now = new Date();

  const showPay = can(admin, "payEstimate") && (show("payTotal") || (show("stores") && show("storePay")));
  // bất thường chốt ca & két (có số tiền doanh thu từng ca → chỉ Admin Tổng)
  const anomaly = admin.kind === "OWNER" && show("anomaly") ? await latestAnomalyRun().catch(() => null) : null;
  const anomalyOpen = anomaly?.items.filter((i) => !i.resolved && i.sev >= 2) ?? [];
  // quên chốt ca Tối 7 ngày gần nhất (hôm nay tính từ 23:15)
  const eveningGaps = await eveningClosingGaps().catch(() => []);
  const wxOn = show("stores") && show("weather") && (await getAiConfig()).weather.overview; // Cài đặt → AI → thời tiết
  const blocks = await Promise.all(
    (show("stores") || show("payTotal") ? stores : []).map(async (s) => {
      const tz = s.timezone || "Asia/Ho_Chi_Minh";
      const today = localDate(now, tz);
      const [shifts, atts, tpls] = await Promise.all([
        ShiftAssignment.find({ storeId: s._id, date: today, ...APPROVED_SHIFT }).lean(),
        Attendance.find({ storeId: s._id, workDate: today }).lean(),
        ShiftTemplate.find({ storeId: s._id, active: { $ne: false } }).select("startTime endTime").lean(),
      ]);
      // tên theo người có ca / chấm công hôm nay ở cơ sở này – gồm cả nhân viên cơ sở khác sang hỗ trợ (trước chỉ lấy NV của cơ sở → hiện "?")
      const users = await User.find({ _id: { $in: [...new Set([...shifts, ...atts].map((x) => String(x.userId)))] } }).select("name").lean();
      const name = new Map(users.map((u) => [String(u._id), u.name]));
      const working = atts.filter((a) => a.status === "OPEN");
      // badge Mới đến / Sắp hết ca / Làm thêm giờ cho người đang làm (chưa check-out)
      const winOf = (x: { startTime?: string | null; endTime?: string | null }) => {
        const w = shiftWindow(today, x.startTime!, x.endTime!, tz);
        return { start: w.start.getTime(), end: w.end.getTime() };
      };
      const tplWins = tpls.filter((x) => x.startTime && x.endTime).map(winOf);
      const badges = new Map<string, LiveBadge[]>(
        working.map((a) => [
          String(a._id),
          liveBadges(
            new Date(a.checkInAt).getTime(),
            now.getTime(),
            shifts.filter((sh) => String(sh.userId) === String(a.userId) && sh.startTime && sh.endTime).map(winOf),
            tplWins,
          ),
        ]),
      );
      const late = atts.filter((a) => (a.lateMinutes || 0) > 0);
      const absent = shifts.filter((sh) => {
        const { start } = shiftWindow(sh.date, sh.startTime!, sh.endTime!, tz);
        return start < now && !atts.some((a) => String(a.userId) === String(sh.userId));
      });
      const missing = await Attendance.countDocuments({ storeId: s._id, status: "MISSING_CHECKOUT" });
      const month = localMonth(now, tz);
      const pay = showPay ? await estimateStorePay(s._id, month) : null;
      // nhân viên được cấp quyền quản lý đã thao tác gì ở cơ sở này (7 ngày)
      const staffActs = !show("staffActs") ? [] : await StaffActivity.find({ storeId: s._id, createdAt: { $gte: new Date(now.getTime() - 7 * 86_400_000) } })
        .sort({ createdAt: -1 })
        .limit(8)
        .lean();
      // mưa / lạnh các ngày còn lại trong tuần → ca nên giảm người (theo doanh thu + thời tiết quá khứ của quán)
      const weatherAlerts = wxOn ? await weekWeatherAlerts(String(s._id), tz).catch(() => []) : [];
      return { s, tz, shifts, working, badges, late, absent, name, missing, month, pay, staffActs, weatherAlerts, noCoords: s.lat == null || s.lng == null };
    }),
  );

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <PageTitle sub="Tình hình chấm công hôm nay">Tổng quan</PageTitle>
        <div className="mb-4 flex flex-wrap gap-2">
          {/* Bảng tin Bơ Sầu: nhắc việc theo ca – luôn hiện ở Tổng quan cho tiện */}
          {can(admin, "reminders") && (
            <LinkButton href="/admin/reminders?new=1" variant="primary" className="py-2.5">
              <BellRing size={18} /> Nhắc nhở
              {remindersToday > 0 && <span className="rounded-full bg-accent px-1.5 text-xs font-bold text-on-accent">{remindersToday} hôm nay</span>}
            </LinkButton>
          )}
        {show("quick") && (
        <>
          <LinkButton href="/admin/finance/expenses" variant="secondary" className="py-2.5">
            <Receipt size={18} /> Nhập chi phí (sao kê / CK)
          </LinkButton>
          {can(admin, "goods") && (await goodsEnabled()) && (
            <LinkButton href="/admin/goods" variant="primary" className="py-2.5">
              <Package size={18} /> Nhận hàng các cơ sở
            </LinkButton>
          )}
        </>
        )}
        </div>
      </div>
      {show("todo") && todoTotal > 0 && (
        <div className="mb-4 overflow-hidden rounded-2xl bg-warn-soft ring-1 ring-warn/40">
          <Link href={todo[0].href} className="flex items-center gap-2 px-4 py-3 text-warn">
            <BellRing size={20} className="shrink-0" />
            <span className="flex-1 font-bold">Việc cần xác nhận: {todoTotal} yêu cầu</span>
            <ChevronRight size={18} />
          </Link>
          <ul className="divide-y divide-warn/15 border-t border-warn/20 bg-white/60 text-sm">
            {todo.map((x) => {
              const mine = !!x.names?.includes(me);
              return (
                <li key={x.key}>
                  <Link href={x.href} className={`flex items-center gap-2 px-4 py-2 text-ink ${mine ? "bg-late-bg" : ""}`}>
                    <span className="w-5 shrink-0 text-center" aria-hidden>
                      {x.icon}
                    </span>
                    <span className="min-w-0 flex-1">
                      Có <b>{x.n}</b> yêu cầu {x.text}
                      {x.store && <span className="text-ink/60"> · {x.store}</span>}
                      {x.names && (
                        <span className="block text-xs">
                          → Cần <b className={mine ? "text-warn" : "text-accent"}>{x.names.join(", ")}</b> xác nhận
                        </span>
                      )}
                    </span>
                    <span className="shrink-0 text-xs text-accent">Duyệt ›</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {error === "owner-only" && <Alert tone="red">Chức năng này chỉ dành cho Admin Tổng.</Alert>}
      {error === "forbidden" && <Alert tone="red">Bạn chưa được Admin Tổng cấp quyền cho chức năng này.</Alert>}
      {!settings.googleRefreshTokenEnc && (
        <Alert tone="orange">
          Chưa kết nối Google Drive để lưu ảnh chấm công – ảnh đang được giữ tạm.{" "}
          {admin.kind === "OWNER" ? <Link className="underline" href="/admin/settings">Kết nối ngay</Link> : "Hãy báo Admin Tổng kết nối."}
        </Alert>
      )}
      {anomaly && (
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-semibold text-accent">
              ⚠ Bất thường chốt ca &amp; két ({anomaly.from.slice(8)}/{anomaly.from.slice(5, 7)} – {anomaly.to.slice(8)}/{anomaly.to.slice(5, 7)}){" "}
              <Badge tone={anomalyOpen.some((i) => i.sev === 3) ? "red" : anomalyOpen.length ? "orange" : "green"}>
                {anomalyOpen.length ? `${anomalyOpen.filter((i) => i.sev === 3).length} nghiêm trọng · ${anomalyOpen.filter((i) => i.sev === 2).length} cần xem` : "Không có"}
              </Badge>
            </span>
            <Link className="text-sm text-accent underline" href="/admin/closings/anomaly">Xem tất cả →</Link>
          </div>
          {anomalyOpen.length > 0 && (
            <ul className="mt-2 space-y-0.5 text-sm">
              {anomalyOpen.slice(0, 3).map((i) => (
                <li key={i.key}>• <b>{i.staff}</b> ({i.storeName}, {i.shiftName} {i.workDate.slice(8)}/{i.workDate.slice(5, 7)}): {i.label} – {i.detail}</li>
              ))}
            </ul>
          )}
        </Card>
      )}
      {eveningGaps.length > 0 && (
        <div className="overflow-hidden rounded-2xl bg-bad-bg ring-1 ring-danger/30">
          <Link href="/admin/closings" className="flex items-center gap-2 px-4 py-3 text-danger">
            <Receipt size={20} className="shrink-0" />
            <span className="flex-1 font-bold">Quên chốt ca Tối: {eveningGaps.length} ngày (7 ngày gần nhất)</span>
            <span className="shrink-0 text-xs underline">Nhập bù ›</span>
          </Link>
          <ul className="divide-y divide-danger/10 border-t border-danger/20 bg-white/60 text-sm">
            {eveningGaps.slice(0, 10).map((g) => (
              <li key={`${g.storeId}|${g.date}`} className="px-4 py-2">
                <b>
                  {weekdayVi(g.date).replace("Thứ ", "T").replace("Chủ Nhật", "CN")} {g.date.slice(8)}/{g.date.slice(5, 7)}
                </b>{" "}
                · {g.storeName}
                <span className="text-ink/60">
                  {g.done.length ? ` · đã chốt ${g.done.join(", ")}` : " · chưa chốt ca nào"}
                  {g.staff.length ? ` · làm ca tối: ${g.staff.join(", ")}` : ""}
                </span>
              </li>
            ))}
            {eveningGaps.length > 10 && <li className="px-4 py-2 text-xs text-ink/60">… và {eveningGaps.length - 10} ngày khác</li>}
          </ul>
        </div>
      )}
      {showPay && show("payTotal") && blocks.length > 1 && (
        <Card>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <span className="text-sm font-semibold text-accent">💰 Tổng lương tạm tính tất cả cơ sở – tháng này (đến hôm nay)</span>
            <span className="text-2xl font-bold text-good">{vnd(blocks.reduce((t, b) => t + (b.pay?.total ?? 0), 0))}</span>
          </div>
          <p className="mt-1 text-xs text-ink/60">
            Tính từ các lượt đã check-out × lương giờ + thưởng − phạt; chưa gồm phụ cấp / tạm ứng. Bảng lương chính thức lập ở mục Bảng lương.
          </p>
        </Card>
      )}
      {show("stores") && (
      <div className="grid gap-4 xl:grid-cols-2">
        {blocks.map((b) => (
          <Card key={String(b.s._id)} title={b.s.name}>
            {b.noCoords && (
              <Alert tone="red">
                Chưa có toạ độ – nhân viên chưa thể chấm công. <Link className="underline" href="/admin/stores">Cập nhật</Link>
              </Alert>
            )}
            <div className="mt-2 grid grid-cols-4 gap-2 text-center text-sm">
              <div className="rounded-xl bg-primary-light p-2"><p className="text-xs">Ca hôm nay</p><p className="text-xl font-bold">{b.shifts.length}</p></div>
              <div className="rounded-xl bg-ok-bg p-2"><p className="text-xs">Đang làm</p><p className="text-xl font-bold text-good">{b.working.length}</p></div>
              <div className="rounded-xl bg-late-bg p-2"><p className="text-xs">Đi muộn</p><p className="text-xl font-bold text-warn">{b.late.length}</p></div>
              <div className="rounded-xl bg-bad-bg p-2"><p className="text-xs">Chưa đến</p><p className="text-xl font-bold text-danger">{b.absent.length}</p></div>
            </div>
            {b.weatherAlerts.length > 0 && (
              <div className="mt-2 rounded-xl border border-warn-line bg-warn-soft p-3 text-sm">
                <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2">
                  <b className="text-weather-fg">🌧️ Thời tiết xấu tuần này – nên giảm ca</b>
                  <Link className="text-xs text-accent underline" href={`/admin/schedule/${b.s._id}`}>Xem lịch xếp ca</Link>
                </div>
                <ul className="space-y-1">
                  {b.weatherAlerts.map((w) => (
                    <li key={w.date}>
                      <b>
                        {weekdayVi(w.date).replace("Thứ ", "T").replace("Chủ Nhật", "CN")} {w.date.slice(8)}/{w.date.slice(5, 7)}
                      </b>{" "}
                      · {w.warn} <span className="text-ink/60">(doanh thu thường giảm ~{w.dropPct}%)</span>
                      {w.cuts.length ? (
                        <ul className="mt-0.5 pl-3 text-[13px]">
                          {w.cuts.map((c) => (
                            <li key={c.tplId}>
                              → Ca <b>{c.tplName}</b>: nên <b className="text-weather-fg">{c.suggest} người</b> (đang xếp {c.planned}, giảm {c.planned - c.suggest})
                            </li>
                          ))}
                        </ul>
                      ) : (
                        !w.noData.length && <span className="text-[13px] text-ink/60"> – số người đang xếp đã hợp lý</span>
                      )}
                      {w.noData.length > 0 && (
                        <span className="block pl-3 text-[12px] text-ink/50">Ca {w.noData.join(", ")}: chưa đủ doanh thu chốt ca 4 tuần để gợi ý số người – cân nhắc tự giảm.</span>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {b.pay && show("storePay") && (
            <div className="mt-2 rounded-xl bg-cream p-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="text-xs font-semibold text-accent">💰 Lương tạm tính tháng {viMonth(b.month)} (đến hôm nay)</span>
                <span className="text-xl font-bold text-good">{vnd(b.pay.total)}</span>
              </div>
              <div className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-ink/70">
                <span>{hoursVi(b.pay.hours)} giờ công · {b.pay.staffCount} NV</span>
                <span>Lương cơ bản {vnd(b.pay.basePay)}</span>
                {b.pay.bonus > 0 && <span className="text-bonus">+ Thưởng {vnd(b.pay.bonus)}</span>}
                {b.pay.penalty > 0 && <span className="text-danger">− Phạt {vnd(b.pay.penalty)}</span>}
                <Link className="ml-auto text-accent underline" href={`/admin/attendance?store=${b.s._id}&month=${b.month}`}>Xem chấm công</Link>
              </div>
            </div>
            )}
            <div className="mt-3 space-y-1 text-sm">
              {show("people") && b.working.map((a) => (
                <p key={String(a._id)} className="flex flex-wrap items-center gap-x-2">
                  <span className="tbs-live-dot mx-0.5" aria-hidden />
                  <span><b className="text-good">{b.name.get(String(a.userId))}</b> – vào {localTime(a.checkInAt, b.tz)}</span>
                  {!!a.lateMinutes && <Badge tone="orange">Đi muộn {minutesVi(a.lateMinutes)}</Badge>}
                  {b.badges.get(String(a._id))?.map((x) => (
                    <Badge key={x.kind + x.text} tone={x.kind === "new" ? "blue" : x.kind === "ending" ? "yellow" : "red"}>{x.text}</Badge>
                  ))}
                </p>
              ))}
              {show("people") && b.absent.map((sh) => (
                <p key={String(sh._id)}>🔴 {b.name.get(String(sh.userId)) || "?"} – ca {sh.startTime} chưa check-in</p>
              ))}
              {b.staffActs.length > 0 && (
                <div className="mt-2 rounded-xl bg-info-soft p-2.5 text-xs">
                  <p className="mb-1 font-semibold text-info-fg">🛡️ Nhân viên quản lý đã thao tác (7 ngày)</p>
                  <ul className="space-y-0.5 text-ink/80">
                    {b.staffActs.map((x) => (
                      <li key={String(x._id)}>
                        <span className="text-ink/50">{localTime(x.createdAt, b.tz).slice(0, 5)} {x.createdAt.toISOString() >= new Date(now.getTime() - 86_400_000).toISOString() ? "" : `${String(localDate(x.createdAt, b.tz)).slice(8)}/${String(localDate(x.createdAt, b.tz)).slice(5, 7)}`}</span>{" "}
                        <b>{x.userName}</b>: {x.summary}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {show("missing") && b.missing > 0 && (
                <p className="text-danger">
                  ⚠️ {b.missing} lượt quên check-out cần xử lý – <Link className="underline" href={`/admin/attendance?store=${b.s._id}&status=MISSING_CHECKOUT`}>xem</Link>
                </p>
              )}
            </div>
          </Card>
        ))}
      </div>
      )}
      {show("activity") && <AdminActivityCard />}
      <p className="text-center text-xs text-ink/50">
        Muốn bớt / thêm khối trên trang này? <Link className="text-accent underline" href="/admin/settings#tong-quan">Cài đặt → Trang Tổng quan hiển thị gì</Link>
      </p>
    </>
  );
}

/** Cuối trang tổng quan (Admin Tổng): hoạt động của admin hôm nay + hôm qua. */
async function AdminActivityCard() {
  const days = activityDays();
  const [rows, sessions] = await Promise.all([loadActivities({ days: days.slice(0, 2), limit: 300 }), loadSessions()]);
  const online = sessions.filter((s) => s.online);
  const SHOW = 40;
  return (
    <Card
      title={`Hoạt động admin – hôm nay & hôm qua (${rows.length})`}
      actions={
        <Link className="flex items-center text-sm text-accent underline" href="/admin/activity">
          Xem 7 ngày / quản lý <ChevronRight size={16} />
        </Link>
      }
    >
      <p className="mb-2 text-xs text-ink/60">
        {online.length ? (
          <>
            🟢 Đang online: <b>{online.map((s) => s.name).join(", ")}</b>
          </>
        ) : (
          "Không có admin nào đang online"
        )}
        {sessions.length > online.length && ` · ${sessions.length - online.length} phiên khác còn đăng nhập`}
      </p>
      <div className="max-h-[32rem] overflow-y-auto">
        <ActivityFeed rows={rows.slice(0, SHOW)} today={days[0]} empty="Hôm nay và hôm qua chưa có admin nào thao tác" inBox />
      </div>
      {rows.length > SHOW && (
        <Link className="mt-2 block text-center text-sm text-accent underline" href="/admin/activity">
          Xem thêm {rows.length - SHOW} hoạt động
        </Link>
      )}
    </Card>
  );
}
