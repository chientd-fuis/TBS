import { test } from "node:test";
import assert from "node:assert/strict";
import { eveningReminderText } from "../src/lib/closing-reminder";

test("tin quên chốt ca Tối: ngày, cơ sở, ca đã chốt, người làm ca tối", () => {
  const t = eveningReminderText({ storeId: "x", storeName: "Văn Phú", date: "2026-12-03", done: ["Sáng", "Chiều"], staff: ["Lan", "Minh"] });
  assert.match(t, /CHƯA CHỐT CA TỐI/);
  assert.match(t, /Ngày: 03\/12/);
  assert.match(t, /Cơ sở: Văn Phú/);
  assert.match(t, /quá 23:15/);
  assert.match(t, /Đã chốt: Sáng, Chiều\./);
  assert.match(t, /Làm ca tối: Lan, Minh/);
});

test("tin quên chốt ca Tối: chưa chốt ca nào, không rõ người làm → bỏ 2 dòng đó", () => {
  const t = eveningReminderText({ storeId: "x", storeName: "Đô Nghĩa", date: "2026-12-03", done: [], staff: [] });
  assert.doesNotMatch(t, /Đã chốt/);
  assert.doesNotMatch(t, /Làm ca tối/);
});
