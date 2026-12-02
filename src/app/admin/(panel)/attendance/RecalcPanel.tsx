"use client";
import { Fragment, useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Alert, Badge, Button } from "@/components/ui";
import { hmVi } from "@/lib/format";
import { RecalcColumns } from "./AttendanceColumns";
import { previewRecalc, saveRecalcDraft, type RecalcActionResult, type RecalcPreview } from "../../actions/hours-recalc";

/* Bảng chấm công → Tính lại giờ công: tích từng người / tất cả, Tính lại / Huỷ / mức riêng = NHÁP (xem trước), bấm Lưu mới ghi DB. */

export type RecalcShift = {
  id: string;
  date: string; // dd/mm
  time: string; // 17:02–21:57
  worked: string; // 4h55
  rounded: number;
  shortMin: number;
  /** đang được cộng (đã ghi) */
  applied: boolean;
  /** nằm trong kế hoạch tính lại hiện tại */
  picked: boolean;
  gapBefore?: number;
  gapAfter?: number;
  /** ca admin đã sửa tay: from = giờ công theo giờ vào–ra, to = giờ công hiện tại, extra = giờ cộng tay */
  manual?: { from: number; to: number; extra: number };
};
export type RecalcRowData = {
  userId: string;
  name: string;
  inactive: boolean;
  actual: number;
  base: number;
  final: number;
  auto: number;
  autoCount: number;
  matches: boolean;
  needed: boolean;
  enough: boolean;
  planAdded: number;
  planPicks: number;
  planAfter: number;
  planGapAfter: number;
  gapBase: number;
  cancelled: boolean;
  /** mức riêng của nhân viên trong tháng (không có = theo cài đặt chung) */
  custom?: { threshold: number; maxShort: number };
  at?: string; // "19/11 22:00 · Tự động"
  shifts: RecalcShift[];
};

const hv = (n: number) => new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 2 }).format(n);

type Status = { tone: "green" | "orange" | "gray" | "red"; text: string; act: boolean; canCancel: boolean; need: boolean };
function statusOf(r: RecalcRowData, globalThreshold: number, locked: boolean): Status {
  const threshold = r.custom?.threshold ?? globalThreshold;
  const applied = r.auto > 0;
  if (locked) return { tone: "gray", text: applied ? "Đã tính · tháng đã trả lương" : "Tháng đã trả lương", act: false, canCancel: false, need: false };
  if (r.cancelled) return { tone: "gray", text: "Đã huỷ – tự động bỏ qua", act: r.needed, canCancel: false, need: false };
  if (applied && r.matches)
    return r.enough
      ? { tone: "green", text: `Đã tính${r.at ? ` · ${r.at}` : ""}`, act: false, canCancel: true, need: false }
      : { tone: "orange", text: `Chỉ có ${r.autoCount} ca đủ điều kiện`, act: false, canCancel: true, need: false };
  if (r.needed || (applied && !r.matches)) return { tone: "orange", text: "Cần tính lại", act: true, canCancel: applied, need: true };
  return { tone: "gray", text: r.gapBase <= 0 ? "Không cần (giờ công đã ≥ thực tế)" : `Không cần (chênh ≤ ${hv(threshold)}h)`, act: false, canCancel: false, need: false };
}

type Custom = { threshold: number; maxShort: number };
/** Thay đổi NHÁP của 1 nhân viên – chỉ ghi DB khi bấm Lưu. custom: {…} đặt mức riêng · null bỏ mức riêng · không có = giữ. */
type Draft = { op: "apply" | "cancel"; custom?: Custom | null; preview?: RecalcPreview };

