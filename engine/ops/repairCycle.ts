/**
 * دورة إصلاح كاملة لكل عطل (2026-12-18): تشخيص الجذر ← إصلاح ← تحقق حقيقي ← إغلاق التصعيد.
 *
 * كانت الطبقات السابقة ترصد وتُصلح، لكن بطاقة العطل كانت تحمل «ملخصاً» و«خطوات» بلا فصل
 * صريح بين ثلاثة أشياء يحتاجها المالك والمهندس: ما السبب الجذري؟ ماذا فُعل بالضبط؟ وما
 * الدليل أن العطل زال؟ هذا الملف يجعلها ثلاثة حقول صريحة على العطل نفسه، ويضبط ما يجوز
 * للمهندس فعله بلا قرار المالك:
 *
 *   1. **إصلاح آمن فقط**: إعادة محاولة عملية فاشلة (بسقف وتباعد متدرّج)، إعادة تشغيل خدمة
 *      داخلية (مؤقّت/دورة)، تنظيف حالة عالقة، وتصحيح إشعار/تصعيد **بعد** التحقق من زوال سببه.
 *   2. **ما يحتاج المالك يُصعَّد مرة واحدة** برابط جاهز (إعادة تفويض Drive، انتهاء رمز منصة،
 *      تغيير مخطط القاعدة، إعداد Render/المنصة) ولا يُعاد إرساله حتى يزول أو تنقضي مدة طويلة.
 *   3. **لا إغلاق بلا تحقق**: النجاح لا يُعلن إلا بنتيجة فحص حقيقي (`verification`)، والفشل
 *      يحتفظ بعدد المحاولات والموعد التالي؛ وبعد السقف يُصعَّد بدليل.
 *
 * منطق صافٍ: لا شبكة، لا ساعة حقيقية (الزمن يُمرَّر)، لا أسرار.
 */
import { type RepairPlan } from './defectLedger';

/** خطة قد تأتي من سجل الأعطال أو من دفتر المهندس (نفس الحقول الجوهرية). */
export type PlanLike = RepairPlan | { action: string; [k: string]: any };

export const REPAIR_CYCLE_POLICY = Object.freeze({
  /** سقف مطلق احتياطي (3)؛ التكرار الفعلي يحكمه `maxIdenticalAttempts`. */
  maxAttempts: 3,
  /**
   * لا يُعاد الإجراء نفسه أكثر من مرتين: تكرار ثالث بنفس الخطة بلا أثر ليس إصلاحاً
   * بل إغراق. بعد فشلين يُصعَّد السبب الجذري بدليل بدل تكرار المحاولة.
   */
  maxIdenticalAttempts: 2,
  /** تباعد متدرّج بين المحاولات: 2 د ← 10 د ← 30 د. */
  backoffMs: [2 * 60000, 10 * 60000, 30 * 60000] as readonly number[],
  /** التصعيد للمالك يُرسل مرة واحدة؛ لا يُعاد قبل هذه المدة ما لم يزل السبب ثم عاد. */
  ownerEscalationTtlMs: 30 * 86400000,
  maxCycles: 80,
  maxOwnerEscalations: 40,
  /** دورة عطل مفتوحة أقدم من هذا تُنسى (لا تتراكم للأبد). */
  maxAgeMs: 30 * 86400000,
});

/** أنواع الإجراء. `safe` وحدها تُنفَّذ تلقائياً. */
export type RepairActionKind =
  /** إعادة محاولة عملية فاشلة (قراءة GET، مزامنة، حفظ، نسخة، تجديد رمز). */
  | 'retry_operation'
  /** إعادة تشغيل خدمة داخلية (مؤقّت مراقب/دورة) عبر مشغّلها نفسه. */
  | 'restart_internal'
  /** تنظيف حالة عالقة (علم «قيد التشغيل»، مسودة منتهية، تصعيد مكرر). */
  | 'clean_stuck'
  /** تحقق فقط من إصلاح سابق (حارس/حافة/نسخة/سرعة/نطاق). */
  | 'verify'
  /** تصحيح إشعارات/تصعيدات متراكمة بعد تحقق حي من زوال سببها. */
  | 'reconcile'
  /** بيد المالك (إذن/ربط/مخطط/إعداد) — يُصعَّد مرة واحدة برابط جاهز. */
  | 'owner'
  /** عيب كود — يُحال لمهندس الكود. */
  | 'developer';

