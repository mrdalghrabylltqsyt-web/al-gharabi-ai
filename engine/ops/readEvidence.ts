/**
 * دليل قراءة المراقب — منطق صافٍ (2026-12-31).
 *
 * العطل المُثبت: مسار YouTube كان يستخدم `lastPollAt` (وقت آخر **محاولة**) كأنه وقت
 * آخر **قراءة ناجحة**. وlastPollAt يُحدَّث أيضاً عند تخطّي الدورة (حصة/بوابة/خطأ)،
 * فيُعلن النظام «القراءة سليمة» بينما لم تُقرأ المنصة إطلاقاً — وتظهر «0 تفاعل» كأنها
 * نتيجة مؤكدة. هذا الملف يفصل المفاهيم:
 *
 *   lastPollAt     = آخر محاولة دورية (تنظيم الإيقاع).
 *   lastReadOkAt   = آخر قراءة **نجحت فعلاً من المزوّد** (دليل الاستقبال الوحيد).
 *   lastPollOutcome= نتيجة آخر محاولة (قراءة/تخطٍّ/خطأ) بلا ادعاء نجاح.
 */
export type ReadOutcome =
  | 'read_ok'
  | 'skipped_gate'
  | 'skipped_quota_low'
  | 'skipped_quota_paced'
  | 'outside_window'
  | 'error'
  | 'never';

export const READ_OUTCOME_AR: Readonly<Record<ReadOutcome, string>> = Object.freeze({
  read_ok: 'قراءة ناجحة من المزوّد',
  skipped_gate: 'لم تُقرأ: بوابة القراءة مغلقة أو المراقبة معطّلة',
  skipped_quota_low: 'لم تُقرأ: الحصة المتبقية منخفضة وأُعطيت الأولوية للنشر',
  skipped_quota_paced: 'لم تُقرأ: قراءات اليوم سبقت إيقاع الحصة وتُستأنف لاحقاً',
  outside_window: 'لم تُقرأ: خارج نافذة العمل المخطّطة (نوم/استئناف صباحي)',
  error: 'فشلت آخر محاولة قراءة',
  never: 'لا محاولة قراءة بعد',
});

export interface WatcherReadFacts {
  /** وقت آخر محاولة (يشمل المتخطّاة والفاشلة) — للإيقاع فقط. */
  lastPollAt?: string | null;
  /** وقت آخر قراءة نجحت من المزوّد. */
  lastReadOkAt?: string | null;
  /** نتيجة آخر محاولة كما سجّلها المراقب. */
  lastPollOutcome?: string | null;
  lastError?: string | null;
  consecutiveErrors?: number;
}

export interface ReadEvidence {
  /** هل وقعت محاولة قراءة (لا تخطٍّ)؟ */
  attempted: boolean;
  /** true = آخر قراءة نجحت؛ false = فشلت؛ null = لا دليل قراءة (تخطٍّ أو لا محاولة). */
  ok: boolean | null;
  /** آخر قراءة ناجحة فعلاً (لا آخر محاولة). */
  lastReadAt: string | null;
  lastAttemptAt: string | null;
  outcome: ReadOutcome;
  /** سبب مقروء بلا ادعاء نجاح. */
  reasonAr: string;
}

function normalizeOutcome(raw: string | null | undefined, hasError: boolean): ReadOutcome {
  const v = String(raw || '').trim();
  if (hasError || v === 'error') return 'error';
  if (v === 'read_ok') return 'read_ok';
  if (v === 'skipped_quota_low') return 'skipped_quota_low';
  if (v === 'skipped_quota_paced') return 'skipped_quota_paced';
  if (v === 'outside_window') return 'outside_window';
  if (v === 'skipped_gate') return 'skipped_gate';
  return 'never';
}

/**
 * يحكم دليل القراءة من حقائق مسجّلة فقط. لا يُعلن `ok:true` إلا بقراءة ناجحة فعلية،
 * ولا يحوّل تخطّي الحصة أو نافذة النوم إلى «سليم» أو إلى «صفر تفاعلات مؤكد».
 */
export function deriveReadEvidence(facts: WatcherReadFacts, nowMs: number = Date.now()): ReadEvidence {
  const attemptMs = facts.lastPollAt ? Date.parse(String(facts.lastPollAt)) : NaN;
  const readMs = facts.lastReadOkAt ? Date.parse(String(facts.lastReadOkAt)) : NaN;
  const lastAttemptAt = Number.isFinite(attemptMs) ? new Date(attemptMs).toISOString() : null;
  const lastReadAt = Number.isFinite(readMs) ? new Date(readMs).toISOString() : null;
  const hasError = Boolean(facts.lastError) || Number(facts.consecutiveErrors || 0) > 0;
  const outcome = normalizeOutcome(facts.lastPollOutcome, hasError);
  const base = { lastReadAt, lastAttemptAt, outcome };
  if (outcome === 'error') {
    // رمز الخطأ فقط إن كان رمزاً تقنياً (بلا فراغات/نصّ حر) — لا يُسرَّب نصّ قد يحمل بيانات عميل.
    const raw = String(facts.lastError || '').trim();
    const code = /^[A-Za-z0-9_.:-]{1,40}$/.test(raw) ? ` (${raw})` : '';
    return { ...base, attempted: true, ok: false, reasonAr: `فشلت آخر محاولة قراءة${code} — البيانات قد تكون قديمة.` };
  }
  if (outcome === 'read_ok') {
    return { ...base, attempted: true, ok: true, reasonAr: lastReadAt ? `قراءة ناجحة (${lastReadAt}).` : 'قراءة ناجحة.' };
  }
  if (outcome === 'never') {
    return { ...base, attempted: false, ok: null, reasonAr: 'لا محاولة قراءة مسجّلة بعد.' };
  }
  return { ...base, attempted: false, ok: null, reasonAr: `${READ_OUTCOME_AR[outcome]}${lastReadAt ? ` · آخر قراءة ناجحة ${lastReadAt}` : ' · لا قراءة ناجحة بعد'}.` };
}

/** عمر آخر قراءة ناجحة بالدقائق (null إن لا قراءة) — لعتبة «قديمة» في الشاشات. */
export function readAgeMinutes(lastReadAt: string | null, nowMs: number): number | null {
  const ms = lastReadAt ? Date.parse(lastReadAt) : NaN;
  if (!Number.isFinite(ms)) return null;
  return Math.max(0, Math.round((nowMs - ms) / 60000));
}
