/*
 * Sổ quỹ = ước tính tiền đang có (dòng tiền hiện tại), cộng dồn từ trước đến nay – không theo tháng.
 *  Tài khoản = Σ doanh thu tài khoản − rút lãi (TK) − bill chuyển khoản + bổ sung vốn (TK) ± nộp / rút giữa TM và TK
 *  Tiền mặt  = Σ doanh thu tiền mặt  − đã rút (TM)                    + bổ sung vốn (TM) ± nộp / rút giữa TM và TK
 * Tiền mặt chốt ca đã trừ chi phí két (cp) nên không trừ lại; bill trả bằng tiền két (CASHBOX) cũng không trừ.
 */
export type CashAccount = "TK" | "TM";
/** TAKE = rút ra (rút lãi) · ADD = bổ sung vốn · DEPOSIT = nộp TM vào TK · WITHDRAW = rút TK ra TM */
export type CashKind = "TAKE" | "ADD" | "DEPOSIT" | "WITHDRAW";
export type CashMove = { kind: string; account?: string | null; amount: number };

export const CASH_KINDS = [
  { value: "TAKE_TK", kind: "TAKE", account: "TK", label: "Rút lãi từ tài khoản", short: "Rút lãi TK" },
  { value: "TAKE_TM", kind: "TAKE", account: "TM", label: "Rút tiền mặt", short: "Rút TM" },
  { value: "ADD_TK", kind: "ADD", account: "TK", label: "Bổ sung vốn vào tài khoản", short: "+ Vốn TK" },
  { value: "ADD_TM", kind: "ADD", account: "TM", label: "Bổ sung vốn tiền mặt", short: "+ Vốn TM" },
  { value: "DEPOSIT", kind: "DEPOSIT", account: null, label: "Nộp tiền mặt vào tài khoản", short: "TM → TK" },
  { value: "WITHDRAW", kind: "WITHDRAW", account: null, label: "Rút tài khoản ra tiền mặt", short: "TK → TM" },
] as const;
export const cashKindOf = (m: { kind: string; account?: string | null }) =>
  CASH_KINDS.find((k) => k.kind === m.kind && (k.account ?? null) === (m.kind === "TAKE" || m.kind === "ADD" ? (m.account ?? "TK") : null));

export type CashSide = {
  revenue: number;
  /** Grab + Shopee sau phí sàn (hãng chuyển về tài khoản) */
  app: number;
  bills: number;
  payroll: number;
  take: number;
  add: number;
  transferIn: number;
  transferOut: number;
  /** phiếu chi đã tất toán (trả lại admin đã chi trước) từ ô này */
  advance: number;
  balance: number;
};
/** Phiếu chi đã tất toán: trừ ô TM / TK vào ngày tất toán */
export type CashAdvance = { amount: number; account: string };

/** Phiếu "Thanh toán lương" tự sinh từ bảng lương đã trả (trừ tài khoản) – không lưu riêng: mở khoá "Đã trả" là tự mất. */
export type PayEntry = { date: string; amount: number; note: string };

/**
 * Bảng lương → các lần trả lương:
 *  - Trả cả bảng (bấm "Đã trả tất cả" / trả đủ mọi người) → 1 phiếu "Thanh toán lương tháng 10/2026 · cơ sở" (gộp các dòng trả cùng ngày đó).
 *  - Trả lẻ từng người trước đó (VD nhân viên nghỉ việc giữa tháng) → "Thanh toán lương tháng 11/2026 cho nhân viên nghỉ việc Lan".
 */
export function payrollEntries(
  payrolls: { id: string; month: string; store: string; status: string; paidAt?: Date | null }[],
  items: { payrollId: string; netPay: number; paidAt?: Date | null; name: string; quit: boolean }[],
  dayOf: (d: Date) => string,
): PayEntry[] {
  const out: PayEntry[] = [];
  const mm = (m: string) => `${m.slice(5, 7)}/${m.slice(0, 4)}`;
  for (const p of payrolls) {
    const paid = items.filter((i) => i.payrollId === p.id && i.paidAt && i.netPay > 0);
    const fullDay = p.status === "PAID" && p.paidAt ? dayOf(p.paidAt) : null;
    const group = fullDay ? paid.filter((i) => dayOf(i.paidAt!) === fullDay) : [];
    if (group.length) out.push({ date: fullDay!, amount: group.reduce((s, i) => s + i.netPay, 0), note: `Thanh toán lương tháng ${mm(p.month)} · ${p.store}` });
    for (const i of paid.filter((x) => !group.includes(x)))
      out.push({ date: dayOf(i.paidAt!), amount: i.netPay, note: `Thanh toán lương tháng ${mm(p.month)} cho ${i.quit ? "nhân viên nghỉ việc " : ""}${i.name} · ${p.store}` });
  }
  return out.sort((a, b) => b.date.localeCompare(a.date));
}

