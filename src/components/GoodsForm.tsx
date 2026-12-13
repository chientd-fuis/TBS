"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Camera, Loader2, Minus, PencilLine, Plus, Sparkles, X } from "lucide-react";
import { Alert, Button } from "@/components/ui";
import { DatePickButton } from "@/components/DatePickButton";
import { mergeLines, parseGoodsText, qtyAlert, qtyAlertText, qtyVi, RETURN_REASONS, type GoodsItem, type GoodsKind, type GoodsLine } from "@/lib/goods";
import type { GoodsInput } from "@/lib/goods-server";

type Draft = { key: string; date: string; lines: GoodsLine[]; note: string; raw?: string; sender?: string; time?: string; source: "TEXT" | "PHOTO" | "MANUAL"; dup?: string; unknown?: string[];
  /** phiếu kiểm kê: số AI đọc ở cột XUẤT (khi đang nhận hàng) – hỏi lại người nhập */
  out?: GoodsLine[] };
type SaveInput = { storeId: string; drafts: GoodsInput[]; telegram: boolean; id?: string; kind: GoodsKind; reason?: string; photos?: string[]; alsoReturn?: { drafts: GoodsInput[]; reason: string } };
const OUT_REASON = "Xuất theo phiếu kiểm kê";
const lineText = (l: GoodsLine) => `${l.name} ${qtyVi(l.qty)}${l.unit ? ` ${l.unit}` : ""}`;
/** chữ gõ khi trả hàng: bỏ chữ "trả / trả lại / hoàn" để bộ đọc món hiểu như nhận hàng */
const stripReturnWords = (s: string) => s.replace(/(^|\s)(đã\s+|da\s+)?(trả\s+lại|tra\s+lai|trả|tra|hoàn|hoan)(?=\s|$)/gi, " ");
type Result = { ok?: boolean; error?: string; message?: string };

let seq = 0;
const blank = (date: string): Draft => ({ key: `d${++seq}`, date, lines: [], note: "", source: "TEXT" });
const dm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;

/** Ảnh chụp màn hình nhóm chat: thu nhỏ còn JPEG ≤ 1600px */
async function fileToJpeg(file: File, maxSide = 1600): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = () => rej(new Error(`Không đọc được ảnh ${file.name}`));
      i.src = url;
    });
    const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement("canvas");
    c.width = Math.round(img.naturalWidth * scale);
    c.height = Math.round(img.naturalHeight * scale);
    c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL("image/jpeg", 0.85);
  } finally {
    URL.revokeObjectURL(url);
  }
}

