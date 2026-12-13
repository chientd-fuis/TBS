import mongoose, { Schema, model, models, type InferSchemaType, type Model, Types } from "mongoose";

/* Mỗi model = 1 collection MongoDB (spec mục 6.2). Tiền VND lưu số nguyên. Thời gian lưu UTC. */

function getModel<T>(name: string, schema: Schema<T>): Model<T> {
  return (models[name] as Model<T>) || model<T>(name, schema);
}

/* ---------- Settings (1 document) ---------- */
const SettingsSchema = new Schema(
  {
    key: { type: String, default: "main", unique: true },
    adminPasswordHash: { type: String, default: "" },
    adminPasswordChangedAt: Date,
    adminSessionVersion: { type: Number, default: 1 },
    googleRefreshTokenEnc: { type: String, default: "" },
    googleAccountEmail: { type: String, default: "" },
    googleConnectedAt: Date,
    rootDriveFolderId: { type: String, default: "" },
    roundStepHours: { type: Number, default: 0.5 },
    roundGraceMinutes: { type: Number, default: 0 }, // dung sai lên mốc lẻ (VD :30)
    roundGraceHourMinutes: { type: Number }, // dung sai lên mốc tròn giờ (:00) – trống = dùng roundGraceMinutes
    lateThresholdMinutes: { type: Number, default: 5 },
    earlyThresholdMinutes: { type: Number, default: 5 },
    minCheckoutMinutes: { type: Number, default: 5 },
    missingCheckoutHours: { type: Number, default: 16 },
    maxDevicesPerUser: { type: Number, default: 1 },
    faceMatchThreshold: { type: Number, default: 0.5 },
    maxGpsAccuracyM: { type: Number, default: 100 },
    adminSessionDays: { type: Number, default: 7 },
    // Tài chính: nhóm Telegram "Quản lý doanh thu" (ảnh bill chi phí + báo cáo) – trống → TELEGRAM_FINANCE_CHAT_ID
    financeChatId: { type: String, default: "" },
    // nhóm Telegram nhận YÊU CẦU chờ admin xác nhận (lib/request-notify.ts) – trống → TELEGRAM_REQUEST_CHAT_ID → nhóm chấm công cơ sở
    requestChatId: { type: String, default: "" },
    // loại yêu cầu TẮT báo Telegram (REQUEST_KINDS trong lib/request-notify.ts) – mặc định rỗng = báo tất cả
    requestNotifyOff: { type: [String], default: [] },
    // bù doanh thu (lib/revenue-gap.ts): tạo yêu cầu phạt khi ngày THIẾU tiền từ mức này (đ)
    revenueGapMin: { type: Number, default: 10000 },
    revenueGapOn: { type: Boolean, default: true },
    // đọc ảnh bằng AI TẮT ở các màn này (lib/ai-photo.ts): closing | receive | return | stock – mặc định bật hết
    aiPhotoOff: { type: [String], default: [] },
    // ảnh chấm công: Drive lỗi → lưu tạm vào DB (PendingPhoto) chờ cron đẩy lại. Tắt → chỉ đẩy thẳng Drive, ảnh gốc vẫn gửi Telegram
    photoTempDb: { type: Boolean, default: true },
    financeReportDaily: { type: Boolean, default: true },
    financeReportWeekly: { type: Boolean, default: true },
    financeReportMonthly: { type: Boolean, default: true },
    financeAiComment: { type: Boolean, default: true }, // Gemini viết nhận xét trong báo cáo
    // Cài đặt AI (lib/ai.ts): bật/tắt + giới hạn từng chức năng, ngân sách token, nội dung Trợ lý cửa hàng
    ai: { type: Schema.Types.Mixed, default: {} },
    autoCleanup: { type: Boolean, default: false }, // tự dọn dữ liệu rác mỗi tháng (cron)
    // Nhận hàng: danh mục nguyên liệu dạng chữ (lib/goods.ts) – trống → danh mục mặc định
    goodsCatalog: { type: String, default: "" },
    goodsEnabled: { type: Boolean, default: true }, // Admin Tổng bật / tắt cả chức năng Nhận hàng
    stockEnabled: { type: Boolean, default: false }, // Tồn kho (kiểm kho) – mặc định tắt
    // App nhân viên cho Gmail admin (có hồ sơ nhân viên): mặc định chặn – đăng nhập luôn vào trang quản lý
    adminUserApp: { type: Boolean, default: false }, // admin (AdminAccount) được vào app nhân viên
    ownerUserApp: { type: Boolean, default: false }, // Admin Tổng được vào app nhân viên
    // Đăng nhập bằng tên đăng nhập / mật khẩu: nhân viên được tự tạo (đăng ký mới / tự thêm ở Tài khoản). Mặc định tắt → chỉ admin tạo.
    userSelfPassword: { type: Boolean, default: false },
    // Giờ cấm check-in (lib/auto-checkout.ts checkinLock): mặc định bật, 01:00–06:00 giờ cơ sở
    quietCheckinOn: { type: Boolean, default: true },
    quietCheckinFrom: { type: String, default: "01:00" },
    quietCheckinTo: { type: String, default: "06:00" },
    // Help (nút "?" app nhân viên – lib/help.ts): hướng dẫn app, quy trình theo vị trí, thông tin quán, tình huống hay gặp
    help: { type: Schema.Types.Mixed, default: {} },
    // Phạt tự động (lib/auto-penalty.ts) – mức 0đ = không phạt loại đó
    autoPenaltyOn: { type: Boolean, default: false },
    autoPenaltyFrom: { type: String, default: "" }, // YYYY-MM-DD: chỉ phạt sự kiện từ ngày này
    penaltyLateVnd: { type: Number, default: 0 }, // đi muộn: mức / lượt
    penaltyLatePerMinVnd: { type: Number, default: 0 }, // đi muộn: cộng thêm / phút muộn
    penaltyNoShowVnd: { type: Number, default: 0 }, // bỏ ca: có lịch, không chấm công
    penaltyMissingOutVnd: { type: Number, default: 0 }, // quên check-out
    penaltyMissingInVnd: { type: Number, default: 0 }, // quên check-in: admin chấm hộ / duyệt yêu cầu bổ sung chấm công
    // Thử việc (lib/probation.ts)
    probationMonthOn: { type: Boolean, default: true }, // có tháng thử việc (20k/h, hết tháng hỏi admin lên 22k) – tắt: nhận sau 3 ca là chính thức luôn
    probationTrialHalf: { type: Boolean, default: true }, // 3 ca thử việc tính 50% giờ công – tắt: tính đủ
    // Chính sách quyền riêng tư (lib/privacy.ts): Admin Tổng soạn Markdown ở Cài đặt → Quyền riêng tư.
    // privacyVersion 0 = chưa phát hành (không bắt nhân viên đồng ý). Phát hành bản mới → nhân viên phải đồng ý lại mới chấm công được.
    privacyMd: { type: String, default: "" },
    privacyVersion: { type: Number, default: 0 },
    privacyPublishedAt: Date,
    privacyUpdatedAt: Date,
    // Log lỗi hệ thống (Cài đặt → Log lỗi hệ thống): giữ bao nhiêu ngày rồi tự xoá
    errorLogDays: { type: Number, default: 7 },
    // Tính lại giờ công (Bảng chấm công → Tính lại giờ công): giờ thực tế − giờ chấm công > ngưỡng → cộng +0,5h cho ca thiếu ít phút
    // mode: monthEnd = 23:59 ngày cuối tháng cho cả tháng (mặc định; ngày 1–4 tháng sau tính lại lần nữa cho lượt sửa muộn)
    //       · checkout = ngay khi nhân viên check-out / admin sửa chấm công · off = chỉ khi admin bấm. (nightly / monthly: giá trị cũ → coi như monthEnd)
    hoursRecalcMode: { type: String, enum: ["monthEnd", "checkout", "off", "nightly", "monthly"], default: "monthEnd" },
    hoursRecalcThreshold: { type: Number, default: 1 }, // chênh > số giờ này mới tính; tính tới khi chênh còn ≤ số này
    hoursRecalcMaxShort: { type: Number, default: 23 }, // chỉ cộng ca thiếu tối đa bấy nhiêu phút tới mốc làm tròn kế tiếp
  },
  { timestamps: true },
);
export type SettingsDoc = InferSchemaType<typeof SettingsSchema>;
export const Settings = getModel("Settings", SettingsSchema);

/* ---------- Store ---------- */
const StoreSchema = new Schema(
  {
    code: { type: String, required: true, unique: true },
    name: { type: String, required: true },
    address: { type: String, default: "" },
    lat: Number,
    lng: Number,
    radiusM: { type: Number, default: 100 },
    // cách xác thực khi chấm công (bật nhiều → phải qua tất cả) – xem lib/checkin-methods.ts
    checkFace: { type: Boolean, default: true }, // LV1 chụp ảnh chân dung khi chấm công
    faceDetect: { type: Boolean, default: true }, // LV2 nhận diện khuôn mặt: phải thấy mặt người trong khung mới chụp được (cần bật LV1)
    checkGps: { type: Boolean, default: true }, // vị trí trong bán kính
    checkWifi: { type: Boolean, default: false }, // phải dùng WiFi quán (so IP Internet của quán)
    deviceCheck: { type: Boolean, default: true }, // nhận diện thiết bị: tắt → nhân viên cơ sở này không cần duyệt thiết bị
    wifiName: { type: String, default: "" }, // tên WiFi hiển thị cho nhân viên
    wifiIps: { type: [String], default: [] }, // IP public của WiFi quán (IPv4 / dải IPv6 /64)
    timezone: { type: String, default: "Asia/Ho_Chi_Minh" },
    driveFolderId: { type: String, default: "" },
    telegramChatId: { type: String, default: "" }, // nhóm Telegram nhận ảnh chốt ca (trống → dùng TELEGRAM_CHAT_ID)
    telegramGoodsChatId: { type: String, default: "" }, // nhóm nhận hàng / tồn kho (trống → TELEGRAM_GOODS_CHAT_ID → nhóm chốt ca)
    telegramAttendanceChatId: { type: String, default: "" }, // nhóm chấm công: báo check-in/out (trống → TELEGRAM_ATTENDANCE_CHAT_ID)
    // Google Sheet doanh thu (template: Ngày | DT | Tài khoản | Tiền mặt | CP trong két | Shopee | Chênh lệch | DT thực tế | Ghi chú)
    revenueSheetId: { type: String, default: "" },
    revenueTabPattern: { type: String, default: "T{m}" }, // tên tab theo tháng: {m} {mm} {yyyy}
    revenueFirstRow: { type: Number, default: 3 }, // dòng của ngày 1
    // mẫu cột: GRAB_COL (B–G + ghi chú J, mặc định cơ sở mới) | LEGACY (B–F, Grab gộp Shopee, ghi chú I)
    revenueSheetLayout: { type: String, enum: ["GRAB_COL", "LEGACY"], default: "GRAB_COL" },
    // % phí sàn trừ vào doanh thu khi tính lãi lỗ
    grabFeePct: { type: Number, default: 0 },
    shopeeFeePct: { type: Number, default: 0 },
    // Tự động check-out khi hết ca tối (lib/auto-checkout.ts): nhân viên còn đang trong ca lúc autoCheckoutTime → hệ thống check-out
    // đúng giờ đó + báo nhóm chấm công. Bật / tắt riêng từng cơ sở ở Cài đặt → Cấu hình chấm công.
    autoCheckoutOn: { type: Boolean, default: false },
    autoCheckoutTime: { type: String, default: "23:00" }, // HH:mm giờ cơ sở
    active: { type: Boolean, default: true },
  },
  { timestamps: true },
);
export type StoreDoc = InferSchemaType<typeof StoreSchema> & { _id: Types.ObjectId };
export const Store = getModel("Store", StoreSchema);