export const SAFE_REPAIR_ACTIONS: readonly RepairActionKind[] = Object.freeze(['retry_operation', 'restart_internal', 'clean_stuck', 'verify', 'reconcile']);

export function isSafeRepairAction(action: unknown): boolean {
  return SAFE_REPAIR_ACTIONS.includes(action as RepairActionKind);
}

export type RepairOutcome = 'pending' | 'fixed' | 'failed' | 'owner' | 'developer';

export interface RepairRootCause {
  summary: string;
  rule: string;
  evidence: string[];
}

export interface RepairVerification {
  ok: boolean;
  /** كيف تحققنا: فحص حي/إعادة طلب/إعادة هجوم/قياس/غياب بعد نشر. */
  method: string;
  detail: string;
  at: string;
}

/** ما يحتاج المالك: سبب صريح + رابط جاهز يفتح الإجراء نفسه. */
export type OwnerNeedCode = 'drive_reauth_required' | 'platform_token_expired' | 'db_schema_change' | 'platform_settings' | 'owner_decision';

export interface OwnerNeed {
  code: OwnerNeedCode;
  reason: string;
  /** تبويب/مسار جاهز في التطبيق (يفتحه زر «افتح» في التنبيه). */
  link: string;
  linkLabel: string;
  instructions: string;
}

export interface OwnerEscalation extends OwnerNeed {
  at: string;
  key: string;
  title: string;
}

export interface RepairCycle {
  key: string;
  /** بصمة العطل في سجل الأعطال (إن كان من السجل). */
  fp: string | null;
  title: string;
  rule: string;
  rootCause: RepairRootCause;
  action: RepairActionKind;
  actionDetail: string;
  safe: boolean;
  attempts: number;
  maxAttempts: number;
  nextAttemptAt: string | null;
  outcome: RepairOutcome;
  verification: RepairVerification | null;
  ownerEscalation: OwnerEscalation | null;
  startedAt: string;
  updatedAt: string;
}

export interface RepairSubject {
  key: string;
  fp?: string | null;
  title: string;
  rule: string;
  diagnosis: string;
  evidence: string[];
  plan: PlanLike;
  /** نوع الحادثة (cycle_stale/patrol_fix/…) لتمييز إعادة التشغيل والتنظيف. */
  incidentKind?: string | null;
}

const iso = (ms: number) => new Date(ms).toISOString();

/** هل النص يدل على فشل تفويض Drive؟ (المصدر الوحيد لهذا العطل الآن: نسخة احتياطية). */
export function isDriveReauthText(text: string): boolean {
  return /drive_reauth_required|REAUTHORIZATION_NEEDED|invalid_grant[^\n]*drive|drive[^\n]*invalid_grant|refresh_token_undecryptable|no_refresh_token/i.test(String(text || ''));
}

/** هل النص يطلب تغيير مخطط قاعدة البيانات؟ (لا يُنفَّذ آلياً أبداً). */
export function isSchemaChangeText(text: string): boolean {
  return /\b(schema|migration|migrate|ALTER TABLE|DROP COLUMN|ADD COLUMN|CREATE TABLE)\b|هجرة|مخطط قاعدة/i.test(String(text || ''));
}

/** هل النص إعداد منصة/Render؟ (بيد المالك، لا يُعدَّل آلياً). */
export function isPlatformSettingsText(text: string): boolean {
  return /\b(render|environment variable|env var|settings?|dashboard|client[_ ]?id|client[_ ]?secret)\b|إعدادات المنصة|لوحة Render|متغيّر بيئة/i.test(String(text || ''));
}

const PLATFORM_AR: Record<string, string> = {
  facebook: 'فيسبوك', instagram: 'إنستغرام', youtube: 'يوتيوب', threads: 'ثريدز', tiktok: 'تيك توك',
  telegram: 'تيليغرام', whatsapp: 'واتساب', google_business: 'Google Business', x: 'X', snapchat: 'سناب شات',
};

