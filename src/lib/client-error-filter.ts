/*
 * Lỗi trình duyệt KHÔNG phải lỗi của app → không ghi vào Log lỗi hệ thống (dùng cả ở ErrorReporter lẫn /api/client-error,
 * vì điện thoại còn giữ bản JS cũ vẫn gửi lên). File thường (không "use client") để server import được.
 */
const IGNORE: RegExp[] = [
  /ResizeObserver loop/i,
  /^Script error\.?$/i,
  /chrome-extension:|moz-extension:|safari-extension:/i,
  // trình duyệt trong app Zalo / Facebook / TikTok tự chèn script (zaloJSV2, zaloNativeV2, …)
  /\bzalo\w*/i,
  /Can't find variable: (?:zalo|ZaloJS|fbq|_AutofillCallbackHandler|WeixinJSBridge|ToutiaoJSBridge)/i,
  // mất mạng / đóng trang giữa chừng (Safari: "Load failed", Chrome: "Failed to fetch", Firefox: "NetworkError…")
  /^(?:TypeError: )?(?:Load failed|Failed to fetch|NetworkError when attempting to fetch resource\.?|cancelled|The network connection was lost\.?)$/i,
  // bản sao phía trình duyệt của lỗi server (server đã ghi lỗi thật kèm mã digest)
  /An error occurred in the Server Components render/i,
];

export function ignoreClientError(message: string, stack?: string | null) {
  return IGNORE.some((r) => r.test(message) || (!!stack && r.test(stack)));
}