/* ---------- User (nhân viên) ---------- */
export const USER_STATUS = ["NEW", "PENDING", "ACTIVE", "REJECTED", "INACTIVE"] as const;
const UserSchema = new Schema(
  {
    email: { type: String, required: true, unique: true, lowercase: true },
    googleName: String,
    avatar: String,
    name: { type: String, default: "" },
    phone: { type: String, default: "" },
    bankName: { type: String, default: "" },
    bankAccountEnc: { type: String, default: "" }, // STK mã hoá AES
    hourlyWage: { type: Number, default: 0 },
    // hình thức lương hiện tại (lịch sử theo tháng: SalaryHistory) – HOURLY = part-time theo giờ, FULLTIME = lương cứng / tháng
    payType: { type: String, enum: ["HOURLY", "FULLTIME"], default: "HOURLY" },
    monthlySalary: { type: Number, default: 0 },
    paidLeaveDays: { type: Number, default: 0 }, // full-time: số ngày nghỉ có lương / tháng
    // hồ sơ nhân viên của 1 admin (cùng Gmail) – để admin có dòng trong bảng lương
    adminStaff: { type: Boolean, default: false },
    // Thử việc (lib/probation.ts): lương 20k/h, không Chốt ca / Nhận hàng / Tồn kho, app màu hồng tím.
    //  · 3 ca đầu = ca thử việc (50% giờ công) → gửi admin Nhận / Không nhận (ProbationRequest TRIAL)
    //  · hết 1 tháng thử việc (Cài đặt bật) → gửi admin "áp dụng lương 22k?" (ProbationRequest MONTH)
    probation: { type: Boolean, default: false },
    probationStart: String, // YYYY-MM-DD bắt đầu thử việc
    probationReview: { type: Boolean, default: false }, // (cũ) hết tháng chưa đủ 10 ca – nay thay bằng yêu cầu MONTH
    probationEndedAt: Date,
    // 3 ca thử việc: ON = đang làm 3 ca đầu · PENDING = đủ 3 ca, chờ admin Nhận / Không nhận · DONE = đã nhận
    // trống = nhân viên thử việc từ trước khi có chức năng này (không áp dụng 3 ca thử việc)
    trialStage: { type: String, enum: ["ON", "PENDING", "DONE"] },
    status: { type: String, enum: USER_STATUS, default: "NEW" },
    rejectReason: String,
    storeId: { type: Schema.Types.ObjectId, ref: "Store" },
    // nhận diện thiết bị riêng từng nhân viên (lib/device.ts): tắt → không cần duyệt thiết bị, dùng máy nào cũng chấm công được
    deviceCheckOff: { type: Boolean, default: false },
    maxDevices: Number, // số thiết bị tối đa riêng; trống = theo Cài đặt chung (maxDevicesPerUser)
    joinedAt: Date,
    // ngày đi làm đầu tiên (YYYY-MM-DD) – lưu khi dọn chấm công cũ để vẫn tính được thâm niên
    firstWorkDate: String,
    registeredAt: Date,
    consentFaceAt: Date,
    // phiên bản Chính sách quyền riêng tư nhân viên đã đồng ý (Settings.privacyVersion) + lúc đồng ý
    privacyVersion: { type: Number, default: 0 },
    privacyConsentAt: Date,
    // quyền quản lý admin cấp cho nhân viên (lib/permissions.ts): schedule | bonus | cover
    // nhân viên admin tự tạo, không có Gmail đăng nhập (VD đã nghỉ việc – để nhập chấm công / tính lương tháng cũ)
    noLogin: { type: Boolean, default: false },
    // Đăng nhập bằng tên đăng nhập / mật khẩu (lib/password.ts) – song song Gmail, cùng 1 hồ sơ
    username: { type: String, lowercase: true, trim: true, unique: true, sparse: true },
    passwordHash: String, // scrypt – không xem lại được
    mustChangePassword: { type: Boolean, default: false }, // mật khẩu tạm admin cấp → bắt đổi lần đầu
    passwordChangedAt: Date, // đổi mật khẩu → phiên đăng nhập bằng mật khẩu cũ hết hiệu lực
    pwFails: { type: Number, default: 0 },
    pwLockUntil: Date,
    managerPerms: { type: [String], default: [] },
    managerStoreIds: { type: [Schema.Types.ObjectId], default: [] }, // cơ sở được quản lý thêm (ngoài cơ sở gốc)
    // màu giao diện app nhân viên (Tài khoản → Màu giao diện; lib/themes.ts). Thử việc luôn màu tím, bỏ qua trường này.
    theme: { type: String, enum: ["default", "red", "pink", "jade", "blue", "dark"], default: "default" },
    // Tài khoản → Màu giao diện: chế độ Gọn (giao diện mới, lib/themes.ts uiClass) + mức hiệu ứng chuyển động
    uiCompact: { type: Boolean, default: false },
    uiMotion: { type: String, enum: ["FULL", "LIGHT", "OFF"], default: "FULL" },
  },
  { timestamps: true },
);
export type UserDoc = InferSchemaType<typeof UserSchema> & { _id: Types.ObjectId };
export const User = getModel("User", UserSchema);

/* ---------- FaceProfile ---------- */
const FaceProfileSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, unique: true },
    descriptor: { type: [Number], required: true },
    imageDriveId: String,
    pendingPhotoId: { type: Schema.Types.ObjectId, ref: "PendingPhoto" },
  },
  { timestamps: true },
);
export const FaceProfile = getModel("FaceProfile", FaceProfileSchema);

/* ---------- Device ---------- */
const DeviceSchema = new Schema(
  {
    deviceId: { type: String, required: true, unique: true }, // 1 thiết bị chỉ thuộc 1 user
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    fingerprintHash: String,
    userAgent: String,
    os: String,
    browser: String,
    model: String,
    status: { type: String, enum: ["PENDING", "APPROVED", "REVOKED", "REJECTED"], default: "PENDING" },
    possibleOldDeviceId: String, // gợi ý: fingerprint trùng thiết bị cũ
    requestedAt: Date, // nhân viên bấm "Yêu cầu đổi thiết bị"
    approvedBy: String,
    approvedAt: Date,
    firstSeenAt: { type: Date, default: Date.now },
    lastSeenAt: { type: Date, default: Date.now },
  },
  { timestamps: true },
);
export type DeviceDoc = InferSchemaType<typeof DeviceSchema> & { _id: Types.ObjectId };
export const Device = getModel("Device", DeviceSchema);

/* ---------- LoginLog (nhân viên) ---------- */
const LoginLogSchema = new Schema({
  userId: { type: Schema.Types.ObjectId, ref: "User", index: true },
  deviceId: String,
  fingerprintHash: String,
  ip: String,
  userAgent: String,
  createdAt: { type: Date, default: Date.now, expires: 180 * 86_400 }, // TTL: tự xoá sau 180 ngày
});
export const LoginLog = getModel("LoginLog", LoginLogSchema);

/* ---------- Shift ---------- */
const ShiftTemplateSchema = new Schema(
  {
    storeId: { type: Schema.Types.ObjectId, ref: "Store", required: true, index: true },
    name: { type: String, required: true },
    startTime: { type: String, required: true }, // HH:mm
    endTime: { type: String, required: true }, // HH:mm (nhỏ hơn start → qua đêm)
    minStaff: { type: Number, default: 0 }, // tối thiểu – dưới mức này cảnh báo "Thiếu người"
    targetStaff: { type: Number, default: 0 }, // định mức – dưới mức này cảnh báo "Ít người"; xếp tự động lấp tới mức này
    // định mức riêng từng ngày (VD áp dụng gợi ý AI cho 1 tuần) – có thì thay targetStaff cho ngày đó
    staffByDate: { type: [{ date: String, target: Number, _id: false }], default: [] },
    active: { type: Boolean, default: true },
  },
  { timestamps: true },
);
export type ShiftTemplateDoc = InferSchemaType<typeof ShiftTemplateSchema> & { _id: Types.ObjectId };
export const ShiftTemplate = getModel("ShiftTemplate", ShiftTemplateSchema);

const ShiftAssignmentSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    storeId: { type: Schema.Types.ObjectId, ref: "Store", required: true },
    shiftTemplateId: { type: Schema.Types.ObjectId, ref: "ShiftTemplate", required: true },
    date: { type: String, required: true }, // YYYY-MM-DD
    // snapshot giờ ca tại thời điểm xếp
    startTime: String,
    endTime: String,
    shiftName: String,
    // PENDING = nhân viên đăng ký, chờ duyệt · APPROVED = ca chính thức · REJECTED = bị từ chối
    // (bản ghi cũ không có status được coi là APPROVED)
    status: { type: String, enum: ["PENDING", "APPROVED", "REJECTED"], default: "APPROVED" },
    source: { type: String, enum: ["REQUEST", "MANUAL", "AUTO", "BULK"], default: "MANUAL" },
    decidedBy: String,
    decidedAt: Date,
  },
  { timestamps: true },
);
ShiftAssignmentSchema.index({ userId: 1, date: 1 });
ShiftAssignmentSchema.index({ storeId: 1, date: 1 });
ShiftAssignmentSchema.index({ storeId: 1, status: 1, date: 1 });
ShiftAssignmentSchema.index({ userId: 1, date: 1, shiftTemplateId: 1 }, { unique: true });
export type ShiftAssignmentDoc = InferSchemaType<typeof ShiftAssignmentSchema> & { _id: Types.ObjectId };
export const ShiftAssignment = getModel("ShiftAssignment", ShiftAssignmentSchema);
/** Điều kiện lọc ca chính thức (đã duyệt) – dùng cho chấm công, dashboard, xuất Excel. */
export const APPROVED_SHIFT = { status: { $nin: ["PENDING", "REJECTED"] } } as const;