/** السبب الجذري المحدد بدل «خطأ داخلي» العام. */
export function rootCauseFor(input: { rule: string; title: string; diagnosis: string; evidence: string[]; plan: PlanLike }): RepairRootCause {
  const text = [input.rule, input.title, input.diagnosis, ...(input.evidence || [])].join(' ');
  const rule = String(input.rule || '');
  const evidence = (input.evidence || []).filter(Boolean).slice(0, 3);
  if (isDriveReauthText(text) || rule === 'backup-reauth') return {
    summary: 'رمز تجديد Google Drive رفضه Google (invalid_grant): التفويض أُلغي أو انتهى، فكل دورة نسخ تفشل بالسبب نفسه.',
    rule, evidence,
  };
  if (rule.startsWith('refresh:')) {
    const p = rule.slice('refresh:'.length);
    return { summary: `رمز ${PLATFORM_AR[p] || p} انتهى أو أُلغي لدى المزوّد (رفض تجديد الرمز).`, rule, evidence };
  }
  if (rule.startsWith('graph-perm:') || rule.startsWith('metrics-perm:')) {
    return { summary: `إذن مطلوب غير ممنوح لتطبيقنا على ${input.title}: المنصة ترفض العملية نفسها في كل محاولة.`, rule, evidence };
  }
  if (isSchemaChangeText(text)) return { summary: 'تغيير مخطط قاعدة البيانات مطلوب — لا يُنفَّذ بلا موافقة المالك ونسخة احتياطية موثّقة.', rule, evidence };
  if (isPlatformSettingsText(text) && rule !== 'backup-reauth') return { summary: 'إعداد على المنصة/Render يمنع العملية؛ تعديله بيد المالك وحده.', rule, evidence };
  if (rule.startsWith('http:') || rule.startsWith('slow:') || rule.startsWith('exception:') || rule.startsWith('js:')) {
    return { summary: input.diagnosis || input.title, rule, evidence };
  }
  return { summary: input.diagnosis || input.title, rule, evidence };
}

/** يحوّل خطة الإصلاح إلى نوع إجراء، ويحسم ما هو آمن. */
export function actionForPlan(plan: PlanLike, incidentKind?: string | null): { action: RepairActionKind; detail: string; safe: boolean } {
  const k = String(incidentKind || '');
  if (k === 'cycle_stale') return { action: 'restart_internal', detail: 'إعادة تسليح المؤقّت وتشغيل دورة مباشرة عبر المشغّل نفسه', safe: true };
  if (k === 'patrol_fix' || k === 'stuck') return { action: 'clean_stuck', detail: 'تحرير الحالة العالقة بلا حذف بيانات', safe: true };
  switch (plan.action) {
    case 'replay_route': return { action: 'retry_operation', detail: `إعادة تنفيذ الطلب الفاشل ${plan.path} (قراءة فقط)`, safe: true };
    case 'verify_server': return { action: 'verify', detail: 'فحص الخادم وإعادة الطلب الذي لم يُجب', safe: true };
    case 'refresh_token': return { action: 'retry_operation', detail: `تجديد رمز ${PLATFORM_AR[plan.platform] || plan.platform} عبر المزوّد`, safe: true };
    case 'rerun_metrics': return { action: 'retry_operation', detail: `إعادة مزامنة أرقام ${plan.platform ? PLATFORM_AR[plan.platform] || plan.platform : 'المنصات'}`, safe: true };
    case 'rerun_backup': return { action: 'retry_operation', detail: 'إعادة دورة النسخ الاحتياطي عبر مسارها الرسمي', safe: true };
    case 'retry_persist': return { action: 'retry_operation', detail: 'إعادة حفظ الحالة في قاعدة البيانات', safe: true };
    case 'verify_new_version': return { action: 'verify', detail: 'التحقق من ملفات النسخة الحالية وأن الملف المفقود من نسخة سابقة', safe: true };
    case 'verify_guard': return { action: 'verify', detail: `إعادة هجوم الحارس «${plan.guard}» على الخادم الحي`, safe: true };
    case 'verify_edge': return { action: 'verify', detail: `إعادة الفحص الخارجي (${plan.target}) والشهادة`, safe: true };
    case 'verify_scope_setup': return { action: 'verify', detail: `التحقق هل النطاق ${plan.scope} مطلوب وممنوح`, safe: true };
    case 'verify_backup_speed': return { action: 'verify', detail: 'قياس أول نسخة بعد آخر ظهور', safe: true };
    case 'verify_route_speed': return { action: 'verify', detail: `إعادة الطلب ${plan.path} وقياس زمنه`, safe: true };
    case 'await_measure': return { action: 'verify', detail: plan.detail, safe: true };
    case 'owner': return { action: 'owner', detail: plan.instructions, safe: false };
    case 'developer': return { action: 'developer', detail: 'إحالة لمهندس الكود (تعديل + اختبار + طلب دمج)', safe: false };
    default: return { action: 'verify', detail: 'تحقق حي من زوال العطل', safe: true };
  }
}

