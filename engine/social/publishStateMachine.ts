/**
 * آلة حالات النشر الدائمة (المرحلة 0-ب).
 *
 * ready → claimed → publishing → published | failed | unknown_needs_reconciliation
 *
 * القاعدة الحاسمة: تُكتب `publishing` **بنجاح مؤكد** قبل نداء المنصة. إن انهار
 * الخادم/فشل الحفظ بعد النداء، تبقى الحالة `publishing` على القرص، وعند الإقلاع
 * تُحوَّل إلى `unknown_needs_reconciliation` فلا يُعاد النشر قبل مطابقة المنصة
 * أو قرار المالك. لا نشر ثانٍ أعمى.
 *
 * منطق صافٍ بلا شبكة/ساعة/أسرار، قابل للاختبار مباشرة.
 */

export type PublishAttemptState =
  | 'ready'
  | 'claimed'
  | 'publishing'
  | 'published'
  | 'failed'
  | 'unknown_needs_reconciliation';

export interface PublishAttempt {
  key: string;
  platform: string;
  postId: string | null;
  state: PublishAttemptState;
  createdAt: string;
  updatedAt: string;
  claimedAt: string | null;
  publishingAt: string | null;
  finishedAt: string | null;
  providerPostId: string | null;
  externalVideoId: string | null;
  code: string | null;
  error: string | null;
  retryable: boolean;
  reconciledAt: string | null;
  reconciliationNote: string | null;
}

/** هل يجوز بدء نداء نشر جديد لهذا المفتاح؟ */
export function canStartPublish(attempt: PublishAttempt | null | undefined): { allow: boolean; code: string | null } {
  if (!attempt) return { allow: true, code: null };
  if (attempt.state === 'published') return { allow: false, code: 'IDEMPOTENT_ALREADY_COMPLETED' };
  if (attempt.state === 'publishing') return { allow: false, code: 'PUBLISH_IN_FLIGHT_ON_DISK' };
  if (attempt.state === 'unknown_needs_reconciliation') return { allow: false, code: 'UNKNOWN_EXTERNAL_STATE_NEEDS_RECONCILIATION' };
  // claimed/failed/ready: لا مانع دائم (failed يعني فشلاً مؤكداً قبل/بعد النداء بلا أثر).
  return { allow: true, code: null };
}

/**
 * عند الإقلاع: أي `publishing` أقدم من المهلة يعني أن العملية انقطعت بلا نتيجة
 * مؤكدة. لا نُعيد النشر؛ نُعلن الحاجة للمطابقة.
 */
export function reconcileOnStartup(attempt: PublishAttempt, nowMs: number, graceMs = 2 * 60 * 1000): PublishAttempt {
  if (attempt.state !== 'publishing') return attempt;
  const started = Date.parse(attempt.publishingAt || attempt.updatedAt || attempt.createdAt);
  if (!Number.isFinite(started) || nowMs - started < graceMs) return attempt;
  return {
    ...attempt,
    state: 'unknown_needs_reconciliation',
    updatedAt: new Date(nowMs).toISOString(),
    finishedAt: attempt.finishedAt || new Date(nowMs).toISOString(),
    code: 'INTERRUPTED_AFTER_SEND',
    error: 'انقطع التنفيذ بعد كتابة publishing وقبل تثبيت النتيجة. لا يُعاد النشر قبل مطابقة المنصة أو قرار المالك.',
    retryable: false,
  };
}

/** تصنيف نتيجة النداء إلى حالة نهائية مقترحة (قبل تثبيتها في الخزن). */
export function classifyPublishResult(input: {
  ok: boolean;
  pendingRetry?: boolean;
  failureKind?: 'network_after_send' | 'provider_rejected' | 'pre_provider' | string | null;
  providerPostId?: string | null;
  externalVideoId?: string | null;
  code?: string | null;
  error?: string | null;
}): { state: PublishAttemptState; code: string | null; retryable: boolean } {
  const providerId = input.providerPostId || input.externalVideoId || null;
  if (input.ok && providerId) return { state: 'published', code: input.code || null, retryable: false };
  if (input.pendingRetry) return { state: 'failed', code: input.code || 'PENDING_RETRY', retryable: true };
  if (input.failureKind === 'network_after_send') {
    return { state: 'unknown_needs_reconciliation', code: input.code || 'NETWORK_AFTER_SEND', retryable: false };
  }
  return { state: 'failed', code: input.code || null, retryable: true };
}