/* ---------- Lịch sử đăng ký ca (Xếp ca → Lịch sử đăng ký tuần này) – tự xoá sau 14 ngày (lib/shift-reg-log.ts) ---------- */
const ShiftRegLogItem = new Schema({ date: String, tplId: String, name: String }, { _id: false });
const ShiftRegLogSchema = new Schema({
  storeId: { type: Schema.Types.ObjectId, ref: "Store", required: true },
  userId: { type: Schema.Types.ObjectId, ref: "User", required: true }, // nhân viên của các ca trong dòng này
  weekStart: { type: String, required: true }, // thứ 2 của tuần (YYYY-MM-DD)
  // SUBMIT = nhân viên gửi / sửa đăng ký (add / remove) · APPROVE / REJECT = duyệt / từ chối · ASSIGN = admin xếp (gồm Xếp lại) · REMOVE = admin bỏ khỏi ca
  kind: { type: String, enum: ["SUBMIT", "APPROVE", "REJECT", "ASSIGN", "REMOVE"], required: true },
  by: String, // tên người thao tác
  byStaff: Boolean, // true = chính nhân viên
  add: { type: [ShiftRegLogItem], default: undefined },
  remove: { type: [ShiftRegLogItem], default: undefined },
  at: { type: Date, default: Date.now, expires: 14 * 86_400 }, // TTL 14 ngày
});
ShiftRegLogSchema.index({ storeId: 1, weekStart: 1, at: -1 });
export const ShiftRegLog = getModel("ShiftRegLog", ShiftRegLogSchema);

/* ---------- Yêu cầu đăng ký ca (admin nhắc nhân viên đăng ký ca cho 1 tuần) ---------- */
const ShiftRegRequestSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    storeId: { type: Schema.Types.ObjectId, ref: "Store", required: true },
    weekStart: { type: String, required: true }, // YYYY-MM-DD (thứ 2)
    // OPEN = đang chờ nhân viên đăng ký · DONE = đã gửi đăng ký · OFF = nhân viên báo nghỉ cả tuần
    status: { type: String, enum: ["OPEN", "DONE", "OFF"], default: "OPEN" },
    requestedBy: String,
    requestedAt: { type: Date, default: Date.now },
    respondedAt: Date,
  },
  { timestamps: true },
);
ShiftRegRequestSchema.index({ userId: 1, weekStart: 1 }, { unique: true });
ShiftRegRequestSchema.index({ storeId: 1, weekStart: 1 });
export const ShiftRegRequest = getModel("ShiftRegRequest", ShiftRegRequestSchema);

/* ---------- Attendance (bảng chấm công) ---------- */
const AttendanceSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    storeId: { type: Schema.Types.ObjectId, ref: "Store", required: true }, // cơ sở làm việc thực tế
    // cơ sở gốc của nhân viên (trả lương). Khác storeId = đi HỖ TRỢ cơ sở khác. Bản ghi cũ không có → = storeId
    homeStoreId: { type: Schema.Types.ObjectId, ref: "Store" },
    workDate: { type: String, required: true }, // YYYY-MM-DD theo giờ cơ sở (ngày check-in)
    month: { type: String, required: true }, // YYYY-MM
    shiftAssignmentId: { type: Schema.Types.ObjectId, ref: "ShiftAssignment" },
    shiftLabel: String,
    checkInAt: { type: Date, required: true },
    checkOutAt: Date,
    checkInLat: Number,
    checkInLng: Number,
    checkOutLat: Number,
    checkOutLng: Number,
    checkInDistanceM: Number,
    checkOutDistanceM: Number,
    checkInIp: String,
    checkOutIp: String,
    checkInPhotoId: String, // Drive fileId
    checkOutPhotoId: String,
    checkInPendingPhotoId: { type: Schema.Types.ObjectId, ref: "PendingPhoto" },
    checkOutPendingPhotoId: { type: Schema.Types.ObjectId, ref: "PendingPhoto" },
    checkInDeviceId: String,
    checkOutDeviceId: String,
    faceScoreIn: Number,
    faceScoreOut: Number,
    totalHours: Number,
    roundedHours: Number, // giờ tính công = làm tròn + extraHours
    extraHours: { type: Number, default: 0 }, // admin cộng thêm cho lượt này (VD +0,5h) – đã gồm trong roundedHours
    // TÍNH LẠI GIỜ CÔNG (lib/hours-recalc*.ts): app tự cộng +0,5h cho ca bị làm tròn xuống chỉ thiếu vài phút – đã gồm trong roundedHours.
    // autoBase = giờ tính công trước khi cộng. computeFields (mọi lần tính lại giờ công) xoá 2 trường này → sửa giờ là bỏ phần tự cộng cũ.
    autoPlus: { type: Number, default: 0 },
    autoBase: Number,
    lateMinutes: { type: Number, default: 0 },
    earlyMinutes: { type: Number, default: 0 },
    outOfShift: { type: Boolean, default: false },
    source: { type: String, enum: ["SELF", "ADMIN_MANUAL", "REQUEST"], default: "SELF" },
    createdByAdminName: String,
    manualReason: String,
    status: { type: String, enum: ["OPEN", "COMPLETED", "MISSING_CHECKOUT"], default: "OPEN" },
    missedCheckout: { type: Boolean, default: false }, // đã từng bị đánh dấu quên check-out (giữ lại kể cả khi admin bổ sung giờ ra) → phạt tự động
    autoCheckout: { type: Boolean, default: false }, // (cũ) hệ thống tự check-out lúc hết ca tối – nay không dùng nữa, nhân viên phải tự check-out
    // bấm check-out sau giờ chốt công ca tối (VD 23:20 > 23:00) → checkOutAt = 23:00 (chỉ tính công tới đó), giờ bấm thật lưu ở đây
    actualCheckOutAt: Date,
    // quá hạn check-out (cơ sở bật chốt công ca tối): ca khác 23:00, ca tối 23:00 + 2 tiếng → hệ thống ghi QUÊN CHECK-OUT lúc này
    cutoffMissingAt: Date,
    // lượt quên check-out chờ báo nhóm chấm công: false = chưa báo (gom báo 1 tin lúc giờ chốt + 2 tiếng, VD 01:00), true = đã báo.
    // Không có default: lượt cũ (trước khi có trường này) không bị báo lại.
    missedNotified: Boolean,
    // CA THỬ VIỆC (lib/probation.ts): 3 lượt đầu của nhân viên thử việc – giờ công × payFactor (mặc định 0,5 = 50%)
    trial: Boolean,
    payFactor: Number, // hệ số giờ công (trống = 1); computeFields nhân vào giờ tính công (không nhân giờ admin cộng thêm)
    trialManual: Boolean, // admin tự tích / bỏ "Ca thử việc" (duyệt yêu cầu / sửa ca) → syncTrial không tự đổi lượt này
    // Làm NGOÀI GIỜ (lib/overtime.ts) – mặc định VẪN TÍNH công, chờ admin xác nhận:
    //  · ra muộn: check-out quá giờ hết ca được xếp > 30 phút (minutes)
    //  · vào sớm: check-in trước giờ ca làm tăng giờ công (earlyInMinutes)
    //  · ngoài ca: không có ca được xếp (outOfShift) – cả lượt
    // Từ chối → bỏ đúng phần đó: giờ vào = đầu ca / giờ ra = hết ca / ngoài ca = 0 giờ; giờ thật lưu ở actualInAt / actualOutAt
    overtime: {
      type: new Schema(
        {
          minutes: Number, // số phút quá giờ hết ca (0 = không ra muộn)
          earlyInMinutes: Number, // số phút vào sớm trước giờ ca (0 = không)
          outOfShift: Boolean, // lượt không có ca được xếp
          deltaHours: Number, // giờ công ngoài giờ đang được tính (từ chối thì trừ)
          shiftStart: Date, // giờ bắt đầu khối ca được xếp
          shiftEnd: Date, // giờ hết khối ca được xếp
          shiftLabel: String,
          status: { type: String, enum: ["PENDING", "APPROVED", "REJECTED"] },
          actualInAt: Date,
          actualOutAt: Date,
          decidedBy: String,
          decidedAt: Date,
          reply: String,
        },
        { _id: false },
      ),
      default: undefined,
    },
    // HỖ TRỢ CƠ SỞ CHƯA XẾP CA (api/attendance): check-in ở cơ sở khác cơ sở gốc mà không có ca hỗ trợ đã duyệt
    // → vẫn cho chấm, gửi admin duyệt. Mặc định VẪN TÍNH công; Từ chối → lượt này 0 giờ (payFactor = 0).
    support: {
      type: new Schema(
        {
          status: { type: String, enum: ["PENDING", "APPROVED", "REJECTED"] },
          decidedBy: String,
          decidedAt: Date,
          reply: String,
        },
        { _id: false },
      ),
      default: undefined,
    },
    note: String, // ghi chú nội bộ (admin xem): "Sửa bởi …"
    staffNote: String, // ghi chú admin để lại cho nhân viên – hiện ở Lịch sử chấm công của nhân viên
    photosPurgedAt: Date, // ảnh check-in/out đã bị xoá khi dọn dữ liệu cũ
  },
  { timestamps: true },
);
AttendanceSchema.index({ userId: 1, checkInAt: -1 });
AttendanceSchema.index({ storeId: 1, month: 1 });
AttendanceSchema.index({ homeStoreId: 1, month: 1 });
AttendanceSchema.index({ userId: 1, month: 1 });
// Mỗi nhân viên chỉ có 1 lượt đang mở → chống chấm trùng / ghi đồng thời
AttendanceSchema.index({ userId: 1 }, { unique: true, partialFilterExpression: { status: "OPEN" }, name: "one_open_per_user" });
AttendanceSchema.index({ "overtime.status": 1 }, { partialFilterExpression: { "overtime.status": "PENDING" }, name: "overtime_pending" });
AttendanceSchema.index({ "support.status": 1 }, { partialFilterExpression: { "support.status": "PENDING" }, name: "support_pending" });
export type AttendanceDoc = InferSchemaType<typeof AttendanceSchema> & { _id: Types.ObjectId };
export const Attendance = getModel("Attendance", AttendanceSchema);

