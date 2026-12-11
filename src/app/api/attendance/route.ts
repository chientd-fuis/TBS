import { after, NextResponse } from "next/server";
import { notifyAttendance } from "@/lib/attendance-notify";
import { Types } from "mongoose";
import { z } from "zod";
import { getCurrentUser } from "@/lib/guards";
import { APPROVED_SHIFT, Attendance, Device, ShiftAssignment, Store } from "@/lib/models";
import { needsPrivacyConsent } from "@/lib/privacy";
import { getSettings } from "@/lib/settings";
import { checkDeviceForAttendance, clientInfo } from "@/lib/device";
import { ipAllowed, methodsOf } from "@/lib/checkin-methods";
import { distanceMeters } from "@/lib/calc";
import { assertNotLocked, computeFields, findShiftFor, isStaleOpen, openAttendance, payStoreOf, storeTz } from "@/lib/attendance";
import { audit } from "@/lib/audit";
import { savePhoto } from "@/lib/drive";
import { addDays, localDate, localMonth, localTime, viDate, weekdayVi } from "@/lib/time";
import { queueRequestNotice, storeShort } from "@/lib/request-notify";
import { APPROVE_PERM } from "@/lib/admin-stores";
import { dataUrlToBuffer, HttpError, jsonError } from "@/lib/api";
import { checkinLock, checkoutCap, runAutoCheckout } from "@/lib/auto-checkout";
import { maybeRemindEveningClosing } from "@/lib/closing-reminder";
import { flagOvertime } from "@/lib/overtime";
import { syncTrial } from "@/lib/probation";
import { autoRecalc } from "@/lib/hours-recalc-server";

const Body = z.object({
  // vị trí / ảnh chỉ gửi khi cơ sở bật cách chấm tương ứng
  lat: z.number().optional(),
  lng: z.number().optional(),
  accuracy: z.number().optional(),
  photo: z.string().optional(),
  fingerprint: z.string().max(128).optional(),
});

/** GET: trạng thái hiện tại (đang có lượt mở hay không). */
export async function GET() {
  const user = await getCurrentUser();
  if (!user || user.status !== "ACTIVE") return NextResponse.json({ error: "Chưa được duyệt" }, { status: 401 });
  const open = await openAttendance(user._id);
  const store = await Store.findById(user.storeId).lean();
  return NextResponse.json({
    open: open ? { checkInAt: open.checkInAt, shiftLabel: open.shiftLabel } : null,
    // không trả bán kính cho phép / toạ độ (nhân viên không cần biết)
    store: store ? { name: store.name, timezone: store.timezone, methods: methodsOf(store) } : null,
  });
}

/**
 * POST: chấm công (tự xác định check-in / check-out) – spec 4.2.
 * Thứ tự kiểm tra: thiết bị → vị trí / WiFi (theo cài đặt cơ sở) → khuôn mặt → ghi nhận (giờ server).
 */
