"use client";
import { useState } from "react";
import { createPortal } from "react-dom";
import { Alert, Badge, Button, Card, Input, Select } from "@/components/ui";
import { cn } from "@/lib/format";
import { YEAR_CATS, type YearCat, type YearSummary as Data } from "@/lib/year-award-meta";
import { loadYearSummary, publishYearAward, unpublishYearAward } from "../../actions/year-award";
import { AwardCard } from "@/components/AwardCard";

/*
 * Bảng lương → 🏆 Tổng kết năm. Chưa bấm "Xem tổng kết năm" thì KHÔNG tải gì.
 * Mục tích cực có nút Công bố (chỉ Admin Tổng): kèm thưởng (ghi vào bảng lương) + công khai (popup toàn nhân viên).
 * Mục tiêu cực: chỉ admin xem.
 */
const MEDAL = ["🥇", "🥈", "🥉"];
const tr = (n: number) => (Math.abs(n) >= 1_000_000 ? `${(Math.round(n / 100_000) / 10).toLocaleString("vi-VN")}tr` : `${Math.round(n).toLocaleString("vi-VN")}đ`);
const vnd = (n: number) => `${Math.round(n).toLocaleString("vi-VN")}đ`;

export default function YearSummary({ stores, years, defYear, defScope, owner, nextMonth }: {
  stores: { id: string; name: string }[];
  years: string[];
  defYear: string;
  defScope: string;
  owner: boolean;
  /** tháng lương mặc định ghi khoản thưởng (tháng hiện tại) */
  nextMonth: string;
}) {
  const [year, setYear] = useState(defYear);
  const [scope, setScope] = useState(defScope);
  const [data, setData] = useState<Data | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [open, setOpen] = useState(true);
  const [pub, setPub] = useState<YearCat | null>(null);

  const load = async (y = year, s = scope) => {
    setBusy(true);
    setErr("");
    try {
      const r = await loadYearSummary(y, s);
      if (r.error) setErr(r.error);
      else {
        setData(r.data!);
        setOpen(true);
      }
    } catch {
      setErr("Không tải được – thử lại");
    } finally {
      setBusy(false);
    }
  };
  const stale = data && (data.year !== year || data.scope !== scope);

  return (
    <Card
      title={<span>🏆 Tổng kết năm{data && !stale ? ` ${data.year} · ${data.scopeName} · ${data.people.length} nhân viên` : ""}</span>}
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <Select value={year} onChange={(e) => setYear(e.target.value)} className="!w-24">
            {years.map((y) => (
              <option key={y} value={y}>{y}</option>
            ))}
          </Select>
          <Select value={scope} onChange={(e) => setScope(e.target.value)} className="!w-40">
            <option value="all">Cả chuỗi</option>
            {stores.map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </Select>
          {data && !stale && (
            <button type="button" onClick={() => setOpen((o) => !o)} className="rounded-xl px-2 py-1 text-sm text-accent underline">
              {open ? "Thu gọn ▴" : "Mở ▾"}
            </button>
          )}
        </div>
      }
    >
      {(!data || stale) && (
        <div className="py-4 text-center">
          <p className="mb-3 text-sm text-ink/60">Xem lương cả năm, thưởng / phạt, đúng giờ, đi muộn, quên check-out, thu ngân thất thoát… của từng nhân viên.</p>
          <Button onClick={() => load()} loading={busy} loadingText="Đang tổng hợp…">
            📊 Xem tổng kết năm {year}
          </Button>
        </div>
      )}
      {err && <Alert tone="red">{err}</Alert>}
      {data && !stale && open && <Loaded data={data} owner={owner} onPublish={setPub} onReload={() => load(data.year, data.scope)} />}
      {pub && data && (
        <PublishDialog data={data} cat={pub} nextMonth={nextMonth} onClose={() => setPub(null)} onDone={() => { setPub(null); load(data.year, data.scope); }} />
      )}
    </Card>
  );
}