/* ---------- Tính lại giờ công: trạng thái theo nhân viên × tháng (lib/hours-recalc-server.ts) ---------- */
const HoursRecalcSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    month: { type: String, required: true }, // YYYY-MM
    cancelled: { type: Boolean, default: false }, // admin bấm Huỷ → tự động bỏ qua người này trong tháng (bấm Tính lại tay thì bỏ cờ)
    at: Date, // lần tính / huỷ gần nhất
    by: String, // tên admin / "Tự động"
    actual: Number, // giờ thực tế
    before: Number, // giờ chấm công (chưa cộng)
    after: Number, // giờ công sau tính lại
    picks: Number, // số ca được cộng
    enough: Boolean, // false = không đủ ca thiếu ít phút để đưa chênh về ngưỡng
    // mức RIÊNG cho nhân viên này trong tháng (trống = theo cài đặt chung): ngưỡng chênh (giờ) · phút thiếu tối đa
    threshold: Number,
    maxShort: Number,
  },
  { timestamps: true },
);
HoursRecalcSchema.index({ userId: 1, month: 1 }, { unique: true });
export const HoursRecalc = getModel("HoursRecalc", HoursRecalcSchema);

/** Tóm tắt chấm công từng tháng (lưu lại trước khi dọn chấm công cũ): ngày công, giờ công – giữ thâm niên / lịch sử làm việc */
const AttendanceArchiveSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    storeId: { type: Schema.Types.ObjectId, ref: "Store" }, // cơ sở trả lương
    month: { type: String, required: true },
    days: { type: Number, default: 0 }, // số ngày có đi làm
    shifts: { type: Number, default: 0 }, // số lượt chấm công
    hours: { type: Number, default: 0 }, // giờ tính công
    lateMinutes: { type: Number, default: 0 },
    firstDate: String,
    lastDate: String,
  },
  { timestamps: true },
);
AttendanceArchiveSchema.index({ userId: 1, month: 1 });
export const AttendanceArchive = getModel("AttendanceArchive", AttendanceArchiveSchema);

const AttendanceAdjustmentSchema = new Schema({
  attendanceId: { type: Schema.Types.ObjectId, ref: "Attendance", index: true },
  adminName: String,
  action: String, // CREATE | UPDATE | DELETE
  before: Schema.Types.Mixed,
  after: Schema.Types.Mixed,
  reason: String,
  createdAt: { type: Date, default: Date.now },
});
export const AttendanceAdjustment = getModel("AttendanceAdjustment", AttendanceAdjustmentSchema);

/* ---------- Yêu cầu điều chỉnh chấm công (nhân viên gửi) ---------- */
const AdjustmentRequestSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    storeId: { type: Schema.Types.ObjectId, ref: "Store", required: true },
    // MISSING = quên chấm công (chấm bù cả ca, thêm lượt mới) · EDIT = sửa giờ 1 lượt đã chấm (attendanceId)
    // trống = yêu cầu cũ (trước khi tách 2 loại) – admin tự chọn lượt khi duyệt
    kind: { type: String, enum: ["MISSING", "EDIT"] },
    attendanceId: { type: Schema.Types.ObjectId, ref: "Attendance" },
    // EDIT: giờ app đang ghi lúc nhân viên gửi (so sánh / phát hiện lượt đã bị sửa trước khi duyệt)
    before: {
      type: new Schema({ checkInAt: Date, checkOutAt: Date, status: String, shiftLabel: String, roundedHours: Number }, { _id: false }),
      default: undefined,
    },
    workDate: String,
    checkInTime: String, // HH:mm
    checkOutTime: String,
    reason: { type: String, required: true },
    status: { type: String, enum: ["PENDING", "APPROVED", "REJECTED", "CANCELLED"], default: "PENDING" },
    adminName: String,
    adminReply: String,
    resolvedAt: Date,
    lockedAt: Date, // đang được 1 admin xử lý – chống duyệt 2 lần (bấm đúp / 2 admin cùng bấm)
  },
  { timestamps: true },
);
export const AdjustmentRequest = getModel("AdjustmentRequest", AdjustmentRequestSchema);

/**
 * Yêu cầu admin xác nhận THỬ VIỆC (lib/probation.ts):
 *  - TRIAL: nhân viên làm xong 3 ca thử việc → Nhận (làm tiếp) / Không nhận (cho nghỉ việc)
 *  - MONTH: hết 1 tháng thử việc → Đồng ý lương chính thức 22k từ ngày hết thử việc / Chưa (gia hạn thêm 1 tháng)
 */
const ProbationRequestSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    storeId: { type: Schema.Types.ObjectId, ref: "Store", required: true },
    kind: { type: String, enum: ["TRIAL", "MONTH"], required: true },
    status: { type: String, enum: ["PENDING", "APPROVED", "REJECTED"], default: "PENDING", index: true },
    attendanceIds: [{ type: Schema.Types.ObjectId, ref: "Attendance" }], // TRIAL: 3 ca thử việc
    periodStart: String, // MONTH: ngày bắt đầu / hết thử việc (YYYY-MM-DD)
    periodEnd: String,
    shifts: Number, // MONTH: số ca đã làm trong tháng thử việc
    decidedBy: String,
    decidedAt: Date,
    reply: String,
  },
  { timestamps: true },
);
export const ProbationRequest = getModel("ProbationRequest", ProbationRequestSchema);

/**
 * BÙ DOANH THU (lib/revenue-gap.ts): 1 bản ghi / cơ sở / ngày khi THIẾU tiền (thực thu < DT máy).
 * Tự tạo / cập nhật mỗi khi chốt ca, admin sửa DT máy, hoặc import DT máy từ KiotViet. Admin duyệt → ghi phạt từng ca.
 */
const RevenueGapSchema = new Schema(
  {
    storeId: { type: Schema.Types.ObjectId, ref: "Store", required: true },
    date: { type: String, required: true },
    month: { type: String, required: true },
    status: { type: String, enum: ["PENDING", "APPROVED", "REJECTED"], default: "PENDING" },
    dt: Number, // DT máy của ca cuối đã chốt
    real: Number, // thực thu (TM + TK + thu chi + Grab + Shopee)
    total: Number, // lệch cả ngày = thực thu − DT máy (âm = thiếu)
    lastShift: String,
    // chia lệch theo ca: calc = tự tính từ số luỹ kế, note = theo ghi chú nhân viên, rest = phần còn lại dồn vào ca cuối
    parts: [{ closingId: Schema.Types.ObjectId, shiftName: String, userId: Schema.Types.ObjectId, name: String, amount: Number, source: String, quote: String }],
    // ghi chú cần biết: unpaid = đơn chưa thanh toán, note = ghi chú ca, cp = thu chi
    notes: [{ shiftName: String, kind: String, text: String }],
    notifiedAt: Date,
    notifiedTotal: Number,
    decidedBy: String,
    decidedAt: Date,
    reply: String,
    penalties: [{ userId: Schema.Types.ObjectId, name: String, amount: Number, shiftName: String }],
    // số đổi sau khi đã duyệt (VD import lại DT máy) – để admin biết, không tự mở lại
    totalAfterDecision: Number,
    lockedAt: Date,
  },
  { timestamps: true },
);
RevenueGapSchema.index({ storeId: 1, date: 1 }, { unique: true });
RevenueGapSchema.index({ status: 1 });
export const RevenueGap = getModel("RevenueGap", RevenueGapSchema);

/**
 * ĐƠN CHƯA THANH TOÁN (lib/unpaid-order.ts): ghi chú chốt ca có "25k chưa TT", "chưa thanh toán 25k"… → 1 bản ghi / lượt chốt ca.
 *  OPEN      = cảnh báo admin: xác nhận khách đã chuyển chưa
 *  ESCALATED = quá 2 ngày chưa xác nhận → yêu cầu phạt bù doanh thu (khách không trả) chờ duyệt
 *  PAID = khách đã trả · DISMISSED = không phải đơn nợ · PENALIZED = đã ghi phạt · WAIVED = không phạt
 */
const UnpaidOrderSchema = new Schema(
  {
    closingId: { type: Schema.Types.ObjectId, ref: "ShiftClosing", required: true, unique: true },
    storeId: { type: Schema.Types.ObjectId, ref: "Store", required: true },
    date: { type: String, required: true }, // ngày làm của ca chốt
    shiftName: String,
    userId: { type: Schema.Types.ObjectId, ref: "User" }, // người chốt ca
    name: String,
    amount: Number, // tổng tiền đọc được (0 = không rõ số)
    quotes: [String], // các đoạn ghi chú nhắc đơn chưa thanh toán
    status: { type: String, enum: ["OPEN", "ESCALATED", "PAID", "DISMISSED", "PENALIZED", "WAIVED"], default: "OPEN" },
    detectedAt: { type: Date, default: () => new Date() },
    escalatedAt: Date,
    decidedBy: String,
    decidedAt: Date,
    reply: String,
    penalty: Number,
  },
  { timestamps: true },
);
UnpaidOrderSchema.index({ status: 1, detectedAt: 1 });
export const UnpaidOrder = getModel("UnpaidOrder", UnpaidOrderSchema);