const qtyText = (n: number) => String(n).replace(".", ",");
const qtyParse = (s: string) => {
  const v = Number(s.trim().replace(",", "."));
  return s.trim() && Number.isFinite(v) && v >= 0 ? v : null;
};
/** ô số lượng: gõ được "1,5" (chỉ đổi số khi gõ hợp lệ) */
function QtyInput({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  const [t, setT] = useState(qtyText(value));
  useEffect(() => {
    if (qtyParse(t) !== value) setT(qtyText(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return (
    <input
      value={t}
      inputMode="decimal"
      onChange={(e) => {
        setT(e.target.value);
        const v = qtyParse(e.target.value);
        if (v != null) onChange(v);
      }}
      onBlur={() => setT(qtyText(value))}
      className="w-14 rounded-lg border border-line-strong px-1 py-1 text-center text-base"
    />
  );
}

/**
 * Ghi đồ đã nhận: gõ như nhắn nhóm ("nhận 5mn, 2nl, 3 bột na") hoặc chọn ảnh chụp nhóm chat (AI đọc)
 * → kiểm tra danh sách món → Lưu (+ báo nhóm Telegram cơ sở).
 */
export default function GoodsForm({
  mode,
  kind = "RECEIVE",
  catalog,
  today,
  minDate,
  ocrEnabled,
  stores,
  storeId: storeId0 = "",
  storeName,
  initial,
  save,
  doneHref,
  allowReturn = false,
  ocrByKind,
  monthNote,
}: {
  /** tồn kho (nhân viên): dòng tổng tháng "Tháng 11: đã nhận 42 lần · trả 3 lần" */
  monthNote?: string;
  /** đọc ảnh AI bật / tắt riêng từng chế độ (Cài đặt → Đọc ảnh bằng AI); thiếu → theo ocrEnabled */
  ocrByKind?: Partial<Record<GoodsKind, boolean>>;
  mode: "user" | "admin";
  /** RECEIVE = nhận hàng · RETURN = trả hàng · STOCK = kiểm kho (số còn) */
  kind?: GoodsKind;
  /** hiện nút chuyển Nhận hàng / Trả hàng (mặc định Nhận hàng) */
  allowReturn?: boolean;
  catalog: GoodsItem[];
  today: string;
  minDate?: string;
  ocrEnabled: boolean;
  /** admin: chọn cơ sở */
  stores?: { id: string; name: string }[];
  storeId?: string;
  storeName?: string;
  /** admin sửa 1 lần nhận */
  initial?: { id: string; storeId: string; date: string; lines: GoodsLine[]; note: string; raw?: string; sender?: string; source?: string; kind?: GoodsKind; reason?: string };
  /** sửa xong → chuyển về trang này (đóng popup sửa) */
  doneHref?: string;
  save: (input: SaveInput) => Promise<Result>;
}) {
  const router = useRouter();
  const [storeId, setStoreId] = useState(initial?.storeId ?? storeId0);
  const [drafts, setDrafts] = useState<Draft[]>(() => [
    initial
      ? {
          ...blank(initial.date),
          lines: initial.lines,
          note: initial.note,
          raw: initial.raw || undefined,
          sender: initial.sender || undefined,
          source: initial.source === "PHOTO" ? "PHOTO" : initial.source === "TEXT" ? "TEXT" : "MANUAL",
        }
      : blank(today),
  ]);
  // ảnh nhóm chat vừa đọc → gửi kèm khi lưu để báo nhóm bằng chính ảnh chụp
  const [photos, setPhotos] = useState<string[]>([]);
  const [text, setText] = useState("");
  const [telegram, setTelegram] = useState(!initial);
  const [busy, setBusy] = useState<"" | "ai" | "save">("");
  const [msg, setMsg] = useState<{ tone: "red" | "green" | "yellow"; text: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  // chế độ Nhận / Trả (chỉ khi allowReturn); sửa 1 lần đã ghi → giữ đúng loại của lần đó
  const [k, setK] = useState<GoodsKind>(initial?.kind ?? kind);
  const [reason, setReason] = useState(initial?.reason ?? "");
  // cột XUẤT trên phiếu khi nhận hàng: null = chưa hỏi · notMistake = không nhầm, hỏi tiếp có đưa sang Xuất · asReturn = lưu kèm phần Xuất
  const [outMode, setOutMode] = useState<null | "notMistake" | "asReturn">(null);
  const [outReason, setOutReason] = useState(OUT_REASON);
  const stock = k === "STOCK";
  const ret = k === "RETURN";
  const isUser = mode === "user";
  // tồn kho của nhân viên: giao diện kiểm kê mới (2 nút lớn + 1 dòng gõ nhanh)
  const stockUser = stock && isUser && !initial;
  const textRef = useRef<HTMLInputElement>(null);
  const ocrOn = ocrEnabled && (ocrByKind?.[k] ?? true);
  const preview = useMemo(() => parseGoodsText(ret ? stripReturnWords(text) : text, catalog), [text, catalog, ret]);
  const unitOf = useMemo(() => new Map(catalog.map((c) => [c.name, c.unit])), [catalog]);

  const patch = (key: string, p: Partial<Draft>) => setDrafts((ds) => ds.map((d) => (d.key === key ? { ...d, ...p } : d)));
  const setLines = (key: string, f: (l: GoodsLine[]) => GoodsLine[]) => setDrafts((ds) => ds.map((d) => (d.key === key ? { ...d, lines: f(d.lines) } : d)));
  const addToFirst = (lines: GoodsLine[], raw?: string) =>
    setDrafts((ds) => {
      const [d0, ...rest] = ds.length ? ds : [blank(today)];
      return [{ ...d0, lines: mergeLines([...d0.lines, ...lines]), raw: [d0.raw, raw].filter(Boolean).join("\n").slice(0, 500) || undefined }, ...rest];
    });

  /** chữ đang gõ → thêm vào danh sách (lần nhận đầu tiên) */
  const addText = () => {
    if (!preview.lines.length) return false;
    addToFirst(preview.lines, text.trim());
    setText("");
    return true;
  };

  async function askAi(body: { photos?: string[]; text?: string }) {
    setBusy("ai");
    setMsg(null);
    try {
      const r = await fetch("/api/goods/read", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...body, as: mode, storeId, kind: k }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.ok) return setMsg({ tone: "red", text: j.error || "AI chưa đọc được – gõ tay giúp nhé" });
      const got = (j.drafts ?? []) as Omit<Draft, "key" | "note" | "source">[];
      if (body.text) {
        // chữ gõ → gộp vào danh sách đang nhập
        addToFirst(got.flatMap((g) => g.lines), body.text);
        setText("");
        const unk = got.flatMap((g) => g.unknown ?? []);
        if (unk.length) setMsg({ tone: "yellow", text: `Không có trong danh mục: ${unk.join(", ")} – báo admin thêm vào danh mục nếu cần` });
        return;
      }
      // ảnh nhóm chat → mỗi tin báo 1 lần. Nhân viên: luôn ngày hôm nay + luôn báo nhóm; admin: theo ngày trên tin, mặc định không báo lại
      const fresh = got.map((g) => ({ ...blank(today), ...g, out: k === "RECEIVE" ? g.out ?? [] : [], date: isUser ? today : g.date, note: "", source: "PHOTO" as const }));
      setDrafts((ds) => [...ds.filter((d) => d.lines.length || d.out?.length), ...fresh]);
      if (fresh.some((d) => d.out.length)) {
        setOutMode(null);
        setOutReason(OUT_REASON);
      }
      if (!isUser) setTelegram(false);
      setMsg({ tone: "green", text: `AI đọc được ${fresh.length} tin báo ${stock ? "tồn" : ret ? "trả" : "nhận"} – kiểm tra lại số rồi bấm Lưu` });
    } catch {
      setMsg({ tone: "red", text: "Mất kết nối – thử lại" });
    } finally {
      setBusy("");
    }
  }

  async function onPhotos(files: FileList | null) {
    const list = [...(files ?? [])].slice(0, 4);
    if (fileRef.current) fileRef.current.value = "";
    if (!list.length) return;
    try {
      const photos = await Promise.all(list.map((f) => fileToJpeg(f)));
      setPhotos(photos);
      await askAi({ photos });
    } catch (e) {
      setMsg({ tone: "red", text: (e as Error).message });
    }
  }

  async function onSave() {
    // chữ đang gõ mà chưa bấm Thêm → tự thêm
    let ds = drafts;
    if (preview.lines.length) {
      const [d0, ...rest] = ds;
      ds = [{ ...d0, lines: mergeLines([...d0.lines, ...preview.lines]), raw: [d0.raw, text.trim()].filter(Boolean).join("\n") }, ...rest];
      setDrafts(ds);
      setText("");
    }
    const used = ds.filter((d) => d.lines.length);
    const outs = ds.filter((d) => d.out?.length);
    if (outs.length && outMode !== "asReturn") return setMsg({ tone: "red", text: "Phiếu có số ở cột XUẤT – trả lời câu hỏi bên trên trước khi lưu" });
    if (outs.length && !outReason.trim()) return setMsg({ tone: "red", text: "Nhập lý do cho phần Xuất" });
    if (!used.length && !outs.length) return setMsg({ tone: "red", text: `Chưa có món nào – gõ “${stock ? "tồn" : ret ? "trả" : "nhận"} 5mn, 2nl…” hoặc thêm món` });
    if (ret && !reason.trim()) return setMsg({ tone: "red", text: "Chọn lý do trả hàng" });
    if (mode === "admin" && !storeId) return setMsg({ tone: "red", text: "Chọn cơ sở" });
    // số lượng bất thường (xúc xích, nước dừa, hoa quả, rick, ambie, sữa đặc, bột mì > 200) → bắt xác nhận lại
    const odd = used.flatMap((d) => d.lines.filter((l) => qtyAlert(l) === "abnormal")).map((l) => `${l.name} ${qtyVi(l.qty)}${l.unit ? ` ${l.unit}` : ""}`);
    if (odd.length && !window.confirm(`Số lượng BẤT THƯỜNG (> 200): ${odd.join(", ")}.
Đã kiểm tra lại đúng số chưa? Bấm OK để vẫn lưu, Huỷ để sửa.`)) return;
    setBusy("save");
    setMsg(null);
    const r = await save({
      kind: k,
      reason: ret ? reason.trim() : undefined,
      storeId,
      telegram: isUser || telegram,
      id: initial?.id,
      drafts: used.map((d) => ({ date: d.date, lines: d.lines, note: d.note, raw: d.raw, sender: d.sender, source: d.source })),
      // ảnh quá nặng (giới hạn gửi lên ~4MB) → bỏ ảnh, nhóm vẫn nhận nội dung gốc từng tin
      photos: !initial && [...used, ...outs].some((d) => d.source === "PHOTO") && photos.join("").length < 3_200_000 ? photos : undefined,
      alsoReturn: outs.length ? { reason: outReason.trim(), drafts: outs.map((d) => ({ date: d.date, lines: d.out, note: d.note, raw: d.raw, sender: d.sender, source: d.source })) } : undefined,
    }).catch(() => ({ error: "Mất kết nối – thử lại" }) as Result);
    setBusy("");
    if (r.error) return setMsg({ tone: "red", text: r.error });
    setMsg({ tone: "green", text: r.message || "Đã lưu ✔" });
    if (!initial) {
      setReason("");
      setOutMode(null);
      setOutReason(OUT_REASON);
      setDrafts([blank(today)]);
      setTelegram(true);
      setPhotos([]);
    }
    if (initial && doneHref) return router.replace(doneHref, { scroll: false });
    router.refresh();
  }

  const total = drafts.reduce((s, d) => s + d.lines.length, 0);
  const outLines = drafts.flatMap((d) => d.out ?? []);
  /** Đúng là ghi nhầm → đưa số cột Xuất vào Nhập */
  const outToReceive = () => {
    setDrafts((ds) => ds.map((d) => (d.out?.length ? { ...d, lines: mergeLines([...d.lines, ...d.out]), out: [] } : d)));
    setOutMode(null);
    setMsg({ tone: "green", text: "Đã chuyển số ở cột Xuất vào phần Nhập – kiểm tra lại rồi bấm Lưu" });
  };
  const outDrop = () => {
    setDrafts((ds) => ds.map((d) => ({ ...d, out: [] })));
    setOutMode(null);
  };
  const setOut = (key: string, f: (l: GoodsLine[]) => GoodsLine[]) => setDrafts((ds) => ds.map((d) => (d.key === key ? { ...d, out: f(d.out ?? []) } : d)));
  return (
    <div className="space-y-3">
      {/* Nhận hàng (mặc định) / Trả hàng – chỉ nút đang chọn đổi màu (màu accent của theme), nút lưu / thêm giữ như cũ */}
      {allowReturn && !initial && (
        <div role="tablist" className="grid grid-cols-2 gap-1 rounded-2xl bg-muted p-1">
          {(["RECEIVE", "RETURN"] as const).map((m) => (
            <button
              key={m}
              type="button"
              role="tab"
              aria-selected={k === m}
              disabled={!!busy}
              onClick={() => {
                setK(m);
                setMsg(null);
              }}
              className={`rounded-xl px-2 py-2 text-center ${k === m ? "bg-accent font-bold text-on-accent shadow-sm" : "font-semibold text-ink/70"}`}
            >
              <span className="block text-[15px]">{m === "RECEIVE" ? "Nhận hàng" : "Trả hàng"}</span>
              <span className="block text-[11px] font-medium opacity-85">{m === "RECEIVE" ? "Hàng về quán (+)" : "Hàng trả lại (−)"}</span>
            </button>
          ))}
        </div>
      )}
      {ret && (
        <p className="rounded-xl bg-late-bg px-3 py-2 text-[13px] text-late-fg">
          Đang ở chế độ <b>TRẢ HÀNG</b> – số lượng sẽ được <b>trừ</b> vào tổng hàng nhập của cơ sở.
        </p>
      )}
      {mode === "admin" && stores ? (
        <select value={storeId} onChange={(e) => setStoreId(e.target.value)} className="w-full rounded-xl border border-line-strong bg-card px-3 py-2 text-sm">
          <option value="">— Chọn cơ sở —</option>
          {stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      ) : (
        storeName && <p className="text-sm">Cơ sở: <b>{storeName}</b></p>
      )}

      {/* Tồn kho (nhân viên): 2 nút lớn Chụp phiếu kiểm kê / Gõ số còn + 1 dòng gõ nhanh */}
      {stockUser ? (
        <div className="space-y-2.5 rounded-2xl bg-card p-3 ring-1 ring-line">
          <div className={`grid gap-2 ${ocrOn ? "grid-cols-2" : "grid-cols-1"}`}>
            {ocrOn && (
              <button
                type="button"
                disabled={!!busy}
                onClick={() => fileRef.current?.click()}
                className="shine-c flex h-20 flex-col items-center justify-center gap-1 rounded-2xl border-2 border-dashed border-line-strong bg-cream text-[13px] font-bold disabled:opacity-60"
              >
                {busy === "ai" ? <Loader2 size={22} className="animate-spin" /> : <Camera size={22} />}
                {busy === "ai" ? "AI đang đọc…" : "Chụp phiếu kiểm kê"}
              </button>
            )}
            <button
              type="button"
              onClick={() => textRef.current?.focus()}
              className="shine-c flex h-20 flex-col items-center justify-center gap-1 rounded-2xl border-2 border-dashed border-line-strong bg-cream text-[13px] font-bold"
            >
              <PencilLine size={22} />
              Gõ số còn
            </button>
          </div>
          {ocrOn && <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={(e) => onPhotos(e.target.files)} />}
          <label className="block space-y-1 text-xs text-ink/60">
            <span>VD: “tồn 3mn, 1nl, hết sầu múi” – hoặc dán tin nhắn messenger</span>
            <span className="flex gap-2">
              <input
                ref={textRef}
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addText();
                  }
                }}
                enterKeyHint="done"
                className="h-11 min-w-0 flex-1 rounded-xl border border-line-strong bg-card px-3 text-base text-ink"
              />
              <Button type="button" variant="secondary" disabled={!preview.lines.length || !!busy} onClick={addText} className="shine-c h-11 shrink-0 px-3">
                <Plus size={16} /> Thêm
              </Button>
            </span>
          </label>
          {text.trim() && (
            <div className="space-y-1 text-sm">
              {preview.lines.length > 0 && (
                <p className="text-good">
                  Hiểu là:{" "}
                  {preview.lines.map((l, i) => (
                    <b key={i} className={qtyAlert(l) ? "text-danger" : ""}>
                      {i > 0 && " · "}
                      {l.qty === 0 ? `${l.name} hết` : `${l.name} ${qtyVi(l.qty)}${l.unit ? ` ${l.unit}` : ""}`}
                      {qtyAlert(l) && " ⚠"}
                    </b>
                  ))}
                </p>
              )}
              {preview.unknown.length > 0 && (
                <p className="text-warn">
                  Chưa hiểu: “{preview.unknown.join("”, “")}”
                  {ocrOn && (
                    <button type="button" disabled={!!busy} onClick={() => askAi({ text })} className="ml-1 inline-flex items-center gap-1 font-semibold text-accent underline">
                      <Sparkles size={13} /> Nhờ AI đọc
                    </button>
                  )}
                </p>
              )}
            </div>
          )}
        </div>
      ) : (
      <div className="rounded-2xl bg-cream p-3">
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={2}
          placeholder={stock ? "Copy tin nhắn báo ở messenger. Up ảnh phiếu tồn kho trong trường hợp không copy được." : ret ? "Copy tin nhắn báo ở messenger. Up ảnh phiếu trong trường hợp không copy được." : "Copy tin nhắn báo ở messenger. Up ảnh phiếu trong trường hợp không copy được."}
          className="w-full resize-none rounded-xl border border-line-strong bg-card px-3 py-2 text-base"
        />
        {text.trim() && (
          <div className="mt-1.5 space-y-1 text-sm">
            {preview.lines.length > 0 && (
              <p className="text-good">
                Hiểu là:{" "}
                {preview.lines.map((l, i) => (
                  <b key={i} className={qtyAlert(l) ? "text-danger" : ""}>
                    {i > 0 && " · "}
                    {`${l.name} ${qtyVi(l.qty)}${l.unit ? ` ${l.unit}` : ""}`}
                    {qtyAlert(l) && " ⚠"}
                  </b>
                ))}
              </p>
            )}
            {preview.unknown.length > 0 && (
              <p className="text-warn">
                Chưa hiểu: “{preview.unknown.join("”, “")}”
                {ocrOn && (
                  <button type="button" disabled={!!busy} onClick={() => askAi({ text })} className="ml-1 inline-flex items-center gap-1 font-semibold text-accent underline">
                    <Sparkles size={13} /> Nhờ AI đọc
                  </button>
                )}
              </p>
            )}
          </div>
        )}
        <div className="mt-2 flex flex-wrap gap-2">
          <Button type="button" variant="secondary" disabled={!preview.lines.length || !!busy} onClick={addText} className="shine-c flex-1 basis-40 whitespace-nowrap">
            <Plus size={16} /> Thêm vào danh sách
          </Button>
          {ocrOn && (
            <>
              <Button type="button" variant="outline" disabled={!!busy} onClick={() => fileRef.current?.click()} className="shine-c flex-1 basis-40 whitespace-nowrap">
                {busy === "ai" ? <Loader2 size={16} className="animate-spin" /> : <Camera size={16} />} {busy === "ai" ? "AI đang đọc…" : "Chụp ảnh / phiếu"}
              </Button>
              <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={(e) => onPhotos(e.target.files)} />
            </>
          )}
        </div>
      </div>
      )}

      {/* phiếu kiểm kê: có số ở cột XUẤT khi đang nhận hàng → hỏi lại */}
      {outLines.length > 0 && outMode !== "asReturn" && (
        <div className="space-y-2 rounded-2xl bg-bad-bg/50 p-3 text-sm ring-1 ring-bad-line">
          <p className="font-bold text-danger">⚠ Phiếu có số ở cột XUẤT</p>
          <p className="text-[13px]">{outLines.map(lineText).join(" · ")}</p>
          {outMode === null ? (
            <>
              <p className="font-semibold">Có phải ghi nhầm cột NHẬP sang cột XUẤT không?</p>
              <div className="flex flex-wrap gap-2">
                <Button type="button" onClick={outToReceive} className="shine-c flex-1 basis-40">
                  Đúng, ghi nhầm → đưa vào Nhập
                </Button>
                <Button type="button" variant="outline" onClick={() => setOutMode("notMistake")} className="flex-1 basis-40">
                  Không phải nhầm
                </Button>
              </div>
            </>
          ) : (
            <>
              <p className="font-semibold">Có muốn đưa các món này vào phần XUẤT (trả hàng – trừ vào hàng nhập), lưu cùng lần này không?</p>
              <div className="flex flex-wrap gap-2">
                <Button type="button" onClick={() => setOutMode("asReturn")} className="flex-1 basis-40">
                  Có, lưu cả phần Xuất
                </Button>
                <Button type="button" variant="outline" onClick={outDrop} className="flex-1 basis-40">
                  Không, bỏ qua
                </Button>
              </div>
            </>
          )}
        </div>
      )}
      {outLines.length > 0 && outMode === "asReturn" && (
        <div className="space-y-2 rounded-2xl bg-late-bg/60 p-3 ring-1 ring-line">
          <div className="flex items-center justify-between gap-2 text-sm">
            <span className="font-bold text-late-fg">Xuất (−) – lưu cùng lần nhận này</span>
            <button type="button" onClick={outDrop} className="text-xs text-danger underline">
              Bỏ phần xuất
            </button>
          </div>
          {drafts.filter((d) => d.out?.length).map((d) => (
            <ul key={d.key} className="divide-y divide-line">
              {(d.out ?? []).map((l, li) => (
                <li key={`${l.name}|${l.unit}`} className="flex items-center gap-2 py-1.5">
                  <span className="min-w-0 flex-1 truncate font-semibold">
                    <span className="mr-1 text-late-fg">−</span>
                    {l.name}
                  </span>
                  <QtyInput value={l.qty} onChange={(v) => setOut(d.key, (ls) => ls.map((x, j) => (j === li ? { ...x, qty: v } : x)))} />
                  <span className="w-12 text-xs text-ink/70">{l.unit}</span>
                  <button type="button" aria-label="Xoá" onClick={() => setOut(d.key, (ls) => ls.filter((_, j) => j !== li))} className="text-ink/40 hover:text-danger">
                    <X size={17} />
                  </button>
                </li>
              ))}
            </ul>
          ))}
          <label className="block space-y-1 text-xs text-ink/60">
            <span>
              Lý do xuất <span className="text-danger">*</span>
            </span>
            <input value={outReason} onChange={(e) => setOutReason(e.target.value.slice(0, 120))} className="w-full rounded-xl border border-line-strong bg-card px-3 py-2 text-sm text-ink" />
          </label>
        </div>
      )}

      {drafts.map((d, di) => (
        <div key={d.key} className={`rounded-2xl p-3 ring-1 ${d.dup ? "bg-warn-soft ring-warn/40" : "bg-card ring-line"}`}>
          <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
            <span className="font-bold text-accent">{drafts.length > 1 ? `Lần ${di + 1}` : stock ? "Đồ còn tồn" : ret ? "Đồ trả lại (−)" : "Đồ đã nhận"}</span>
            {isUser ? (
              <span className="text-xs text-ink/60">hôm nay {dm(today)}</span>
            ) : (
              <>
                <DatePickButton small value={d.date} min={minDate} max={today} onChange={(v) => v && patch(d.key, { date: v })} />
                {d.date === today && <span className="text-xs text-ink/60">hôm nay</span>}
              </>
            )}
            {d.sender && <span className="text-xs text-ink/60">· {d.sender}{d.time ? ` ${d.time}` : ""}</span>}
            {drafts.length > 1 && (
              <button type="button" onClick={() => setDrafts((ds) => ds.filter((x) => x.key !== d.key))} className="ml-auto text-xs text-danger underline">
                Bỏ lần này
              </button>
            )}
          </div>
          {d.dup && <p className="mb-2 text-xs font-semibold text-warn">⚠ {d.dup}</p>}
          {d.raw && (
            <p className="mb-2 rounded-lg border-l-4 border-primary bg-cream px-2.5 py-1.5 text-sm whitespace-pre-line text-ink/80 italic">
              <span className="block text-[11px] font-semibold not-italic text-ink/50">Nội dung gốc{d.sender ? ` – ${d.sender}` : ""}</span>“{d.raw}”
            </p>
          )}
          {!!d.unknown?.length && <p className="mb-2 text-xs text-warn">Chưa hiểu / thiếu số: {d.unknown.join(", ")}</p>}

          {d.lines.length === 0 ? (
            <p className="py-2 text-center text-sm text-ink/50">Chưa có món – gõ ở ô trên hoặc chọn bên dưới</p>
          ) : (
            <ul className="divide-y divide-line">
              {d.lines.map((l, li) => {
                const alert = qtyAlert(l);
                return (
                <li key={`${l.name}|${l.unit}`} className={`flex items-center gap-2 py-1.5 ${alert ? "-mx-1.5 rounded-lg bg-bad-bg/60 px-1.5" : ""}`}>
                  <span className="min-w-0 flex-1 font-semibold">
                    <span className="block truncate">
                      {ret && <span className="mr-1 text-late-fg">−</span>}
                      {l.name}
                      {stock && l.qty === 0 && <span className="ml-1.5 rounded-full bg-bad-bg px-2 py-0.5 text-[11px] font-bold text-bad-fg">Hết</span>}
                    </span>
                    {alert && <span className="block text-[11px] font-bold text-danger">⚠ {qtyAlertText(alert)}</span>}
                  </span>
                  <button type="button" aria-label="Bớt" onClick={() => setLines(d.key, (ls) => ls.map((x, k) => (k === li ? { ...x, qty: Math.max(stock ? 0 : 1, x.qty - 1) } : x)))} className="grid h-8 w-8 place-items-center rounded-full bg-cream">
                    <Minus size={15} />
                  </button>
                  <QtyInput value={l.qty} onChange={(v) => setLines(d.key, (ls) => ls.map((x, k) => (k === li ? { ...x, qty: v } : x)))} />
                  <button type="button" aria-label="Thêm" onClick={() => setLines(d.key, (ls) => ls.map((x, k) => (k === li ? { ...x, qty: x.qty + 1 } : x)))} className="grid h-8 w-8 place-items-center rounded-full bg-cream">
                    <Plus size={15} />
                  </button>
                  <input
                    value={l.unit}
                    placeholder="đv"
                    onChange={(e) => setLines(d.key, (ls) => ls.map((x, k) => (k === li ? { ...x, unit: e.target.value.slice(0, 20) } : x)))}
                    className="w-14 rounded-lg border border-transparent px-1 py-1 text-xs text-ink/70 focus:border-line-strong"
                  />
                  <button type="button" aria-label="Xoá" onClick={() => setLines(d.key, (ls) => ls.filter((_, k) => k !== li))} className="text-ink/40 hover:text-danger">
                    <X size={17} />
                  </button>
                </li>
                );
              })}
            </ul>
          )}
          <select
            value=""
            onChange={(e) => {
              const name = e.target.value;
              if (name) setLines(d.key, (ls) => mergeLines([...ls, { name, qty: 1, unit: unitOf.get(name) ?? "" }]));
            }}
            className="mt-2 w-full rounded-xl border border-dashed border-line-strong bg-card px-3 py-2 text-sm text-ink/70"
          >
            <option value="">+ Thêm món…</option>
            {catalog.map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}
          </select>
          <input
            value={d.note}
            onChange={(e) => patch(d.key, { note: e.target.value })}
            placeholder="Ghi chú (tuỳ chọn) – VD thiếu 1 hộp, hàng hỏng…"
            className="mt-2 w-full rounded-xl border border-line-strong px-3 py-2 text-sm"
          />
        </div>
      ))}

      {ret && (
        <div className="space-y-1.5">
          <p className="text-sm font-semibold">
            Lý do trả <span className="text-danger">*</span>
          </p>
          <div className="flex flex-wrap gap-1.5">
            {RETURN_REASONS.map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setReason(r)}
                className={`rounded-full px-3 py-1.5 text-sm ${reason === r ? "bg-accent text-on-accent" : "bg-card text-ink ring-1 ring-line-strong"}`}
              >
                {r}
              </button>
            ))}
          </div>
          <input value={reason} onChange={(e) => setReason(e.target.value.slice(0, 120))} placeholder="Hoặc gõ lý do khác" className="w-full rounded-xl border border-line-strong bg-card px-3 py-2 text-sm" />
        </div>
      )}
      {/* nhân viên: luôn báo nhóm Telegram (không cho tắt) */}
      {!isUser && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={telegram} onChange={(e) => setTelegram(e.target.checked)} className="h-4 w-4" />
          Báo vào nhóm Telegram của cơ sở
        </label>
      )}
      {stockUser && monthNote && <p className="text-xs text-ink/60">{monthNote}</p>}
      {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
      <Button type="button" onClick={onSave} disabled={!!busy || (!total && !preview.lines.length && !outLines.length)} className="shine-c w-full py-3 text-base">
        {busy === "save" ? <Loader2 size={18} className="animate-spin" /> : stock ? "📋" : ret ? "↩" : "📦"} {initial ? "Lưu sửa" : stock ? "Lưu tồn kho" : ret ? "Lưu trả hàng" : "Lưu nhận hàng"}
        {stockUser && total > 0 && ` · ${total} món`}
      </Button>
    </div>
  );
}
