import Link from "next/link";
import { requireActiveUser } from "@/lib/guards";
import { APPROVED_SHIFT, CoverRequest, ShiftAssignment, Store, User } from "@/lib/models";
import CoverForm, { type CoverCandidate } from "@/components/user/CoverForm";
import CancelCoverButton from "@/components/user/CancelCoverButton";
import SwapForm, { type SwapPeer } from "@/components/user/SwapForm";
import { addDays, daysOfMonth, isYmd, localDate, localMonth, monthRange, nextMonth, prevMonth, viMonth, weekDays, weekdayVi, weekStartOf } from "@/lib/time";
import { Alert, Card, LinkButton } from "@/components/ui";
import { cn } from "@/lib/format";
import { WeekNav } from "./WeekNav";
import MonthShiftBoard from "@/app/admin/(panel)/attendance/MonthShiftBoard";
import { loadMonthBoard } from "@/app/admin/(panel)/attendance/month-board-data";
import MyShiftGrid from "@/components/user/MyShiftGrid";
import SlideTabs from "@/components/user/SlideTabs";
import { storeAbbr } from "@/lib/attendance-board";

export const dynamic = "force-dynamic";

/** Lịch làm việc của tôi – theo mẫu bảng ca × ngày, chỉ thấy lịch của mình (spec 4.7) */
export default async function SchedulePage({ searchParams }: { searchParams: Promise<{ week?: string; view?: string; month?: string; all?: string }> }) {
  const user = await requireActiveUser();
  const store = await Store.findById(user.storeId).lean();
  const tz = store?.timezone || "Asia/Ho_Chi_Minh";
  const today = localDate(new Date(), tz);
  const sp = await searchParams;
  const view = sp.view === "month" ? "month" : "week";
  const ws = weekStartOf(isYmd(sp.week) ? sp.week : today);
  const month = /^\d{4}-\d{2}$/.test(sp.month || "") ? sp.month! : localMonth(new Date(), tz);
  // all=1: lịch làm việc của cả cửa hàng (mọi nhân viên) thay vì chỉ của tôi
  const all = sp.all === "1";
  const q = all ? "&all=1" : "";

  // chế độ tháng: 1 bảng ca × ngày cả tháng (chỉ của mình) – ngày đã qua hiện kết quả chấm công
  // bảng ca × ngày kèm cảnh báo chấm công (tuần: 7 ngày, tháng: cả tháng) – chỉ của mình
  const board = user.storeId
    ? await loadMonthBoard(
        String(user.storeId),
        view === "month" ? month : ws.slice(0, 7),
        tz,
        await Store.find().select("name createdAt").lean(),
        all ? undefined : String(user._id),
        view === "week" ? weekDays(ws) : undefined,
      )
    : null;
  // cả cửa hàng: chỉ cho xem ai làm ca nào – ẩn cảnh báo chấm công (muộn / sớm / quên check-out) của người khác
  if (board && all)
    for (const list of Object.values(board.cells))
      for (const c of list)
        if (c.userId !== String(user._id)) {
          // chỉ cho biết ai làm ca nào – không lộ cảnh báo của người khác (muộn / sớm / quên check-out / làm thêm ca / bỏ ca)
          c.late = c.early = undefined;
          c.missingOut = undefined;
          c.extra = undefined;
          if (c.state === "missed") c.state = "worked";
        }
  // các tuần cần hiển thị
  const weeks: string[] = [];
  if (view === "week") weeks.push(ws);
  else {
    const { first, last } = monthRange(month);
    for (let w = weekStartOf(first); w <= last; w = addDays(w, 7)) weeks.push(w);
  }
  const from = weeks[0];
  const to = addDays(weeks[weeks.length - 1], 6);
  const mine = await ShiftAssignment.find({ userId: user._id, date: { $gte: from, $lte: to } }).lean();
  // ca được xếp đi hỗ trợ cơ sở khác (không nằm trong bảng ca của cơ sở gốc)
  const supportShifts = mine
    .filter((m) => String(m.storeId) !== String(user.storeId) && m.status !== "REJECTED")
    .sort((a, b) => a.date.localeCompare(b.date) || (a.startTime ?? "").localeCompare(b.startTime ?? ""));
  const supportStore = new Map(
    (await Store.find({ _id: { $in: supportShifts.map((m) => m.storeId) } }).select("name").lean()).map((x) => [String(x._id), x.name]),
  );
  const supportList = (days: string[]) => {
    const list = supportShifts.filter((m) => days.includes(m.date));
    if (!list.length) return null;
    return (
      <div className="mt-2 rounded-xl bg-info-bg p-3 text-sm text-info-fg">
        <p className="mb-1 font-bold">⇄ Ca hỗ trợ cơ sở khác</p>
        <ul className="space-y-0.5">
          {list.map((m) => (
            <li key={String(m._id)}>
              {weekdayVi(m.date)} {m.date.slice(8)}/{m.date.slice(5, 7)} · {m.shiftName} {m.startTime}–{m.endTime} tại <b>{supportStore.get(String(m.storeId))}</b>
              {m.status === "PENDING" && " (chờ duyệt)"}
            </li>
          ))}
        </ul>
      </div>
    );
  };
  // bấm ô xem chi tiết: nhân viên CÙNG CA (cùng cơ sở – ca đi hỗ trợ thì người ở cơ sở đó, cùng ngày, giờ chồng nhau ≥ 30 phút)
  const toMin = (t?: string | null) => (t ? Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5)) : 0);
  const span = (s: { startTime?: string | null; endTime?: string | null }) => {
    const a = toMin(s.startTime);
    let b = toMin(s.endTime);
    if (b <= a) b += 24 * 60; // qua đêm
    return [a, b] as const;
  };
  const myShifts = mine.filter((m) => m.status !== "REJECTED" && m.startTime && m.endTime);
  const others = myShifts.length
    ? await ShiftAssignment.find({
        userId: { $ne: user._id },
        date: { $in: [...new Set(myShifts.map((m) => m.date))] },
        storeId: { $in: [...new Set(myShifts.map((m) => String(m.storeId)))] },
        ...APPROVED_SHIFT,
      })
        .select("userId storeId date startTime endTime")
        .lean()
    : [];
  const otherNames = new Map(
    (await User.find({ _id: { $in: [...new Set(others.map((o) => String(o.userId)))] } }).select("name").lean()).map((u) => [String(u._id), u.name || "?"]),
  );
  const coworkers: Record<string, string[]> = {};
  for (const m of myShifts) {
    const [a, b] = span(m);
    const names = others
      .filter((o) => o.date === m.date && String(o.storeId) === String(m.storeId) && o.startTime && o.endTime)
      .filter((o) => {
        const [c, d] = span(o);
        return Math.min(b, d) - Math.max(a, c) >= 30;
      })
      .map((o) => otherNames.get(String(o.userId)) ?? "?");
    if (names.length) coworkers[String(m._id)] = [...new Set(names)].sort((x, y) => x.localeCompare(y));
  }
  const approvedCount = (days: string[]) => mine.filter((m) => days.includes(m.date) && (m.status ?? "APPROVED") === "APPROVED").length;
  const pendingCount = mine.filter((m) => m.status === "PENDING").length;
  const nextWeek = addDays(weekStartOf(today), 7);

  // Nhờ làm hộ: ca đã duyệt của tôi trong 14 ngày tới + người có thể nhờ
  const upcoming = await ShiftAssignment.find({ userId: user._id, date: { $gte: today, $lte: addDays(today, 13) }, ...APPROVED_SHIFT })
    .sort({ date: 1, startTime: 1 })
    .lean();
  // yêu cầu tôi gửi + yêu cầu đổi ca người khác gửi tới tôi
  const covers = await CoverRequest.find({
    $and: [
      { $or: [{ fromUserId: user._id }, { toUserId: user._id, kind: "SWAP" }] },
      { $or: [{ status: "PENDING" }, { decidedAt: { $gte: new Date(Date.now() - 7 * 86400_000) } }] },
    ],
  })
    .sort({ createdAt: -1 })
    .lean();
  const allStores = new Map((await Store.find().select("name").lean()).map((x) => [String(x._id), x.name.replace(/^TBS\s*/i, "")]));
  const people = await User.find({ status: "ACTIVE", _id: { $ne: user._id } }).select("name storeId").sort({ name: 1 }).lean();
  const names = new Map(people.map((p) => [String(p._id), p.name]));
  const candidates: CoverCandidate[] = people.map((p) => ({
    id: String(p._id),
    name: p.name ?? "",
    store: allStores.get(String(p.storeId)) ?? "",
    same: String(p.storeId) === String(user.storeId),
  }));
  // Đổi ca: ca đã duyệt (14 ngày tới) của người khác – chỉ đổi được khi cả 2 đều có ca đã duyệt
  const peerShifts = await ShiftAssignment.find({ userId: { $in: people.map((p) => p._id) }, date: { $gte: today, $lte: addDays(today, 13) }, ...APPROVED_SHIFT })
    .select("userId storeId date shiftName startTime endTime")
    .sort({ date: 1, startTime: 1 })
    .lean();
  const peers: SwapPeer[] = candidates.map((c) => ({
    ...c,
    shifts: peerShifts
      .filter((s) => String(s.userId) === c.id)
      .map((s) => ({
        id: String(s._id),
        label: `${weekdayVi(s.date)} ${s.date.slice(8)}/${s.date.slice(5, 7)} · ${s.shiftName ?? ""} ${s.startTime}–${s.endTime}${String(s.storeId) !== String(user.storeId) ? ` · ${allStores.get(String(s.storeId)) ?? ""}` : ""}`,
      })),
  }));
  const pendingCover = new Map(
    covers
      .filter((c) => c.status === "PENDING")
      .flatMap((c) => [[String(c.shiftAssignmentId), c] as const, ...(c.toShiftAssignmentId ? [[String(c.toShiftAssignmentId), c] as const] : [])]),
  );
  const dmy = (d?: string | null) => (d ? `${d.slice(8)}/${d.slice(5, 7)}` : "");
  // chế độ Gọn: thanh chọn trượt + dải "Ca sắp tới" (7 ngày, vuốt ngang)
  const compact = !!user.uiCompact;
  const soon = upcoming.filter((s) => s.date <= addDays(today, 6));
  const COVER_ST = { PENDING: ["Chờ admin duyệt", "text-warn"], APPROVED: ["Đã duyệt", "text-good"], REJECTED: ["Bị từ chối", "text-danger"], CANCELLED: ["Đã huỷ", "text-ink/50"] } as const;

  return (
    <>
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-lg font-bold text-accent">Lịch làm việc</h1>
        {compact ? (
          <SlideTabs
            className="w-40"
            items={[
              { href: `/schedule?week=${ws}${q}`, label: "Tuần", on: view === "week" },
              { href: `/schedule?view=month&month=${month}${q}`, label: "Tháng", on: view === "month" },
            ]}
            dark
          />
        ) : (
        <div className="flex rounded-xl bg-card p-1 text-sm ring-1 ring-line">
          <Link href={`/schedule?week=${ws}${q}`} className={cn("rounded-lg px-3 py-1", view === "week" && "bg-primary font-bold text-on-primary")}>Tuần</Link>
          <Link href={`/schedule?view=month&month=${month}${q}`} className={cn("rounded-lg px-3 py-1", view === "month" && "bg-primary font-bold text-on-primary")}>Tháng</Link>
        </div>
        )}
      </div>
      {/* lịch của tôi / cả cửa hàng */}
      {compact ? (
        <SlideTabs
          items={[
            { href: view === "month" ? `/schedule?view=month&month=${month}` : `/schedule?week=${ws}`, label: "Lịch của tôi", on: !all },
            { href: view === "month" ? `/schedule?view=month&month=${month}&all=1` : `/schedule?week=${ws}&all=1`, label: "Cả cửa hàng", on: all },
          ]}
        />
      ) : (
      <div className="grid grid-cols-2 rounded-xl bg-card p-1 text-sm ring-1 ring-line">
        {[
          { on: !all, label: "👤 Lịch của tôi", qs: "" },
          { on: all, label: "🏪 Cả cửa hàng", qs: "&all=1" },
        ].map((t) => (
          <Link
            key={t.label}
            href={view === "month" ? `/schedule?view=month&month=${month}${t.qs}` : `/schedule?week=${ws}${t.qs}`}
            className={cn("rounded-lg py-1.5 text-center", t.on ? "bg-secondary font-bold text-white" : "text-ink/70")}
          >
            {t.label}
          </Link>
        ))}
      </div>
      )}
      {compact && !all && soon.length > 0 && (
        <section aria-label="Ca sắp tới">
          <h2 className="mb-2 px-1 text-[13px] font-extrabold text-accent">Ca sắp tới</h2>
          <div className="-mx-4 flex snap-x snap-mandatory gap-2.5 overflow-x-auto px-4 pb-1 [scrollbar-width:none]">
            {soon.map((s, i) => {
              const away = String(s.storeId) !== String(user.storeId);
              const isToday = s.date === today;
              return (
                <article
                  key={String(s._id)}
                  className={cn(
                    "w-[150px] shrink-0 snap-start rounded-2xl p-3 shadow-[0_8px_18px_rgba(43,26,20,.12)] animate-[tbs-slide-in_.45s_cubic-bezier(.2,.8,.2,1)_both]",
                    away ? "bg-gradient-to-br from-[#2f9a52] to-[#18783c] text-white" : "tbs-pill text-[#fbf6e9]",
                  )}
                  style={{ animationDelay: `${i * 0.06}s` }}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[11px] font-bold opacity-80">{isToday ? "Hôm nay" : weekdayVi(s.date)} · {s.date.slice(8)}/{s.date.slice(5, 7)}</span>
                    <span className={cn("rounded-md px-1.5 py-0.5 text-[10px] font-black", away ? "bg-white text-[#18783c]" : "bg-primary text-on-primary")}>
                      {storeAbbr(allStores.get(String(s.storeId)))}
                    </span>
                  </div>
                  <div className="mt-1 text-sm font-extrabold">Ca {s.shiftName}</div>
                  <div className="text-lg font-black tabular-nums">
                    {s.startTime}–{s.endTime}
                  </div>
                  {away && <div className="text-[10px] font-semibold opacity-90">Hỗ trợ {allStores.get(String(s.storeId))}</div>}
                </article>
              );
            })}
          </div>
        </section>
      )}
      {all && <p className="text-xs text-ink/60">Lịch làm việc của {store?.name}. Tên <b className="rounded bg-primary px-1 text-on-primary">được tô màu</b> là bạn.</p>}

      <LinkButton href={`/schedule/register?week=${ws >= nextWeek ? ws : nextWeek}`} className="btn-shine w-full py-3 text-base">
        📝 Đăng ký ca {ws >= nextWeek ? "tuần này đang xem" : "tuần sau"}
      </LinkButton>
      {pendingCount > 0 && <Alert tone="orange">Bạn có {pendingCount} ca đăng ký đang chờ admin duyệt ({all ? "ô màu cam" : "ô ?"}).</Alert>}

      {view === "week" ? (
        <>
          <WeekNav ws={ws} href={(w) => `/schedule?week=${w}${q}`} label={ws === weekStartOf(today) ? "Tuần này" : ws === nextWeek ? "Tuần sau" : undefined} />
          {!board || board.templates.length === 0 ? (
            <Alert tone="yellow">Cơ sở chưa có ca làm việc.</Alert>
          ) : (
            <Card>
              {all ? (
                <MonthShiftBoard month={ws.slice(0, 7)} today={today} {...board} compactLegend linkable={false} meId={String(user._id)} />
              ) : (
                <MyShiftGrid key={ws} mode="week" today={today} days={board.days} templates={board.templates} cells={board.cells} storeNames={board.storeNames} holidays={board.holidays} coworkers={coworkers} />
              )}
            </Card>
          )}
          {supportList(weekDays(ws))}
          <p className="text-center text-sm">Tuần này bạn có <b>{approvedCount(weekDays(ws))}</b> ca đã duyệt.</p>
        </>
      ) : (
        <>
          <div className="flex items-center justify-between rounded-xl bg-card p-1 ring-1 ring-line">
            <Link href={`/schedule?view=month&month=${prevMonth(month)}${q}`} className="rounded-lg px-3 py-1.5 hover:bg-primary-light">‹</Link>
            <span className="text-sm font-bold">Tháng {viMonth(month)}</span>
            <Link href={`/schedule?view=month&month=${nextMonth(month)}${q}`} className="rounded-lg px-3 py-1.5 hover:bg-primary-light">›</Link>
          </div>
          {board && board.templates.length ? (
            <Card>
              {all ? (
                <MonthShiftBoard month={month} today={today} {...board} compactLegend linkable={false} meId={String(user._id)} />
              ) : (
                <MyShiftGrid key={month} mode="month" today={today} days={board.days} templates={board.templates} cells={board.cells} storeNames={board.storeNames} holidays={board.holidays} coworkers={coworkers} />
              )}
              <p className="mt-2 text-center text-sm">
                Tháng này bạn có <b>{approvedCount(daysOfMonth(month))}</b> ca đã duyệt.
              </p>
            </Card>
          ) : (
            <Alert tone="yellow">Cơ sở chưa có ca làm việc.</Alert>
          )}
          {supportList(daysOfMonth(month))}
        </>
      )}

      <Card title="Nhờ làm hộ / Đổi ca">
        {!upcoming.length ? (
          <p className="text-sm text-ink/60">Bạn chưa có ca đã duyệt trong 2 tuần tới.</p>
        ) : (
          <ul className="divide-y divide-line">
            {upcoming.map((m) => {
              const label = `${m.shiftName ?? ""} ${m.startTime}–${m.endTime} ${weekdayVi(m.date)} ${m.date.slice(8)}/${m.date.slice(5, 7)}`;
              const p = pendingCover.get(String(m._id));
              return (
                <li key={String(m._id)} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                  <span>
                    <b>{weekdayVi(m.date)} {m.date.slice(8)}/{m.date.slice(5, 7)}</b> · {m.shiftName} {m.startTime}–{m.endTime}
                    {String(m.storeId) !== String(user.storeId) && <span className="text-xs text-ink/60"> · {allStores.get(String(m.storeId))}</span>}
                  </span>
                  {p ? (
                    <span className="text-xs text-warn">
                      {p.kind === "SWAP"
                        ? String(p.fromUserId) === String(user._id)
                          ? `Đang xin đổi với ${names.get(String(p.toUserId)) ?? "?"} – chờ duyệt`
                          : `${names.get(String(p.fromUserId)) ?? "?"} xin đổi ca này – chờ duyệt`
                        : `Đang nhờ ${names.get(String(p.toUserId)) ?? "?"} – chờ duyệt`}
                    </span>
                  ) : (
                    <span className="flex flex-wrap gap-1.5">
                      <CoverForm shiftId={String(m._id)} label={label} candidates={candidates} />
                      <SwapForm shiftId={String(m._id)} label={label} peers={peers} />
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {covers.length > 0 && (
          <div className="mt-3 border-t border-line pt-2">
            <p className="mb-1 text-xs font-semibold text-accent">Yêu cầu nhờ làm hộ / đổi ca</p>
            <ul className="space-y-1 text-xs">
              {covers.map((c) => {
                const st = COVER_ST[c.status as keyof typeof COVER_ST];
                const mineReq = String(c.fromUserId) === String(user._id);
                const a = `${c.shiftName} ${c.startTime}–${c.endTime} ${dmy(c.date)}`;
                const b = `${c.toShiftName} ${c.toStartTime}–${c.toEndTime} ${dmy(c.toDate)}`;
                return (
                  <li key={String(c._id)} className="flex flex-wrap items-center gap-x-2">
                    <span className="flex-1">
                      {c.kind === "SWAP" ? (
                        mineReq ? (
                          <>⇄ Đổi ca <b>{a}</b> của bạn lấy <b>{b}</b> của <b>{names.get(String(c.toUserId)) ?? "?"}</b></>
                        ) : (
                          <><b>{names.get(String(c.fromUserId)) ?? "?"}</b> xin đổi ca <b>{a}</b> của họ lấy <b>{b}</b> của bạn</>
                        )
                      ) : (
                        <>Nhờ <b>{names.get(String(c.toUserId)) ?? "?"}</b> · {a}</>
                      )}
                      {c.reply && <span className="text-ink/60"> – {c.reply}</span>}
                    </span>
                    <span className={st[1]}>{st[0]}</span>
                    {c.status === "PENDING" && mineReq && <CancelCoverButton id={String(c._id)} />}
                  </li>
                );
              })}
            </ul>
          </div>
        )}
        <p className="mt-2 text-[11px] text-ink/50">
          Admin duyệt xong lịch làm việc tự cập nhật và cả 2 người nhận được thông báo. Đổi ca: chỉ đổi được khi cả 2 người đều có ca đã được duyệt.
        </p>
      </Card>
    </>
  );
}