export default function RecalcPanel({
  rows,
  storeId,
  month,
  locked,
  canEdit,
  threshold,
  maxShort,
  limits,
  modeLabel,
  settingsHref,
}: {
  rows: RecalcRowData[];
  storeId: string;
  month: string;
  locked: boolean;
  canEdit: boolean;
  threshold: number;
  maxShort: number;
  /** khoảng hợp lệ của mức riêng (lib/hours-recalc.ts → recalcLimits) */
  limits: { minThreshold: number; maxThreshold: number; maxShort: number };
  modeLabel: string;
  settingsHref?: string;
}) {
  const router = useRouter();
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [res, setRes] = useState<RecalcActionResult | null>(null);
  // đang đặt mức riêng cho nhân viên nào
  const [editing, setEditing] = useState<string | null>(null);
  // ---- NHÁP: Tính lại / Huỷ / mức riêng chỉ sửa trên máy, bấm Lưu mới ghi DB ----
  const [draft, setDraft] = useState<Record<string, Draft>>({});
  const dirty = Object.keys(draft).length;

  const list = useMemo(() => {
    const withStatus = rows.map((r) => ({ r, st: statusOf(r, threshold, locked) }));
    const rank = (x: (typeof withStatus)[number]) => (x.st.need ? 0 : x.r.auto > 0 ? 1 : x.r.cancelled ? 2 : 3);
    return withStatus.sort((a, b) => rank(a) - rank(b) || b.r.gapBase - a.r.gapBase);
  }, [rows, threshold, locked]);
  const selectable = list.filter((x) => canEdit && (x.st.act || x.st.canCancel || x.r.cancelled)).map((x) => x.r.userId);
  const needIds = list.filter((x) => x.st.need && !draft[x.r.userId]).map((x) => x.r.userId);
  const chosen = [...sel].filter((id) => selectable.includes(id));
  const byId = useMemo(() => new Map(rows.map((r) => [r.userId, r])), [rows]);

  /** kết quả xem trước của 1 dòng theo nháp (null = không có nháp) */
  const planOf = (r: RecalcRowData) => {
    const d = draft[r.userId];
    if (!d) return null;
    if (d.op === "cancel") return { cancel: true as const, added: 0, after: r.base, gapAfter: r.gapBase, picks: 0, enough: true };
    const p = d.preview;
    return { cancel: false as const, added: p?.added ?? r.planAdded, after: p?.after ?? r.planAfter, gapAfter: p?.gapAfter ?? r.planGapAfter, picks: p?.picks ?? r.planPicks, enough: p?.enough ?? r.enough };
  };
  /** giờ cộng thêm so với hiện tại nếu Lưu (cộng dồn các dòng nháp) */
  const draftDelta = Object.keys(draft).reduce((s, id) => {
    const r = byId.get(id);
    const p = r && planOf(r);
    return r && p ? s + (p.after - r.final) : s;
  }, 0);

  const put = (ids: string[], d: Omit<Draft, "preview"> & { preview?: RecalcPreview }) =>
    setDraft((o) => {
      const n = { ...o };
      for (const id of ids) n[id] = { ...(n[id]?.custom !== undefined && d.custom === undefined && d.op === "apply" ? { custom: n[id]!.custom, preview: n[id]!.preview } : {}), ...d };
      return n;
    });
  const drop = (id: string) =>
    setDraft((o) => {
      const n = { ...o };
      delete n[id];
      return n;
    });

  /** mức riêng: tính thử trên server (chỉ đọc) rồi ghi vào nháp */
  const previewCustom = (r: RecalcRowData, custom: Custom | null) =>
    start(async () => {
      setRes(null);
      const p = await previewRecalc({ storeId, month, userId: r.userId, custom });
      if (p.error) return setRes({ error: p.error });
      put([r.userId], { op: "apply", custom, preview: p });
      setEditing(null);
    });

  const save = () =>
    start(async () => {
      setRes(null);
      const items = Object.entries(draft).map(([userId, d]) => ({ userId, op: d.op, ...(d.custom !== undefined ? { custom: d.custom } : {}) }));
      const r = await saveRecalcDraft({ storeId, month, items });
      setRes(r);
      if (r.ok) {
        setDraft({});
        setSel(new Set());
        router.refresh();
      }
    });

  // còn nháp chưa lưu → hỏi lại khi đóng tab / tải lại trang
  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [dirty]);

  const toggle = (id: string) =>
    setSel((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const allOn = selectable.length > 0 && selectable.every((id) => sel.has(id));

  if (!rows.length) return <p className="text-sm text-ink/60">Chưa có lượt chấm công đã check-out trong tháng.</p>;

  return (
    <div className={`space-y-3 ${dirty ? "pb-20" : ""}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="max-w-3xl text-sm text-ink/70">
          Giờ thực tế cao hơn giờ chấm công <b>quá {hv(threshold)}h</b> → app tìm các ca bị làm tròn xuống chỉ <b>thiếu ≤ {maxShort} phút</b> tới mốc kế tiếp, ưu tiên
          ca thiếu ít nhất, mỗi ca <b>+0,5h</b> (VD 4,5 → 5). Dừng khi chênh còn ≤ {hv(threshold)}h, không bao giờ vượt giờ thực tế. Giờ vào / ra gốc giữ nguyên.{" "}
          <b>Bấm Tính lại / Huỷ chỉ là nháp – bấm Lưu mới ghi.</b>
        </p>
        <span className="flex items-center gap-2 text-xs">
          <Badge tone={modeLabel.startsWith("Tắt") ? "gray" : "green"}>Tự động: {modeLabel}</Badge>
          {settingsHref && <Link className="text-accent underline" href={settingsHref}>Cài đặt</Link>}
        </span>
      </div>

      <RecalcColumns>
      <div className="overflow-x-auto">
        <table className="tbs">
          <thead>
            <tr>
              <th className="w-8 text-center">
                <input
                  type="checkbox"
                  aria-label="Chọn tất cả"
                  className="h-4 w-4 accent-secondary"
                  disabled={!selectable.length || pending}
                  checked={allOn}
                  onChange={(e) => setSel(e.target.checked ? new Set(selectable) : new Set())}
                />
              </th>
              <th>Nhân viên</th>
              <th className="text-right">Giờ thực tế</th>
              <th className="text-right">Giờ chấm công</th>
              <th className="text-right">Chênh</th>
              <th className="text-right">Dự kiến cộng</th>
              <th className="text-right">Sau tính lại</th>
              <th>Trạng thái</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {list.map(({ r, st }) => {
              const can = selectable.includes(r.userId);
              const d = draft[r.userId];
              const dp = planOf(r);
              const showPlan = r.needed || r.auto > 0;
              // mức riêng đang áp dụng (kể cả nháp)
              const custom = d?.custom !== undefined ? d.custom : r.custom;
              const pickIds = d?.op === "apply" && d.preview?.pickIds ? new Set(d.preview.pickIds) : null;
              return (
                <Fragment key={r.userId}>
                  <tr className={dp ? "bg-ok-soft" : st.need ? "row-late" : ""}>
                    <td className="text-center">
                      <input
                        type="checkbox"
                        aria-label={`Chọn ${r.name}`}
                        className="h-4 w-4 accent-secondary"
                        disabled={!can || pending}
                        checked={can && sel.has(r.userId)}
                        onChange={() => toggle(r.userId)}
                      />
                    </td>
                    <td className="font-semibold">
                      {canEdit && !locked ? (
                        <button
                          type="button"
                          className="text-left font-semibold text-accent underline decoration-dotted underline-offset-2"
                          onClick={() => setEditing(editing === r.userId ? null : r.userId)}
                          aria-expanded={editing === r.userId}
                          title="Tính lại cho riêng nhân viên này theo ngưỡng chênh / phút thiếu khác"
                        >
                          {r.name}
                        </button>
                      ) : (
                        r.name
                      )}
                      {r.inactive && <span className="text-xs font-normal text-ink/50"> (nghỉ)</span>}
                      {custom && (
                        <span className="mt-0.5 block w-fit rounded-md bg-info-bg px-1.5 text-[10px] font-semibold text-info-fg" title="Mức riêng cho nhân viên này trong tháng">
                          Riêng: chênh &gt; {hv(custom.threshold)}h · thiếu ≤ {custom.maxShort}′{d?.custom !== undefined ? " (chưa lưu)" : ""}
                        </span>
                      )}
                      {d?.custom === null && r.custom && <span className="mt-0.5 block w-fit text-[10px] text-ink/60 line-through">Riêng (sẽ bỏ)</span>}
                    </td>
                    <td className="text-right">{hmVi(r.actual)}</td>
                    <td className="text-right">{hv(r.base)}</td>
                    <td className={`text-right ${r.gapBase > (custom?.threshold ?? threshold) + 1e-6 ? "font-semibold text-warn" : ""}`}>{hmVi(r.gapBase, true)}</td>
                    <td className="text-right">
                      {dp ? (dp.picks ? <b className="text-good">+{hv(dp.added)}h · {dp.picks} ca</b> : "—") : showPlan && r.planPicks ? `+${hv(r.planAdded)}h · ${r.planPicks} ca` : "—"}
                    </td>
                    <td className="text-right whitespace-nowrap">
                      {dp ? (
                        <>
                          <b className="text-[#c62828]">{hv(dp.after)}</b>{" "}
                          <span className={dp.enough ? "text-ink/60" : "text-warn"}>(chênh {hmVi(dp.gapAfter, true)})</span>
                        </>
                      ) : showPlan && r.planPicks ? (
                        <>
                          <b className="text-[#c62828]">{hv(r.planAfter)}</b>{" "}
                          <span className={r.enough ? "text-ink/60" : "text-warn"}>(chênh {hmVi(r.planGapAfter, true)})</span>
                        </>
                      ) : (
                        hv(r.final)
                      )}
                    </td>
                    <td>
                      {d ? (
                        <span className="inline-flex items-center rounded-md border border-dashed border-secondary bg-card px-1.5 py-0.5 text-xs font-semibold text-good">
                          Chưa lưu · {d.op === "cancel" ? "sẽ huỷ" : "sẽ tính lại"}
                        </span>
                      ) : (
                        <Badge tone={st.tone}>{st.text}</Badge>
                      )}
                    </td>
                    <td className="space-x-2 text-xs whitespace-nowrap">
                      {r.shifts.length > 0 && (
                        <button type="button" className="text-accent underline" onClick={() => setOpen(open === r.userId ? null : r.userId)} aria-expanded={open === r.userId}>
                          {open === r.userId ? "Ẩn" : "Xem ca"}
                        </button>
                      )}
                      {d ? (
                        <button type="button" className="text-ink/70 underline" disabled={pending} onClick={() => drop(r.userId)}>
                          Bỏ
                        </button>
                      ) : (
                        <>
                          {canEdit && !locked && st.act && (
                            <button type="button" className="font-semibold text-good underline" disabled={pending} onClick={() => put([r.userId], { op: "apply" })}>
                              Tính lại
                            </button>
                          )}
                          {canEdit && !locked && st.canCancel && (
                            <button type="button" className="text-danger underline" disabled={pending} onClick={() => put([r.userId], { op: "cancel" })}>
                              Huỷ
                            </button>
                          )}
                        </>
                      )}
                    </td>
                  </tr>
                  {editing === r.userId && (
                    <tr>
                      <td></td>
                      <td colSpan={8} className="bg-info-soft">
                        <CustomForm
                          key={`${r.userId}${custom?.threshold}${custom?.maxShort}`}
                          r={{ ...r, custom: custom ?? undefined }}
                          threshold={threshold}
                          maxShort={maxShort}
                          limits={limits}
                          busy={pending}
                          onApply={(c) => previewCustom(r, c)}
                          onReset={() => previewCustom(r, null)}
                          onClose={() => setEditing(null)}
                        />
                      </td>
                    </tr>
                  )}
                  {open === r.userId && (
                    <tr>
                      <td></td>
                      <td colSpan={8} className="bg-cream">
                        <ShiftDetail
                          r={pickIds ? { ...r, shifts: r.shifts.map((s) => ({ ...s, picked: pickIds.has(s.id), gapBefore: undefined, gapAfter: undefined })) } : r}
                          maxShort={custom?.maxShort ?? maxShort}
                        />
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      </RecalcColumns>

      {res?.error && <Alert tone="red">{res.error}</Alert>}
      {res?.ok && !res.error && (
        <Alert tone="green">
          Đã lưu {res.done} nhân viên.
          {res.locked ? ` Bỏ qua ${res.locked} người tháng đã trả lương.` : ""}
          {res.short?.length ? ` Không đủ ca thiếu ít phút: ${res.short.join(", ")} – xem tay.` : ""}
        </Alert>
      )}

      {canEdit && !locked && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-ink/70">
            Đã chọn <b>{chosen.length}</b> nhân viên
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              disabled={!chosen.length || pending}
              onClick={() => {
                put(chosen.filter((id) => list.find((x) => x.r.userId === id)?.st.canCancel), { op: "cancel" });
                setSel(new Set());
              }}
            >
              Huỷ tính lại đã chọn
            </Button>
            <Button
              variant="secondary"
              disabled={!chosen.length || pending}
              onClick={() => {
                put(chosen, { op: "apply" });
                setSel(new Set());
              }}
            >
              Tính lại {chosen.length || ""} đã chọn
            </Button>
            <Button disabled={!needIds.length || pending} onClick={() => put(needIds, { op: "apply" })}>
              Tính lại tất cả ({needIds.length})
            </Button>
          </div>
        </div>
      )}

      {dirty > 0 && (
        <div className="fixed inset-x-3 bottom-4 z-40 mx-auto flex max-w-xl items-center gap-2 rounded-2xl bg-ink px-3 py-2 text-sm text-white shadow-lg">
          <span className="flex-1">
            <b>{dirty}</b> thay đổi chưa lưu
            {Math.abs(draftDelta) > 0.001 && (
              <span className="block text-xs text-white/80">
                Giờ công {draftDelta > 0 ? "+" : "−"}
                {hv(Math.abs(draftDelta))}h nếu lưu
              </span>
            )}
          </span>
          <button type="button" disabled={pending} onClick={() => setDraft({})} className="min-h-10 rounded-lg px-2 text-white/80 underline disabled:opacity-50">
            Huỷ
          </button>
          <button type="button" disabled={pending} onClick={save} className="inline-flex min-h-10 items-center gap-1 rounded-xl bg-primary px-4 font-bold text-on-primary disabled:opacity-50">
            {pending ? "Đang lưu…" : "Lưu"}
          </button>
        </div>
      )}
    </div>
  );
}

/** Mức riêng cho 1 nhân viên trong tháng: ngưỡng chênh (giờ) + phút thiếu tối đa → Tính lại ngay với số này. */
function CustomForm({
  r,
  threshold,
  maxShort,
  limits,
  busy,
  onApply,
  onReset,
  onClose,
}: {
  r: RecalcRowData;
  threshold: number;
  maxShort: number;
  limits: { minThreshold: number; maxThreshold: number; maxShort: number };
  busy: boolean;
  onApply: (c: { threshold: number; maxShort: number }) => void;
  onReset: () => void;
  onClose: () => void;
}) {
  const [t, setT] = useState(String(r.custom?.threshold ?? threshold));
  const [m, setM] = useState(String(r.custom?.maxShort ?? maxShort));
  const tv = Number(t.replace(",", "."));
  const mv = Number(m);
  const okT = tv >= limits.minThreshold && tv <= limits.maxThreshold;
  const okM = Number.isInteger(mv) && mv >= 1 && mv <= limits.maxShort;
  const inp = "w-24 rounded-lg border border-line-strong bg-card px-2 py-1.5 text-right text-sm";
  return (
    <div className="space-y-2 py-1 text-sm">
      <p className="text-xs text-ink/70">
        Mức riêng cho <b>{r.name}</b> tháng này – dùng cho cả các lần tự động tính sau. Cài đặt chung: chênh &gt; {hv(threshold)}h · thiếu ≤ {maxShort} phút.
      </p>
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-xs text-ink/70">
          Chênh lớn hơn (giờ)
          <input
            type="number"
            inputMode="decimal"
            step="0.25"
            min={limits.minThreshold}
            max={limits.maxThreshold}
            value={t}
            onChange={(e) => setT(e.target.value)}
            className={`mt-0.5 block ${inp} ${okT ? "" : "border-danger"}`}
          />
        </label>
        <label className="text-xs text-ink/70">
          Ca thiếu tối đa (phút)
          <input
            type="number"
            inputMode="numeric"
            step="1"
            min={1}
            max={limits.maxShort}
            value={m}
            onChange={(e) => setM(e.target.value)}
            className={`mt-0.5 block ${inp} ${okM ? "" : "border-danger"}`}
          />
        </label>
        <Button variant="secondary" disabled={busy || !okT || !okM} loading={busy} onClick={() => onApply({ threshold: tv, maxShort: mv })}>
          Tính lại với số này
        </Button>
        {r.custom && (
          <button type="button" disabled={busy} className="min-h-10 text-xs text-accent underline" onClick={onReset}>
            Về mặc định & tính lại
          </button>
        )}
        <button type="button" className="min-h-10 text-xs text-ink/60 underline" onClick={onClose}>
          Đóng
        </button>
      </div>
      {(!okT || !okM) && (
        <p className="text-xs text-danger">
          Chênh từ {hv(limits.minThreshold)} tới {limits.maxThreshold}h · phút thiếu từ 1 tới {limits.maxShort}.
        </p>
      )}
    </div>
  );
}

function ShiftDetail({ r, maxShort }: { r: RecalcRowData; maxShort: number }) {
  const gap = r.shifts.filter((s) => !s.manual);
  const fixed = r.shifts.filter((s) => s.manual);
  return (
    <div className="space-y-3 py-1">
      {gap.length > 0 && (
        <section className="space-y-1.5">
          <p className="text-xs text-ink/70">
            <b>Ca chênh lệch</b> – bị làm tròn xuống, thiếu ≤ {maxShort} phút, xếp theo phút thiếu (ít nhất trước). <b className="text-[#c62828]">Đỏ</b> = được cộng +0,5h.
          </p>
          <div className="overflow-x-auto">
            <table className="tbs text-xs">
              <thead>
                <tr>
                  <th>Ngày</th>
                  <th>Vào – Ra</th>
                  <th className="text-right">Thực tế</th>
                  <th className="text-right">Chấm công</th>
                  <th className="text-right">Thiếu tới mốc</th>
                  <th className="text-right">Sau tính lại</th>
                  <th>Chênh luỹ kế</th>
                </tr>
              </thead>
              <tbody>
                {gap.map((s) => (
                  <tr key={s.id} className={s.picked ? "bg-ok-soft" : "text-ink/60"}>
                    <td className="font-semibold">{s.date}</td>
                    <td>{s.time}</td>
                    <td className="text-right">{s.worked}</td>
                    <td className="text-right">{hv(s.rounded)}</td>
                    <td className="text-right">{s.shortMin} phút</td>
                    <td className="text-right">
                      {s.picked ? (
                        <>
                          <s className="text-ink/50">{hv(s.rounded)}</s> → <b className="text-[#c62828]">{hv(s.rounded + 0.5)}</b>
                        </>
                      ) : (
                        `giữ ${hv(s.rounded)}`
                      )}
                    </td>
                    <td>
                      {s.picked && s.applied && <b className="mr-1 text-good">✓ Đã cộng</b>}
                      {s.picked && s.gapBefore != null && s.gapAfter != null ? `${hmVi(s.gapBefore)} → ${hmVi(s.gapAfter)}` : s.applied ? "Đang cộng – sẽ bỏ" : "Không cần"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      {fixed.length > 0 && (
        <section className="space-y-1.5">
          <p className="text-xs text-ink/70">
            <b>Ca đã được sửa</b> ({fixed.length}) – admin đã cộng giờ tay / sửa giờ công, app không tự cộng thêm các ca này.
          </p>
          <div className="overflow-x-auto">
            <table className="tbs text-xs">
              <thead>
                <tr>
                  <th>Ngày</th>
                  <th>Vào – Ra</th>
                  <th className="text-right">Thực tế</th>
                  <th className="text-right">Theo giờ vào–ra</th>
                  <th className="text-right">Giờ công hiện tại</th>
                  <th>Đã sửa</th>
                </tr>
              </thead>
              <tbody>
                {fixed.map((s) => {
                  const m = s.manual!;
                  const d = Math.round((m.to - m.from) * 100) / 100;
                  return (
                    <tr key={s.id} className="bg-info-soft">
                      <td className="font-semibold">{s.date}</td>
                      <td>{s.time}</td>
                      <td className="text-right">{s.worked}</td>
                      <td className="text-right">{hv(m.from)}</td>
                      <td className="text-right">
                        <b>{hv(m.to)}</b>
                        {d !== 0 && <span className={`ml-1 ${d > 0 ? "text-good" : "text-danger"}`}>({d > 0 ? "+" : "−"}{hv(Math.abs(d))})</span>}
                      </td>
                      <td>{m.extra > 0 ? `Admin cộng tay +${hv(m.extra)}h` : "Admin sửa giờ công"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
