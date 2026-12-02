import { aiAllowed } from "@/lib/ai";
import Link from "next/link";
import { requireAdmin } from "@/lib/guards";
import { can } from "@/lib/permissions";
import { Attendance, HoursRecalc, ShiftTemplate, Store, User } from "@/lib/models";
import { geminiConfigured } from "@/lib/ocr";
import { localDate, localMonth, localTime, viDate, viDateTime } from "@/lib/time";
import { cn, hmVi, hoursVi, minutesVi } from "@/lib/format";
import { isMonthLocked, payStoreFilter } from "@/lib/attendance";
import { labelSupport } from "@/lib/support";
import { AttendanceTable, summarize, type AttRow } from "@/components/AttendanceTable";
import { MonthPicker } from "@/components/MonthPicker";
import { ActionForm } from "@/components/ActionForm";
import { Alert, Badge, Card, Empty, Field, Input, LinkButton, PageTitle, Select, Textarea } from "@/components/ui";
import { manualAttendance } from "../../actions/ops";
import QuickEdit from "./QuickEdit";
import BulkDeleteBar, { SelectAllBox } from "./BulkDeleteBar";
import SingleTimeFields from "./SingleTimeFields";
import RecalcPanel, { type RecalcRowData } from "./RecalcPanel";
import { hourStats, monthHolidays, recalcConfig, recalcMonthOptions, withOverride, type HourStats } from "@/lib/hours-recalc-server";
import { baseHours, RECALC_MODES, recalcLimits, shortOf } from "@/lib/hours-recalc";
import RecalcSettings from "./RecalcSettings";
import { RowsColumns, SummaryColumns } from "./AttendanceColumns";
import BulkAttendance from "./BulkAttendance";

export const dynamic = "force-dynamic";
// chấm hộ hàng loạt: mỗi đợt ghi tới 40 lượt
export const maxDuration = 60;

/** "Lần tính gần nhất" của Tính lại giờ công (mọi nhân viên). */
async function lastRecalcText() {
  const last = await HoursRecalc.findOne({ at: { $ne: null } }).sort({ at: -1 }).lean();
  if (!last?.at) return undefined;
  const u = await User.findById(last.userId).select("name").lean();
  const v = (n: unknown) => String(n ?? "").replace(".", ",");
  return `${viDateTime(last.at)} · ${u?.name ?? "?"} · ${last.by ?? ""}${last.cancelled ? " (huỷ)" : ` · ${v(last.before)} → ${v(last.after)}`}`;
}

const TABS = [
  { key: "summary", label: "Tổng hợp" },
  { key: "recalc", label: "Tính lại giờ" },
  { key: "assist", label: "Chấm hộ" },
] as const;
type TabKey = (typeof TABS)[number]["key"];
const STATUSES = [
  { key: "MISSING_CHECKOUT", label: "Quên check-out", tone: "bg-bad-bg text-danger" },
  { key: "OPEN", label: "Đang trong ca", tone: "bg-late-bg text-warn" },
  { key: "COMPLETED", label: "Hoàn thành", tone: "bg-mute-bg text-mute-fg" },
] as const;

/**
 * Bảng chấm công (spec 5) + chấm hộ (3.5).
 * Bộ lọc: Cơ sở (chip – mặc định Geleximco; bấm lại chip đang chọn = bỏ chọn = TẤT CẢ cơ sở) · Tháng · Trạng thái (chip có số đếm).
 * 3 tab (?tab=): Tổng hợp · Tính lại giờ công · Chấm công hộ. Xem 1 nhân viên: bấm tên trong Tổng hợp (?user=).
 */
