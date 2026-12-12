import Link from "next/link";
import { requireAdmin } from "@/lib/guards";
import { can } from "@/lib/permissions";
import { AdminLoginLog, AuditLog, ErrorLog, PendingPhoto, ShiftTemplate, Store, User } from "@/lib/models";
import { getSettings } from "@/lib/settings";
import { allowedWidgets } from "@/lib/dashboard-widgets";
import { adminDashHidden } from "@/lib/theme-server";
import { saveDashWidgets } from "../../actions/appearance";
import { REQUEST_KINDS } from "@/lib/request-notify";
import { AI_PHOTO_KEYS } from "@/lib/ai-photo";
import { prevMonth, viDateTime } from "@/lib/time";
import { ActionForm } from "@/components/ActionForm";
import { Alert, Badge, Card, Field, Input, LinkButton, PageTitle } from "@/components/ui";
import { disconnectDrive, saveAutoCheckout, saveAutoPenalty, saveConfig, saveGoodsEnabled, saveAiPhoto, savePhotoTempDb, saveProbationConfig, saveRequestChat, saveUserAppAccess } from "../../actions/settings";
import { autoPenaltySummary } from "@/lib/auto-penalty";
import CleanupCard from "./CleanupCard";
import { saveUserSelfPassword } from "../../actions/login-accounts";
import { lastAutoCleanup, latestCutoff, safeCutoff } from "@/lib/cleanup";

export const dynamic = "force-dynamic";