/**
 * Doanh thu từng ngày sau phiếu nộp TM → TK / rút TK → TM: nộp → TM ↓ TK ↑, rút → TK ↓ TM ↑.
 * KHÔNG dùng cho số doanh thu / chốt ca (chúng không bao giờ đổi theo phiếu) – phiếu chỉ tính ở tổng sổ quỹ.
 */
export function applyDayTransfers<R extends { storeId: string; date: string; tm: number; tk: number }>(
  rows: R[],
  transfers: { kind: string; amount: number; storeId?: unknown; date: string }[],
): R[] {
  const net = new Map<string, number>();
  for (const t of transfers) {
    if (!t.storeId || (t.kind !== "DEPOSIT" && t.kind !== "WITHDRAW")) continue;
    const k = `${String(t.storeId)}|${t.date}`;
    net.set(k, (net.get(k) ?? 0) + (t.kind === "DEPOSIT" ? t.amount : -t.amount));
  }
  return rows.map((r) => {
    const n = net.get(`${r.storeId}|${r.date}`) ?? 0;
    return n ? { ...r, tm: r.tm - n, tk: r.tk + n } : r;
  });
}

/**
 * Tiền mặt thực tế đang cầm = tiền mặt các ngày đã lấy & đếm (số chốt ca gốc) − đã rút tiền mặt + bổ sung vốn tiền mặt được đánh dấu "đã lấy"
 * − nộp TM → TK + rút TK → TM (phiếu nộp / rút chỉ tính ở tổng sổ quỹ, không trừ vào ngày doanh thu).
 */
export function actualCash(takenTm: number, moves: { kind: string; account?: string | null; amount: number; counted?: boolean | null }[]) {
  const sum = (xs: typeof moves) => xs.reduce((s, m) => s + m.amount, 0);
  const tm = moves.filter((m) => m.account === "TM");
  const take = sum(tm.filter((m) => m.kind === "TAKE"));
  const add = sum(tm.filter((m) => m.kind === "ADD" && m.counted));
  const deposit = sum(moves.filter((m) => m.kind === "DEPOSIT"));
  const withdraw = sum(moves.filter((m) => m.kind === "WITHDRAW"));
  return takenTm - take + add - deposit + withdraw;
}

/** Cảnh báo đếm tiền: "Thiếu 200.000" / "Thừa 50.000" ("" khi khớp) */
export function mismatchText(diff: number | null | undefined) {
  const d = Math.round(Number(diff) || 0);
  if (!d) return "";
  return `${d < 0 ? "Thiếu" : "Thừa"} ${Math.abs(d).toLocaleString("vi-VN")}`;
}

/**
 * Sửa tiền mặt theo số đếm thực tế. dayTm = tiền mặt ngày đang hiện (chốt ca − nộp + rút), closingTm = tiền mặt luỹ kế ca cuối,
 * original = số nhân viên chốt ban đầu (lần sửa trước đã lưu) → tiền mặt mới của ca cuối + chênh lệch so với số gốc.
 */
export function recountCash({ counted, dayTm, closingTm, original }: { counted: number; dayTm: number; closingTm: number; original?: number | null }) {
  const net = closingTm - dayTm; // phiếu nộp TM → TK (trừ rút) của ngày đó
  const newTm = counted + net;
  const base = original ?? closingTm;
  return { newTm, original: base, diff: newTm - base };
}

export function cashBalance({ revenue, bills, moves, payroll = [], advances = [] }: {
  revenue: { tk: number; tm: number; app?: number }[];
  bills: { amount: number }[];
  moves: CashMove[];
  payroll?: { amount: number }[];
  advances?: CashAdvance[];
}) {
  const sum = (xs: number[]) => xs.reduce((s, x) => s + (Number(x) || 0), 0);
  const of = (kind: CashKind, acc?: CashAccount) =>
    sum(moves.filter((m) => m.kind === kind && (!acc || (m.account ?? "TK") === acc)).map((m) => m.amount));
  const deposit = of("DEPOSIT");
  const withdraw = of("WITHDRAW");
  const side = (revenue: number, billsAmt: number, pay: number, acc: CashAccount, tIn: number, tOut: number, app = 0): CashSide => {
    const take = of("TAKE", acc);
    const add = of("ADD", acc);
    const advance = sum(advances.filter((a) => a.account === acc).map((a) => a.amount));
    return {
      revenue,
      app,
      bills: billsAmt,
      payroll: pay,
      take,
      add,
      transferIn: tIn,
      transferOut: tOut,
      advance,
      balance: revenue + app - billsAmt - pay - take + add + tIn - tOut - advance,
    };
  };
  return {
    // lương đã trả: chuyển khoản từ tài khoản
    tk: side(sum(revenue.map((r) => r.tk)), sum(bills.map((b) => b.amount)), sum(payroll.map((p) => p.amount)), "TK", deposit, withdraw, sum(revenue.map((r) => r.app ?? 0))),
    tm: side(sum(revenue.map((r) => r.tm)), 0, 0, "TM", withdraw, deposit),
  };
}