/**
 * ما يحتاج المالك. يُرجع null للعطل الذي يملك المهندس إصلاحه.
 * ملاحظة: عطل Drive يُصنَّف هنا حتى لو جاءت خطته «إعادة نسخة» من قاعدة قديمة.
 */
export function ownerNeedFor(input: { rule: string; title: string; diagnosis: string; evidence: string[]; plan: PlanLike }): OwnerNeed | null {
  const text = [input.rule, input.title, input.diagnosis, ...(input.evidence || [])].join(' ');
  const rule = String(input.rule || '');
  if (isDriveReauthText(text) || rule === 'backup-reauth') return {
    code: 'drive_reauth_required',
    reason: 'Google رفض رمز تجديد Drive المخزّن؛ لا تُصلحه إعادة المحاولة.',
    link: 'cloud_backup',
    linkLabel: 'افتح «النسخ السحابي» ← «إعادة الربط بنقرة واحدة»',
    instructions: 'افتح النسخ السحابي واضغط «إعادة الربط بنقرة واحدة» ووافق بحساب Google نفسه. بعدها تعود النسخ المجدولة تلقائياً.',
  };
  if (rule.startsWith('refresh:')) {
    const p = rule.slice('refresh:'.length);
    return {
      code: 'platform_token_expired',
      reason: `رمز ${PLATFORM_AR[p] || p} منتهٍ أو ملغى لدى المزوّد.`,
      link: 'platform_connections',
      linkLabel: `افتح «مركز ربط المنصات» وأعد ربط ${PLATFORM_AR[p] || p}`,
      instructions: `أعد ربط ${PLATFORM_AR[p] || p} من مركز ربط المنصات (تفويض جديد). التجديد الآلي لا ينجح بعد إلغاء الإذن.`,
    };
  }
  if (rule === 'platform_reauth') {
    return {
      code: 'platform_token_expired',
      reason: `${input.title} — التفويض منتهٍ أو ملغى ولا يُصلحه التجديد الآلي.`,
      link: 'platform_connections',
      linkLabel: 'افتح «مركز ربط المنصات» وأعد الربط',
      instructions: 'أعد ربط المنصة المتأثرة من مركز ربط المنصات. لا يُصلح انتهاء التفويض بإعادة المحاولة.',
    };
  }
  if (rule.startsWith('graph-perm:') || rule.startsWith('metrics-perm:')) return {
    code: 'platform_settings',
    reason: 'إذن/نطاق مطلوب غير ممنوح لتطبيقنا لدى المنصة.',
    link: 'platform_connections',
    linkLabel: 'افتح «مركز ربط المنصات» وراجع الأذونات',
    instructions: input.plan.action === 'owner' ? input.plan.instructions : 'أضف الإذن الناقص في إعداد التطبيق لدى المنصة ثم أعد الربط مرة واحدة.',
  };
  if (isSchemaChangeText(text)) return {
    code: 'db_schema_change',
    reason: 'تغيير مخطط قاعدة البيانات لا يُنفَّذ آلياً (يحتاج موافقتك ونسخة احتياطية).',
    link: 'cloud_backup',
    linkLabel: 'راجع النسخ الاحتياطي قبل أي تغيير مخطط',
    instructions: 'راجع التغيير المطلوب، خُذ نسخة احتياطية موثّقة، ثم وافق على الهجرة صراحةً. لا يغيّر المهندس المخطط بنفسه.',
  };
  if (isPlatformSettingsText(text)) return {
    code: 'platform_settings',
    reason: 'إعداد على Render/المنصة يمنع العملية.',
    link: 'live_room',
    linkLabel: 'افتح غرفة المهندس لرؤية التفاصيل',
    instructions: 'راجع إعدادات الخدمة/المنصة المذكورة في التقرير (Render ← Environment أو لوحة المنصة). لا يعدّلها المهندس.',
  };
  if (input.plan.action === 'owner') return {
    code: 'owner_decision',
    reason: 'قرار/إذن بيد المالك.',
    link: 'live_room',
    linkLabel: 'افتح غرفة المهندس',
    instructions: input.plan.instructions,
  };
  return null;
}

