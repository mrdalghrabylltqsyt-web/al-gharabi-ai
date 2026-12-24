import type { Incident } from './siteEngineer';

/** Conservative diagnosis: a symptom is not a proven root cause. */
export type Diagnosis = {
  incidentKey: string;
  category: 'storage' | 'authorization' | 'scheduler' | 'backup' | 'resource' | 'provider' | 'unknown';
  confidence: 'confirmed' | 'suspected' | 'unknown';
  cause: string;
  evidence: string[];
  proposedAction: string;
  requiresOwner: boolean;
  canAutoRepair: boolean;
  verification: string;
};

const sanitize = (value: string): string => value
  .replace(/(Bearer\s+)[^\s]+/gi, '$1[REDACTED]')
  .replace(/((?:token|secret|password|api[_-]?key)\s*[=:]\s*)[^\s,;]+/gi, '$1[REDACTED]')
  .slice(0, 350);

const CATEGORIES: readonly Diagnosis['category'][] = ['storage', 'authorization', 'scheduler', 'backup', 'resource', 'provider', 'unknown'];
const CONFIDENCE: readonly Diagnosis['confidence'][] = ['confirmed', 'suspected', 'unknown'];

/** إعادة بناء تشخيص محفوظ بلا فقد الحقول وبلا ثقة ممنوحة من التخزين. */
export function normalizeDiagnosis(raw: any, incidentKey: string): Diagnosis | null {
  if (!raw || typeof raw !== 'object') return null;
  if (!CATEGORIES.includes(raw.category) || !CONFIDENCE.includes(raw.confidence)) return null;
  const requiresOwner = raw.requiresOwner === true;
  const unknown = raw.category === 'unknown' || raw.confidence === 'unknown';
  return {
    incidentKey: typeof raw.incidentKey === 'string' && raw.incidentKey ? raw.incidentKey.slice(0, 200) : incidentKey,
    category: raw.category,
    confidence: raw.confidence,
    cause: sanitize(String(raw.cause || '')),
    evidence: Array.isArray(raw.evidence) ? raw.evidence.slice(0, 5).map((x: any) => sanitize(String(x))) : [],
    proposedAction: sanitize(String(raw.proposedAction || '')),
    requiresOwner,
    canAutoRepair: raw.canAutoRepair === true && !requiresOwner && !unknown,
    verification: sanitize(String(raw.verification || '')),
  };
}

export function diagnoseIncident(incident: Incident): Diagnosis {
  const evidence = incident.evidence.slice(0, 5).map(sanitize);
  const base = {
    incidentKey: incident.key,
    evidence,
    requiresOwner: Boolean(incident.needsOwner),
    canAutoRepair: !incident.needsOwner && !incident.observeOnly,
  };
  if (incident.needsOwner) return {
    ...base, category: incident.kind === 'storage_down' ? 'storage' : 'authorization',
    confidence: 'suspected', cause: 'تتطلب الحالة تحقق المالك؛ لا يوجد دليل كافٍ على سبب جذري مؤكد',
    proposedAction: sanitize(incident.needsOwner), canAutoRepair: false,
    verification: 'إعادة فحص المؤشر الأصلي بعد إجراء المالك؛ لا يُغلق العطل قبل اختفائه',
  };
  switch (incident.kind) {
    case 'persist_failing':
    case 'storage_down':
      return { ...base, category: 'storage', confidence: 'suspected', cause: 'خلل في جاهزية التخزين أو الحفظ؛ يلزم دليل من محول التخزين', proposedAction: 'فحص جاهزية التخزين ثم إعادة محاولة آمنة وفق السياسة الحالية', verification: 'نجاح حفظ وقراءة حالة غير حساسة والتحقق من زوال سلسلة الفشل' };
    case 'cycle_stale':
      return { ...base, category: 'scheduler', confidence: 'suspected', cause: 'تأخر دورة مجدولة؛ السبب الجذري غير مثبت', proposedAction: 'إعادة تشغيل الدورة المسموح بها فقط إن لم تكن موقوفة عمداً', verification: 'تسجيل وقت دورة ناجحة أحدث من وقت اكتشاف الحادثة' };
    case 'backup_stale':
      return { ...base, category: 'backup', confidence: 'suspected', cause: 'نسخة احتياطية متأخرة؛ سبب التأخر غير مثبت', proposedAction: 'إعادة المحاولة وفق حدود الموارد دون حذف نسخ سابقة', verification: 'وجود نسخة جديدة ناجحة وقابلة للتحقق' };
    case 'memory_high':
    case 'loop_lag':
      return { ...base, category: 'resource', confidence: 'suspected', cause: 'ضغط موارد ملحوظ دون سبب جذري مثبت', proposedAction: 'المراقبة والتصعيد دون إعادة تشغيل أو تغيير إعدادات', canAutoRepair: false, verification: 'عودة المؤشر إلى النطاق الطبيعي في قراءات متتالية' };
    case 'youtube_errors':
    case 'meta_read_failing':
      return { ...base, category: 'provider', confidence: 'suspected', cause: 'أخطاء موصل خارجي؛ يلزم تصنيف الاستجابة الأصلية', proposedAction: 'إعادة محاولة قراءة آمنة فقط مع احترام حدود المزود', verification: 'نجاح استعلام قراءة حقيقي وزوال سلسلة الأخطاء' };
    default:
      return { ...base, category: 'unknown', confidence: 'unknown', cause: 'لم يتوفر دليل يحدد السبب الجذري', proposedAction: 'جمع أدلة إضافية أو التصعيد؛ لا إصلاح تخميني', canAutoRepair: false, verification: 'اختبار انحدار محدد يثبت زوال العطل الأصلي' };
  }
}

/** Never report an incident resolved from a successful action alone. */
export function verifiedOutcome(diagnosis: Diagnosis, verification: { checked: boolean; ok: boolean; evidence?: string }): {
  status: 'resolved' | 'unverified'; summary: string;
} {
  if (verification.checked && verification.ok && verification.evidence?.trim()) {
    return { status: 'resolved', summary: `تم التحقق من زوال العطل: ${sanitize(verification.evidence)}` };
  }
  return { status: 'unverified', summary: `لا دليل كافياً على زوال العطل ${diagnosis.incidentKey}; يبقى مفتوحاً` };
}