/* ---------- Chốt ca: ảnh chụp cuối ca → gửi nhóm Telegram ---------- */
const ShiftClosingSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", index: true }, // admin bổ sung chốt ca có thể không rõ người chốt
    addedByAdmin: String, // admin nhập bù ca còn thiếu (tên admin)
    storeId: { type: Schema.Types.ObjectId, ref: "Store", required: true },
    attendanceId: { type: Schema.Types.ObjectId, ref: "Attendance" },
    workDate: { type: String, required: true },
    shiftLabel: String,
    // thông tin ca đang chốt (snapshot lúc chốt)
    shiftAssignmentId: { type: Schema.Types.ObjectId, ref: "ShiftAssignment" },
    shiftName: String,
    shiftStart: String, // HH:mm
    shiftEnd: String,
    checkInAt: Date,
    checkOutAt: Date,
    coworkers: [String], // những người cùng ca (đã duyệt)
    employeeName: String,
    employeePhone: String,
    note: String,
    lat: Number,
    lng: Number,
    distanceM: Number,
    deviceId: String,
    photos: [{ driveId: String, pendingId: { type: Schema.Types.ObjectId, ref: "PendingPhoto" } }],
    photosPurgedAt: Date, // ảnh đã bị xoá khi dọn dữ liệu cũ
    telegram: {
      status: { type: String, enum: ["PENDING", "SENT", "FAILED", "DISABLED"], default: "PENDING" },
      chatId: String,
      messageIds: [Number],
      error: String,
      attempts: { type: Number, default: 0 },
      sentAt: Date,
    },
    webhook: { status: String, error: String },
    // doanh thu ca (nhân viên xác nhận / sửa sau khi bot đọc ảnh)
    revenue: { dt: Number, tm: Number, tk: Number, cp: Number, grab: Number, shopee: Number },
    // nội dung nhân viên gõ ở từng ô (VD thu chi "30k sữa chua + 20k ship") – hiển thị lại / gửi Telegram
    revenueInput: { dt: String, tm: String, tk: String, cp: String, grab: String, shopee: String },
    // số TỔNG nhân viên tự cộng ghi trên tờ chốt ca (để kiểm tra cộng đúng chưa = TM+TK+Thu chi+Grab+Shopee)
    staffTotal: Number,
    // NV tích "Tiền mặt đã gồm tiền két" → số đã trừ khỏi revenue.tm (revenueInput.tm vẫn là số đếm gốc)
    cashFloat: Number,
    // dư ≈ tiền két mà NV xác nhận Tiền mặt KHÔNG gồm két (đã được cảnh báo)
    ketDeclined: Boolean,
    ocr: {
      status: { type: String, enum: ["NONE", "OK", "FAILED"], default: "NONE" },
      values: { dt: Number, tm: Number, tk: Number, cp: Number, grab: Number, shopee: Number }, // bot đọc được (để so với số nhân viên sửa)
      error: String,
    },
    isDayEnd: { type: Boolean, default: false }, // ca cuối ngày → ghi Google Sheet
    // DT máy lấy từ file KiotViet (Chốt ca → Import doanh thu máy): lúc import, ai import, số cũ nhân viên nhập
    dtImport: { at: Date, by: String, prev: Number, file: String },
    revenueEditedBy: String, // admin sửa số liệu
    revenueEditedByOwner: Boolean, // Admin Tổng sửa → admin khác không thấy nhãn "Admin sửa"
    // Đếm tiền: tiền mặt đếm thực tế khác chốt ca → sửa tiền mặt ca cuối ngày + cảnh báo (mọi admin thấy)
    cashMismatch: {
      diff: Number, // thực tế − chốt ca gốc: âm = thiếu, dương = thừa
      original: Number, // tiền mặt (luỹ kế) nhân viên chốt ban đầu
      at: Date,
      by: String,
    },
    // nhập từ Google Sheet tháng cũ (Chốt ca → Import từ Google Sheet) – 1 lượt "Tối" / ngày
    imported: {
      source: String, // "SHEET"
      tab: String, // tên tab, VD "T10-26"
      at: Date,
      by: String,
      noCashbook: Boolean, // tiền đã lấy rồi → không đưa tiền mặt / tài khoản vào Sổ quỹ (vẫn tính doanh thu, lãi lỗ)
    },
    editCount: { type: Number, default: 0 }, // số lần nhân viên chốt lại (cập nhật) ca này
    lastEditedAt: Date,
  },
  { timestamps: true },
);
ShiftClosingSchema.index({ storeId: 1, createdAt: -1 });
ShiftClosingSchema.index({ storeId: 1, workDate: 1, shiftName: 1 }); // 1 ca chỉ 1 bản ghi
ShiftClosingSchema.index({ "telegram.status": 1 });
/* ---------- Doanh thu theo ngày (cộng các lượt chốt ca) + trạng thái ghi Google Sheet ---------- */
const DayRevenueSchema = new Schema(
  {
    storeId: { type: Schema.Types.ObjectId, ref: "Store", required: true },
    date: { type: String, required: true }, // YYYY-MM-DD
    month: { type: String, required: true },
    dt: { type: Number, default: 0 },
    tk: { type: Number, default: 0 },
    tm: { type: Number, default: 0 },
    cp: { type: Number, default: 0 },
    grab: { type: Number, default: 0 },
    shopee: { type: Number, default: 0 },
    closings: { type: Number, default: 0 },
    lastShift: String, // ca quyết định doanh thu ngày (Tối; chưa chốt Tối → ca gần nhất)
    dtMissing: Boolean, // ca đó chưa có DT máy
    calcVersion: Number, // 2 = luỹ kế
    note: String,
    sheet: {
      status: { type: String, enum: ["PENDING", "SENT", "FAILED", "DISABLED", "MANUAL"], default: "PENDING" }, // MANUAL = admin sửa → chờ bấm "Ghi lại sheet" (cron không tự ghi)
      error: String,
      range: String,
      attempts: { type: Number, default: 0 },
      syncedAt: Date,
    },
  },
  { timestamps: true },
);
DayRevenueSchema.index({ storeId: 1, date: 1 }, { unique: true });
DayRevenueSchema.index({ "sheet.status": 1, date: 1 });
export const DayRevenue = getModel("DayRevenue", DayRevenueSchema);

export const ShiftClosing = getModel("ShiftClosing", ShiftClosingSchema);

/* ---------- Ảnh chờ upload Drive (khi mất kết nối) ---------- */
const PendingPhotoSchema = new Schema({
  data: { type: Buffer, required: true },
  mimeType: { type: String, default: "image/jpeg" },
  fileName: String,
  folderName: String,
  storeId: { type: Schema.Types.ObjectId, ref: "Store" },
  userId: { type: Schema.Types.ObjectId, ref: "User" },
  month: String,
  target: String, // "attendance:<id>:in" | "attendance:<id>:out" | "face:<userId>"
  attempts: { type: Number, default: 0 },
  lastError: String,
  createdAt: { type: Date, default: Date.now },
});
export const PendingPhoto = getModel("PendingPhoto", PendingPhotoSchema);

/* ---------- Lương ---------- */
/* ---------- Nhờ làm hộ ca (NV1 nhờ NV2 làm thay 1 ca đã duyệt) / Đổi ca (NV1 ↔ NV2) → admin duyệt → cập nhật lịch ---------- */
const CoverRequestSchema = new Schema(
  {
    fromUserId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    toUserId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    shiftAssignmentId: { type: Schema.Types.ObjectId, ref: "ShiftAssignment", required: true },
    storeId: { type: Schema.Types.ObjectId, ref: "Store", required: true },
    date: { type: String, required: true },
    shiftName: String,
    startTime: String,
    endTime: String,
    /** COVER = nhờ làm hộ (ca của NV1 chuyển cho NV2) · SWAP = đổi ca (NV1 ↔ NV2, cả 2 đều có ca đã duyệt) */
    kind: { type: String, enum: ["COVER", "SWAP"], default: "COVER" },
    // đổi ca: ca của NV2 mà NV1 nhận về
    toShiftAssignmentId: { type: Schema.Types.ObjectId, ref: "ShiftAssignment" },
    toStoreId: { type: Schema.Types.ObjectId, ref: "Store" },
    toDate: String,
    toShiftName: String,
    toStartTime: String,
    toEndTime: String,
    note: String,
    status: { type: String, enum: ["PENDING", "APPROVED", "REJECTED", "CANCELLED"], default: "PENDING", index: true },
    decidedBy: String,
    decidedAt: Date,
    reply: String,
    lockedAt: Date, // đang được duyệt / từ chối – chống xử lý 2 lần (bấm đúp, Duyệt rồi Từ chối, 2 người cùng bấm)
  },
  { timestamps: true },
);
export const CoverRequest = getModel("CoverRequest", CoverRequestSchema);

/** Thông báo trong app cho nhân viên (hiện ở đầu mọi màn hình tới khi bấm "Đã xem"). */
const UserNoticeSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    text: { type: String, required: true },
    tone: { type: String, enum: ["green", "orange", "red", "blue"], default: "blue" },
    link: String,
    readAt: { type: Date, expires: 30 * 86_400 }, // TTL: đã đọc quá 30 ngày → tự xoá
  },
  { timestamps: true },
);
UserNoticeSchema.index({ userId: 1, readAt: 1, createdAt: -1 });
export const UserNotice = getModel("UserNotice", UserNoticeSchema);

/* ---------- Nhận hàng: đồ / nguyên liệu các cơ sở nhận mỗi ngày ---------- */
const GoodsReceiptSchema = new Schema(
  {
    // RECEIVE = nhận hàng · RETURN = trả hàng (trừ vào hàng nhập) · STOCK = kiểm kho (số còn tồn cuối ngày)
    kind: { type: String, enum: ["RECEIVE", "RETURN", "STOCK"], default: "RECEIVE" },
    reason: String, // trả hàng: lý do (Hỏng / hư, Hết hạn, Giao nhầm…)
    storeId: { type: Schema.Types.ObjectId, ref: "Store", required: true },
    date: { type: String, required: true }, // ngày nhận YYYY-MM-DD
    month: { type: String, required: true },
    items: { type: [{ _id: false, name: String, qty: Number, unit: String }], default: [] },
    note: String,
    raw: String, // nguyên văn tin nhắn / chữ gõ
    sender: String, // người báo trong ảnh nhóm chat
    source: { type: String, enum: ["TEXT", "PHOTO", "MANUAL"], default: "TEXT" },
    byUserId: { type: Schema.Types.ObjectId, ref: "User" },
    byName: String,
    byAdmin: { type: Boolean, default: false },
    telegram: { status: { type: String, enum: ["PENDING", "SENT", "FAILED", "DISABLED", "SKIPPED"], default: "PENDING" }, messageId: Number, error: String },
  },
  { timestamps: true },
);
GoodsReceiptSchema.index({ storeId: 1, date: -1 });
GoodsReceiptSchema.index({ kind: 1, storeId: 1, date: -1 });
GoodsReceiptSchema.index({ month: 1, date: -1 });
export type GoodsReceiptDoc = InferSchemaType<typeof GoodsReceiptSchema> & { _id: Types.ObjectId };
export const GoodsReceipt = getModel("GoodsReceipt", GoodsReceiptSchema);