/** يبني دورة إصلاح من حادثة/عطل. */
export function buildRepairCycle(subject: RepairSubject, nowMs: number): RepairCycle {
  const { action, detail, safe } = actionForPlan(subject.plan, subject.incidentKind);
  const need = safe ? null : ownerNeedFor({ rule: subject.rule, title: subject.title, diagnosis: subject.diagnosis, evidence: subject.evidence, plan: subject.plan });
  const outcome: RepairOutcome = need ? 'owner' : action === 'developer' ? 'developer' : 'pending';
  const at = iso(nowMs);
  return {
    key: subject.key,
    fp: subject.fp ?? null,
    title: subject.title,
    rule: subject.rule,
    rootCause: rootCauseFor({ rule: subject.rule, title: subject.title, diagnosis: subject.diagnosis, evidence: subject.evidence, plan: subject.plan }),
    action,
    actionDetail: detail,
    safe,
    attempts: 0,
    maxAttempts: REPAIR_CYCLE_POLICY.maxAttempts,
    nextAttemptAt: null,
    outcome,
    verification: null,
    ownerEscalation: null,
    startedAt: at,
    updatedAt: at,
  };
}

/** هل يجوز محاولة الآن؟ (سقف + تباعد + ليست بيد المالك/مهندس الكود). */
export function canAttempt(cycle: RepairCycle, nowMs: number): { ok: boolean; reason: string; waitMs: number } {
  if (cycle.outcome === 'fixed') return { ok: false, reason: 'أُغلق بعد تحقق', waitMs: 0 };
  if (cycle.outcome === 'failed') return { ok: false, reason: 'فشل الإجراء ولم يُزل العطل — يُصعَّد بسببه الجذري', waitMs: 0 };
  if (cycle.outcome === 'owner') return { ok: false, reason: 'بيد المالك — لا محاولة آلية', waitMs: 0 };
  if (cycle.outcome === 'developer') return { ok: false, reason: 'عيب كود — بيد مهندس الكود', waitMs: 0 };
  if (cycle.attempts >= cycle.maxAttempts) return { ok: false, reason: `بلغ السقف (${cycle.maxAttempts}) — يُصعَّد`, waitMs: 0 };
  if (cycle.nextAttemptAt) {
    const t = Date.parse(cycle.nextAttemptAt);
    if (Number.isFinite(t) && nowMs < t) return { ok: false, reason: 'انتظار التباعد المتدرّج', waitMs: t - nowMs };
  }
  return { ok: true, reason: 'مسموح', waitMs: 0 };
}

/** يسجّل محاولة ويضبط موعد التالية (أو الفشل عند السقف). */
export function recordAttempt(cycle: RepairCycle, nowMs: number): RepairCycle {
  cycle.attempts += 1;
  cycle.updatedAt = iso(nowMs);
  if (cycle.attempts >= cycle.maxAttempts) {
    cycle.outcome = 'failed';
    cycle.nextAttemptAt = null;
  } else {
    const idx = Math.min(cycle.attempts - 1, REPAIR_CYCLE_POLICY.backoffMs.length - 1);
    cycle.nextAttemptAt = iso(nowMs + REPAIR_CYCLE_POLICY.backoffMs[idx]);
  }
  return cycle;
}

