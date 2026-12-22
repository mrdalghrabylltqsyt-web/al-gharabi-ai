/**
 * إعادة محاولة حفظ الحالة بعد فشل — منطق صافٍ (بلا مؤقّتات ولا شبكة).
 *
 * السبب: `persistState()` يكتب اللقطة كاملة، لكن عند فشل الكتابة لا يعيد المحاولة
 * إطلاقاً. الكتابة التالية (قد تكون دورة مراقب بعد 5 دقائق، أو لا شيء خارج نافذة
 * العمل) هي التي تُنقذ التغيير — وإن جاء SIGTERM قبلها فُقد. إعادة محاولة واحدة
 * موجزة بتراجع أسّي تُغلق هذه النافذة، مع شرطين:
 *   - لا نوقظ القاعدة ليلاً: تُلغى المحاولة خارج نافذة العمل وبلا زائر حديث.
 *   - سقف محاولات: لا حلقة إصلاح لا نهائية.
 */

/** 5ث → 15ث → 60ث → 5د ثم تتوقف. */
export const PERSIST_RETRY_DELAYS_MS: readonly number[] = [5_000, 15_000, 60_000, 300_000];

/** زائر حديث يعني القاعدة مستيقظة أصلاً، فإعادة المحاولة لا تكلّف استيقاظاً. */
export const RECENT_TRAFFIC_WINDOW_MS = 10 * 60 * 1000;

export interface PersistRetryDecisionInput {
  /** رقم المحاولة القادمة (0 = الأولى). */
  attempt: number;
  storageReady: boolean;
  /** داخل نافذة العمل 08:00–24:00 بغداد. */
  withinActiveWindow: boolean;
  /** آخر طلب خارجي حقيقي (0 = لا شيء). */
  lastExternalTrafficAt: number;
  nowMs: number;
}

export interface PersistRetryDecision {
  retry: boolean;
  delayMs: number;
  reason: 'retry' | 'storage_not_ready' | 'outside_window_idle' | 'attempts_exhausted';
}

export function decidePersistRetry(input: PersistRetryDecisionInput): PersistRetryDecision {
  const attempt = Math.max(0, Math.floor(Number(input.attempt) || 0));
  if (!input.storageReady) return { retry: false, delayMs: 0, reason: 'storage_not_ready' };
  if (attempt >= PERSIST_RETRY_DELAYS_MS.length) return { retry: false, delayMs: 0, reason: 'attempts_exhausted' };
  const recentTraffic = input.lastExternalTrafficAt > 0 && input.nowMs - input.lastExternalTrafficAt < RECENT_TRAFFIC_WINDOW_MS;
  if (!input.withinActiveWindow && !recentTraffic) return { retry: false, delayMs: 0, reason: 'outside_window_idle' };
  return { retry: true, delayMs: PERSIST_RETRY_DELAYS_MS[attempt], reason: 'retry' };
}
