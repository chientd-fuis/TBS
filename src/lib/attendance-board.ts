import { addDays, localTime, zonedToDate } from "./time";

/*
 * Bảng chấm công theo CA cả tháng (giống bảng xếp ca chế độ xem): hàng = ca làm việc của cơ sở,
 * cột = ngày. Hàm thuần – có unit test.
 */

export type BoardTpl = { id: string; name: string; startTime: string; endTime: string };
/** storeId: ca ở cơ sở KHÁC (Lịch của tôi – được xếp đi hỗ trợ) → xếp vào hàng ca gần giờ nhất, gắn tag "away" */
export type BoardAssign = { id: string; userId: string; tplId: string; date: string; startTime: string; endTime: string; storeId?: string };

/** Tên cơ sở viết tắt: "TBS Văn Phú" → "VP", "TBS Đô Nghĩa" → "ĐN", "Tiệm Bơ Sầu Geleximco" → "GE" (1 chữ → 2 ký tự đầu). */
export function storeAbbr(name?: string | null) {
  const rest = (name ?? "").normalize("NFC").replace(/^\s*(tbs|tiệm\s+bơ\s+sầu)\s*/i, "").trim();
  const words = rest.split(/[\s\-_.]+/).filter(Boolean);
  if (!words.length) return "?";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return words.slice(0, 3).map((w) => w[0]).join("").toUpperCase();
}
export type BoardAtt = {
  id: string;
  userId: string;
  storeId: string; // nơi làm thực tế
  homeStoreId: string; // cơ sở gốc
  workDate: string;
  checkInAt: Date;
  checkOutAt?: Date | null;
  status: string;
  lateMinutes?: number | null;
  earlyMinutes?: number | null;
  outOfShift?: boolean | null;
};
export type BoardChip = {
  key: string;
  userId: string;
  name: string;
  /** cơ sở để mở bảng chấm công chi tiết (cơ sở gốc của nhân viên) */
  linkStoreId: string;
  state: "worked" | "missed" | "upcoming" | "pending"; // pending = đăng ký chờ duyệt
  late?: number;
  early?: number;
  extra?: boolean; // làm thêm ca (không có lịch)
  missingOut?: boolean; // quên check-out
  /** đang trong ca (lượt chấm công chưa check-out) – kể cả làm xuyên sang ca sau */
  live?: boolean;
  /** CSx – đi hỗ trợ cơ sở khác (away) hoặc từ cơ sở khác sang (from) */
  tag?: { label: string; kind: "away" | "from"; storeId: string };
  /** giờ vào / ra (HH:mm) – Lịch của tôi bấm ô xem chi tiết */
  inAt?: string;
  outAt?: string;
};

const win = (date: string, start: string, end: string, tz: string) => {
  const s = zonedToDate(date, start, tz);
  let e = zonedToDate(date, end, tz);
  if (e <= s) e = zonedToDate(addDays(date, 1), end, tz);
  return [s.getTime(), e.getTime()] as const;
};
const overlap = (a: readonly [number, number], b: readonly [number, number]) => Math.max(0, Math.min(a[1], b[1]) - Math.max(a[0], b[0]));
/** Phải ở trong ca ≥ 30 phút mới tính là làm ca đó (nhân viên thường đến sớm ~15 phút trước ca sau → không tính là làm ca trước). */
export const MIN_IN_SHIFT_MS = 30 * 60_000;