/** نتيجة التحقق الحقيقي: نجاح ⇒ إغلاق، فشل ⇒ إعادة بتباعد أو فشل عند السقف. */
export function recordVerification(cycle: RepairCycle, v: { ok: boolean; method: string; detail: string }, nowMs: number): RepairCycle {
  cycle.verification = { ok: Boolean(v.ok), method: String(v.method || 'real_check'), detail: String(v.detail || '').slice(0, 400), at: iso(nowMs) };
  cycle.updatedAt = iso(nowMs);
  if (v.ok) {
    cycle.outcome = 'fixed';
    cycle.nextAttemptAt = null;
  } else if (cycle.attempts >= REPAIR_CYCLE_POLICY.maxIdenticalAttempts || cycle.attempts >= cycle.maxAttempts) {
    // الإجراء نفسه لم يُزل العطل مرتين: لا محاولة ثالثة مطابقة. يبقى السبب الجذري
    // والدليل على البطاقة، ويتحرك التصعيد بدل تكرار ما لا يعمل.
    cycle.outcome = 'failed';
    cycle.nextAttemptAt = null;
  }
  return cycle;
}

/** إغلاق بعد تحقق حي أن الحادثة لم تعد تظهر (بعد إجراء المالك/نشر/تعافٍ). */
export function closeVerifiedGone(cycle: RepairCycle, detail: string, nowMs: number): RepairCycle {
  cycle.verification = { ok: true, method: 'recheck_absent', detail: String(detail || 'لم يعد يظهر في الفحص الحي').slice(0, 400), at: iso(nowMs) };
  cycle.outcome = 'fixed';
  cycle.nextAttemptAt = null;
  cycle.updatedAt = iso(nowMs);
  return cycle;
}

export function markOwner(cycle: RepairCycle, need: OwnerNeed, nowMs: number): RepairCycle {
  cycle.outcome = 'owner';
  cycle.ownerEscalation = cycle.ownerEscalation || { ...need, at: iso(nowMs), key: cycle.key, title: cycle.title };
  cycle.updatedAt = iso(nowMs);
  return cycle;
}

export function markDeveloper(cycle: RepairCycle, nowMs: number): RepairCycle {
  cycle.outcome = 'developer';
  cycle.updatedAt = iso(nowMs);
  return cycle;
}

/**
 * تصعيد المالك مرة واحدة: يُرسل الآن فقط إن لم يكن أُرسل لنفس السبب خلال المدة، ولم يكن
 * هناك تنبيه غير مقروء بالسبب نفسه (حالة ضاعت بعد restart). بعد زوال السبب يُستدعى
 * `clearOwnerEscalation` فتُسمح تنبية جديدة إن عاد.
 */
export function escalateOwnerOnce(
  map: Record<string, OwnerEscalation>,
  input: { key: string; title: string; need: OwnerNeed },
  nowMs: number,
  opts: { ttlMs?: number; hasUnread?: (need: OwnerNeed) => boolean } = {},
): { send: boolean; duplicate: boolean; escalation: OwnerEscalation } {
  const ttl = opts.ttlMs ?? REPAIR_CYCLE_POLICY.ownerEscalationTtlMs;
  const prev = map[input.key];
  if (prev && nowMs - Date.parse(prev.at) < ttl) {
    // تصعيد واحد لكل حادثة داخل المدة، ولو تغيّر كود الحاجة بين دورتين (كان تغيّر
    // الكود يفتح تصعيداً ثانياً للحادثة نفسها فيصل المالك تنبيهان لسبب واحد).
    const escalation: OwnerEscalation = { ...prev, ...input.need, at: prev.at, key: input.key, title: input.title };
    map[input.key] = escalation;
    return { send: false, duplicate: true, escalation };
  }
  if (opts.hasUnread && opts.hasUnread(input.need)) {
    const escalation: OwnerEscalation = { ...input.need, at: iso(nowMs), key: input.key, title: input.title };
    map[input.key] = escalation;
    return { send: false, duplicate: true, escalation };
  }
  const escalation: OwnerEscalation = { ...input.need, at: iso(nowMs), key: input.key, title: input.title };
  map[input.key] = escalation;
  return { send: true, duplicate: false, escalation };
}