/* ---------- Danh mục nguyên liệu + lịch sử giá nhập ---------- */
const GoodsItemSchema = new Schema(
  {
    name: { type: String, required: true, unique: true },
    unit: { type: String, default: "" }, // đơn vị tính giá (hộp, kg…)
    aliases: { type: [String], default: [] }, // cách gọi tắt: mn, bột na…
    // giá nhập theo ngày áp dụng: từ 15/11 = 20.000 (trước đó 19.000)
    prices: { type: [{ _id: false, from: String, price: Number, by: String, at: Date }], default: [] },
    order: { type: Number, default: 0 },
    active: { type: Boolean, default: true }, // xoá = ẩn (giữ lịch sử)
  },
  { timestamps: true },
);
export type GoodsItemDoc = InferSchemaType<typeof GoodsItemSchema> & { _id: Types.ObjectId };
export const GoodsItemModel = getModel("GoodsItem", GoodsItemSchema);

/* ---------- Tài chính: chi phí (bill), chi phí cố định, nhật ký báo cáo ---------- */
const ShareSchema = new Schema({ storeId: { type: Schema.Types.ObjectId, ref: "Store" }, pct: Number }, { _id: false });
const ExpenseSchema = new Schema(
  {
    date: { type: String, required: true }, // ngày chi YYYY-MM-DD
    month: { type: String, required: true },
    amount: { type: Number, required: true },
    category: { type: String, required: true },
    vendor: String, // nơi bán
    items: String, // chi cho cái gì / các món
    transferNote: String, // nội dung chuyển khoản (nếu là ảnh CK)
    kind: { type: String, enum: ["BILL", "TRANSFER"], default: "BILL" },
    note: String,
    // STORE = của 1 cơ sở · SHARED = chung, chia cho các cơ sở theo allocation
    scope: { type: String, enum: ["STORE", "SHARED"], default: "STORE" },
    storeId: { type: Schema.Types.ObjectId, ref: "Store" },
    allocation: { type: String, enum: ["REVENUE", "EQUAL", "CUSTOM"], default: "REVENUE" },
    customShares: [ShareSchema],
    // OWNER = Admin Tổng trả / chuyển khoản · CASHBOX = lấy tiền két (đã nằm trong "Thu chi" chốt ca → không cộng lại)
    // ADVANCE = phiếu chi: admin bỏ tiền túi chi trước, cuối kỳ tất toán (settle) → sổ quỹ trừ TM / TK vào ngày tất toán
    paidFrom: { type: String, enum: ["OWNER", "CASHBOX", "ADVANCE"], default: "OWNER" },
    // phiếu chi đã tất toán: trả lại admin từ tiền mặt (TM) hay tài khoản (TK), ngày nào (trống = chưa tất toán)
    settle: { account: { type: String, enum: ["TM", "TK"] }, date: String, by: String },
    // có tính vào chi phí lãi lỗ không (trống = theo mục: lương/thưởng không tính, còn lại tính)
    countInCost: Boolean,
    ocr: { status: { type: String, enum: ["NONE", "OK", "FAILED"], default: "NONE" }, amount: Number, date: String },
    telegram: { status: { type: String, enum: ["PENDING", "SENT", "FAILED", "DISABLED"], default: "PENDING" }, messageIds: [Number], error: String },
    createdBy: String,
    updatedBy: String,
  },
  { timestamps: true },
);
ExpenseSchema.index({ month: 1, date: 1 });
ExpenseSchema.index({ date: 1, amount: 1 });
export type ExpenseDoc = InferSchemaType<typeof ExpenseSchema> & { _id: Types.ObjectId };
export const Expense = getModel("Expense", ExpenseSchema);

const FixedCostSchema = new Schema(
  {
    name: { type: String, required: true }, // VD "Mặt bằng Văn Phú"
    category: { type: String, required: true },
    amountPerMonth: { type: Number, required: true },
    scope: { type: String, enum: ["STORE", "SHARED"], default: "STORE" },
    storeId: { type: Schema.Types.ObjectId, ref: "Store" },
    allocation: { type: String, enum: ["REVENUE", "EQUAL", "CUSTOM"], default: "REVENUE" },
    customShares: [ShareSchema],
    startMonth: { type: String, required: true }, // YYYY-MM
    endMonth: String, // trống = đang áp dụng
    note: String,
    createdBy: String,
  },
  { timestamps: true },
);
export type FixedCostDoc = InferSchemaType<typeof FixedCostSchema> & { _id: Types.ObjectId };
export const FixedCost = getModel("FixedCost", FixedCostSchema);

/** Mỗi báo cáo chỉ gửi 1 lần (key VD "daily:2026-11-08", "weekly:2026-11-02", "monthly:2026-10"). */
const ReportLogSchema = new Schema({
  key: { type: String, required: true, unique: true },
  status: { type: String, enum: ["SENT", "FAILED"], default: "SENT" },
  error: String,
  sentAt: { type: Date, default: Date.now, expires: 180 * 86_400 }, // TTL: tự xoá sau 180 ngày
});
export const ReportLog = getModel("ReportLog", ReportLogSchema);

const WageHistorySchema = new Schema({
  userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
  hourlyWage: { type: Number, required: true },
  effectiveFrom: { type: String, required: true }, // YYYY-MM-DD
  createdBy: String,
  createdAt: { type: Date, default: Date.now },
});
export const WageHistory = getModel("WageHistory", WageHistorySchema);

/** Hình thức lương theo tháng: áp dụng từ effectiveMonth tới khi có mốc mới. Không có mốc nào → HOURLY (lương giờ). */
const SalaryHistorySchema = new Schema({
  userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
  payType: { type: String, enum: ["HOURLY", "FULLTIME"], required: true },
  monthlySalary: { type: Number, default: 0 },
  paidLeaveDays: { type: Number, default: 0 }, // full-time: số ngày nghỉ có lương / tháng
  effectiveMonth: { type: String, required: true }, // YYYY-MM
  createdBy: String,
  createdAt: { type: Date, default: Date.now },
});
export const SalaryHistory = getModel("SalaryHistory", SalaryHistorySchema);

const BonusPenaltySchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    storeId: { type: Schema.Types.ObjectId, ref: "Store", required: true },
    kind: { type: String, enum: ["BONUS", "PENALTY"], required: true },
    attendanceId: { type: Schema.Types.ObjectId, ref: "Attendance" },
    date: { type: String, required: true }, // YYYY-MM-DD
    month: { type: String, required: true },
    amountVnd: { type: Number, required: true },
    content: { type: String, required: true },
    createdBy: String,
    createdByUserId: { type: Schema.Types.ObjectId, ref: "User" }, // nhân viên được cấp quyền tạo → chỉ người đó sửa / xoá được
    // phạt tự động (lib/auto-penalty.ts): khoá sự kiện "late:<attId>" | "out:<attId>" | "in:<attId>" | "noshow:<shiftAssignmentId>"
    autoKey: String,
    autoEdited: { type: Boolean, default: false }, // admin đã sửa tay → không tự cập nhật / xoá nữa
  },
  { timestamps: true },
);
BonusPenaltySchema.index({ userId: 1, date: 1 });
BonusPenaltySchema.index({ storeId: 1, month: 1 });
BonusPenaltySchema.index({ autoKey: 1 }, { unique: true, partialFilterExpression: { autoKey: { $type: "string" } } });
export const BonusPenalty = getModel("BonusPenalty", BonusPenaltySchema);

/**
 * Menu Doanh thu: đánh dấu đã LẤY doanh thu (tiền) của cơ sở ngày đó – chỉ là đã lấy, CHƯA đếm
 * (khác chức năng đếm tiền mặt ở Sổ quỹ). 1 bản ghi / cơ sở / ngày; bỏ đánh dấu = xoá.
 */
const RevenuePickupSchema = new Schema(
  {
    storeId: { type: Schema.Types.ObjectId, ref: "Store", required: true },
    date: { type: String, required: true }, // YYYY-MM-DD
    month: { type: String, required: true },
    by: String, // tên admin đánh dấu
  },
  { timestamps: true },
);
RevenuePickupSchema.index({ storeId: 1, date: 1 }, { unique: true });
RevenuePickupSchema.index({ month: 1 });
export const RevenuePickup = getModel("RevenuePickup", RevenuePickupSchema);

/** Phạt tự động admin đã xoá (miễn phạt) → không tạo lại. */
const AutoPenaltyWaiverSchema = new Schema(
  {
    key: { type: String, required: true, unique: true },
    by: String,
  },
  { timestamps: true },
);
export const AutoPenaltyWaiver = getModel("AutoPenaltyWaiver", AutoPenaltyWaiverSchema);

const PayrollSchema = new Schema(
  {
    storeId: { type: Schema.Types.ObjectId, ref: "Store", required: true },
    month: { type: String, required: true },
    status: { type: String, enum: ["DRAFT", "PUBLISHED", "PAID"], default: "DRAFT" },
    publishedAt: Date,
    publishedBy: String,
    paidAt: Date,
    calculatedAt: Date,
    unlockedAt: Date, // admin mở khoá → cron ngày 5 không tự công bố lại
  },
  { timestamps: true },
);
PayrollSchema.index({ storeId: 1, month: 1 }, { unique: true });
export const Payroll = getModel("Payroll", PayrollSchema);