// dọn dữ liệu (xoá thư mục Drive) có thể chạy lâu
export const maxDuration = 60;

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ drive?: string; msg?: string }> }) {
  const admin = await requireAdmin();
  const isOwner = admin.kind === "OWNER";
  // chốt giờ công ca tối: Admin Tổng hoặc admin được cấp quyền (Quản lý admin → Chấm công)
  const canCutoff = can(admin, "attendance.cutoff");
  const sp = await searchParams;
  const s = await getSettings();
  // tháng mốc để dọn: từ (tháng này − 2) lùi về 24 tháng
  const cleanupMonths: string[] = [];
  for (let m = latestCutoff(), i = 0; i < 27; i++, m = prevMonth(m)) cleanupMonths.push(m); // gồm cả "xoá tháng này / tháng trước"
  const [logs, audits, pending, errors24] = isOwner
    ? await Promise.all([
        AdminLoginLog.find().sort({ createdAt: -1 }).limit(30).lean(),
        AuditLog.find().sort({ createdAt: -1 }).limit(50).lean(),
        PendingPhoto.countDocuments(),
        ErrorLog.countDocuments({ level: "error", lastAt: { $gte: new Date(Date.now() - 86_400_000) } }),
      ])
    : [[], [], 0, 0];
  // Tự động check-out hết ca tối: cơ sở + giờ kết thúc ca muộn nhất (gợi ý giờ check-out)
  const acStores = await Store.find({ active: { $ne: false } }).select("name autoCheckoutOn autoCheckoutTime").sort({ name: 1 }).lean();
  const lastShiftEnd = new Map<string, string>();
  for (const t of await ShiftTemplate.find({ active: true }).select("storeId startTime endTime").lean()) {
    const k = String(t.storeId);
    // ca qua đêm (kết thúc < bắt đầu) coi như muộn nhất; còn lại lấy giờ kết thúc lớn nhất
    const end = t.endTime < t.startTime ? `~${t.endTime}` : t.endTime;
    const cur = lastShiftEnd.get(k);
    if (!cur || end > cur) lastShiftEnd.set(k, end);
  }
  for (const [k, v] of lastShiftEnd) lastShiftEnd.set(k, v.replace("~", ""));
  // trang Tổng quan: khối được phép (theo quyền) + khối admin này đã tắt
  const widgets = allowedWidgets(admin);
  const dashOff = new Set(await adminDashHidden(admin.email).catch(() => []));

  return (
    <>
      <PageTitle>Cài đặt</PageTitle>
      <div className="grid gap-4 lg:grid-cols-2">
        <div id="tong-quan" className="scroll-mt-20">
          <Card title="🧭 Trang Tổng quan hiển thị gì">
            <p className="mb-2 text-xs text-ink/70">
              Chọn các khối muốn thấy ở trang Tổng quan – chỉ áp dụng cho <b>tài khoản của bạn</b>. Danh sách chỉ gồm khối bạn có quyền xem (theo quyền Admin Tổng cấp); khối
              không có quyền luôn ẩn.
            </p>
            <ActionForm action={saveDashWidgets} submitLabel="Lưu" successText="Đã lưu – mở Tổng quan để xem" className="space-y-1.5">
              {widgets.map((w) => (
                <label key={w.key} className={`flex items-start gap-2 text-sm ${w.label.startsWith("↳") ? "pl-5" : ""}`}>
                  <input type="checkbox" name="w" value={w.key} defaultChecked={!dashOff.has(w.key)} className="mt-0.5 h-4 w-4 accent-secondary" />
                  <span>
                    {w.label.replace(/^↳ /, "")}
                    {"hint" in w && w.hint && <span className="block text-xs text-ink/60">{w.hint}</span>}
                  </span>
                </label>
              ))}
            </ActionForm>
          </Card>
        </div>
        {isOwner && (
          <Card title="✨ Cài đặt AI">
            <p className="text-sm text-ink/70">
              Bật / tắt và giới hạn từng chức năng AI (kiểm soát token), nội dung Trợ lý cửa hàng, ngưỡng phát hiện bất thường.{" "}
              <Link className="text-accent underline" href="/admin/settings/ai">Mở Cài đặt AI →</Link>
            </p>
          </Card>
        )}

        {isOwner && (
          <Card title="❓ Help – Trợ giúp nhân viên">
            <p className="text-sm text-ink/70">
              Nội dung nút “?” trên app nhân viên: hướng dẫn sử dụng app (nhập từ file Word), quy trình làm việc theo vị trí (Bếp / Thu ngân / Ship / Đa năng), thông tin
              quán, các tình huống hay gặp (hỏi – đáp). Có xem trước.{" "}
              <Link className="text-accent underline" href="/admin/settings/help">Mở Cài đặt Help →</Link>
            </p>
          </Card>
        )}

        {isOwner && (
          <Card title="🎁 Có gì mới – giới thiệu tính năng">
            <p className="text-sm text-ink/70">
              Popup giới thiệu tính năng mới giữa màn hình: mỗi người chỉ thấy 1 lần, nhiều bản chưa xem → gộp thành slide. Soạn nội dung, ảnh, nút “Thử ngay”, xem
              trước và theo dõi ai đã xem.{" "}
              <Link className="text-accent underline" href="/admin/settings/announcements">Mở Có gì mới →</Link>
            </p>
          </Card>
        )}

        {isOwner && (
          <Card title="🐞 Log lỗi hệ thống">
            <p className="text-sm text-ink/70">
              {errors24 > 0 ? (
                <><b className="text-danger">{errors24} lỗi hệ thống</b> trong 24 giờ qua. </>
              ) : (
                <><b className="text-good">Không có lỗi hệ thống</b> trong 24 giờ qua. </>
              )}
              Mọi lỗi nhân viên / admin gặp khi thao tác, lỗi AI, Telegram, chạy tự động: chi tiết, chức năng, người gặp, thời gian. Tự xoá sau <b>{s.errorLogDays ?? 7} ngày</b> (đổi được).{" "}
              <Link className="text-accent underline" href="/admin/settings/errors">Mở Log lỗi →</Link>
            </p>
          </Card>
        )}

        {isOwner && (
          <Card title="🔒 Chính sách quyền riêng tư">
            <p className="text-sm text-ink/70">
              {(s.privacyVersion ?? 0) > 0 ? (
                <>Đang áp dụng <b>v{s.privacyVersion}</b>. </>
              ) : (
                <><b className="text-warn">Chưa phát hành.</b> </>
              )}
              Soạn bằng Markdown, xem trước rồi phát hành. Nhân viên đọc ở trang Chính sách, phải đồng ý khi đăng ký và khi có bản mới thì mới chấm công được.{" "}
              <Link className="text-accent underline" href="/admin/settings/privacy">Mở Quyền riêng tư →</Link>
            </p>
          </Card>
        )}

        {isOwner && (
          <Card title="📦 Nhận hàng các cơ sở">
            <ActionForm action={saveGoodsEnabled} submitLabel="Lưu" successText="Đã lưu">
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" name="goodsEnabled" defaultChecked={s.goodsEnabled !== false} className="mt-0.5 h-4 w-4" />
                <span>
                  <b>Bật chức năng Nhận hàng</b>
                  <span className="block text-xs text-ink/60">
                    Tắt → nhân viên không thấy nút “Nhận hàng” dưới Chốt ca, admin không nhập mới được (dữ liệu cũ vẫn giữ). Riêng phần AI đọc ảnh / tin bật tắt ở{" "}
                    <Link className="text-accent underline" href="/admin/settings/ai">Cài đặt AI</Link> → “Đọc tin nhắn nhận hàng”.
                  </span>
                </span>
              </label>
              <label className="mt-3 flex items-start gap-2 text-sm">
                <input type="checkbox" name="stockEnabled" defaultChecked={s.stockEnabled === true} className="mt-0.5 h-4 w-4" />
                <span>
                  <b>Bật Tồn kho (kiểm kho)</b> <span className="text-xs text-ink/60">– mặc định tắt</span>
                  <span className="block text-xs text-ink/60">
                    Nhân viên có thêm nút “Tồn kho” để báo số còn cuối ngày (gõ “tồn 3mn, 1nl…” / ảnh nhóm chat). Tổng hợp tháng khi đó tính tiêu thụ = tồn đầu + nhập − tồn cuối, thay vì chỉ theo số nhập.
                  </span>
                </span>
              </label>
            </ActionForm>
            <Link href="/admin/goods" className="mt-2 inline-block text-sm text-accent underline">Mở trang Nhận hàng →</Link>
          </Card>
        )}

        {isOwner && (
          <Card title="🤖 Đọc ảnh bằng AI">
            <p className="mb-2 text-xs text-ink/70">
              Bật / tắt nút <b>chụp ảnh / phiếu cho AI đọc</b> ở từng chức năng (nhân viên và admin). Tắt thì vẫn gõ tay / nhập số như thường. Giới hạn lượt dùng, tắt
              hẳn AI: Cài đặt AI.
            </p>
            <ActionForm action={saveAiPhoto} submitLabel="Lưu" successText="Đã lưu" className="space-y-1.5">
              {AI_PHOTO_KEYS.map((k) => (
                <label key={k.key} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" name="on" value={k.key} defaultChecked={!(s.aiPhotoOff as string[] | undefined)?.includes(k.key)} className="h-4 w-4 accent-secondary" />
                  {k.label}
                </label>
              ))}
            </ActionForm>
          </Card>
        )}
        {isOwner && (
          <Card title="📨 Nhóm Telegram nhận yêu cầu">
            <p className="mb-2 text-xs text-ink/70">
              Mọi yêu cầu chờ admin xác nhận gửi về nhóm này (không gửi nhóm chấm công nữa): đăng ký nhân viên mới, đổi thiết bị, sửa giờ / chấm bù, làm ngoài giờ, thử
              việc, nhờ làm hộ / đổi ca, đăng ký ca, khiếu nại lương. Thêm bot vào nhóm → lấy chat ID (dạng -100…) như nhóm chốt ca.
              {!s.requestChatId && !process.env.TELEGRAM_REQUEST_CHAT_ID && <b className="text-warn"> Chưa cài – tạm thời vẫn gửi nhóm chấm công của từng cơ sở.</b>}
            </p>
            <ActionForm action={saveRequestChat} submitLabel="Lưu & gửi thử" successText="Đã lưu – kiểm tra tin thử trong nhóm" className="space-y-3">
              <Field label="Chat ID nhóm yêu cầu"><Input name="requestChatId" defaultValue={s.requestChatId ?? ""} placeholder="-100…" className="!w-56" /></Field>
              <fieldset className="rounded-xl bg-cream p-3">
                <legend className="px-1 text-sm font-semibold text-accent">Báo vào nhóm các loại yêu cầu</legend>
                <div className="grid gap-1.5 sm:grid-cols-2">
                  {REQUEST_KINDS.map((k) => (
                    <label key={k.key} className="flex items-center gap-2 text-sm">
                      <input type="checkbox" name="kind" value={k.key} defaultChecked={!(s.requestNotifyOff as string[] | undefined)?.includes(k.key)} className="h-4 w-4 accent-secondary" />
                      {k.label}
                    </label>
                  ))}
                </div>
                <div className="mt-2 space-y-1.5 rounded-lg bg-card p-2.5 ring-1 ring-line">
                  <label className="flex items-start gap-2 text-sm">
                    <input type="checkbox" name="revenueGapOn" defaultChecked={s.revenueGapOn !== false} className="mt-0.5 h-4 w-4 accent-secondary" />
                    <span>
                      <b>💸 Tự động tạo yêu cầu phạt bù doanh thu</b>
                      <span className="block text-xs text-ink/60">
                        Ngày thiếu tiền (thực thu &lt; DT máy) lúc chốt ca / sửa DT máy / import KiotViet → yêu cầu chia theo ca chờ admin duyệt. Tắt = không tạo yêu cầu mới (yêu
                        cầu đang chờ vẫn giữ để xử lý).
                      </span>
                    </span>
                  </label>
                  <label className="flex flex-wrap items-center gap-2 pl-6 text-sm">
                    Khi ngày thiếu từ
                    <Input name="revenueGapMin" inputMode="numeric" defaultValue={String(s.revenueGapMin ?? 10000)} className="!w-28" /> đ
                  </label>
                </div>
                <p className="mt-1.5 text-xs text-ink/60">Bỏ tích = không báo Telegram loại đó (yêu cầu vẫn hiện trong mục Yêu cầu / Duyệt đăng ký để admin xử lý).</p>
              </fieldset>
            </ActionForm>
          </Card>
        )}
        {isOwner && (
          <Card title="Tài khoản admin">
            <p className="text-sm text-ink/70">
              Admin đăng nhập bằng <b>Gmail</b> (không còn mật khẩu chung). Thêm / duyệt / phân quyền admin ở mục{" "}
              <Link className="text-accent underline" href="/admin/admins">Quản lý admin</Link>.
            </p>
            <ActionForm action={saveUserAppAccess} submitLabel="Lưu" successText="Đã lưu" className="mt-3 space-y-3 border-t border-line pt-3">
              <p className="text-xs text-ink/60">
                Gmail admin đăng nhập luôn vào trang quản lý. Cho từng admin vào app nhân viên: tick “Cho vào app nhân viên” ở từng tài khoản trong{" "}
                <Link className="text-accent underline" href="/admin/admins">Quản lý admin</Link>. Nhân viên cần quản lý dùng role quản lý ở app nhân viên.
              </p>
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" name="ownerUserApp" defaultChecked={s.ownerUserApp === true} className="mt-0.5 h-4 w-4" />
                <span>
                  <b>Cho phép chính Admin Tổng vào app nhân viên</b>
                  <span className="block text-xs text-ink/60">Cần có hồ sơ nhân viên cho Gmail Admin Tổng (tạo ở Nhân viên → hồ sơ cho admin).</span>
                </span>
              </label>
            </ActionForm>
          </Card>
        )}

        <Card title="🔑 Đăng nhập nhân viên bằng tên đăng nhập / mật khẩu">
          <ActionForm action={saveUserSelfPassword} submitLabel="Lưu" successText="Đã lưu" className="space-y-3">
            <fieldset disabled={!isOwner} className="space-y-3">
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" name="userSelfPassword" defaultChecked={s.userSelfPassword === true} className="mt-0.5 h-4 w-4" />
                <span>
                  <b>Cho phép nhân viên tự tạo tên đăng nhập / mật khẩu</b>
                  <span className="block text-xs text-ink/60">
                    Bật: trang đăng nhập có “Đăng ký tài khoản mới”, và nhân viên Gmail tự thêm mật khẩu dự phòng ở Tài khoản. Mặc định tắt.
                  </span>
                </span>
              </label>
            </fieldset>
          </ActionForm>
          <ul className="mt-3 list-disc space-y-1 border-t border-line pt-3 pl-5 text-xs text-ink/70">
            <li>Tắt (mặc định): chỉ admin tạo được – dùng khi Gmail của nhân viên bị lỗi (Nhân viên → hồ sơ → Tài khoản đăng nhập).</li>
            <li>Mật khẩu ít nhất 6 ký tự, lưu dạng mã hoá (admin cũng không xem được) – quên thì admin đặt lại mật khẩu tạm.</li>
            <li>1 nhân viên có thể đăng nhập cả 2 cách (Gmail + tên đăng nhập) vào cùng 1 hồ sơ. Duyệt thiết bị vẫn như cũ.</li>
            <li>Sai mật khẩu 5 lần liên tiếp → khoá 15 phút.</li>
          </ul>
          {!isOwner && <p className="mt-2 text-xs text-ink/60">Chỉ Admin Tổng được thay đổi cài đặt này.</p>}
        </Card>

        {isOwner && (
          <Card title="Kết nối Google Drive (lưu ảnh chấm công)">
            {sp.drive === "ok" && <Alert tone="green">Đã kết nối Google Drive.</Alert>}
            {sp.drive && sp.drive !== "ok" && <Alert tone="red">Kết nối thất bại: {sp.msg || sp.drive}</Alert>}
            <div className="my-3 space-y-1 text-sm">
              <p>
                Trạng thái: {s.googleRefreshTokenEnc ? <Badge tone="green">Đã kết nối</Badge> : <Badge tone="red">Chưa kết nối</Badge>}
              </p>
              {s.googleAccountEmail && <p>Tài khoản: <b>{s.googleAccountEmail}</b></p>}
              {s.googleConnectedAt && <p className="text-xs text-ink/60">Kết nối lúc {viDateTime(s.googleConnectedAt)}</p>}
              {s.rootDriveFolderId && (
                <p><a className="text-accent underline" target="_blank" href={`https://drive.google.com/drive/folders/${s.rootDriveFolderId}`}>Mở thư mục ảnh trên Drive</a></p>
              )}
              {pending > 0 && <p className="text-warn">{pending} ảnh đang chờ upload lại lên Drive.</p>}
            </div>
            <div className="flex flex-wrap gap-2">
              <LinkButton href="/api/google/connect" prefetch={false}>{s.googleRefreshTokenEnc ? "Kết nối lại" : "Kết nối Google Drive"}</LinkButton>
              {s.googleRefreshTokenEnc && (
                <ActionForm action={disconnectDrive} submitLabel="Ngắt kết nối" variant="outline" successText="" confirm="Ngắt kết nối Drive? Ảnh mới sẽ được giữ tạm cho tới khi kết nối lại." className="inline-block" />
              )}
            </div>
            <p className="mt-2 text-xs text-ink/60">App chỉ xin quyền với các file do app tạo (drive.file).</p>
            <ActionForm action={savePhotoTempDb} submitLabel="Lưu" successText="Đã lưu" className="mt-3 space-y-2 border-t border-line pt-3">
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" name="photoTempDb" defaultChecked={s.photoTempDb !== false} className="mt-0.5 h-4 w-4 accent-secondary" />
                <span>
                  <b>Lưu ảnh tạm vào database</b> khi Drive lỗi / chưa kết nối
                  <span className="block text-xs text-ink/60">
                    Bật (mặc định): ảnh giữ tạm trong database, mỗi giờ tự đẩy lại lên Drive – xem được ảnh trong app. Tắt: không lưu tạm nữa (nhẹ database) – ảnh
                    chỉ đẩy thẳng lên Drive; Drive lỗi thì ảnh gốc chỉ còn ở tin nhắn nhóm chấm công Telegram (tin có ghi chú 📷).
                  </span>
                </span>
              </label>
            </ActionForm>
          </Card>
        )}

        <Card title="⏱ Tự động tính lại giờ công">
          <p className="text-sm text-ink/70">
            Cài đặt đã chuyển sang <Link className="text-accent underline" href="/admin/attendance#tinh-lai-gio-cong">Bảng chấm công → Tính lại giờ công</Link> (panel “Cài đặt tự động tính lại”).
          </p>
        </Card>

        <Card title="Cấu hình chấm công">
          <ActionForm action={saveConfig} submitLabel="Lưu cấu hình" successText="Đã lưu">
            <fieldset disabled={!isOwner} className="grid gap-3 sm:grid-cols-2">
              <Field label="Bước làm tròn (giờ)" hint="0,5 → 4h45' = 4,5h (làm tròn xuống)"><Input name="roundStepHours" defaultValue={s.roundStepHours} /></Field>
              <Field label="Dung sai làm tròn mốc 0,5 (phút)" hint="VD 3 → 3h27' tính 3,5h (thiếu ≤ 3' tới mốc :30)"><Input name="roundGraceMinutes" defaultValue={s.roundGraceMinutes} /></Field>
              <Field label="Dung sai làm tròn mốc 1 giờ (phút)" hint="VD 4 → 3h56' tính 4h (thiếu ≤ 4' tới mốc tròn giờ)"><Input name="roundGraceHourMinutes" defaultValue={s.roundGraceHourMinutes ?? s.roundGraceMinutes} /></Field>
              <Field label="Ngưỡng đi muộn (phút)"><Input name="lateThresholdMinutes" defaultValue={s.lateThresholdMinutes} /></Field>
              <Field label="Ngưỡng về sớm (phút)"><Input name="earlyThresholdMinutes" defaultValue={s.earlyThresholdMinutes} /></Field>
              <Field label="Chặn check-out trong (phút) sau check-in"><Input name="minCheckoutMinutes" defaultValue={s.minCheckoutMinutes} /></Field>
              <Field label="Coi là quên check-out sau (giờ)"><Input name="missingCheckoutHours" defaultValue={s.missingCheckoutHours} /></Field>
              <Field label="Số thiết bị tối đa / nhân viên" hint="Mặc định cho mọi nhân viên – đặt riêng / tắt nhận diện ở Chi tiết nhân viên → Thiết bị; tắt cả cơ sở ở Cơ sở → Cách chấm công"><Input name="maxDevicesPerUser" defaultValue={s.maxDevicesPerUser} /></Field>
              <Field label="Sai số GPS tối đa (m)"><Input name="maxGpsAccuracyM" defaultValue={s.maxGpsAccuracyM} /></Field>
              <Field label="Phiên admin hết hạn sau (ngày)"><Input name="adminSessionDays" defaultValue={s.adminSessionDays} /></Field>
            </fieldset>
            {isOwner && (
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" name="recompute" className="mt-0.5 accent-secondary" />
                <span>
                  Tính lại giờ công theo cách làm tròn mới cho <b>tháng này và tháng trước</b> (bỏ qua tháng đã chốt lương). Không tick = chỉ áp dụng cho lượt
                  chấm công mới.
                </span>
              </label>
            )}
            {!isOwner && <p className="text-xs text-ink/60">Chỉ Admin Tổng được thay đổi cấu hình.</p>}
          </ActionForm>

          <ActionForm action={saveAutoPenalty} submitLabel="Lưu phạt tự động" successText="Đã lưu – đã tính phạt theo dữ liệu hiện tại" className="mt-4 space-y-3 border-t border-line pt-4">
            <fieldset disabled={!isOwner} className="space-y-3">
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" name="autoPenaltyOn" defaultChecked={s.autoPenaltyOn === true} className="mt-0.5 h-4 w-4" />
                <span>
                  <b>Tự động phạt tiền</b> khi đi muộn, bỏ ca, quên chấm công
                  <span className="block text-xs text-ink/60">
                    Khoản phạt tự tạo ở Thưởng / phạt (ghi “phạt tự động”), tính vào bảng lương. Chạy mỗi giờ. Admin sửa giờ / duyệt bổ sung chấm công → khoản phạt tự cập nhật hoặc
                    xoá. Xoá một khoản phạt tự động = miễn phạt (không tạo lại). Tháng đã trả lương không bị đụng. Mức 0đ = không phạt loại đó.
                  </span>
                  {s.autoPenaltyOn && autoPenaltySummary(s) && <span className="mt-1 block text-xs font-semibold text-danger">Đang phạt: {autoPenaltySummary(s)}</span>}
                </span>
              </label>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Áp dụng cho sự kiện từ ngày" hint="Trống = từ ngày bật. Tối đa 40 ngày gần nhất"><Input type="date" name="autoPenaltyFrom" defaultValue={s.autoPenaltyFrom ?? ""} /></Field>
                <Field label="Đi muộn (đ / lượt)" hint={`Muộn quá ngưỡng ${s.lateThresholdMinutes} phút so với giờ bắt đầu ca`}><Input name="penaltyLateVnd" inputMode="numeric" defaultValue={s.penaltyLateVnd || 0} /></Field>
                <Field label="Đi muộn – cộng thêm (đ / phút muộn)" hint="VD 1000 → muộn 15' thêm 15.000đ"><Input name="penaltyLatePerMinVnd" inputMode="numeric" defaultValue={s.penaltyLatePerMinVnd || 0} /></Field>
                <Field label="Bỏ ca (đ / ca)" hint="Có lịch ca đã duyệt nhưng không chấm công – xét sau khi ca kết thúc 2 giờ"><Input name="penaltyNoShowVnd" inputMode="numeric" defaultValue={s.penaltyNoShowVnd || 0} /></Field>
                <Field label="Quên check-out (đ / lượt)" hint={`Quá ${s.missingCheckoutHours} giờ / hết ca + 4 giờ chưa check-out`}><Input name="penaltyMissingOutVnd" inputMode="numeric" defaultValue={s.penaltyMissingOutVnd || 0} /></Field>
                <Field label="Quên check-in (đ / lượt)" hint="Lượt do admin chấm hộ / duyệt yêu cầu bổ sung chấm công"><Input name="penaltyMissingInVnd" inputMode="numeric" defaultValue={s.penaltyMissingInVnd || 0} /></Field>
              </div>
            </fieldset>
          </ActionForm>

          <ActionForm action={saveProbationConfig} submitLabel="Lưu cài đặt thử việc" successText="Đã lưu" className="mt-4 space-y-3 border-t border-line pt-4">
            <div className="text-sm">
              <b>🟣 Thử việc</b>
              <span className="block text-xs text-ink/60">
                Nhân viên thử việc (lương 20.000đ/giờ): làm xong <b>3 ca đầu</b> → gửi admin cơ sở <b>Nhận / Không nhận</b> (không nhận = cho nghỉ việc). Trong lúc chờ vẫn chấm công
                bình thường, từ ca thứ 4 tính đủ giờ.
              </span>
            </div>
            <fieldset disabled={!isOwner} className="space-y-2">
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" name="probationTrialHalf" defaultChecked={s.probationTrialHalf !== false} className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  Tính <b>3 ca thử việc 50% giờ công</b>
                  <span className="block text-xs text-ink/60">Nhân viên thấy “Ca thử việc” ở 3 lượt chấm công đó. Bỏ tick = tính đủ giờ.</span>
                </span>
              </label>
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" name="probationMonthOn" defaultChecked={s.probationMonthOn !== false} className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  Có <b>tháng thử việc</b>
                  <span className="block text-xs text-ink/60">
                    Được nhận sau 3 ca vẫn thử việc 20.000đ/giờ tới hết 1 tháng → gửi admin “áp dụng lương 22.000đ/giờ từ ngày hết thử việc?” (Đồng ý / Chưa – gia hạn 1
                    tháng). Bỏ tick = được nhận là lên chính thức 22.000đ/giờ từ ca thứ 4.
                  </span>
                </span>
              </label>
            </fieldset>
          </ActionForm>

          <ActionForm action={saveAutoCheckout} submitLabel="Lưu chốt công ca tối" successText="Đã lưu" className="mt-4 space-y-3 border-t border-line pt-4">
            <div className="text-sm">
              <b>Chốt giờ công ca tối</b> – bật riêng từng cơ sở
              <span className="block text-xs text-ink/60">
                Hệ thống <b>không check-out hộ</b> – nhân viên vẫn phải tự bấm CHECK-OUT. Người <b>được xếp ca tối</b> (Tối, hoặc Chiều + Tối liền): check-out sau giờ chốt (VD
                23:20) → <b>chỉ tính công tới giờ chốt (23:00)</b>, giờ bấm thật vẫn lưu; tới giờ chốt + 2 tiếng (01:00) vẫn chưa check-out → ghi <b>QUÊN CHECK-OUT</b>, không
                tính công lượt đó (nhân viên gửi yêu cầu điều chỉnh). Người không được xếp ca tối (VD ca Sáng + Chiều, ca Chiều) còn trong ca lúc giờ chốt → ghi QUÊN CHECK-OUT
                ngay (không check-out được nữa). Nhóm chấm công Telegram nhận <b>1 tin gộp lúc giờ chốt + 2 tiếng (01:00)</b> liệt kê tất cả người quên check-out trong
                ngày; người bị ghi thì nút chấm công mờ 2 tiếng kèm lý do.
              </span>
            </div>
            {/* mỗi cơ sở 2 dòng: [tick + tên] / [Check-out lúc __:__ · gợi ý] – không ép chung 1 hàng (điện thoại bị đè chữ) */}
            <fieldset disabled={!canCutoff} className="min-w-0 divide-y divide-line rounded-xl ring-1 ring-line">
              {acStores.map((st) => {
                const id = String(st._id);
                return (
                  <div key={id} className="space-y-1.5 px-3 py-2.5">
                    <input type="hidden" name="storeIds" value={id} />
                    <label className="flex items-center gap-2 text-sm">
                      <input type="checkbox" name={`ac_on_${id}`} defaultChecked={st.autoCheckoutOn === true} className="h-4 w-4 shrink-0" />
                      <span className="font-semibold">{st.name}</span>
                    </label>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 pl-6 text-xs text-ink/70">
                      <label htmlFor={`ac_time_${id}`} className="shrink-0 whitespace-nowrap">
                        Chốt công lúc
                      </label>
                      <Input id={`ac_time_${id}`} type="time" name={`ac_time_${id}`} defaultValue={st.autoCheckoutTime || lastShiftEnd.get(id) || "23:00"} className="w-28 shrink-0" />
                      {lastShiftEnd.get(id) && <span className="text-[11px] text-ink/50">ca muộn nhất kết thúc {lastShiftEnd.get(id)}</span>}
                    </div>
                  </div>
                );
              })}
            </fieldset>
            <fieldset disabled={!isOwner} className="min-w-0 space-y-2 rounded-xl bg-cream px-3 py-2.5 ring-1 ring-line">
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" name="quietCheckinOn" defaultChecked={s.quietCheckinOn !== false} className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  <b>Giờ cấm check-in</b> (mọi cơ sở)
                  <span className="block text-xs text-ink/60">Trong khoảng này nút CHECK-IN mờ, không chấm công vào được. Check-out vẫn bấm được.</span>
                </span>
              </label>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 pl-6 text-xs text-ink/70">
                <label htmlFor="quietCheckinFrom" className="shrink-0">Từ</label>
                <Input id="quietCheckinFrom" type="time" name="quietCheckinFrom" defaultValue={s.quietCheckinFrom || "01:00"} className="w-28 shrink-0" />
                <label htmlFor="quietCheckinTo" className="shrink-0">đến</label>
                <Input id="quietCheckinTo" type="time" name="quietCheckinTo" defaultValue={s.quietCheckinTo || "06:00"} className="w-28 shrink-0" />
              </div>
              {!isOwner && <p className="pl-6 text-xs text-ink/60">Giờ cấm check-in áp dụng mọi cơ sở – chỉ Admin Tổng đổi được.</p>}
            </fieldset>
            {!canCutoff && (
              <p className="text-xs text-ink/60">Cần quyền &quot;Chốt giờ công ca tối&quot; (Admin Tổng cấp ở Quản lý admin) để thay đổi.</p>
            )}
          </ActionForm>
        </Card>

        {isOwner && (
          <Card title="Lịch sử đăng nhập admin">
            <ul className="max-h-80 space-y-1 overflow-auto text-xs">
              {logs.map((l) => (
                <li key={String(l._id)}>
                  {viDateTime(l.createdAt)} · {l.success ? <Badge tone="green">OK</Badge> : <Badge tone="red">Sai</Badge>} {l.displayName} · IP {l.ip}
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>
      {isOwner && <CleanupCard months={cleanupMonths} safe={safeCutoff()} autoCleanup={!!s.autoCleanup} lastAuto={await lastAutoCleanup().catch(() => null)} />}
      {isOwner && (
        <Card title="Nhật ký thao tác (50 gần nhất)">
          <div className="max-h-96 overflow-auto">
            <table className="tbs">
              <thead><tr><th>Thời gian</th><th>Người</th><th>Thao tác</th><th>Đối tượng</th></tr></thead>
              <tbody>
                {audits.map((a) => (
                  <tr key={String(a._id)}>
                    <td className="whitespace-nowrap text-xs">{viDateTime(a.createdAt)}</td>
                    <td className="text-xs">{a.actorName}</td>
                    <td className="text-xs">{a.action}</td>
                    <td className="text-xs">{a.targetType} {a.targetId}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-xs"><Link href="/admin" className="underline">← Tổng quan</Link></p>
        </Card>
      )}
    </>
  );
}