export function clearOwnerEscalation(map: Record<string, OwnerEscalation>, key: string): void {
  delete map[key];
}

/** تقليم الذاكرة: دورات قديمة/محلولة وتصعيدات منقضية، مع سقوف صارمة. */
export function pruneRepairState(state: { repairCycles: Record<string, RepairCycle>; ownerEscalations: Record<string, OwnerEscalation> }, nowMs: number): void {
  const P = REPAIR_CYCLE_POLICY;
  for (const [k, c] of Object.entries(state.repairCycles)) {
    const t = Date.parse(c.updatedAt || c.startedAt);
    if (!Number.isFinite(t) || nowMs - t > P.maxAgeMs || (c.outcome === 'fixed' && nowMs - t > 7 * 86400000)) delete state.repairCycles[k];
  }
  const cycles = Object.entries(state.repairCycles);
  if (cycles.length > P.maxCycles) {
    cycles.sort((a, b) => (a[1].updatedAt < b[1].updatedAt ? 1 : -1));
    for (const [k] of cycles.slice(P.maxCycles)) delete state.repairCycles[k];
  }
  for (const [k, e] of Object.entries(state.ownerEscalations)) {
    const t = Date.parse(e.at);
    if (!Number.isFinite(t) || nowMs - t > P.ownerEscalationTtlMs) delete state.ownerEscalations[k];
  }
  const escalations = Object.entries(state.ownerEscalations);
  if (escalations.length > P.maxOwnerEscalations) {
    escalations.sort((a, b) => (a[1].at < b[1].at ? 1 : -1));
    for (const [k] of escalations.slice(P.maxOwnerEscalations)) delete state.ownerEscalations[k];
  }
}

// -----------------------------------------------------------------------------
// تصنيف التصعيدات والإشعارات المتراكمة (بعد تحقق فعلي فقط)
// -----------------------------------------------------------------------------
export interface EscalationLike {
  id: string;
  externalId?: string | null;
  platform?: string | null;
  reason?: string | null;
  state?: string | null;
  createdAt?: string | null;
}

export interface EscalationTriageRow {
  id: string;
  platform: string | null;
  reason: string;
  ageHours: number | null;
  /** نسخة مكررة من الحالة نفسها (نفس externalId): تُغلق بأمان وتبقى الأصل. */
  duplicateOf: string | null;
  owner: 'engineer' | 'owner';
  action: string;
}

/**
 * تصنيف التصعيدات المفتوحة: كل تصعيد زبون حقيقي بيد المالك (قرار/ردّ بشري)، والمكرر
 * لنفس الحالة الخارجية يُغلق بلا حذف لأن الأصل يبقى مفتوحاً. لا يُغلق تصعيد حقيقي بلا دليل.
 */
export function triageEscalations(records: EscalationLike[], nowMs: number): {
  open: number;
  byReason: Record<string, number>;
  duplicateIds: string[];
  rows: EscalationTriageRow[];
} {
  const open = (records || []).filter((r) => r && String(r.state || 'PENDING') !== 'RESOLVED');
  const byReason: Record<string, number> = {};
  const firstByExternal = new Map<string, EscalationLike>();
  const duplicateOf = new Map<string, string>();
  for (const r of open.slice().sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')))) {
    const ext = String(r.externalId || '').trim();
    if (!ext) continue;
    if (!firstByExternal.has(ext)) firstByExternal.set(ext, r);
    else duplicateOf.set(r.id, firstByExternal.get(ext)!.id);
  }
  const rows: EscalationTriageRow[] = open.map((r) => {
    const reason = String(r.reason || 'unclear');
    byReason[reason] = (byReason[reason] || 0) + 1;
    const t = Date.parse(String(r.createdAt || ''));
    const dup = duplicateOf.get(r.id) || null;
    return {
      id: r.id,
      platform: r.platform ?? null,
      reason,
      ageHours: Number.isFinite(t) ? Math.round((nowMs - t) / 3600000) : null,
      duplicateOf: dup,
      owner: dup ? 'engineer' : 'owner',
      action: dup ? 'إغلاق نسخة مكررة لنفس الحالة (الأصل يبقى مفتوحاً)' : 'بيد المالك — ردّ/قرار بشري (لا يُغلق آلياً)',
    };
  });
  return { open: open.length, byReason, duplicateIds: rows.filter((r) => r.duplicateOf).map((r) => r.id), rows };
}

