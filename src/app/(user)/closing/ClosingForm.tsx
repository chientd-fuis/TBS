"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Camera, CheckCircle2, Loader2, RotateCcw, Send, Sparkles, TriangleAlert, X } from "lucide-react";
import PhotoCamera from "@/components/user/PhotoCamera";
import { Alert, Button, Card, Field, Textarea } from "@/components/ui";
import ExprMoneyInput from "@/components/ExprMoneyInput";
import { DeviceNotice } from "@/components/user/DeviceNotice";
import { useDevice } from "@/components/user/useDevice";
import { CASH_FLOAT, CASH_FLOAT_WARN, CLOSING_SHIFTS, closingSum, evalMoneyExpr, REVENUE_KEYS, REVENUE_LABEL, revenueDiff, diffTone, type ClosingShiftKey, type Revenue, type RevenueKey } from "@/lib/revenue";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { viDate } from "@/lib/time";

type Raw = Record<RevenueKey, string>;
const EMPTY: Raw = { dt: "", tm: "", tk: "", cp: "", grab: "", shopee: "" };
/** YYYY-MM-DD → dd/mm (tờ chốt ca không ghi năm) */
const dm = (d: string) => `${d.slice(8)}/${d.slice(5, 7)}`;
const HINT: Partial<Record<RevenueKey, string>> = { cp: "VD: 30k sữa chua + 20k ship" };

