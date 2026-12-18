/**
 * فترة سماح لإثبات المنصة بعد الربط: اتصال جديد بلا `providerVerified` ليس عطلاً
 * في الدقائق الأولى (قد يكون التحقق لم يكتمل بعد). بعد انتهائها يصبح عطلاً حقيقياً.
 */
export const PLATFORM_VERIFICATION_GRACE_MS = 30 * 60 * 1000;

export function withinPlatformVerificationGrace(
  connectedAt: string | null | undefined,
  nowMs: number,
  graceMs = PLATFORM_VERIFICATION_GRACE_MS,
): boolean {
  const t = connectedAt ? Date.parse(String(connectedAt)) : NaN;
  if (!Number.isFinite(t) || !Number.isFinite(nowMs)) return false;
  return nowMs >= t && nowMs - t < graceMs;
}