export interface NotificationLike {
  id: string;
  type?: string | null;
  title?: string | null;
  severity?: string | null;
  read?: boolean;
  createdAt?: string | null;
  dedupeKey?: string | null;
}

export interface NotificationTriageRow {
  id: string;
  type: string;
  title: string;
  severity: string;
  ageHours: number | null;
  causeCleared: boolean;
  duplicate: boolean;
  owner: 'engineer' | 'owner';
}

/**
 * تصنيف الإشعارات غير المقروءة: ما زال سببه قائماً (تحقق حي) بيد المالك، والمكرر/الزال
 * سببه يُغلق بتقرير. لا يُعلَّم حرج مقروءاً بلا تحقق من زوال سببه.
 */
export function triageNotifications(
  rows: NotificationLike[],
  isCauseCleared: (n: NotificationLike) => boolean,
  nowMs: number,
  familyKey?: (n: NotificationLike) => string,
): { unread: number; byType: Record<string, number>; verifiedClearIds: string[]; duplicateIds: string[]; rows: NotificationTriageRow[] } {
  const unread = (rows || []).filter((n) => n && !n.read).sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  const byType: Record<string, number> = {};
  const seen = new Set<string>();
  const verifiedClearIds: string[] = [];
  const duplicateIds: string[] = [];
  const out: NotificationTriageRow[] = [];
  for (const n of unread) {
    const type = String(n.type || 'unknown');
    const title = String(n.title || '');
    byType[type] = (byType[type] || 0) + 1;
    let cleared = false;
    try { cleared = Boolean(isCauseCleared(n)); } catch { cleared = false; }
    const key = familyKey ? familyKey(n) : `${type}|${title.trim()}`;
    const duplicate = !cleared && seen.has(key);
    if (cleared) verifiedClearIds.push(n.id);
    else if (duplicate) duplicateIds.push(n.id);
    if (!cleared && !duplicate) seen.add(key);
    const t = Date.parse(String(n.createdAt || ''));
    out.push({
      id: n.id, type, title, severity: String(n.severity || 'info'),
      ageHours: Number.isFinite(t) ? Math.round((nowMs - t) / 3600000) : null,
      causeCleared: cleared, duplicate,
      owner: cleared || duplicate ? 'engineer' : 'owner',
    });
  }
  return { unread: unread.length, byType, verifiedClearIds, duplicateIds, rows: out };
}

/** ملخص للعرض/التقرير: كم دورة، كم آمنة، كم بيد المالك، ونتائجها. */
export function summarizeRepairCycles(cycles: Record<string, RepairCycle>, nowMs: number) {
  const list = Object.values(cycles || {});
  return {
    total: list.length,
    safe: list.filter((c) => c.safe).length,
    owner: list.filter((c) => c.outcome === 'owner').length,
    developer: list.filter((c) => c.outcome === 'developer').length,
    fixed: list.filter((c) => c.outcome === 'fixed').length,
    failed: list.filter((c) => c.outcome === 'failed').length,
    pending: list.filter((c) => c.outcome === 'pending').length,
    records: list
      .slice()
      .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))
      .slice(0, 40)
      .map((c) => ({
        key: c.key, title: c.title, rootCause: c.rootCause.summary, action: c.action, actionDetail: c.actionDetail,
        attempts: c.attempts, outcome: c.outcome, verification: c.verification,
        ownerEscalation: c.ownerEscalation ? { code: c.ownerEscalation.code, link: c.ownerEscalation.link, at: c.ownerEscalation.at } : null,
        ageMinutes: Math.max(0, Math.round((nowMs - Date.parse(c.startedAt)) / 60000)),
      })),
  };
}