export default function ClosingForm({
  scheduledShift,
  defaultShift,
  dates,
  checkIn,
  employee,
  storeName,
  existing,
  ocrEnabled,
}: {
  scheduledShift: string | null; // ca được xếp lịch (để tham khảo)
  defaultShift: ClosingShiftKey;
  dates: Record<ClosingShiftKey, string>; // ngày doanh thu theo từng ca chốt
  checkIn?: string | null;
  employee?: string;
  storeName?: string;
  /** ca đã chốt rồi → nạp lại số để sửa (1 ca chỉ 1 bản ghi) */
  existing: Partial<Record<ClosingShiftKey, { input: Record<string, string>; note: string; at: string; by: string; total?: string; ket?: boolean }>>;
  /** đã cấu hình Gemini đọc ảnh */
  ocrEnabled: boolean;
}) {
  const router = useRouter();
  const device = useDevice();
  const load = (k: ClosingShiftKey): Raw => ({ ...EMPTY, ...(existing[k]?.input ?? {}) });
  const [shiftKey, setShiftKey] = useState<ClosingShiftKey>(defaultShift);
  const [note, setNote] = useState(existing[defaultShift]?.note ?? "");
  const [raw, setRaw] = useState<Raw>(() => load(defaultShift));
  // số TỔNG nhân viên tự cộng ghi trên tờ chốt ca → app kiểm tra cộng đúng chưa
  const [total, setTotal] = useState(existing[defaultShift]?.total ?? "");
  const [scaled, setScaled] = useState(false);
  // Tiền mặt đếm được đã GỒM tiền két (2tr để lại ca sau) → app tự trừ khi chốt. Mặc định không tích.
  const [ket, setKet] = useState(!!existing[defaultShift]?.ket);
  // đã được cảnh báo dư ≈ tiền két, NV bấm "Không, số đúng"
  const [ketNo, setKetNo] = useState(false);
  const [askKet, setAskKet] = useState(false);
  const done = existing[shiftKey];
  const pickShift = (k: ClosingShiftKey) => {
    setShiftKey(k);
    setRaw(load(k));
    setNote(existing[k]?.note ?? "");
    setTotal(existing[k]?.total ?? "");
    setKet(!!existing[k]?.ket);
    setKetNo(false);
  };
  const [busy, setBusy] = useState(false);
  const [shooting, setShooting] = useState(false); // đang mở camera chụp ảnh chốt ca
  const [result, setResult] = useState<{ tone: "green" | "orange" | "red"; text: string } | null>(null);
  const [photo, setPhoto] = useState<string | null>(null); // ảnh chốt ca (chỉ gửi Telegram, không lưu)
  // kết quả đọc ảnh: found = các ô AI đọc được; date = ngày trên ảnh
  const [ocr, setOcr] = useState<
    | { state: "reading" }
    | { state: "done"; found: RevenueKey[]; date?: string; values: Partial<Revenue> }
    | { state: "error"; text: string }
    | null
  >(null);

  const evals = Object.fromEntries(REVENUE_KEYS.map((k) => [k, evalMoneyExpr(raw[k])])) as Record<RevenueKey, ReturnType<typeof evalMoneyExpr>>;
  const counted0 = Object.fromEntries(REVENUE_KEYS.map((k) => [k, evals[k].value])) as Revenue;
  /** số liệu chốt ca: tích "gồm tiền két" → Tiền mặt = số đếm − tiền két */
  const revFor = (withKet: boolean): Revenue => ({ ...counted0, tm: withKet ? counted0.tm - CASH_FLOAT : counted0.tm });
  const revenue = revFor(ket);
  const ketTooSmall = ket && !!raw.tm.trim() && counted0.tm < CASH_FLOAT;
  const diff = revenueDiff(revenue);
  const hasDt = !!raw.dt.trim();
  // DT máy do admin cấp – NV có thì ghi (DTm), không có → admin bổ sung sau. Bắt buộc: TM, TK
  const REQUIRED: RevenueKey[] = ["tm", "tk"];
  const counted = closingSum(revenue);
  const totalEval = evalMoneyExpr(total);
  const hasTotal = !!total.trim() && totalEval.ok;
  // tờ chốt ca ghi theo số đếm (gồm cả tiền két) → khớp 1 trong 2 cách cộng đều là đúng
  const totalDiff = hasTotal ? (ket && totalEval.value === counted + CASH_FLOAT ? 0 : totalEval.value - counted) : 0;
  const missing = REQUIRED.filter((k) => !raw[k].trim());
  const invalid = REVENUE_KEYS.some((k) => raw[k].trim() && !evals[k].ok) || (!!total.trim() && !totalEval.ok);
  const ready = !missing.length && !invalid && !ketTooSmall;
  // Âm/Dương DƯƠNG từ 1,9tr (tiền thật dư so với DT máy) mà chưa tích két → có thể đã đếm cả tiền két
  const ketWarn = !ket && hasDt && diff >= CASH_FLOAT_WARN;

  // chụp xong 1 ảnh → gửi luôn (ảnh chỉ gửi vào nhóm Telegram, không lưu)
  const submit = async (opts: { ket?: boolean; declined?: boolean } = {}) => {
    const withKet = opts.ket ?? ket;
    // dư ≈ tiền két mà chưa tích, chưa trả lời cảnh báo → hỏi lại 1 lần trước khi gửi
    if (!withKet && ketWarn && !ketNo && !opts.declined) return setAskKet(true);
    setAskKet(false);
    const rev = revFor(withKet);
    const declined = !withKet && ketWarn && (ketNo || !!opts.declined);
    setBusy(true);
    setResult(null);
    let pos: GeolocationPosition | null = null;
    try {
      pos = await new Promise((res, rej) => navigator.geolocation.getCurrentPosition(res, rej, { enableHighAccuracy: true, timeout: 8000 }));
    } catch {}
    const r = await fetch("/api/closing", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ photos: photo ? [photo] : [], ocr: ocr?.state === "done" ? { status: "OK", values: ocr.values } : ocr?.state === "error" ? { status: "FAILED", error: ocr.text.slice(0, 300) } : undefined, closingShift: shiftKey, note, revenue: { ...rev, dt: hasDt ? rev.dt : null }, cashFloat: withKet ? CASH_FLOAT : 0, ketDeclined: declined, staffTotal: hasTotal ? totalEval.value : null, revenueInput: raw, lat: pos?.coords.latitude, lng: pos?.coords.longitude }),
    });
    const j = await r.json().catch(() => ({ error: "Lỗi mạng" }));
    setBusy(false);
    if (!r.ok) return setResult({ tone: "red", text: j.error || "Chốt ca thất bại" });
    setResult({ tone: j.telegram === "SENT" && j.sheet !== "FAILED" ? "green" : "orange", text: [j.message, j.sheetMessage].filter(Boolean).join(" ") });
    // giữ nguyên số vừa gửi (ca này giờ đã chốt – lần sau là sửa)
    if (r.ok) {
      setPhoto(null);
      setOcr(null);
    }
    router.refresh();
  };

  // chụp xong → giữ ảnh, gửi Gemini đọc số → điền vào form (nhân viên kiểm tra, sửa rồi mới gửi)
  const onShot = async (p: string) => {
    setShooting(false);
    setPhoto(p);
    setResult(null);
    if (!ocrEnabled) return setOcr(null);
    setOcr({ state: "reading" });
    const r = await fetch("/api/closing/ocr", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ photos: [p] }) }).catch(() => null);
    const j = r ? await r.json().catch(() => ({})) : {};
    if (!r || !r.ok) return setOcr({ state: "error", text: j.error || "Không đọc được ảnh – hãy nhập tay" });
    const vals = (j.values ?? {}) as Partial<Revenue>;
    const found = REVENUE_KEYS.filter((k) => typeof vals[k] === "number");
    setRaw((o) => {
      const n = { ...o };
      for (const k of found) n[k] = k === "cp" && j.cpDetail ? String(j.cpDetail) : String(vals[k]);
      return n;
    });
    if (j.note) setNote((o) => o || String(j.note));
    if (typeof j.staffTotal === "number") setTotal(String(j.staffTotal));
    setScaled(!!j.scaled);
    setOcr({ state: "done", found, date: j.date || undefined, values: vals });
  };

  // cảnh báo thiếu thông tin cơ bản sau khi đọc ảnh: Tiền mặt, Tài khoản, Ngày
  const warnings: { text: string; fixed?: boolean }[] = [];
  if (ocr?.state === "done") {
    for (const k of ["tm", "tk"] as const)
      if (!ocr.found.includes(k)) warnings.push({ text: `Ảnh không có / không đọc được ${REVENUE_LABEL[k]}`, fixed: !!raw[k].trim() });
    // tờ chốt ca chỉ cần ghi ngày/tháng (VD 8/11) – so sánh ngày + tháng, không cần năm
    if (!ocr.date) warnings.push({ text: "Tờ chốt ca không ghi ngày (ngày/tháng, VD 8/11) – kiểm tra đúng tờ của ca này" });
    else if (dates[shiftKey] && ocr.date.slice(5) !== dates[shiftKey].slice(5))
      warnings.push({ text: `Ngày trên tờ là ${dm(ocr.date)}, khác ngày chốt ${dm(dates[shiftKey])} – kiểm tra lại ảnh hoặc ca chốt` });
  }
  const openWarn = warnings.filter((w) => !w.fixed).length;

  return (
    <div className="space-y-3">
      <DeviceNotice info={device} />
      {result && (
        <Alert tone={result.tone}>
          {result.tone === "green" ? <CheckCircle2 size={16} className="mr-1 inline" /> : <TriangleAlert size={16} className="mr-1 inline" />}
          {result.text}
        </Alert>
      )}
      <Card>
        <dl className="mb-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-sm">
          <dt className="text-ink/60">Cơ sở</dt><dd className="font-semibold">{storeName}</dd>
          <dt className="text-ink/60">Người chốt</dt><dd className="font-semibold">{employee}</dd>
          <dt className="text-ink/60">Vào ca</dt><dd>{checkIn || "Chưa check-in"}{scheduledShift ? ` · lịch: ${scheduledShift}` : ""}</dd>
          <dt className="text-ink/60">Ngày</dt><dd className="font-semibold">{dates[shiftKey] ? viDate(dates[shiftKey]) : "—"}</dd>
        </dl>
        <p className="mt-2 mb-1 text-xs font-semibold text-accent">Ca chốt</p>
        <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Ca chốt">
          {CLOSING_SHIFTS.map((c) => (
            <button
              key={c.key}
              type="button"
              role="radio"
              aria-checked={shiftKey === c.key}
              onClick={() => pickShift(c.key)}
              className={`rounded-xl px-2 py-2.5 text-center text-sm ring-1 transition ${
                shiftKey === c.key ? "bg-secondary font-bold text-white ring-secondary-dark" : "bg-mute-bg text-mute-fg ring-mute-line hover:bg-mute-line"
              }`}
            >
              Ca {c.name}
              {existing[c.key] && <span className="block text-[10px] font-normal opacity-80">đã chốt</span>}
            </button>
          ))}
        </div>
      </Card>

      <Card title="Ảnh chốt ca">
        {!photo ? (
          <>
            <p className="mb-2 text-xs text-ink/70">
              {ocrEnabled
                ? "Chụp phiếu / màn hình doanh thu cuối ca – AI sẽ đọc và điền sẵn số liệu bên dưới để bạn kiểm tra."
                : "Chụp phiếu / màn hình doanh thu cuối ca để gửi kèm vào nhóm (chưa bật AI đọc ảnh – nhập số bằng tay)."}
            </p>
            <Button className="btn-shine w-full py-3 text-base" variant="secondary" disabled={busy || device.state !== "APPROVED"} onClick={() => setShooting(true)}>
              <Camera size={18} /> Chụp ảnh chốt ca
            </Button>
          </>
        ) : (
          <div className="flex gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={photo} alt="Ảnh chốt ca" className="h-24 w-20 shrink-0 rounded-lg object-cover ring-1 ring-ink/10" />
            <div className="min-w-0 flex-1 space-y-1.5 text-sm">
              {ocr?.state === "reading" && (
                <p className="flex items-center gap-1.5 text-accent"><Loader2 size={16} className="animate-spin" /> Đang đọc ảnh bằng AI…</p>
              )}
              {ocr?.state === "error" && <p className="text-danger">{ocr.text}</p>}
              {ocr?.state === "done" && (
                <p className="flex items-center gap-1.5 text-good">
                  <Sparkles size={16} /> Đã điền {ocr.found.length} ô từ ảnh{ocr.date ? ` · ngày ${dm(ocr.date)}` : ""}. Kiểm tra lại trước khi gửi.
                </p>
              )}
              {!ocr && <p className="text-ink/70">Ảnh sẽ gửi kèm vào nhóm Telegram.</p>}
              <button type="button" disabled={busy || ocr?.state === "reading"} onClick={() => setShooting(true)} className="flex items-center gap-1 text-xs text-accent underline disabled:opacity-50">
                <RotateCcw size={13} /> Chụp lại
              </button>
            </div>
          </div>
        )}
        {warnings.length > 0 && (
          <ul className={`mt-3 space-y-1 rounded-xl px-3 py-2 text-xs ${openWarn ? "bg-bad-bg text-danger" : "bg-ok-bg text-good"}`}>
            {warnings.map((w) => (
              <li key={w.text} className={`flex gap-1.5 ${w.fixed ? "text-good" : ""}`}>
                {w.fixed ? <CheckCircle2 size={14} className="mt-px shrink-0" /> : <TriangleAlert size={14} className="mt-px shrink-0" />}
                <span>{w.text}{w.fixed ? " – đã nhập tay" : ""}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title="Số liệu ca">
        {done && (
          <p className="mb-3 rounded-lg bg-warn-soft px-3 py-2 text-xs text-warn">
            Ca này đã chốt lúc <b>{done.at}</b>{done.by ? ` (${done.by})` : ""}. Lần này sẽ <b>sửa lại</b> bản chốt đó và gửi bản cập nhật vào nhóm.
          </p>
        )}
        {ocr?.state === "done" && scaled && (
          <p className="mb-2 rounded-lg bg-info-soft px-3 py-1.5 text-[11px] text-info-fg">Tờ ghi theo đơn vị nghìn (VD 2487 = 2.487.000đ) → đã tự nhân 1000, kiểm tra lại.</p>
        )}
        <p className="mb-3 text-xs text-ink/70">Gõ được phép cộng, VD <b>10000 + 20000 + 20k</b>. Rời ô sẽ tự hiện tổng. Ô có * bắt buộc (không có thì nhập 0), ô khác bỏ trống = 0.</p>
        <div className="grid grid-cols-2 gap-x-3 gap-y-2">
          {REVENUE_KEYS.map((k) => (
            <div key={k} className={k === "dt" || k === "cp" ? "col-span-2" : ""}>
              <Field label={`${REVENUE_LABEL[k]}${REQUIRED.includes(k) ? " *" : ""}`}>
                <ExprMoneyInput
                  value={raw[k]}
                  onChange={(v) => setRaw((o) => ({ ...o, [k]: v }))}
                  placeholder={k === "dt" ? "Nếu có DTm – không có để trống" : HINT[k]}
                  aria-label={REVENUE_LABEL[k]}
                />
              </Field>
              {k === "tm" && (
                <div className="mt-1.5 space-y-1.5">
                  {ketWarn && !ketNo && (
                    <div role="alert" className="space-y-2 rounded-xl bg-bad-bg px-3 py-2 text-sm text-danger ring-1 ring-bad-line">
                      <p className="flex gap-1.5">
                        <TriangleAlert size={16} className="mt-0.5 shrink-0" />
                        <span>
                          <b>Dư +{diff.toLocaleString("vi-VN")} đ so với DT máy – gần bằng tiền két.</b> Bạn có đếm cả {CASH_FLOAT.toLocaleString("vi-VN")} tiền két vào Tiền mặt không?
                        </span>
                      </p>
                      <div className="flex gap-2">
                        <Button type="button" variant="secondary" className="flex-1 text-sm" onClick={() => setKet(true)}>
                          Đúng, đã gồm két – trừ 2tr
                        </Button>
                        <Button type="button" variant="outline" className="text-sm" onClick={() => setKetNo(true)}>
                          Không, số đúng
                        </Button>
                      </div>
                    </div>
                  )}
                  <label className={`flex cursor-pointer items-start gap-2.5 rounded-xl px-3 py-2 text-sm ring-1 ${ket ? "bg-ok-soft ring-secondary" : "bg-cream ring-line"}`}>
                    <input
                      type="checkbox"
                      className="mt-0.5 h-5 w-5 shrink-0 accent-secondary"
                      checked={ket}
                      onChange={(e) => {
                        setKet(e.target.checked);
                        setKetNo(false);
                      }}
                    />
                    <span>
                      <b className={ket ? "text-good" : ""}>Đã gồm tiền két {CASH_FLOAT.toLocaleString("vi-VN")}</b>
                      <span className="block text-xs text-ink/60">
                        {ket ? "App tự trừ – tiền két để lại cho ca sau." : "Tích nếu số đếm có cả tiền lẻ để lại két – app tự trừ 2 triệu."}
                      </span>
                    </span>
                  </label>
                  {ket && raw.tm.trim() && (
                    <p className={`flex items-baseline justify-between rounded-lg px-3 py-1.5 text-sm ${ketTooSmall ? "bg-bad-bg text-danger" : "bg-cream"}`}>
                      {ketTooSmall ? (
                        <span>Tiền mặt nhỏ hơn tiền két {CASH_FLOAT.toLocaleString("vi-VN")} – kiểm tra lại hoặc bỏ tích.</span>
                      ) : (
                        <>
                          <span className="text-ink/60">
                            {counted0.tm.toLocaleString("vi-VN")} − {CASH_FLOAT.toLocaleString("vi-VN")} két
                          </span>
                          <span>
                            Tính chốt ca: <b>{revenue.tm.toLocaleString("vi-VN")} đ</b>
                          </span>
                        </>
                      )}
                    </p>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>

        {/* kiểm tra tổng NV tự cộng trên tờ chốt ca */}
        <div className="mt-3 rounded-xl bg-cream px-3 py-2">
          <Field label="Tổng NV ghi trên tờ (số cuối)">
            <ExprMoneyInput value={total} onChange={setTotal} placeholder="Số tổng cuối tờ chốt ca" aria-label="Tổng nhân viên ghi" />
          </Field>
          <div className="mt-1.5 flex items-center justify-between text-sm">
            <span className="text-ink/70">App cộng lại (TM{ket ? " đã trừ két" : ""} + TK + Thu chi + Grab + Shopee)</span>
            <span className="font-semibold tabular-nums">{counted.toLocaleString("vi-VN")} đ</span>
          </div>
          {hasTotal && (
            <p className={`mt-1 flex items-center gap-1.5 text-sm font-semibold ${totalDiff === 0 ? "text-good" : "text-danger"}`}>
              {totalDiff === 0 ? <CheckCircle2 size={16} /> : <TriangleAlert size={16} />}
              {totalDiff === 0
                ? "Tổng ghi trên tờ cộng ĐÚNG"
                : `Cộng SAI: tờ ghi ${totalEval.value.toLocaleString("vi-VN")}, đúng là ${counted.toLocaleString("vi-VN")} (lệch ${totalDiff > 0 ? "+" : ""}${totalDiff.toLocaleString("vi-VN")})`}
            </p>
          )}
        </div>

        <div className={`mt-3 flex items-center justify-between rounded-xl px-3 py-2 ${!hasDt ? "bg-cream" : diff === 0 ? "bg-ok-bg" : diff < 0 ? "bg-bad-bg" : "bg-late-bg"}`}>
          <span className="text-sm font-semibold">Âm / Dương</span>
          <span className={`text-lg font-bold tabular-nums ${!hasDt ? "text-ink/40" : diffTone(diff)}`}>
            {hasDt ? `${diff > 0 ? "+" : ""}${diff.toLocaleString("vi-VN")} đ${diff < 0 ? " · thiếu tiền" : diff > 0 ? " · thừa – chưa ra đơn?" : ""}` : "—"}
          </span>
        </div>
        <p className="mt-1 text-[11px] text-ink/60">
          {hasDt
            ? `= Doanh thu thật (Tiền mặt${ket ? " đã trừ két" : ""} + Tài khoản + Thu chi + Grab + Shopee) − Doanh thu máy`
            : "Chưa có Doanh thu máy (DTm) – admin sẽ bổ sung rồi tính âm/dương."}
        </p>

        <Field label="Ghi chú (không bắt buộc)">
          <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder="VD: thiếu 20k do trả lại khách" />
        </Field>
        <Button
          className="btn-shine mt-3 w-full py-3 text-base"
          variant="secondary"
          disabled={busy || !ready || ocr?.state === "reading" || device.state !== "APPROVED"}
          onClick={() => submit()}
        >
          {busy ? <Loader2 size={18} className="animate-spin" /> : <Send size={18} />} {busy ? "Đang gửi…" : done ? "Cập nhật chốt ca & gửi nhóm" : "Chốt ca & gửi nhóm"}
        </Button>
        {(!ready || !photo) && (
          <p className="mt-1 text-center text-xs text-ink/60">
            {missing.length ? `Nhập ${missing.map((k) => REVENUE_LABEL[k]).join(", ")}. ` : ""}
            {invalid ? "Sửa ô bị đỏ. " : ""}
            {ketTooSmall ? "Tiền mặt nhỏ hơn tiền két. " : ""}
            {!photo ? "Chưa có ảnh – sẽ gửi không kèm ảnh." : ""}
          </p>
        )}
      </Card>

      <ConfirmDialog
        open={askKet}
        danger
        title="Tiền mặt đã gồm tiền két chưa?"
        confirmLabel="Đã gồm két – trừ 2tr rồi gửi"
        cancelLabel="Kiểm tra lại"
        busy={busy}
        onCancel={() => setAskKet(false)}
        onConfirm={() => {
          setKet(true);
          void submit({ ket: true });
        }}
      >
        <p>
          Doanh thu thật đang dư <b className="text-warn">+{diff.toLocaleString("vi-VN")} đ</b> so với máy. Nếu bạn đã đếm cả {CASH_FLOAT.toLocaleString("vi-VN")} tiền két thì chỉ còn{" "}
          <b>
            {diff - CASH_FLOAT > 0 ? "+" : ""}
            {(diff - CASH_FLOAT).toLocaleString("vi-VN")} đ
          </b>
          .
        </p>
        <Button
          type="button"
          variant="outline"
          className="w-full"
          disabled={busy}
          onClick={() => {
            setKetNo(true);
            void submit({ declined: true });
          }}
        >
          Không gồm két – vẫn gửi
        </Button>
        <p className="text-xs text-ink/60">Chọn “vẫn gửi”: tin nhóm sẽ ghi “NV xác nhận không gồm két”.</p>
      </ConfirmDialog>

      {shooting && (
        <div className="fixed inset-0 z-50 flex flex-col bg-shade p-4">
          <div className="mx-auto flex w-full max-w-lg flex-1 flex-col gap-3 overflow-y-auto">
            <div className="flex items-center justify-between text-white">
              <p className="font-bold">Chụp ảnh chốt ca</p>
              <div className="flex items-center gap-3">
                <button onClick={() => setShooting(false)} className="rounded-full p-1 hover:bg-white/10" aria-label="Huỷ">
                  <X size={22} />
                </button>
              </div>
            </div>
            <p className="text-xs text-white/70">
              Chụp rõ, đủ sáng, thấy cả <b>ngày</b>, <b>tiền mặt</b>, <b>tài khoản</b>. {ocrEnabled ? "AI đọc xong sẽ điền sẵn để bạn kiểm tra." : ""} Ảnh chỉ gửi vào nhóm Telegram, không lưu trong app.
            </p>
            <PhotoCamera photos={[]} max={1} shootLabel={ocrEnabled ? "Chụp & đọc số" : "Chụp"} onChange={(p) => p[0] && onShot(p[0])} />
          </div>
        </div>
      )}
    </div>
  );
}