const PayrollItemSchema = new Schema(
  {
    payrollId: { type: Schema.Types.ObjectId, ref: "Payroll", required: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    storeId: { type: Schema.Types.ObjectId, ref: "Store", required: true },
    month: { type: String, required: true },
    totalHours: { type: Number, default: 0 },
    workDays: { type: Number, default: 0 },
    hourlyWage: { type: Number, default: 0 }, // lương giờ hiện hành (hiển thị)
    payType: { type: String, enum: ["HOURLY", "FULLTIME"], default: "HOURLY" }, // FULLTIME: basePay = lương cứng tháng
    monthlySalary: { type: Number, default: 0 },
    paidLeaveDays: { type: Number, default: 0 }, // full-time: số ngày nghỉ có lương / tháng (dùng tính nghỉ không lương ở Tạm ứng)
    basePay: { type: Number, default: 0 },
    allowance: { type: Number, default: 0 },
    totalBonus: { type: Number, default: 0 },
    totalPenalty: { type: Number, default: 0 },
    advance: { type: Number, default: 0 },
    netPay: { type: Number, default: 0 },
    lateCount: { type: Number, default: 0 },
    earlyCount: { type: Number, default: 0 },
    supportHours: { type: Number, default: 0 }, // trong tổng giờ: số giờ đi hỗ trợ cơ sở khác
    supportNote: String, // VD "TBS Văn Phú 8h"
    holidayHours: { type: Number, default: 0 }, // trong tổng giờ: số giờ làm ngày lễ
    holidayExtra: { type: Number, default: 0 }, // tiền cộng thêm do làm ngày lễ (đã gồm trong lương cơ bản)
    holidayNote: String, // VD "Quốc khánh 02/09 8h ×2"
    // đã trả lương cho nhân viên này → dòng lương + chấm công / thưởng phạt tháng này của họ bị KHOÁ (mở khoá cần lý do)
    paidAt: Date,
    paidBy: String,
    // công bố RIÊNG cho nhân viên này (bảng còn nháp) – nhân viên xem được dòng lương của mình
    publishedAt: Date,
    publishedBy: String,
    // ghi chú từng lần cộng phụ cấp / tạm ứng (VD qua Trợ lý AI: "Hỗ trợ ship 31 đơn × 5k")
    extrasNotes: {
      type: [{ _id: false, field: { type: String, enum: ["allowance", "advance"] }, amount: Number, note: String, by: String, at: Date }],
      default: [],
    },
    // ảnh chụp lúc tính: bảng đã công bố / đã trả giữ nguyên tên, tài khoản, chi tiết thưởng phạt dù dữ liệu gốc đổi sau đó
    userName: String,
    bankName: String,
    bankAccountEnc: String, // STK mã hoá AES (như User)
    bpDetails: {
      type: [{ _id: false, kind: { type: String, enum: ["BONUS", "PENALTY"] }, date: String, content: String, amountVnd: Number }],
      default: undefined,
    },
  },
  { timestamps: true },
);
PayrollItemSchema.index({ payrollId: 1, userId: 1 }, { unique: true });
export const PayrollItem = getModel("PayrollItem", PayrollItemSchema);
/** Chi tiết thưởng / phạt đã chốt trong 1 dòng lương (undefined = dòng cũ chưa có bản chốt) */
export type BpDetail = { kind?: "BONUS" | "PENALTY" | null; date?: string | null; content?: string | null; amountVnd?: number | null };
/** Ghi chú cộng phụ cấp / tạm ứng của 1 dòng lương */
export type ExtrasNote = { field?: "allowance" | "advance" | null; amount?: number | null; note?: string | null; by?: string | null; at?: Date | null };

/** Ngày nghỉ lễ: nhân viên đi làm ngày này được nhân lương giờ (mặc định ×2, tuỳ chọn ×3, ×4). Áp dụng mọi cơ sở. */
const HolidaySchema = new Schema(
  {
    date: { type: String, required: true, unique: true }, // YYYY-MM-DD
    name: { type: String, required: true },
    multiplier: { type: Number, default: 2, min: 1, max: 10 },
    createdBy: String,
  },
  { timestamps: true },
);
export const Holiday = getModel("Holiday", HolidaySchema);

const PayrollFeedbackSchema = new Schema(
  {
    payrollItemId: { type: Schema.Types.ObjectId, ref: "PayrollItem", required: true },
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    storeId: { type: Schema.Types.ObjectId, ref: "Store" },
    month: String,
    content: { type: String, required: true },
    status: { type: String, enum: ["OPEN", "RESOLVED"], default: "OPEN" },
    adminReply: String,
    adminName: String,
  },
  { timestamps: true },
);
export const PayrollFeedback = getModel("PayrollFeedback", PayrollFeedbackSchema);

/* ---------- Admin login log & Audit ---------- */
const AdminLoginLogSchema = new Schema({
  kind: { type: String, enum: ["OWNER", "PASSWORD", "GOOGLE"] },
  displayName: String, // GOOGLE: email admin
  success: Boolean,
  ip: String,
  userAgent: String,
  createdAt: { type: Date, default: Date.now, expires: 180 * 86_400 }, // TTL: tự xoá sau 180 ngày
});
export const AdminLoginLog = getModel("AdminLoginLog", AdminLoginLogSchema);

/* ---------- Tài khoản admin: đăng nhập bằng Gmail được Admin Tổng thêm / duyệt, phân quyền ---------- */
const AdminDeviceSchema = new Schema(
  {
    deviceId: { type: String, required: true }, // cookie thiết bị admin (tbs_admin_dev) – chỉ để Admin Tổng xem
    userAgent: String,
    ip: String,
    status: { type: String, enum: ["PENDING", "APPROVED"], default: "PENDING" },
    firstSeenAt: { type: Date, default: Date.now },
    lastSeenAt: { type: Date, default: Date.now },
    approvedAt: Date,
  },
  { _id: false },
);
const AdminAccountSchema = new Schema(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true }, // Gmail đăng nhập
    name: { type: String, required: true }, // tên hiển thị trong lịch sử thao tác
    status: { type: String, enum: ["PENDING", "ACTIVE", "BLOCKED"], default: "PENDING" },
    perms: { type: [String], default: [] }, // lib/permissions.ts ADMIN_PERMS
    // quyền mặc định bật đã được thêm cho tài khoản này (lib/admin-perm-seed.ts) – tắt sau thì không tự bật lại
    permsSeeded: { type: [String], default: [] },
    // cơ sở quản lý (rỗng = mọi cơ sở) – gắn tên admin chịu trách nhiệm xác nhận yêu cầu của cơ sở (lib/admin-stores.ts), không giới hạn quyền
    storeIds: { type: [Schema.Types.ObjectId], ref: "Store", default: [] },
    // được vào app nhân viên (cần có hồ sơ nhân viên cùng Gmail). Chưa đặt (bản ghi cũ) → theo Settings.adminUserApp
    userApp: { type: Boolean },
    devices: { type: [AdminDeviceSchema], default: [] },
    note: String,
    approvedBy: String,
    approvedAt: Date,
    lastLoginAt: Date,
    lastIp: String,
    lastUserAgent: String,
  },
  { timestamps: true },
);
export type AdminAccountDoc = InferSchemaType<typeof AdminAccountSchema> & { _id: Types.ObjectId };
export const AdminAccount = getModel("AdminAccount", AdminAccountSchema);

/* ---------- Tuỳ chọn riêng của từng admin (theo Gmail – cả Admin Tổng, vốn không có AdminAccount) ---------- */
const AdminPrefSchema = new Schema(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    // màu giao diện trang quản lý (lib/themes.ts) – Admin → Giao diện
    theme: { type: String, enum: ["default", "red", "pink", "jade", "blue", "dark"], default: "default" },
    // các khối trang Tổng quan admin đã TẮT (lib/dashboard-widgets.ts) – Cài đặt → Trang Tổng quan hiển thị gì
    dashHidden: { type: [String], default: [] },
  },
  { timestamps: true },
);
export const AdminPref = getModel("AdminPref", AdminPrefSchema);

/* ---------- CÓ GÌ MỚI: popup giới thiệu tính năng (Cài đặt → Có gì mới; lib/announcements.ts) ---------- */
const AnnouncementSchema = new Schema(
  {
    title: { type: String, required: true },
    date: { type: String, required: true }, // ngày cập nhật YYYY-MM-DD (hiện "Cập nhật dd/mm")
    desc: { type: String, default: "" },
    points: { type: [String], default: [] }, // các bước / ý chính (tối đa 4)
    color: { type: String, default: "#fccc18" }, // màu nền phần ảnh
    image: String, // ảnh minh hoạ tải lên (data URL JPEG nhỏ) – trống = hình có sẵn
    ctaHref: String, // nút "Thử ngay" mở trang này – trống = không có nút
    audience: { type: String, enum: ["USER", "ADMIN", "ALL"], default: "USER" },
    storeIds: { type: [Schema.Types.ObjectId], default: [] }, // rỗng = mọi cơ sở (chỉ áp dụng nhân viên)
    status: { type: String, enum: ["DRAFT", "PUBLISHED", "OFF"], default: "DRAFT" },
    publishedAt: Date,
    version: { type: Number, default: 1 }, // "Hiện lại cho tất cả" → tăng số → người đã xem bản cũ thấy lại
    createdBy: String,
  },
  { timestamps: true },
);
AnnouncementSchema.index({ status: 1, publishedAt: -1 });
export const Announcement = getModel("Announcement", AnnouncementSchema);

/** Ai đã xem bản giới thiệu nào (theo tài khoản: user:<id> / admin:<gmail>) */
const AnnouncementSeenSchema = new Schema(
  {
    announcementId: { type: Schema.Types.ObjectId, ref: "Announcement", required: true },
    who: { type: String, required: true },
    version: { type: Number, default: 1 },
    action: String, // ok | try | skip | close
  },
  { timestamps: true },
);
AnnouncementSeenSchema.index({ announcementId: 1, who: 1 }, { unique: true });
AnnouncementSeenSchema.index({ who: 1 });
export const AnnouncementSeen = getModel("AnnouncementSeen", AnnouncementSeenSchema);

/* ---------- Bảng tin Bơ Sầu: nhắc việc theo ngày + ca (lib/reminders.ts) ---------- */
const ShiftReminderSchema = new Schema(
  {
    date: { type: String, required: true, index: true }, // YYYY-MM-DD
    // "Tất cả" = mọi ca: mọi nhân viên của cơ sở (dù hôm đó có ca hay không), hiện cả ngày
    shift: { type: String, enum: ["Sáng", "Chiều", "Tối", "Tất cả"], required: true },
    storeIds: [{ type: Schema.Types.ObjectId, ref: "Store" }], // trống = mọi cơ sở
    text: { type: String, required: true },
    level: { type: String, enum: ["NORMAL", "IMPORTANT"], default: "NORMAL" },
    createdBy: String, // tên admin
  },
  { timestamps: true },
);
export const ShiftReminder = getModel("ShiftReminder", ShiftReminderSchema);

const ShiftReminderSeenSchema = new Schema(
  {
    reminderId: { type: Schema.Types.ObjectId, ref: "ShiftReminder", required: true },
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  },
  { timestamps: true },
);
ShiftReminderSeenSchema.index({ reminderId: 1, userId: 1 }, { unique: true });
export const ShiftReminderSeen = getModel("ShiftReminderSeen", ShiftReminderSeenSchema);

/* ---------- Sổ quỹ: rút lãi / bổ sung vốn / chuyển giữa tiền mặt và tài khoản (xem lib/cashbook) ---------- */
const CashTransferSchema = new Schema(
  {
    storeId: { type: Schema.Types.ObjectId, ref: "Store" }, // trống = chung cả chuỗi
    date: { type: String, required: true }, // YYYY-MM-DD
    month: { type: String, required: true, index: true },
    // DEPOSIT = nộp tiền mặt vào tài khoản (TM ↓, TK ↑) · WITHDRAW = rút tài khoản ra tiền mặt (TK ↓, TM ↑)
    // TAKE = rút ra (rút lãi) · ADD = bổ sung vốn – theo account TK / TM
    kind: { type: String, enum: ["DEPOSIT", "WITHDRAW", "TAKE", "ADD"], required: true },
    account: { type: String, enum: ["TK", "TM"] },
    amount: { type: Number, required: true, min: 1 },
    // bổ sung vốn tiền mặt: đã đưa vào số tiền thực tế đang cầm (Đếm tiền) chưa
    counted: Boolean,
    note: String,
    createdBy: String,
  },
  { timestamps: true },
);
export const CashTransfer = getModel("CashTransfer", CashTransferSchema);