function Loaded({ data, owner, onPublish, onReload }: { data: Data; owner: boolean; onPublish: (c: YearCat) => void; onReload: () => void }) {
  const t = data.totals;
  const tiles: [string, string, string?][] = [
    ["Tổng lương (thực nhận)", tr(t.income)],
    ["🎁 Thưởng", tr(t.bonus), "text-good"],
    ["⚠ Phạt", tr(t.penalty), "text-danger"],
    ["Giờ công", `${t.hours.toLocaleString("vi-VN")}h`],
    ["Số ca", t.shifts.toLocaleString("vi-VN")],
    ["Đúng giờ", t.ontimePct == null ? "—" : `${t.ontimePct.toLocaleString("vi-VN")}%`, "text-good"],
    ["Đi muộn", `${t.late} lần`, "text-warn"],
    ["Quên check-out", `${t.missout} lần`, "text-warn"],
    ["Thu ngân thất thoát", t.loss ? `-${tr(t.loss)}` : "0đ", "text-danger"],
  ];
  const [unBusy, setUnBusy] = useState<string>("");
  const unpublish = async (c: YearCat) => {
    if (!confirm("Huỷ công bố mục này? Popup sẽ bị gỡ, khoản thưởng đã tạo bị xoá (trừ tháng lương đã trả).")) return;
    setUnBusy(c);
    try {
      const r = await unpublishYearAward(data.year, data.scope, c);
      if (r.error) alert(r.error);
      else if (r.kept) alert(`Đã huỷ. ${r.kept} khoản thưởng nằm trong tháng lương đã trả nên được giữ lại.`);
      onReload();
    } finally {
      setUnBusy("");
    }
  };
  const csv = () => {
    const head = ["Nhân viên", "Cơ sở", "Thực nhận", "Thưởng", "Phạt", "Giờ công", "Số ca", "Đúng giờ %", "Đi muộn", "Quên check-out", "Ca chốt", "Thất thoát"];
    const rows = data.people.map((p) => [p.name, p.store, p.income, p.bonus, p.penalty, p.hours, p.shifts, p.ontimePct ?? "", p.late, p.missout, p.closings, p.loss]);
    const body = [head, ...rows].map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["﻿" + body], { type: "text/csv;charset=utf-8" }));
    a.download = `tong-ket-nam-${data.year}-${data.scopeName}.csv`;
    a.click();
  };

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2 text-center text-xs sm:grid-cols-3 lg:grid-cols-5">
        {tiles.map(([l, v, cls]) => (
          <div key={l} className="rounded-xl bg-cream p-2 ring-1 ring-line">
            <div className="text-ink/60">{l}</div>
            <b className={cn("text-base tabular-nums", cls)}>{v}</b>
          </div>
        ))}
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        {YEAR_CATS.map((c) => {
          const award = data.awards.find((a) => a.category === c.key);
          return (
            <Section key={c.key} icon={c.icon} title={c.title} hint={c.hint} rows={data.ranks[c.key]} pos={c.pos}
              actions={
                !c.pos ? (
                  <span className="text-[11px] text-ink/50">chỉ admin xem</span>
                ) : award ? (
                  <span className="flex flex-wrap items-center justify-end gap-1 text-[11px]">
                    <Badge tone="green">✓ Đã công bố {award.publishedAt ? new Date(award.publishedAt).toLocaleDateString("vi-VN", { day: "2-digit", month: "2-digit" }) : ""}</Badge>
                    {award.winners.some((w) => w.bonus) && <span className="text-ink/60">thưởng {tr(award.winners.reduce((s, w) => s + w.bonus, 0))}</span>}
                    <span className="text-ink/60">{award.public ? "· công khai" : "· không công khai"}</span>
                    {owner && (
                      <button type="button" disabled={unBusy === c.key} onClick={() => unpublish(c.key)} className="text-danger underline">
                        {unBusy === c.key ? "Đang huỷ…" : "Huỷ công bố"}
                      </button>
                    )}
                  </span>
                ) : owner ? (
                  <button type="button" disabled={!data.ranks[c.key].length} onClick={() => onPublish(c.key)} className="rounded-lg bg-secondary px-2.5 py-1 text-xs font-bold text-white disabled:opacity-40">
                    📣 Công bố
                  </button>
                ) : null
              }
            />
          );
        })}
      </div>

      <details className="rounded-xl bg-cream p-3 ring-1 ring-line">
        <summary className="cursor-pointer font-semibold text-accent">📋 Bảng đầy đủ từng nhân viên ({data.people.length})</summary>
        <div className="mt-2 flex justify-end">
          <Button variant="outline" onClick={csv} className="!py-1 text-xs">Xuất Excel (CSV)</Button>
        </div>
        <div className="mt-2 overflow-x-auto">
          <table className="tbs text-xs">
            <thead>
              <tr>
                <th>Nhân viên</th><th>Cơ sở</th><th className="text-right">Thực nhận</th><th className="text-right">Thưởng</th><th className="text-right">Phạt</th>
                <th className="text-right">Giờ công</th><th className="text-right">Ca</th><th className="text-right">Đúng giờ</th><th className="text-right">Muộn</th>
                <th className="text-right">Quên CO</th><th className="text-right">Ca chốt</th><th className="text-right">Thất thoát</th>
              </tr>
            </thead>
            <tbody>
              {data.people.map((p) => (
                <tr key={p.userId}>
                  <td className="font-semibold whitespace-nowrap">{p.name}</td>
                  <td className="whitespace-nowrap">{p.store}</td>
                  <td className="text-right tabular-nums">{vnd(p.income)}</td>
                  <td className="text-right tabular-nums text-good">{p.bonus ? vnd(p.bonus) : ""}</td>
                  <td className="text-right tabular-nums text-danger">{p.penalty ? vnd(p.penalty) : ""}</td>
                  <td className="text-right tabular-nums">{p.hours.toLocaleString("vi-VN")}</td>
                  <td className="text-right tabular-nums">{p.shifts}</td>
                  <td className="text-right tabular-nums">{p.ontimePct == null ? "—" : `${p.ontimePct.toLocaleString("vi-VN")}%`}</td>
                  <td className="text-right tabular-nums">{p.late || ""}</td>
                  <td className="text-right tabular-nums">{p.missout || ""}</td>
                  <td className="text-right tabular-nums">{p.closings || ""}</td>
                  <td className="text-right tabular-nums text-danger">{p.loss ? vnd(p.loss) : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
      <p className="text-[11px] text-ink/50">
        Lương = tổng thực nhận các bảng lương trong năm (tháng chưa có bảng lương chưa tính). Đúng giờ: từ 20 ca trở lên. Thu ngân chuẩn nhất: chốt từ 10 ca trở lên.
        Thất thoát: phần thiếu két của các ngày lệch tiền, chia theo ca người chốt.
      </p>
    </div>
  );
}

function Section({ icon, title, hint, rows, pos, actions }: { icon: string; title: string; hint: string; rows: { userId: string; name: string; line: string }[]; pos: boolean; actions: React.ReactNode }) {
  const [all, setAll] = useState(false);
  const shown = all ? rows : rows.slice(0, 5);
  return (
    <section className={cn("rounded-xl p-3 ring-1", pos ? "bg-cream ring-line" : "bg-mute-bg/40 ring-line")}>
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="font-bold text-accent">{icon} {title}</p>
          <p className="text-[11px] text-ink/55">{hint}</p>
        </div>
        <div className="shrink-0">{actions}</div>
      </div>
      {!rows.length ? (
        <p className="mt-1.5 text-sm text-ink/50">Chưa có dữ liệu.</p>
      ) : (
        <ol className="mt-1.5 space-y-1">
          {shown.map((r, i) => (
            <li key={r.userId} className="flex items-baseline gap-2 text-sm">
              <span className="w-6 shrink-0 text-center">{pos ? (MEDAL[i] ?? `${i + 1}.`) : `${i + 1}.`}</span>
              <b className="min-w-0 truncate">{r.name}</b>
              <span className="ml-auto shrink-0 text-xs text-ink/70 tabular-nums">{r.line}</span>
            </li>
          ))}
        </ol>
      )}
      {rows.length > 5 && (
        <button type="button" onClick={() => setAll((a) => !a)} className="mt-1 text-xs text-accent underline">
          {all ? "Thu gọn ▴" : `Xem hết (${rows.length}) ▾`}
        </button>
      )}
    </section>
  );
}

function PublishDialog({ data, cat, nextMonth, onClose, onDone }: { data: Data; cat: YearCat; nextMonth: string; onClose: () => void; onDone: () => void }) {
  const meta = YEAR_CATS.find((c) => c.key === cat)!;
  const top = data.ranks[cat].slice(0, 5);
  const [picked, setPicked] = useState<Set<string>>(() => new Set(top.slice(0, 1).map((r) => r.userId)));
  const [withBonus, setWithBonus] = useState(false);
  const [bonus, setBonus] = useState<Record<string, string>>({});
  const [month, setMonth] = useState(nextMonth);
  const [isPublic, setIsPublic] = useState(true);
  const chosen = top.filter((r) => picked.has(r.userId));
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const num = (s?: string) => {
    const t = (s ?? "").trim().toLowerCase();
    const k = /k$/.test(t) ? 1000 : /tr$/.test(t) ? 1_000_000 : 1;
    return Math.round((Number(t.replace(/[^\d.,]/g, "").replace(/\./g, "").replace(",", ".")) || 0) * k);
  };
  const defMsg = `Chúc mừng ${chosen.map((r) => r.name).join(", ") || "…"} – ${meta.title.toLowerCase()} năm ${data.year}! 🎉`;
  const submit = async () => {
    setBusy(true);
    setErr("");
    try {
      const r = await publishYearAward({
        year: data.year,
        scope: data.scope,
        category: cat,
        winners: chosen.map((w) => ({ userId: w.userId, rank: top.findIndex((x) => x.userId === w.userId) + 1, bonus: withBonus ? num(bonus[w.userId]) : 0 })),
        bonusMonth: month,
        public: isPublic,
        message: msg.trim() || defMsg,
      });
      if (r.error) setErr(r.error);
      else onDone();
    } catch {
      setErr("Không công bố được – thử lại");
    } finally {
      setBusy(false);
    }
  };
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-shade/40 p-4 sm:items-center" onClick={() => !busy && onClose()}>
      <div role="dialog" aria-modal="true" className="w-full max-w-lg space-y-3 rounded-2xl bg-card p-5 text-sm shadow-xl" onClick={(e) => e.stopPropagation()}>
        <h3 className="text-base font-bold text-accent">📣 Công bố: {meta.icon} {meta.title} {data.year}</h3>
        <div>
          <p className="mb-1 font-semibold">Chọn người được vinh danh</p>
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {top.map((r, i) => (
              <label key={r.userId} className="flex items-center gap-1.5">
                <input type="checkbox" checked={picked.has(r.userId)} onChange={(e) => setPicked((s) => { const n = new Set(s); if (e.target.checked) n.add(r.userId); else n.delete(r.userId); return n; })} className="accent-secondary" />
                {MEDAL[i] ?? `${i + 1}.`} {r.name}
              </label>
            ))}
          </div>
        </div>
        <div className="space-y-2 rounded-xl bg-cream p-3">
          <label className="flex items-center gap-2 font-semibold">
            <input type="checkbox" checked={withBonus} onChange={(e) => setWithBonus(e.target.checked)} className="accent-secondary" /> Kèm thưởng
          </label>
          {withBonus && (
            <>
              <div className="grid grid-cols-2 gap-2">
                {chosen.map((r) => (
                  <label key={r.userId} className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 truncate">{r.name}</span>
                    <Input value={bonus[r.userId] ?? ""} onChange={(e) => setBonus((b) => ({ ...b, [r.userId]: e.target.value }))} placeholder="500k" inputMode="numeric" className="!w-28 !py-1 text-right" />
                  </label>
                ))}
              </div>
              <label className="flex items-center gap-2">
                Ghi vào bảng lương tháng <Input type="month" value={month} onChange={(e) => setMonth(e.target.value)} className="!w-40 !py-1" />
              </label>
              <p className="text-[11px] text-ink/60">Tạo khoản Thưởng: “Tổng kết năm {data.year} – {meta.title}”.</p>
            </>
          )}
        </div>
        <div className="space-y-2 rounded-xl bg-cream p-3">
          <label className="flex items-center gap-2 font-semibold">
            <input type="checkbox" checked={isPublic} onChange={(e) => setIsPublic(e.target.checked)} className="accent-secondary" /> Công khai cho toàn nhân viên{data.scope !== "all" ? ` (${data.scopeName})` : ""}
          </label>
          {isPublic && <Input value={msg} onChange={(e) => setMsg(e.target.value)} placeholder={defMsg} maxLength={300} />}
          <p className="text-[11px] text-ink/60">{isPublic ? "Nhân viên thấy popup 1 lần khi mở app." : "Không hiện popup – chỉ ghi khoản thưởng (nếu có)."}</p>
        </div>
        {isPublic && (
          <div>
            <p className="mb-1 text-xs font-semibold text-ink/60">Xem trước popup</p>
            <AwardCard year={data.year} icon={meta.icon} title={meta.title} winners={chosen.map((r) => ({ name: r.name, rank: top.findIndex((x) => x.userId === r.userId) + 1 }))} message={msg.trim() || defMsg} />
          </div>
        )}
        {err && <Alert tone="red">{err}</Alert>}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose} disabled={busy}>Huỷ</Button>
          <Button onClick={submit} loading={busy} disabled={!chosen.length} loadingText="Đang công bố…">📣 Công bố</Button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