export default async function AttendanceAdmin({
  searchParams,
}: {
  searchParams: Promise<{ store?: string; user?: string; month?: string; status?: string; tab?: string }>;
}) {
  const admin = await requireAdmin();
  const sp = await searchParams;
  const stores = await Store.find().sort({ name: 1 }).lean();
  const defStore = stores.find((s) => /geleximco/i.test(s.name)) ?? stores[0];
  const allMode = sp.store === "all";
  const store = allMode ? null : (stores.find((s) => String(s._id) === sp.store) ?? defStore);
  const scope = allMode ? stores : store ? [store] : [];
  const tz = (store ?? defStore)?.timezone || "Asia/Ho_Chi_Minh";
  const month = /^\d{4}-\d{2}$/.test(sp.month || "") ? sp.month! : localMonth(new Date(), tz);
  const tab: TabKey = TABS.some((t) => t.key === sp.tab) ? (sp.tab as TabKey) : "summary";
  const status = STATUSES.some((s) => s.key === sp.status) ? sp.status : undefined;
  const storeKey = allMode ? "all" : String(store?._id ?? "");
  /** link giữ nguyên bộ lọc, đổi phần truyền vào */
  const href = (p: { store?: string; status?: string | null; tab?: string | null; user?: string | null; month?: string }) => {
    const q = new URLSearchParams();
    q.set("store", p.store ?? storeKey);
    q.set("month", p.month ?? month);
    const st = p.status === undefined ? status : p.status;
    if (st) q.set("status", st);
    const tb = p.tab === undefined ? tab : p.tab;
    if (tb && tb !== "summary") q.set("tab", tb);
    if (p.user) q.set("user", p.user);
    return `/admin/attendance?${q.toString()}`;
  };

  // nhân viên của MỌI cơ sở (ghép tên khi import Excel / AI, xem 1 người khi đang xem tất cả)
  const allStaff = await User.find({ storeId: { $exists: true, $ne: null }, status: { $in: ["ACTIVE", "INACTIVE"] } }).select("name storeId status").sort({ status: 1, name: 1 }).lean();
  const recalcConf = await recalcConfig();
  const holidays = await monthHolidays(month);
  const fmt = (d: Date) => new Intl.DateTimeFormat("vi-VN", { timeZone: tz, day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).format(d);

  /** Số liệu tháng của 1 cơ sở: nhân viên, các lượt (theo cơ sở GỐC – khớp bảng lương), tổng hợp + tính lại giờ công. */
  const loadStore = async (s: (typeof stores)[number]) => {
    const staff = await User.find({ storeId: s._id, status: { $in: ["ACTIVE", "INACTIVE"] } }).sort({ status: 1, name: 1 }).lean();
    const rows = await labelSupport(await Attendance.find({ month, ...payStoreFilter(s._id) }).sort({ checkInAt: -1 }).lean(), String(s._id));
    const locked = await isMonthLocked(s._id, month);
    const states = new Map((await HoursRecalc.find({ month, userId: { $in: staff.map((u) => u._id) } }).lean()).map((x) => [String(x.userId), x]));
    const byId = new Map(rows.map((r) => [String(r._id), r]));
    const stats = new Map<string, HourStats>();
    // mức riêng nhân viên × tháng (nếu admin đặt) đè lên cài đặt chung
    for (const u of staff) stats.set(String(u._id), hourStats(rows.filter((r) => String(r.userId) === String(u._id)), withOverride(recalcConf, states.get(String(u._id))), holidays));
    const recalcRows: RecalcRowData[] = staff
      .filter((u) => rows.some((r) => String(r.userId) === String(u._id) && r.status === "COMPLETED"))
      .map((u) => {
        const st = stats.get(String(u._id))!;
        const state = states.get(String(u._id));
        const picks = new Map(st.plan.picks.map((p) => [p.id, p]));
        const shiftIds = [...st.plan.candidates.map((c) => c.id), ...st.appliedIds.filter((id) => !st.plan.candidates.some((c) => c.id === id))];
        // ca admin ĐÃ SỬA TAY (cộng thêm giờ / giờ công khác giờ vào–ra) – không tự cộng nữa nhưng vẫn hiện trong "Xem ca"
        const manual = new Map<string, { from: number; to: number; extra: number }>();
        if (recalcConf.cfg.stepHours > 0)
          for (const a of rows) {
            if (String(a.userId) !== String(u._id) || a.status !== "COMPLETED" || !a.checkOutAt || shiftIds.includes(String(a._id))) continue;
            const sh = shortOf(a.checkInAt, a.checkOutAt, recalcConf.cfg);
            if (!sh) continue;
            const extra = a.extraHours || 0;
            if (extra > 0 || Math.abs(sh.rounded - baseHours(a)) > 0.005) manual.set(String(a._id), { from: sh.rounded, to: a.roundedHours ?? 0, extra });
          }
        shiftIds.push(...manual.keys());
        return {
          userId: String(u._id),
          name: u.name,
          inactive: u.status === "INACTIVE",
          actual: st.actual,
          base: st.base,
          final: st.final,
          auto: st.auto,
          autoCount: st.autoCount,
          matches: st.matches,
          needed: st.plan.needed,
          enough: st.plan.enough,
          planAdded: st.plan.added,
          planPicks: st.plan.picks.length,
          planAfter: st.plan.after,
          planGapAfter: st.plan.gapAfter,
          gapBase: st.plan.gapBefore,
          cancelled: !!state?.cancelled,
          custom: state?.threshold != null || state?.maxShort != null ? { threshold: state?.threshold ?? recalcConf.threshold, maxShort: state?.maxShort ?? recalcConf.maxShortMin } : undefined,
          at: state?.at ? `${fmt(state.at)} · ${state.by ?? ""}` : undefined,
          shifts: shiftIds.flatMap((id) => {
            const a = byId.get(id);
            if (!a?.checkOutAt) return [];
            const c = st.plan.candidates.find((x) => x.id === id);
            const p = picks.get(id);
            const min = Math.round((a.checkOutAt.getTime() - a.checkInAt.getTime()) / 60000);
            return [
              {
                id,
                date: viDate(a.workDate).slice(0, 5),
                time: `${localTime(a.checkInAt, tz).slice(0, 5)}–${localTime(a.checkOutAt, tz).slice(0, 5)}`,
                worked: `${Math.floor(min / 60)}h${String(min % 60).padStart(2, "0")}`,
                rounded: c?.rounded ?? a.autoBase ?? a.roundedHours ?? 0,
                shortMin: c?.shortMin ?? 0,
                applied: st.appliedIds.includes(id),
                picked: !!p,
                gapBefore: p?.gapBefore,
                gapAfter: p?.gapAfter,
                manual: manual.get(id),
              },
            ];
          }),
        };
      });
    // giống statusOf của RecalcPanel: "Cần tính lại" (không gọi hàm của file client từ server)
    const needCount = locked
      ? 0
      : recalcRows.filter((r) => !r.cancelled && !(r.auto > 0 && r.matches) && (r.needed || (r.auto > 0 && !r.matches))).length;
    return { store: s, staff, rows, locked, stats, recalcRows, needCount };
  };
  const data = await Promise.all(scope.map(loadStore));
  const allRows = data.flatMap((d) => d.rows);
  const counts = Object.fromEntries(STATUSES.map((s) => [s.key, allRows.filter((r) => r.status === s.key).length])) as Record<string, number>;
  const needTotal = data.reduce((s, d) => s + d.needCount, 0);
  const nameOf = new Map(allStaff.map((u) => [String(u._id), u.name]));
  const storeName = (id: unknown) => stores.find((s) => String(s._id) === String(id))?.name ?? "?";

  // ===== Xem 1 nhân viên (bấm tên ở Tổng hợp) =====
  const person = sp.user ? allStaff.find((u) => String(u._id) === sp.user) : undefined;
  const personData = person ? data.find((d) => String(d.store._id) === String(person.storeId)) : undefined;

  /* ---------------- Bộ lọc ---------------- */
  const chip = (on: boolean) =>
    cn(
      "inline-flex min-h-9 items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-sm font-semibold ring-1",
      on ? "bg-secondary text-white ring-secondary" : "bg-card text-ink ring-line-strong hover:bg-primary-light",
    );
  const filter = (
    <Card>
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Cơ sở">
            {stores.map((s) => {
              const on = !allMode && String(s._id) === String(store?._id);
              return (
                // bấm lại cơ sở đang chọn = bỏ chọn → xem tất cả cơ sở
                <Link key={String(s._id)} href={href({ store: on ? "all" : String(s._id), user: null })} aria-pressed={on} className={chip(on)}>
                  {on && "✓ "}
                  {s.name.replace(/^TBS\s+/i, "")}
                </Link>
              );
            })}
          </div>
          <MonthPicker month={month} base="/admin/attendance" params={{ store: storeKey, status, tab: tab === "summary" ? undefined : tab, user: sp.user }} />
        </div>
        <p className="text-xs text-ink/60">
          {allMode ? (
            <b className="text-good">
              Không chọn cơ sở → đang xem tất cả {stores.length} cơ sở ({data.reduce((s, d) => s + d.staff.length, 0)} nhân viên).{" "}
              <Link className="text-accent underline" href={href({ store: String(defStore?._id ?? ""), user: null })}>
                Về {defStore?.name.replace(/^TBS\s+/i, "")}
              </Link>
            </b>
          ) : (
            "Bấm lại cơ sở đang chọn để bỏ chọn → xem tất cả nhân viên."
          )}
        </p>
        {/* mobile: ẩn cho gọn – chỉ hiện khi đang lọc hoặc có lượt quên check-out cần xử lý */}
        <div className={cn("flex-wrap items-center gap-1.5", status || counts.MISSING_CHECKOUT ? "flex" : "hidden sm:flex")} role="group" aria-label="Trạng thái">
          <Link href={href({ status: null })} className={chip(!status)}>
            Tất cả <span className="rounded-full bg-black/10 px-1.5 text-xs">{allRows.length}</span>
          </Link>
          {STATUSES.map((s) => (
            <Link key={s.key} href={href({ status: status === s.key ? null : s.key })} className={chip(status === s.key)}>
              {s.label}
              <span className={cn("rounded-full px-1.5 text-xs", status === s.key ? "bg-black/10" : s.tone)}>{counts[s.key] ?? 0}</span>
            </Link>
          ))}
          {status && (
            <Link href={href({ status: null })} className="ml-auto text-sm text-accent underline">
              Xoá lọc
            </Link>
          )}
        </div>
      </div>
    </Card>
  );

  const anyLocked = data.some((d) => d.locked);
  const lockAlert = anyLocked && (
    <Alert tone="yellow">
      🔒 {allMode ? `Đã chốt bảng lương tháng này: ${data.filter((d) => d.locked).map((d) => d.store.name).join(", ")}` : "Tháng này đã chốt bảng lương"} – không thể sửa / chấm hộ. Mở khoá tại
      mục Bảng lương nếu cần.
    </Alert>
  );

  /* ---------------- Xem 1 nhân viên ---------------- */
  if (person && personData) {
    const locked = personData.locked;
    const pRows = personData.rows.filter((r) => String(r.userId) === String(person._id));
    const shown = status ? pRows.filter((r) => r.status === status) : pRows;
    const ptz = personData.store.timezone || tz;
    return (
      <>
        <PageTitle sub="Tô màu: cam = đi muộn / về sớm · đỏ = quên check-out · xanh = chấm hộ">Bảng chấm công</PageTitle>
        {filter}
        {locked && lockAlert}
        <Card
          title={
            <span className="flex flex-wrap items-center gap-2">
              <Link href={href({ user: null, status: null })} className="rounded-lg bg-cream px-2.5 py-1 text-sm font-semibold ring-1 ring-line-strong hover:bg-primary-light">
                ‹ Tổng hợp
              </Link>
              {person.name} – tháng {month.slice(5)}/{month.slice(0, 4)}
              {allMode && <span className="text-xs font-normal text-ink/60">· {personData.store.name}</span>}
            </span>
          }
          actions={
            can(admin, "export") && (
              <LinkButton variant="outline" href={`/api/admin/export?type=chamcong&store=${personData.store._id}&user=${person._id}&from=${month}&to=${month}`}>
                Xuất Excel
              </LinkButton>
            )
          }
        >
          <SummaryLine rows={pRows} />
          {/* tích nhiều lượt rồi xoá hàng loạt */}
          {!locked && shown.length > 0 && <BulkDeleteBar formId="att-bulk-delete" />}
          <RowsColumns select={!locked}>
            <AttendanceTable
              rows={shown as AttRow[]}
              tz={ptz}
              select={!locked ? { formId: "att-bulk-delete", header: <SelectAllBox formId="att-bulk-delete" /> } : undefined}
              totals
              actions={(r) => <RowActions r={r} locked={locked} tz={ptz} storeId={String(personData.store._id)} />}
            />
          </RowsColumns>
        </Card>
      </>
    );
  }

  /* ---------------- Lọc theo trạng thái: danh sách lượt ---------------- */
  if (status) {
    const list = allRows.filter((r) => r.status === status);
    return (
      <>
        <PageTitle sub="Tô màu: cam = đi muộn / về sớm · đỏ = quên check-out · xanh = chấm hộ">Bảng chấm công</PageTitle>
        {filter}
        {lockAlert}
        <Card title={`${STATUSES.find((s) => s.key === status)?.label} (${list.length})`}>
          <RowsColumns>
            <AttendanceTable
              rows={list as AttRow[]}
              tz={tz}
              actions={(r) => {
                const uid = String((r as AttRow & { userId: unknown }).userId);
                const d = data.find((x) => x.rows.includes(r as never));
                return (
                  <div className="flex flex-col gap-1 text-xs">
                    <Link className="font-semibold text-accent underline decoration-dotted underline-offset-2" href={href({ user: uid, status: null })}>
                      {nameOf.get(uid) ?? "?"}
                    </Link>
                    {allMode && d && <span className="text-ink/60">{d.store.name}</span>}
                    <RowActions r={r} locked={!!d?.locked} tz={tz} storeId={String(d?.store._id ?? "")} />
                  </div>
                );
              }}
            />
          </RowsColumns>
        </Card>
      </>
    );
  }

  /* ---------------- 3 tab ---------------- */
  const tabs = (
    <nav aria-label="Chức năng" className="flex border-b border-line">
      {TABS.map((t) => (
        <Link
          key={t.key}
          href={href({ tab: t.key })}
          aria-current={tab === t.key ? "page" : undefined}
          className={cn(
            "-mb-px flex min-h-11 flex-1 items-center justify-center gap-1.5 border-b-[3px] px-2 text-sm font-semibold sm:flex-none sm:px-5",
            tab === t.key ? "border-primary text-ink" : "border-transparent text-ink/60 hover:text-ink",
          )}
        >
          {t.label}
          {t.key === "recalc" && needTotal > 0 && <span className="rounded-full bg-warn px-1.5 text-xs text-white">{needTotal}</span>}
        </Link>
      ))}
    </nav>
  );

  let body: React.ReactNode = null;
  if (tab === "summary") {
    body = (
      <>
        <p className="text-xs text-ink/60">
          Bảng chấm công theo ca (ca × ngày) đã chuyển sang mục{" "}
          <Link className="text-accent underline" href={`/admin/work-schedule?store=${store?._id ?? defStore?._id}&month=${month}`}>Lịch làm việc</Link>.
        </p>
        {data.map((d) => {
          const total = d.staff.reduce((s, u) => s + (d.stats.get(String(u._id))?.final ?? 0), 0);
          return (
            <Card key={String(d.store._id)} title={allMode ? `${d.store.name} · ${d.staff.length} người · ${hoursVi(Math.round(total * 100) / 100)}h` : "Tổng hợp tháng"}>
              <SummaryTable
                rows={d.rows}
                stats={d.stats}
                staff={d.staff.map((u) => ({ id: String(u._id), name: u.name, inactive: u.status === "INACTIVE" }))}
                hrefOf={(uid) => href({ user: uid, status: null })}
              />
              {d.rows.some((r) => r.supportLabel) && <p className="mt-2 text-xs text-ink/60">Đã gồm giờ nhân viên đi hỗ trợ cơ sở khác (lương do {d.store.name} trả).</p>}
            </Card>
          );
        })}
        {!allMode && store && <Visitors store={store} month={month} tz={tz} />}
      </>
    );
  } else if (tab === "recalc") {
    body = (
      <Card title="Tính lại giờ công">
        <RecalcSettings
          mode={recalcConf.mode}
          threshold={recalcConf.threshold}
          maxShort={recalcConf.maxShortMin}
          limits={recalcLimits(recalcConf.cfg.stepHours)}
          isOwner={admin.kind === "OWNER"}
          last={await lastRecalcText()}
          months={await recalcMonthOptions()}
          canRun={can(admin, "attendance.edit")}
        />
        <div className="space-y-6">
          {data.map((d) => (
            <section key={String(d.store._id)} className="space-y-2">
              {allMode && (
                <h3 className="text-base font-bold text-accent">
                  {d.store.name}
                  {d.needCount > 0 && <span className="ml-2 rounded-full bg-warn px-2 text-xs text-white">{d.needCount} cần tính</span>}
                </h3>
              )}
              <RecalcPanel
                rows={d.recalcRows}
                storeId={String(d.store._id)}
                month={month}
                locked={d.locked}
                canEdit={can(admin, "attendance.edit")}
                threshold={recalcConf.threshold}
                maxShort={recalcConf.maxShortMin}
                limits={recalcLimits(recalcConf.cfg.stepHours)}
                modeLabel={RECALC_MODES.find((m) => m.v === recalcConf.mode)?.label ?? ""}
              />
            </section>
          ))}
        </div>
      </Card>
    );
  } else if (!store) {
    body = <Alert tone="orange">Chọn 1 cơ sở ở bộ lọc phía trên để chấm công hộ (mỗi lượt chấm hộ thuộc 1 cơ sở).</Alert>;
  } else if (data[0]?.locked) {
    body = <Alert tone="yellow">🔒 Tháng {month.slice(5)}/{month.slice(0, 4)} đã chốt bảng lương – không chấm hộ được. Mở khoá tại mục Bảng lương nếu cần.</Alert>;
  } else {
    const staff = data[0]?.staff ?? [];
    const templates = await ShiftTemplate.find({ storeId: store._id, active: { $ne: false } }).sort({ startTime: 1 }).lean();
    const tpls = templates.map((t) => ({ id: String(t._id), name: t.name, startTime: t.startTime, endTime: t.endTime }));
    body = (
      <Card title={`Chấm công hộ · ${store.name}`}>
        <BulkAttendance
          key={String(store._id)} // đổi cơ sở → nạp lại danh sách nhân viên
          storeId={String(store._id)}
          month={month}
          ocrEnabled={geminiConfigured() && (await aiAllowed("attendanceOcr", `admin:${admin.accountId ?? "owner"}`))}
          // gồm cả nhân viên đã nghỉ việc (nhập chấm công / tính lương tháng cũ)
          staff={staff.map((u) => ({ id: String(u._id), name: u.name, inactive: u.status !== "ACTIVE" }))}
          allStaff={allStaff.map((u) => ({ id: String(u._id), name: u.name, inactive: u.status !== "ACTIVE", store: storeName(u.storeId) }))}
          storeName={store.name}
          templates={tpls}
          single={
            <ActionForm action={manualAttendance} submitLabel="Ghi nhận chấm hộ" successText="Đã chấm hộ">
              <p className="text-xs text-ink/70">Dùng khi nhân viên không chấm được (hỏng điện thoại, hết pin, lỗi camera/GPS…). Không cần nhân viên xác nhận. Bản ghi có nhãn &quot;Chấm hộ&quot;.</p>
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label="Nhân viên">
                  <Select name="userId" defaultValue="" required>
                    <option value="">— Chọn —</option>
                    {staff.filter((u) => u.status === "ACTIVE").map((u) => <option key={String(u._id)} value={String(u._id)}>{u.name}</option>)}
                  </Select>
                </Field>
                <Field label="Ngày"><Input type="date" name="date" defaultValue={localDate(new Date(), tz)} required /></Field>
                <Field label="Làm tại" hint="Đi hỗ trợ thì chọn cơ sở đó">
                  <Select name="workStoreId" defaultValue="">
                    <option value="">Tự nhận (theo ca / cơ sở gốc)</option>
                    {stores.map((s) => <option key={String(s._id)} value={String(s._id)}>{s.name}</option>)}
                  </Select>
                </Field>
              </div>
              <SingleTimeFields templates={tpls} />
              <Field label="Lý do (bắt buộc)"><Textarea name="reason" rows={2} required /></Field>
            </ActionForm>
          }
        />
      </Card>
    );
  }

  return (
    <>
      <PageTitle sub="Tô màu: cam = đi muộn / về sớm · đỏ = quên check-out · xanh = chấm hộ">Bảng chấm công</PageTitle>
      {filter}
      {lockAlert}
      {tabs}
      {body}
    </>
  );
}

/** Thao tác trên 1 lượt chấm công: sửa nhanh giờ, chi tiết / lịch sử, thêm phạt. */
function RowActions({ r, locked, tz, storeId }: { r: AttRow; locked: boolean; tz: string; storeId: string }) {
  const uid = String((r as AttRow & { userId: unknown }).userId);
  return (
    <div className="flex flex-col gap-1 text-xs">
      {!locked && (
        <QuickEdit
          id={String(r._id)}
          date={r.workDate}
          inTime={localTime(r.checkInAt, tz)}
          outTime={r.checkOutAt ? localTime(r.checkOutAt, tz) : ""}
          missingOut={r.status === "MISSING_CHECKOUT"}
          extraHours={(r as AttRow & { extraHours?: number }).extraHours ?? 0}
        />
      )}
      <Link className="text-accent underline" href={`/admin/attendance/${r._id}`}>Chi tiết / lịch sử</Link>
      {(!!r.lateMinutes || !!r.earlyMinutes || r.status === "MISSING_CHECKOUT") && (
        <Link
          className="text-danger underline"
          href={`/admin/bonus-penalty?store=${storeId}&user=${uid}&date=${r.workDate}&att=${r._id}&content=${encodeURIComponent(
            r.status === "MISSING_CHECKOUT" ? `Quên check-out ngày ${viDate(r.workDate)}` : r.lateMinutes ? `Đi muộn ${minutesVi(r.lateMinutes)} ngày ${viDate(r.workDate)}` : `Về sớm ${minutesVi(r.earlyMinutes)} ngày ${viDate(r.workDate)}`,
          )}#form`}
        >
          Thêm phạt
        </Link>
      )}
    </div>
  );
}

/** Nhân viên cơ sở khác sang hỗ trợ tại cơ sở này (lương tính ở cơ sở gốc của họ) – chỉ để theo dõi. */
async function Visitors({ store, month, tz }: { store: { _id: unknown; name: string }; month: string; tz: string }) {
  const visitors = await labelSupport(
    await Attendance.find({ storeId: store._id, month, homeStoreId: { $exists: true, $ne: store._id } }).sort({ checkInAt: -1 }).lean(),
    String(store._id),
  );
  if (!visitors.length) return null;
  const names = new Map((await User.find({ _id: { $in: visitors.map((v) => v.userId) } }).select("name").lean()).map((u) => [String(u._id), u.name]));
  return (
    <Card title={`Nhân viên cơ sở khác hỗ trợ tại ${store.name} (${visitors.length} lượt)`}>
      <p className="mb-2 text-xs text-ink/60">Chỉ để theo dõi – giờ công và lương tính ở bảng của cơ sở gốc.</p>
      <RowsColumns>
        <AttendanceTable
          rows={visitors as AttRow[]}
          tz={tz}
          actions={(r) => <span className="text-xs font-semibold">{names.get(String((r as AttRow & { userId: unknown }).userId))}</span>}
        />
      </RowsColumns>
    </Card>
  );
}

function SummaryLine({ rows }: { rows: { status: string; roundedHours?: number | null; totalHours?: number | null; workDate: string; lateMinutes?: number | null; earlyMinutes?: number | null; source?: string | null }[] }) {
  const s = summarize(rows as AttRow[]);
  const diff = Math.round((s.totalRounded - s.totalActual) * 100) / 100;
  return (
    <div className="mb-3 flex flex-wrap gap-2 text-sm">
      <Badge tone="yellow">Giờ công: {hoursVi(s.totalRounded)}</Badge>
      <Badge tone="gray">Giờ thực tế: {hoursVi(s.totalActual)}</Badge>
      {s.autoAdded > 0 && <Badge tone="red">Tính lại giờ công: +{hoursVi(s.autoAdded)}h ({s.autoCount} ca)</Badge>}
      <Badge tone={diff > 0 ? "green" : diff < 0 ? "red" : "gray"}>
        Chênh: {diff > 0 ? "+" : diff < 0 ? "−" : ""}
        {hoursVi(Math.abs(diff))}h
      </Badge>
      <Badge tone="yellow">Ngày công: {s.workDays}</Badge>
      <Badge tone="orange">Đi muộn: {s.late}</Badge>
      <Badge tone="orange">Về sớm: {s.early}</Badge>
      <Badge tone="red">Quên check-out: {s.missing}</Badge>
      <Badge tone="green">Chấm hộ: {s.manual}</Badge>
    </div>
  );
}

function SummaryTable({
  rows,
  stats,
  staff,
  hrefOf,
}: {
  rows: (AttRow & { userId?: unknown })[];
  stats: Map<string, HourStats>;
  staff: { id: string; name: string; inactive: boolean }[];
  /** link xem chi tiết 1 nhân viên (giữ bộ lọc đang chọn) */
  hrefOf: (userId: string) => string;
}) {
  if (!staff.length) return <Empty>Chưa có nhân viên</Empty>;
  return (
    <div className="overflow-x-auto">
      <p className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink/60">
        <span>
          Số <b className="text-sm text-[#c62828]">đỏ</b> = giờ công sau Tính lại giờ công – số dùng để tính lương (số gạch ngang là giờ chấm công gốc)
        </span>
        <span>Chênh = giờ thực tế − giờ công</span>
      </p>
      <SummaryColumns>
      <table className="tbs">
        <thead>
          <tr>
            <th>Nhân viên</th>
            <th className="text-right">Giờ thực tế</th>
            <th className="text-right">Giờ chấm công</th>
            <th className="text-right">Chênh</th>
            <th className="text-right">Giờ công <span className="block text-[10px] font-normal">tính lương</span></th>
            <th className="text-center">Ngày công</th>
            <th className="text-center">Đi muộn</th>
            <th className="text-center">Về sớm</th>
            <th className="text-center">Quên check-out</th>
            <th className="text-center">Chấm hộ</th>
          </tr>
        </thead>
        <tbody>
          {staff.map((u) => {
            const s = summarize(rows.filter((r) => String(r.userId) === u.id));
            const h = stats.get(u.id);
            const auto = !!h && h.auto > 0;
            return (
              <tr key={u.id} className={s.missing ? "row-missing" : ""}>
                <td className="font-semibold">
                  {/* bấm tên → xem chi tiết chấm công của nhân viên này */}
                  <Link className="text-accent underline decoration-dotted underline-offset-2" href={hrefOf(u.id)}>
                    {u.name}
                  </Link>
                  {u.inactive && <span className="text-xs text-ink/50"> (nghỉ)</span>}
                </td>
                <td className="text-right">{h?.actual ? hmVi(h.actual) : ""}</td>
                <td className="text-right">{hoursVi(h ? h.base : s.totalRounded)}</td>
                <td className="text-right whitespace-nowrap">
                  {h?.actual ? (
                    <>
                      {auto && <s className="mr-1 text-xs text-ink/50">{hmVi(h.actual - h.base, true)}</s>}
                      {hmVi(h.actual - h.final, true)}
                    </>
                  ) : (
                    ""
                  )}
                </td>
                <td className="text-right whitespace-nowrap">
                  {auto && h ? (
                    <>
                      <s className="mr-1 text-xs text-ink/50">{hoursVi(h.base)}</s>
                      <b className="text-base text-[#c62828]">{hoursVi(h.final)}</b>
                      <span className="block text-[10px] font-semibold text-[#c62828]">+{hoursVi(h.auto)}h · {h.autoCount} ca</span>
                    </>
                  ) : (
                    <b>{hoursVi(s.totalRounded)}</b>
                  )}
                </td>
                <td className="text-center">{s.workDays}</td>
                <td className="text-center text-warn">{s.late || ""}</td>
                <td className="text-center text-warn">{s.early || ""}</td>
                <td className="text-center text-danger">{s.missing || ""}</td>
                <td className="text-center">{s.manual || ""}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      </SummaryColumns>
    </div>
  );
}
