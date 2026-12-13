import { test } from "node:test";
import assert from "node:assert/strict";
import { appPayout, monthRange, periodOf, periodRange, rangeCashbook } from "../src/lib/cashbook";

const monthCashbook = ({ month, ...rest }: { month: string } & Omit<Parameters<typeof rangeCashbook>[0], "range">) => rangeCashbook({ range: monthRange(month), ...rest });

const data = {
  revenue: [
    { date: "2026-10-05", tk: 1000, tm: 500 },
    { date: "2026-11-02", tk: 300, tm: 200 },
    { date: "2026-12-01", tk: 9999, tm: 9999 },
  ],
  bills: [{ date: "2026-10-10", amount: 100 }, { date: "2026-11-03", amount: 50 }],
  moves: [
    { date: "2026-10-20", kind: "TAKE", account: "TK", amount: 200 },
    { date: "2026-11-05", kind: "TAKE", account: "TM", amount: 100 },
    { date: "2026-11-06", kind: "ADD", account: "TK", amount: 40 },
  ],
  payroll: [{ date: "2026-11-01", amount: 70 }],
};

test("tồn tháng trước chuyển sang tháng sau", () => {
  const nov = monthCashbook({ month: "2026-11", ...data });
  assert.deepEqual(nov.opening, { tk: 700, tm: 500 });
  assert.equal(nov.tk.revenue, 300);
  assert.equal(nov.tk.balance, 700 + 300 - 50 - 70 + 40);
  assert.equal(nov.tm.balance, 500 + 200 - 100);
});

test("xem tháng cũ = số dư cuối tháng đó, không tính phiếu sau", () => {
  const oct = monthCashbook({ month: "2026-10", ...data });
  assert.deepEqual(oct.opening, { tk: 0, tm: 0 });
  assert.equal(oct.tk.balance, 700);
});

test("sửa phiếu tháng trước → số tồn tháng sau đổi theo", () => {
  const moves = data.moves.map((m) => (m.date === "2026-10-20" ? { ...m, amount: 300 } : m));
  assert.equal(monthCashbook({ month: "2026-11", ...data, moves }).opening.tk, 600);
});

test("Grab / Shopee: trừ phí sàn rồi cộng vào tài khoản (chưa cài % → 30%)", () => {
  assert.equal(appPayout(100_000, 200_000), 70_000 + 140_000);
  assert.equal(appPayout(100_000, 0, { grab: 25 }), 75_000);
  const r = monthCashbook({ month: "2026-11", revenue: [{ date: "2026-11-02", tk: 1000, tm: 0, app: appPayout(1000, 0) }], bills: [], moves: [] });
  assert.equal(r.tk.app, 700);
  assert.equal(r.tk.balance, 1700);
  assert.equal(r.tm.balance, 0);
});

test("phiếu nộp / rút: kỳ trước nằm trong số tồn, trong kỳ là dòng riêng – tồn kỳ sau = số dư kỳ trước", () => {
  const moves = [
    { date: "2026-10-15", kind: "DEPOSIT", amount: 300 }, // kỳ trước → vào số tồn
    { date: "2026-11-04", kind: "WITHDRAW", amount: 50 },
    { date: "2026-12-20", kind: "DEPOSIT", amount: 999 }, // sau tháng đang xem → không tính
  ];
  const oct = monthCashbook({ month: "2026-10", revenue: data.revenue, bills: [], moves });
  const nov = monthCashbook({ month: "2026-11", revenue: data.revenue, bills: [], moves });
  assert.deepEqual(nov.opening, { tk: oct.tk.balance, tm: oct.tm.balance });
  assert.deepEqual(nov.opening, { tk: 1300, tm: 200 });
  assert.equal(nov.tk.transferIn, 0);
  assert.equal(nov.tk.transferOut, 50);
  assert.equal(nov.tm.transferIn, 50);
  assert.equal(nov.tk.balance, 1300 + 300 - 50);
  assert.equal(nov.tm.balance, 200 + 200 + 50);
});

test("phiếu chi: chỉ trừ khi tất toán, đúng ô TM / TK, theo ngày tất toán", () => {
  const advances = [
    { date: "2026-10-25", amount: 100, account: "TK" }, // tất toán kỳ trước → vào số tồn
    { date: "2026-11-09", amount: 30, account: "TM" },
    { date: "2026-11-10", amount: 20, account: "TK" },
  ];
  const nov = monthCashbook({ month: "2026-11", revenue: data.revenue, bills: [], moves: [], advances });
  assert.deepEqual(nov.opening, { tk: 900, tm: 500 });
  assert.equal(nov.tk.advance, 20);
  assert.equal(nov.tm.advance, 30);
  assert.equal(nov.tk.balance, 900 + 300 - 20);
  assert.equal(nov.tm.balance, 500 + 200 - 30);
});

test("kỳ sổ quỹ: ngày 11 tháng này → hết ngày 10 tháng sau", () => {
  assert.equal(periodOf("2026-12-10"), "2026-11");
  assert.equal(periodOf("2026-12-11"), "2026-12");
  assert.equal(periodOf("2026-01-05"), "2025-12");
  assert.deepEqual(periodRange("2026-12"), { start: "2026-12-11", end: "2027-01-10" });
});

test("sổ quỹ theo kỳ: tồn đến ngày 10, phát sinh 11 → 10", () => {
  // kỳ 11/10 – 10/11: bill 10/10 thuộc kỳ trước; doanh thu 02/11, bill 03/11, lương 01/11, rút TM 05/11, vốn 06/11 thuộc kỳ này
  const p = rangeCashbook({ range: periodRange("2026-10"), ...data });
  assert.deepEqual(p.opening, { tk: 900, tm: 500 });
  assert.equal(p.tk.balance, 900 - 200 + 300 - 50 - 70 + 40);
  assert.equal(p.tm.balance, 500 + 200 - 100);
});