export function buildMonthBoard(input: {
  storeId: string;
  tz: string;
  days: string[];
  templates: BoardTpl[];
  assignments: BoardAssign[]; // ca đã duyệt ở cơ sở này trong tháng
  pending?: BoardAssign[]; // đăng ký ca đang chờ duyệt (hiện cho nhân viên xem)
  attendances: BoardAtt[]; // chấm công tại cơ sở này + của nhân viên cơ sở này đi hỗ trợ nơi khác
  names: Record<string, string>;
  homeOf: Record<string, string>; // userId → cơ sở gốc
  storeTag: Record<string, string>; // storeId → "CS1"…
  now: Date;
  minRows?: number; // số dòng tối thiểu mỗi ca (mặc định 2; trang nhân viên 1)
}) {
  const { storeId, tz, days, templates, names, homeOf, storeTag } = input;
  const cells: Record<string, BoardChip[]> = {}; // `${date}|${tplId}`
  const push = (date: string, tplId: string, c: BoardChip) => ((cells[`${date}|${tplId}`] ??= []).push(c));
  const attWin = (a: BoardAtt) =>
    [a.checkInAt.getTime(), (a.checkOutAt ?? (a.status === "OPEN" ? input.now : new Date(a.checkInAt.getTime() + 3600_000))).getTime()] as const;
  /**
   * Lượt chấm công có tính là làm ca (khung w) không:
   *  - ở trong ca ≥ 30 phút; hoặc
   *  - lượt ngắn đã check-out mà phần lớn thời gian nằm trong ca; hoặc
   *  - đang mở (chưa check-out), vào trong khoảng 1 giờ trước giờ bắt đầu → trước khi ca hết 30 phút (đến sớm / đang làm ca này).
   */
  const inShift = (a: BoardAtt, w: readonly [number, number]) => {
    const aw = attWin(a);
    const ov = overlap(aw, w);
    if (ov >= MIN_IN_SHIFT_MS) return true;
    if (a.status === "OPEN") {
      const t = a.checkInAt.getTime();
      return t >= w[0] - 3600_000 && t < w[1] - MIN_IN_SHIFT_MS && input.now.getTime() < w[1];
    }
    return ov > 0 && ov * 2 >= aw[1] - aw[0];
  };
  const hm = (d?: Date | null) => (d ? localTime(d, tz).slice(0, 5) : undefined);
  const used = new Set<string>(); // lượt chấm công đã gắn vào ít nhất 1 ca có lịch
  // ca ở cơ sở khác (đi hỗ trợ) → hàng ca của cơ sở này có giờ khớp nhất
  const tplOf = (s: BoardAssign) => {
    if (!s.storeId || s.storeId === storeId) return s.tplId;
    const sw = win(s.date, s.startTime, s.endTime, tz);
    let best = s.tplId;
    let bestScore = -Infinity;
    for (const t of templates) {
      const w = win(s.date, t.startTime, t.endTime, tz);
      const ov = overlap(sw, w);
      const score = ov > 0 ? ov : -Math.abs(sw[0] - w[0]) / 1000;
      if (score > bestScore) {
        bestScore = score;
        best = t.id;
      }
    }
    return best;
  };
  const awayTag = (s: BoardAssign): BoardChip["tag"] =>
    s.storeId && s.storeId !== storeId ? { label: storeTag[s.storeId] ?? "CS?", kind: "away", storeId: s.storeId } : undefined;
  const tagFor = (a: BoardAtt): BoardChip["tag"] =>
    a.storeId !== storeId
      ? { label: storeTag[a.storeId] ?? "CS?", kind: "away", storeId: a.storeId }
      : a.homeStoreId !== storeId
        ? { label: storeTag[a.homeStoreId] ?? "CS?", kind: "from", storeId: a.homeStoreId }
        : undefined;

  // 1) ca có lịch → đã làm (khớp giờ với lượt chấm công tại cơ sở này) / bỏ ca / chưa tới
  for (const s of input.assignments) {
    const w = win(s.date, s.startTime, s.endTime, tz);
    const at = s.storeId ?? storeId; // ca đi hỗ trợ: khớp lượt chấm công tại cơ sở được xếp
    const mine = input.attendances
      .filter((a) => a.userId === s.userId && a.storeId === at && inShift(a, w))
      .sort((x, y) => x.checkInAt.getTime() - y.checkInAt.getTime());
    mine.forEach((a) => used.add(a.id));
    const a0 = mine[0];
    const aN = mine[mine.length - 1];
    // đi muộn: lượt có giờ vào nằm trong / trước ca này; về sớm: lượt có giờ ra nằm trong ca này
    const lateHere = a0 && a0.checkInAt.getTime() >= w[0] - 3 * 3600_000 && a0.checkInAt.getTime() < w[1] ? a0.lateMinutes || 0 : 0;
    const outT = aN?.checkOutAt?.getTime();
    const earlyHere = aN && outT != null && outT > w[0] && outT <= w[1] ? aN.earlyMinutes || 0 : 0;
    push(s.date, tplOf(s), {
      key: `s:${s.id}`,
      userId: s.userId,
      name: names[s.userId] ?? "?",
      linkStoreId: homeOf[s.userId] ?? storeId,
      state: mine.length ? "worked" : w[1] < input.now.getTime() ? "missed" : "upcoming",
      late: lateHere || undefined,
      early: earlyHere || undefined,
      missingOut: mine.some((a) => a.status === "MISSING_CHECKOUT") || undefined,
      live: mine.some((a) => a.status === "OPEN") || undefined,
      inAt: hm(a0?.checkInAt),
      outAt: hm(aN?.checkOutAt),
      tag: awayTag(s) ?? (a0 ? tagFor(a0) : homeOf[s.userId] && homeOf[s.userId] !== storeId ? { label: storeTag[homeOf[s.userId]] ?? "CS?", kind: "from", storeId: homeOf[s.userId] } : undefined),
    });
  }

  for (const s of input.pending ?? [])
    push(s.date, tplOf(s), { key: `p:${s.id}`, userId: s.userId, name: names[s.userId] ?? "?", linkStoreId: homeOf[s.userId] ?? storeId, state: "pending", tag: awayTag(s) });

  // 2) lượt chấm công không khớp ca có lịch ở đây: làm thêm ca / đi hỗ trợ nơi khác → xếp vào hàng ca gần giờ nhất
  for (const a of input.attendances) {
    if (used.has(a.id) || !days.includes(a.workDate)) continue;
    const aw = attWin(a);
    let best: BoardTpl | undefined;
    let bestScore = -Infinity;
    for (const t of templates) {
      const w = win(a.workDate, t.startTime, t.endTime, tz);
      // ưu tiên ca ở trong đó ≥ 30 phút (lâu nhất), không có thì ca có giờ bắt đầu gần giờ vào nhất
      const ov = overlap(aw, w);
      const score = ov >= MIN_IN_SHIFT_MS ? ov : -Math.abs(aw[0] - w[0]) / 1000;
      if (score > bestScore) {
        bestScore = score;
        best = t;
      }
    }
    if (!best) continue;
    push(a.workDate, best.id, {
      key: `a:${a.id}`,
      userId: a.userId,
      name: names[a.userId] ?? "?",
      linkStoreId: a.homeStoreId,
      state: "worked",
      late: a.lateMinutes || undefined,
      early: a.earlyMinutes || undefined,
      extra: a.storeId === storeId && (a.outOfShift ?? true) ? true : undefined,
      missingOut: a.status === "MISSING_CHECKOUT" || undefined,
      live: a.status === "OPEN" || undefined,
      inAt: hm(a.checkInAt),
      outAt: hm(a.checkOutAt),
      tag: tagFor(a),
    });
  }

  // 3) chấm công xuyên ca: lượt đang mở (chưa check-out) còn kéo sang ca khác → hiện tên (nhấp nháy) ở mọi ca nó chạm tới
  for (const a of input.attendances) {
    if (a.status !== "OPEN" || !days.includes(a.workDate)) continue;
    const aw = attWin(a);
    for (const t of templates) {
      if (!inShift(a, win(a.workDate, t.startTime, t.endTime, tz))) continue;
      const list = cells[`${a.workDate}|${t.id}`] ?? [];
      const has = list.find((c) => c.userId === a.userId && c.state !== "pending");
      if (has) {
        if (has.state === "worked") has.live = true;
        continue;
      }
      push(a.workDate, t.id, {
        key: `x:${a.id}:${t.id}`,
        userId: a.userId,
        name: names[a.userId] ?? "?",
        linkStoreId: a.homeStoreId,
        state: "worked",
        extra: a.storeId === storeId ? true : undefined,
        live: true,
        tag: tagFor(a),
      });
    }
  }
  for (const k of Object.keys(cells)) cells[k].sort((x, y) => Number(x.state === "missed") - Number(y.state === "missed") || x.name.localeCompare(y.name));
  const rowsPerTpl = Object.fromEntries(
    templates.map((t) => [t.id, Math.max(input.minRows ?? 2, ...days.map((d) => cells[`${d}|${t.id}`]?.length ?? 0))]),
  ) as Record<string, number>;
  return { cells, rowsPerTpl };
}
