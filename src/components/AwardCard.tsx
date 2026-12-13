const MEDAL = ["🥇", "🥈", "🥉"];
const vnd = (n: number) => `${Math.round(n).toLocaleString("vi-VN")}đ`;

/** Thẻ vinh danh (xem trước ở admin – giống popup bên nhân viên) */
export function AwardCard({ year, icon, title, winners, message, myBonus }: { year: string; icon: string; title: string; winners: { name: string; rank: number }[]; message: string; myBonus?: { amount: number; month: string } }) {
  return (
    <section className="overflow-hidden rounded-3xl bg-card text-center shadow-xl ring-1 ring-line">
      <div className="bg-gradient-to-br from-[#f7b733] to-[#fc4a1a] px-4 py-3 text-white">
        <div className="text-2xl">🏆 🎉 🏆</div>
        <div className="text-xs font-bold tracking-widest uppercase">Tổng kết năm {year}</div>
      </div>
      <div className="space-y-2 p-4">
        <p className="text-lg font-extrabold text-accent">{icon} {title}</p>
        <p className="flex flex-wrap justify-center gap-x-4 gap-y-1 text-base font-bold">
          {winners.map((w) => (
            <span key={w.name}>{w.rank ? (MEDAL[w.rank - 1] ?? `${w.rank}.`) : "🏅"} {w.name}</span>
          ))}
        </p>
        {message && <p className="text-sm text-ink/80">“{message}”</p>}
        {myBonus && (
          <p className="rounded-xl bg-good/10 px-3 py-2 text-sm font-semibold text-good">
            🎁 Bạn được thưởng {vnd(myBonus.amount)} – cộng vào lương tháng {myBonus.month.slice(5)}/{myBonus.month.slice(0, 4)}
          </p>
        )}
      </div>
    </section>
  );
}