export async function POST(req: Request) {
  try {
    const user = await getCurrentUser();
    if (!user) throw new HttpError(401, "Chưa đăng nhập");
    if (user.status !== "ACTIVE") throw new HttpError(403, "Tài khoản chưa được duyệt");
    const parsed = Body.safeParse(await req.json());
    if (!parsed.success) throw new HttpError(400, "Dữ liệu chấm công không hợp lệ");
    const b = parsed.data;
    const settings = await getSettings();
    // Chính sách quyền riêng tư có bản mới chưa đồng ý → chưa cho chấm công (popup đồng ý ở app)
    if (needsPrivacyConsent(settings, user))
      throw new HttpError(403, "Bạn cần đọc và đồng ý Chính sách quyền riêng tư trước khi chấm công – bấm “Đồng ý” ở thông báo trên màn hình.", { code: "PRIVACY" });

    // 0. Thiết bị
    const dev = await checkDeviceForAttendance(user._id);
    if (!dev.ok) {
      // spec 4.1.1: không khớp thiết bị → từ chối và ghi log
      await audit({ kind: "USER", name: user.email }, "attendance.device.rejected", { type: "User", id: String(user._id) }, null, { reason: dev.error });
      throw new HttpError(403, dev.error, { code: "DEVICE" });
    }
    if (b.fingerprint) {
      // Fingerprint đổi khi cập nhật trình duyệt/OS → chỉ ghi log để admin xem, không chặn
      const d = await Device.findOne({ deviceId: dev.deviceId }).select("fingerprintHash").lean();
      if (d?.fingerprintHash && d.fingerprintHash !== b.fingerprint)
        await audit({ kind: "USER", name: user.email }, "attendance.device.fingerprintChanged", { type: "Device", id: dev.deviceId });
    }

    const now = new Date(); // giờ server
    // nhân viên check-out ca tối ~23h → nhân tiện báo nhóm chốt ca nếu cơ sở chưa chốt ca Tối (sau 23:15, 3 phút / lần)
    after(() => maybeRemindEveningClosing());
    let open = await openAttendance(user._id);
    // Lượt mở từ hôm trước bị quên check-out (cron chưa kịp chạy) → đóng lại, lần bấm này là CHECK-IN mới
    // Cơ sở bật chốt công ca tối: lượt đang mở đã quá hạn check-out (ca tối 23:00 + 2 tiếng, ca khác 23:00) → ghi quên check-out trước
    if (open) {
      const st = await Store.findById(open.storeId).select("autoCheckoutOn").lean();
      if (st?.autoCheckoutOn) {
        await runAutoCheckout(now);
        open = await openAttendance(user._id);
      }
    }
    if (open && (await isStaleOpen(open, settings.missingCheckoutHours, now.getTime()))) {
      await Attendance.updateOne({ _id: open._id, status: "OPEN" }, { $set: { status: "MISSING_CHECKOUT", missedCheckout: true, missedNotified: false } });
      open = null;
    }
    // Không có lượt mở → kiểm tra khoá: vừa được tự check-out (2 tiếng) / giờ cấm check-in (mặc định 01:00–06:00)
    if (!open) {
      const lock = await checkinLock(user._id, await storeTz(user.storeId!), now);
      if (lock) throw new HttpError(lock.kind === "auto" ? 409 : 403, lock.message, { code: lock.kind === "auto" ? "AUTO_CHECKED_OUT" : "QUIET_HOURS" });
    }

    // 2. Xác định cơ sở chấm công theo cách xác thực của từng cơ sở (vị trí / WiFi) – xem lib/checkin-methods.ts
    const home = await Store.findById(user.storeId).lean();
    if (!home) throw new HttpError(400, "Bạn chưa thuộc cơ sở nào");
    const ip = (await clientInfo()).ip;
    const hasGps = b.lat != null && b.lng != null && b.accuracy != null;
    const distTo = (st: { lat?: number | null; lng?: number | null }) =>
      !hasGps || st.lat == null || st.lng == null ? Infinity : distanceMeters(b.lat!, b.lng!, st.lat, st.lng);
    const action = open ? "check-out" : "check-in";
    type Fail = { status: number; msg: string; code: string };
    /** null = cơ sở này cho chấm. Không nói bán kính / khoảng cách cho nhân viên. */
    const check = (st: typeof home): Fail | null => {
      const m = methodsOf(st);
      if (m.gps) {
        if (st.lat == null || st.lng == null) return { status: 400, msg: `${st.name} chưa được cấu hình vị trí – liên hệ admin`, code: "STORE" };
        if (!hasGps) return { status: 400, msg: "Cần bật vị trí (GPS) để chấm công", code: "NEED_GPS" };
        if (b.accuracy! > settings.maxGpsAccuracyM)
          return { status: 400, msg: `GPS chưa chính xác (sai số ${Math.round(b.accuracy!)}m). Ra chỗ thoáng và thử lại.`, code: "GPS_ACCURACY" };
        if (distTo(st) > (st.radiusM || 100)) return { status: 400, msg: `Hãy đến quán để ${action}.`, code: "OUT_OF_RANGE" };
      }
      if (m.wifi) {
        if (!st.wifiIps?.length) return { status: 400, msg: `${st.name} chưa cài đặt WiFi chấm công – liên hệ admin`, code: "STORE" };
        if (!ipAllowed(ip, st.wifiIps))
          return {
            status: 400,
            msg: `Hãy kết nối WiFi của quán${st.wifiName ? ` (${st.wifiName})` : ""} để ${action}. Tắt 4G / VPN / Chuyển tiếp bảo mật iCloud nếu đang bật.`,
            code: "WIFI",
          };
      }
      return null;
    };
    /** cơ sở có xác thực "đang có mặt tại quán" (vị trí hoặc WiFi) */
    const verified = (st: typeof home) => methodsOf(st).gps || methodsOf(st).wifi;
    const fail = (f: Fail) => new HttpError(f.status, f.msg, { code: f.code });

    let store: typeof home;
    if (open) {
      // check-out phải ở đúng cơ sở đã check-in
      store = (await Store.findById(open.storeId).lean()) ?? home;
      const f = check(store);
      if (f) throw fail(f.code === "OUT_OF_RANGE" ? { ...f, msg: `Hãy đến ${store.name} để check-out.` } : f);
    } else {
      // cơ sở gốc + cơ sở có CA HỖ TRỢ đã duyệt đúng khung giờ hiện tại
      const tzHome = home.timezone || "Asia/Ho_Chi_Minh";
      const today = localDate(now, tzHome);
      const supportIds = await ShiftAssignment.distinct("storeId", {
        userId: user._id,
        storeId: { $ne: home._id },
        date: { $in: [today, addDays(today, -1)] },
        ...APPROVED_SHIFT,
      });
      const supportStores = supportIds.length ? await Store.find({ _id: { $in: supportIds }, active: true }).lean() : [];
      const allowed: (typeof home)[] = [home];
      const scheduled = new Set<string>(); // cơ sở có ca hỗ trợ đã duyệt đúng khung giờ
      for (const st of supportStores)
        if (await findShiftFor(user._id, now, st.timezone || tzHome, st._id)) {
          allowed.push(st);
          scheduled.add(String(st._id));
        }
      // cơ sở khác CHƯA xếp ca: vẫn cho chấm nếu xác thực được đang có mặt (vị trí / WiFi) → gửi admin duyệt "Hỗ trợ cơ sở"
      for (const st of await Store.find({ active: true, _id: { $nin: allowed.map((x) => x._id) } }).lean()) if (verified(st)) allowed.push(st);
      const results = allowed.map((st) => ({ st, f: check(st) }));
      const isHome = (st: typeof home) => String(st._id) === String(home._id);
      // ưu tiên: cơ sở xác thực được có mặt → cơ sở có ca hỗ trợ (như trước) → cơ sở gốc → gần nhất
      const hit = results
        .filter((r) => !r.f)
        .sort(
          (x, y) =>
            Number(verified(y.st)) - Number(verified(x.st)) ||
            Number(scheduled.has(String(y.st._id))) - Number(scheduled.has(String(x.st._id))) ||
            Number(isHome(y.st)) - Number(isHome(x.st)) ||
            distTo(x.st) - distTo(y.st),
        )[0];
      if (!hit) throw fail(results[0].f!);
      store = hit.st;
    }
    const dist = distTo(store);
    const distance = Number.isFinite(dist) ? dist : undefined;
    const isSupport = String(store._id) !== String(home._id);

    // 3. Khuôn mặt: trình duyệt chỉ cho chụp khi phát hiện có khuôn mặt trong khung (không so khớp ảnh mẫu)
    if (methodsOf(store).face && !b.photo) throw new HttpError(400, "Cần chụp ảnh khuôn mặt để chấm công", { code: "NEED_FACE" });

    const tz = store.timezone || "Asia/Ho_Chi_Minh";
    const photoBuf = b.photo ? dataUrlToBuffer(b.photo) : null;
    const stamp = `${localDate(now, tz).replace(/-/g, "")}_${localTime(now, tz).replace(/:/g, "")}`;

    if (open) {
      // ---- CHECK-OUT ----
      const mins = (now.getTime() - open.checkInAt.getTime()) / 60000;
      if (mins < settings.minCheckoutMinutes)
        throw new HttpError(400, `Bạn vừa check-in lúc ${localTime(open.checkInAt, tz)} – chưa thể check-out ngay.`, {
          code: "TOO_SOON",
        });
      await assertNotLocked(payStoreOf(open), open.month, open.userId);
      // cơ sở bật chốt công ca tối: bấm check-out sau giờ chốt (VD 23:20) → chỉ tính công tới giờ chốt (23:00), lưu giờ bấm thật
      const capInfo = await checkoutCap(open, now);
      const outAt = capInfo?.cap ?? now;
      const photo = photoBuf
        ? await savePhoto(photoBuf, {
            storeId: String(store._id),
            userId: String(user._id),
            userFolderName: user.name || user.email,
            month: open.month,
            fileName: `${stamp}_out.jpg`,
            target: `attendance:${open._id}:out`,
          })
        : {};
      const fields = await computeFields({
        storeId: open.storeId,
        shiftAssignmentId: open.shiftAssignmentId,
        checkInAt: open.checkInAt,
        checkOutAt: outAt,
        extraHours: open.extraHours,
        payFactor: open.payFactor,
      });
      const updated = await Attendance.findOneAndUpdate(
        { _id: open._id, status: "OPEN" }, // điều kiện → bấm 2 lần không ghi đè
        {
          $set: {
            ...fields,
            checkOutAt: outAt,
            ...(capInfo
              ? {
                  actualCheckOutAt: now,
                  note: [open.note, `Bấm check-out ${localTime(now, tz).slice(0, 5)} – chỉ tính công tới ${capInfo.time} (chốt ca tối)`]
                    .filter(Boolean)
                    .join(" | "),
                }
              : {}),
            checkOutLat: b.lat,
            checkOutLng: b.lng,
            checkOutDistanceM: distance,
            checkOutIp: ip || undefined,
            checkOutPhotoId: photo.driveId,
            checkOutPendingPhotoId: photo.pendingId,
            checkOutDeviceId: dev.deviceId,
            
            status: "COMPLETED",
          },
        },
        { returnDocument: "after" },
      );
      if (!updated) throw new HttpError(409, "Lượt chấm công đã được check-out");
      // làm ngoài giờ (ra muộn > 30 phút / vào sớm làm tăng giờ công / ngoài ca) → chờ admin xác nhận, mặc định vẫn tính (báo nhóm chấm công sau)
      // lượt hỗ trợ chưa xếp ca: đã có yêu cầu "Hỗ trợ cơ sở" cho cả lượt → không tạo thêm "làm ngoài ca"
      const ot = updated.support?.status ? null : await flagOvertime(updated._id, tz, { employeeName: user.name || user.email, storeId: store._id, storeName: store.name });
      if (ot) after(ot.notify);
      // nhân viên thử việc: 3 ca đầu = ca thử việc (50% giờ công – nhân viên xem ở Lịch sử, không báo khi check-out), đủ 3 ca → gửi admin Nhận / Không nhận
      let rounded = updated.roundedHours;
      if (user.probation) {
        await syncTrial(user._id).catch((e: Error) => console.error("[trial]", e.message));
        const fresh = await Attendance.findById(updated._id).select("roundedHours trial").lean();
        if (fresh?.trial) rounded = fresh.roundedHours;
      }
      // Tính lại giờ công cả tháng của nhân viên này (cài đặt "ngay khi check-out" – mặc định)
      // chạy sau khi đã trả kết quả cho nhân viên (check-out không bị chậm)
      after(() => autoRecalc(user._id, updated.month));
      // thông báo nhóm chấm công (chạy sau khi đã trả kết quả cho nhân viên)
      after(() =>
        notifyAttendance(
          store._id,
          {
            action: "CHECK_OUT",
            storeName: store.name,
            employeeName: user.name || user.email,
            tz,
            workDate: updated.workDate,
            checkInAt: updated.checkInAt,
            checkOutAt: outAt,
            actualCheckOutAt: capInfo ? now : null,
            shiftLabel: updated.shiftLabel,
            outOfShift: updated.outOfShift,
            lateMinutes: updated.lateMinutes,
            earlyMinutes: updated.earlyMinutes,
            totalHours: updated.totalHours,
            roundedHours: rounded,
            supportFrom: isSupport ? home.name : null,
            photoLost: !!photo.lost,
          },
          photoBuf,
        ),
      );
      return NextResponse.json({
        action: "CHECK_OUT",
        time: localTime(outAt, tz),
        // bấm sau giờ chốt ca tối: giờ bấm thật + giờ chốt (app báo "chỉ tính công tới 23:00")
        cappedAt: capInfo ? capInfo.time : null,
        pressedAt: capInfo ? localTime(now, tz) : null,
        totalHours: updated.totalHours,
        roundedHours: rounded,
        earlyMinutes: updated.earlyMinutes,
        lateMinutes: updated.lateMinutes,
        shiftLabel: updated.shiftLabel,
        outOfShift: updated.outOfShift,
        storeName: store.name,
        support: isSupport,
        overtimeNote: ot?.staffText ?? null,
      });
    }

    // ---- CHECK-IN ----
    await assertNotLocked(home._id, localMonth(now, tz), user._id); // bảng lương ở cơ sở gốc
    const shift = await findShiftFor(user._id, now, tz, store._id);
    const unscheduledSupport = isSupport && !shift;
    const id = new Types.ObjectId();
    const photo = photoBuf
      ? await savePhoto(photoBuf, {
          storeId: String(store._id),
          userId: String(user._id),
          userFolderName: user.name || user.email,
          month: localMonth(now, tz),
          fileName: `${stamp}_in.jpg`,
          target: `attendance:${id}:in`,
        })
      : {};
    const fields = await computeFields({ storeId: store._id, shiftAssignmentId: shift?.a._id, checkInAt: now });
    try {
      await Attendance.create({
        _id: id,
        userId: user._id,
        storeId: store._id,
        homeStoreId: home._id,
        ...fields,
        shiftAssignmentId: shift?.a._id,
        shiftLabel: fields.shiftLabel ?? undefined,
        outOfShift: !shift,
        checkInAt: now,
        checkInLat: b.lat,
        checkInLng: b.lng,
        checkInDistanceM: distance,
        checkInIp: ip || undefined,
        checkInPhotoId: photo.driveId,
        checkInPendingPhotoId: photo.pendingId,
        checkInDeviceId: dev.deviceId,
        
        source: "SELF",
        status: "OPEN",
        // chấm ở cơ sở khác mà chưa được xếp ca hỗ trợ → chờ admin duyệt (mặc định vẫn tính công)
        ...(unscheduledSupport ? { support: { status: "PENDING" } } : {}),
      });
    } catch (e) {
      if ((e as { code?: number }).code === 11000) throw new HttpError(409, "Bạn đã check-in rồi");
      throw e;
    }
    if (unscheduledSupport)
      queueRequestNotice(
        store._id,
        [
          "🏪 HỖ TRỢ CƠ SỞ – CHƯA ĐƯỢC XẾP CA",
          `👤 Nhân viên: ${user.name || user.email} (cơ sở gốc ${storeShort(home.name)})`,
          `🏪 Đang làm tại: ${storeShort(store.name)}`,
          `📅 ${viDate(localDate(now, tz)).slice(0, 5)} (${weekdayVi(localDate(now, tz))}) · check-in ${localTime(now, tz).slice(0, 5)}`,
          "💰 Mặc định vẫn tính công – Từ chối thì lượt này 0 giờ.",
        ],
        { kind: "support", perm: APPROVE_PERM.support, where: "Yêu cầu → Hỗ trợ cơ sở để Duyệt / Từ chối" },
      );
    after(() =>
      notifyAttendance(
        store._id,
        {
          action: "CHECK_IN",
          storeName: store.name,
          employeeName: user.name || user.email,
          tz,
          workDate: fields.workDate!,
          checkInAt: now,
          shiftLabel: fields.shiftLabel ?? null,
          outOfShift: !shift,
          lateMinutes: fields.lateMinutes,
          supportFrom: isSupport ? home.name : null,
          photoLost: !!photo.lost,
        },
        photoBuf,
      ),
    );
    return NextResponse.json({
      action: "CHECK_IN",
      time: localTime(now, tz),
      lateMinutes: fields.lateMinutes,
      shiftLabel: fields.shiftLabel ?? null,
      outOfShift: !shift,
      storeName: store.name,
      support: isSupport,
    });
  } catch (e) {
    return jsonError(e, req);
  }
}