/** Phí sàn mặc định khi cơ sở chưa cài % (Cài đặt tài chính) */
export const DEFAULT_APP_FEE_PCT = 30;
/** Grab / Shopee hãng chuyển về tài khoản = doanh thu − phí sàn (% cơ sở; chưa cài → 30%). */
export function appPayout(grab: number, shopee: number, fee?: { grab?: number | null; shopee?: number | null }) {
  const pct = (p?: number | null) => (p && p > 0 ? p : DEFAULT_APP_FEE_PCT);
  return Math.round((grab || 0) * (1 - pct(fee?.grab) / 100) + (shopee || 0) * (1 - pct(fee?.shopee) / 100));
}

/** Khoảng ngày sổ quỹ (YYYY-MM-DD, tính cả 2 đầu) */
export type CashRange = { start: string; end: string };
/** Ngày bắt đầu kỳ sổ quỹ: kỳ chạy từ ngày 11 tháng này đến hết ngày 10 tháng sau */
export const PERIOD_START_DAY = 11;
const pad2 = (n: number) => String(n).padStart(2, "0");
const shiftMonth = (ym: string, n: number) => {
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
};
/** Kỳ chứa ngày ymd → khoá kỳ = tháng bắt đầu (VD 2026-12-05 → "2026-11" = 11/11 – 10/12) */
export const periodOf = (ymd: string) => (Number(ymd.slice(8, 10)) >= PERIOD_START_DAY ? ymd.slice(0, 7) : shiftMonth(ymd.slice(0, 7), -1));
/** Kỳ "2026-11" → 2026-11-11 … 2026-12-10 */
export const periodRange = (key: string): CashRange => ({ start: `${key}-${pad2(PERIOD_START_DAY)}`, end: `${shiftMonth(key, 1)}-${pad2(PERIOD_START_DAY - 1)}` });
/** Tháng "2026-11" → 2026-11-01 … 2026-11-31 (so sánh chuỗi nên 31 dùng cho mọi tháng) */
export const monthRange = (m: string): CashRange => ({ start: `${m}-01`, end: `${m}-31` });

/** Tách theo khoảng ngày: before = trước ngày bắt đầu (để tính số tồn), within = trong khoảng. Sau ngày kết thúc: bỏ. */
export function splitByRange<T extends { date: string }>(xs: T[], { start, end }: CashRange) {
  return { before: xs.filter((x) => x.date < start), within: xs.filter((x) => x.date >= start && x.date <= end) };
}

/**
 * Sổ quỹ theo kỳ (11 → 10) hoặc theo tháng: số dư cuối kỳ trước (tính lại từ toàn bộ phiếu → sửa phiếu kỳ trước tự đổi số tồn kỳ sau)
 * + các khoản phát sinh trong kỳ. Phiếu sau kỳ đang xem không tính (xem kỳ cũ = số dư cuối kỳ đó).
 */
export function rangeCashbook({ range, revenue, bills, moves, payroll = [], advances = [] }: {
  range: CashRange;
  revenue: { date: string; tk: number; tm: number; app?: number }[];
  bills: { date: string; amount: number }[];
  moves: (CashMove & { date: string })[];
  payroll?: { date: string; amount: number }[];
  /** phiếu chi đã tất toán – date = ngày tất toán */
  advances?: (CashAdvance & { date: string })[];
}) {
  const [r, b, m, p, a] = [revenue, bills, moves, payroll, advances].map((xs) => splitByRange(xs as { date: string }[], range)) as [
    { before: typeof revenue; within: typeof revenue },
    { before: typeof bills; within: typeof bills },
    { before: typeof moves; within: typeof moves },
    { before: typeof payroll; within: typeof payroll },
    { before: typeof advances; within: typeof advances },
  ];
  // Phiếu nộp / rút tính theo ngày phiếu: trong kỳ → dòng riêng; kỳ trước → đã nằm trong số tồn (tồn kỳ sau = số dư cuối kỳ trước).
  // Chỉ tính khi mở trang, không lưu số sau cộng.
  const open = cashBalance({ revenue: r.before, bills: b.before, moves: m.before, payroll: p.before, advances: a.before });
  const cur = cashBalance({ revenue: r.within, bills: b.within, moves: m.within, payroll: p.within, advances: a.within });
  return {
    opening: { tk: open.tk.balance, tm: open.tm.balance },
    tk: { ...cur.tk, balance: open.tk.balance + cur.tk.balance },
    tm: { ...cur.tm, balance: open.tm.balance + cur.tm.balance },
  };
}