/** Sổ quỹ → Đếm tiền: ngày nào của cơ sở nào đã đi lấy & đếm tiền mặt (số tiền = tiền mặt doanh thu ngày đó, lấy số hiện tại) */
const CashCountSchema = new Schema({
  storeId: { type: Schema.Types.ObjectId, ref: "Store", required: true },
  date: { type: String, required: true }, // YYYY-MM-DD
  countedAt: { type: Date, default: Date.now },
  countedBy: String,
});
CashCountSchema.index({ storeId: 1, date: 1 }, { unique: true });
export const CashCount = getModel("CashCount", CashCountSchema);

/** Đã báo nhóm Telegram chốt ca "quên chốt ca Tối" cho cơ sở + ngày này (mỗi ngày báo 1 lần) – lib/closing-reminder.ts */
const ClosingReminderSentSchema = new Schema({
  storeId: { type: Schema.Types.ObjectId, ref: "Store", required: true },
  date: { type: String, required: true }, // YYYY-MM-DD (ngày làm việc)
  sentAt: { type: Date, default: Date.now },
});
ClosingReminderSentSchema.index({ storeId: 1, date: 1 }, { unique: true });
export const ClosingReminderSent = getModel("ClosingReminderSent", ClosingReminderSentSchema);

/* ---------- Nhật ký thao tác của nhân viên được cấp quyền quản lý (hiện ở Tổng quan từng cơ sở) ---------- */
const StaffActivitySchema = new Schema({
  storeId: { type: Schema.Types.ObjectId, ref: "Store", index: true },
  userId: { type: Schema.Types.ObjectId, ref: "User" },
  userName: String,
  action: String,
  summary: String,
  createdAt: { type: Date, default: Date.now, expires: 30 * 86_400 }, // TTL 30 ngày
});
StaffActivitySchema.index({ storeId: 1, createdAt: -1 });
export const StaffActivity = getModel("StaffActivity", StaffActivitySchema);

/* ---------- AI: mỗi lần gọi Gemini 1 dòng – thống kê token, giới hạn theo chức năng ---------- */
const AiUsageSchema = new Schema({
  feature: { type: String, required: true },
  actor: String, // "user:<id>" | "admin:<id|owner>" | "system"
  tokens: { type: Number, default: 0 },
  model: String,
  ok: { type: Boolean, default: true },
  createdAt: { type: Date, default: Date.now, expires: 400 * 86_400 },
});
AiUsageSchema.index({ feature: 1, createdAt: -1 });
AiUsageSchema.index({ createdAt: -1 });
export const AiUsage = getModel("AiUsage", AiUsageSchema);

/** Từng lần gọi API Gemini (để đếm lượt gói miễn phí theo key × model × ngày giờ Mỹ – xem lib/ai-free) */
const AiCallSchema = new Schema({
  day: { type: String, required: true }, // YYYY-MM-DD theo giờ Pacific (Google reset lượt ngày lúc 0h Pacific)
  keyTag: String, // mã băm của API key (không lưu key)
  model: String,
  status: Number, // 200 OK · 429 hết lượt · 0 quá giờ · khác = lỗi
  perDay: Boolean, // 429 do hết lượt NGÀY
  tokens: { type: Number, default: 0 },
  inTokens: { type: Number, default: 0 },
  outTokens: { type: Number, default: 0 },
  createdAt: { type: Date, default: Date.now, expires: 10 * 86_400 },
});
AiCallSchema.index({ day: 1, keyTag: 1, model: 1 });
export const AiCall = getModel("AiCall", AiCallSchema);

/** Trợ lý cửa hàng: câu hỏi của nhân viên (để admin biết câu nào chưa trả lời được). */
const AssistantLogSchema = new Schema({
  userId: { type: Schema.Types.ObjectId, ref: "User" },
  storeId: { type: Schema.Types.ObjectId, ref: "Store" },
  question: String,
  status: { type: String, enum: ["ANSWERED", "MISSING", "OUT_OF_SCOPE", "ERROR"] },
  createdAt: { type: Date, default: Date.now, expires: 90 * 86_400 },
});
export const AssistantLog = getModel("AssistantLog", AssistantLogSchema);

/** Bất thường chốt ca & két: kết quả mỗi lần rà + đánh dấu đã xử lý. */
const AnomalyRunSchema = new Schema({
  from: String,
  to: String,
  items: { type: [Schema.Types.Mixed], default: [] },
  byStaff: { type: [Schema.Types.Mixed], default: [] },
  summary: String,
  createdAt: { type: Date, default: Date.now, expires: 120 * 86_400 },
});
export const AnomalyRun = getModel("AnomalyRun", AnomalyRunSchema);
const AnomalyResolvedSchema = new Schema({
  key: { type: String, required: true, unique: true },
  by: String,
  createdAt: { type: Date, default: Date.now, expires: 120 * 86_400 },
});
export const AnomalyResolved = getModel("AnomalyResolved", AnomalyResolvedSchema);

const AuditLogSchema = new Schema({
  actorKind: { type: String, enum: ["OWNER", "ADMIN", "USER", "SYSTEM"] },
  actorName: String,
  action: { type: String, index: true },
  targetType: String,
  targetId: String,
  before: Schema.Types.Mixed,
  after: Schema.Types.Mixed,
  createdAt: { type: Date, default: Date.now, index: true },
});
export const AuditLog = getModel("AuditLog", AuditLogSchema);

export { mongoose };

/* ---------- Phiên đăng nhập admin (mật khẩu chung) – Admin Tổng xem & đăng xuất từng phiên ---------- */
const AdminLoginSessionSchema = new Schema({
  sid: { type: String, required: true, unique: true },
  name: String, // tên hiển thị admin tự nhập khi đăng nhập
  ip: String,
  userAgent: String,
  createdAt: { type: Date, default: Date.now },
  lastSeenAt: { type: Date, default: Date.now },
  expiresAt: { type: Date, required: true }, // hết hạn phiên → tự xoá (TTL bên dưới)
  revokedAt: Date,
  revokedBy: String,
  accountId: { type: Schema.Types.ObjectId, ref: "AdminAccount", index: true },
  deviceId: String,
});
AdminLoginSessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
export const AdminLoginSession = getModel("AdminLoginSession", AdminLoginSessionSchema);

/* ---------- Lịch sử hoạt động admin (không gồm Admin Tổng) – chỉ giữ 7 ngày ---------- */
export const ACTIVITY_DAYS = 7;
const AdminActivitySchema = new Schema({
  sid: String,
  adminName: String,
  action: { type: String, index: true },
  targetType: String,
  targetId: String,
  summary: String,
  storeId: { type: Schema.Types.ObjectId, ref: "Store" },
  createdAt: { type: Date, default: Date.now, expires: ACTIVITY_DAYS * 86_400 }, // TTL 7 ngày
});
export const AdminActivity = getModel("AdminActivity", AdminActivitySchema);

/* ---------- Log lỗi hệ thống (lib/error-log.ts) – admin theo dõi ở Cài đặt → Log lỗi hệ thống ---------- */
const ErrorLogSchema = new Schema({
  level: { type: String, enum: ["error", "warn"], default: "error", index: true }, // error = lỗi hệ thống · warn = thao tác bị từ chối (thiếu thông tin, sai dữ liệu…)
  source: { type: String, enum: ["user", "admin", "system", "client"], default: "system", index: true }, // ai gặp: nhân viên / admin / tự động (cron, Telegram…) / trình duyệt
  area: String, // chức năng (VD "Nhận hàng (NV)")
  fn: String, // hàm / API cụ thể (VD saveGoodsUser, POST /api/goods/read)
  message: String,
  detail: String, // stack / chi tiết kỹ thuật
  path: String, // trang người dùng đang mở
  actorName: String,
  actorEmail: String,
  ua: String,
  key: { type: String, index: true }, // gộp lỗi giống nhau trong 10 phút
  count: { type: Number, default: 1 },
  lastAt: { type: Date, default: Date.now },
  createdAt: { type: Date, default: Date.now, index: true },
  expireAt: { type: Date, expires: 0 }, // TTL: tự xoá khi tới hạn (= lúc ghi + số ngày trong Cài đặt)
});
export const ErrorLog = getModel("ErrorLog", ErrorLogSchema);

/* ---------- Tổng kết năm (Bảng lương → Tổng kết năm): công bố vinh danh từng mục ---------- */
const YearAwardSchema = new Schema(
  {
    year: { type: String, required: true }, // "2026"
    scope: { type: String, required: true }, // "all" = cả chuỗi | storeId
    category: { type: String, required: true }, // ontime | hours | income | bonus | cashier (lib/year-award-meta.ts) | custom:<id> = vinh danh riêng (toàn chuỗi)
    title: String, // vinh danh riêng: tên mục admin tự đặt
    icon: String, // vinh danh riêng: emoji
    winners: [{ _id: false, userId: Schema.Types.ObjectId, name: String, rank: Number, bonus: Number, bonusId: Schema.Types.ObjectId, line: String }],
    bonusMonth: String, // YYYY-MM – tháng lương ghi khoản thưởng
    public: { type: Boolean, default: false }, // công khai → popup cho toàn nhân viên (trong phạm vi)
    message: String,
    publishedAt: Date,
    publishedBy: String,
  },
  { timestamps: true },
);
YearAwardSchema.index({ year: 1, scope: 1, category: 1 }, { unique: true });
export const YearAward = getModel("YearAward", YearAwardSchema);

/** Nhân viên đã xem popup công bố tổng kết năm (mỗi mục 1 lần) */
const YearAwardSeenSchema = new Schema({
  awardId: { type: Schema.Types.ObjectId, required: true },
  userId: { type: Schema.Types.ObjectId, required: true },
  seenAt: { type: Date, default: Date.now },
});
YearAwardSeenSchema.index({ awardId: 1, userId: 1 }, { unique: true });
export const YearAwardSeen = getModel("YearAwardSeen", YearAwardSeenSchema);
