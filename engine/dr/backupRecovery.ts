/**
 * حكم التعافي والسبب الجذري لتوقف النسخ — منطق حتمي بلا شبكة وبلا ساعة حقيقية.
 *
 * لماذا هذا الملف:
 *  1) `invalid_grant` كان يُترجم دائماً إلى «أعد الربط»، وهو استنتاج غير مثبت:
 *     الرمز قد يكون ملغى/منتهياً، أو صُكّ بعميل OAuth آخر، أو تالفاً في التخزين.
 *     هنا يُفصل الحكم ويُعلن مستوى الثقة (proven/likely/unknown) بدليل واحد.
 *  2) لا تُغلق حادثة النسخ لأن التنبيه هدأ أو لأن نسخة قيد التشغيل: الإغلاق يحتاج
 *     نجاحاً جديداً متحققاً **بعد** بدء الحادثة.
 *  3) التعافي نفسه يُعلَن للمالك برسالة تحمل دليله (نقطة الاستعادة + التحقق).
 *
 * كل الدوال هنا نقية: لا تقرأ الساعة ولا تتصل بأي مزوّد ولا تكشف أي سرّ.
 */

export type BackupRecoveryVerdict =
  | 'recovered'
  | 'awaiting_new_backup'
  | 'owner_reauth_required'
  | 'running'
  | 'never_backed_up'
  | 'unknown';

export interface BackupRecoveryInput {
  nowMs: number;
  /** آخر نسخة ناجحة (ISO). */
  lastSuccessAt?: string | null;
  /** نقطة الاستعادة الناتجة عن آخر نسخة ناجحة. */
  lastRecoveryPointId?: string | null;
  /** تحقق آلي من سلامة النسخة (verified) لآخر نتيجة. */
  lastSuccessVerified?: boolean | null;
  /** حالة آخر دورة نسخ: backed_up | no_change | failed | unknown. */
  lastResultState?: string | null;
  /** بداية العطل الحالي (ISO) — أول فشل تفويض أو أول ظهور للحادثة. */
  failureSince?: string | null;
  failureReason?: string | null;
  consecutiveFailures?: number | null;
  /** نسخة قيد التشغيل الآن. */
  running?: boolean | null;
  /** مهلة الحداثة المقبولة (افتراضياً 6 ساعات). */
  intervalMs?: number | null;
}

export interface BackupRecoveryReport {
  verdict: BackupRecoveryVerdict;
  /** الإغلاق مسموح فقط بنجاح جديد متحقق بعد بدء العطل. */
  canCloseIncident: boolean;
  recoveryPointId: string | null;
  ageHours: number | null;
  evidenceAr: string[];
  messageAr: string | null;
}

const DEFAULT_INTERVAL_MS = 6 * 60 * 60 * 1000;

function ms(value: string | null | undefined): number | null {
  if (!value) return null;
  const t = Date.parse(String(value));
  return Number.isFinite(t) ? t : null;
}

const OWNER_ACTIONABLE = /^(drive_reauth_required|REAUTHORIZATION_NEEDED|invalid_grant|unauthorized|no_refresh_token|refresh_token_undecryptable)$/;

export function isOwnerActionableBackupReason(reason: string | null | undefined): boolean {
  return OWNER_ACTIONABLE.test(String(reason ?? ''));
}

/** هل هذه النتيجة نسخة ناجحة (وإن لم يتغير المحتوى)؟ */
function isSuccessState(state: string | null | undefined): boolean {
  return state === 'backed_up' || state === 'no_change';
}

export function assessBackupRecovery(input: BackupRecoveryInput): BackupRecoveryReport {
  const interval = Number(input.intervalMs ?? DEFAULT_INTERVAL_MS) || DEFAULT_INTERVAL_MS;
  const lastSuccessMs = ms(input.lastSuccessAt);
  const failureSinceMs = ms(input.failureSince);
  const ageHours = lastSuccessMs == null ? null : Math.round(((input.nowMs - lastSuccessMs) / 3_600_000) * 10) / 10;
  const evidenceAr: string[] = [];
  if (input.lastSuccessAt) evidenceAr.push(`آخر نسخة ناجحة: ${input.lastSuccessAt}`);
  if (ageHours != null) evidenceAr.push(`عمرها: ${ageHours} ساعة`);
  if (input.lastRecoveryPointId) evidenceAr.push(`نقطة الاستعادة: ${input.lastRecoveryPointId}`);
  if (input.failureSince) evidenceAr.push(`بداية العطل: ${input.failureSince}`);
  if (input.failureReason) evidenceAr.push(`آخر سبب: ${input.failureReason}`);

  // النسخة قيد التشغيل ليست دليلاً على التعافي، ولا تُغلق حادثة.
  if (input.running === true && !(lastSuccessMs != null && failureSinceMs != null && lastSuccessMs > failureSinceMs)) {
    return { verdict: 'running', canCloseIncident: false, recoveryPointId: input.lastRecoveryPointId ?? null, ageHours, evidenceAr: [...evidenceAr, 'دورة نسخ قيد التشغيل'], messageAr: null };
  }
  if (lastSuccessMs == null) {
    return { verdict: 'never_backed_up', canCloseIncident: false, recoveryPointId: null, ageHours: null, evidenceAr, messageAr: null };
  }
  const newSinceFailure = failureSinceMs == null || lastSuccessMs > failureSinceMs;
  const verified = input.lastSuccessVerified === true || (input.lastResultState != null && isSuccessState(input.lastResultState) && input.lastSuccessVerified !== false);
  if (!newSinceFailure) {
    const reason = String(input.failureReason ?? '');
    const verdict: BackupRecoveryVerdict = isOwnerActionableBackupReason(reason) ? 'owner_reauth_required' : 'awaiting_new_backup';
    return { verdict, canCloseIncident: false, recoveryPointId: input.lastRecoveryPointId ?? null, ageHours, evidenceAr, messageAr: null };
  }
  if (!verified) {
    return { verdict: 'awaiting_new_backup', canCloseIncident: false, recoveryPointId: input.lastRecoveryPointId ?? null, ageHours, evidenceAr: [...evidenceAr, 'نجاح بلا تحقق سلامة'], messageAr: null };
  }
  if (ageHours != null && ageHours * 3_600_000 > interval * 2) {
    return { verdict: 'awaiting_new_backup', canCloseIncident: false, recoveryPointId: input.lastRecoveryPointId ?? null, ageHours, evidenceAr: [...evidenceAr, 'النسخة أحدث من العطل لكنها أقدم من ضعف المهلة'], messageAr: null };
  }
  const messageAr = `عاد النسخ الاحتياطي: نقطة ${input.lastRecoveryPointId ?? 'غير مسماة'} تحققت سلامتها (${input.lastSuccessAt}). لم تُحذف نسخة قديمة.`;
  return {
    verdict: 'recovered',
    canCloseIncident: true,
    recoveryPointId: input.lastRecoveryPointId ?? null,
    ageHours,
    evidenceAr: [...evidenceAr, 'نسخة جديدة متحققة بعد العطل'],
    messageAr,
  };
}

/**
 * بوابة إغلاق حادثة النسخ: تُمنع حتى يثبت نجاح جديد متحقق بعد `firstSeenAt`.
 * السبب: حادثة `backup_stale` تختفي من الفحص لحظياً إن صارت نسخة «قيد التشغيل»
 * أو تغيّر إعداد التفويض، فيُغلق العطل بتقرير ✅ بلا أي نسخة جديدة — وهذا كذب.
 */
export function backupIncidentClosable(input: {
  incidentFirstSeenAt?: string | null;
  lastSuccessAt?: string | null;
  lastSuccessVerified?: boolean | null;
  lastResultState?: string | null;
  running?: boolean | null;
}): { canClose: boolean; whyAr: string } {
  const last = ms(input.lastSuccessAt);
  const since = ms(input.incidentFirstSeenAt);
  if (last == null) return { canClose: false, whyAr: 'لا نسخة ناجحة مسجلة بعد.' };
  if (input.running === true) return { canClose: false, whyAr: 'نسخة قيد التشغيل الآن — تُغلق بعد نتيجتها المتحققة.' };
  const verified = input.lastSuccessVerified === true || (input.lastResultState != null && isSuccessState(input.lastResultState) && input.lastSuccessVerified !== false);
  if (!verified) return { canClose: false, whyAr: 'النسخة الجديدة لم تُتحقق سلامتها.' };
  if (since != null && last <= since) return { canClose: false, whyAr: 'آخر نسخة ناجحة أقدم من بداية الحادثة — لا دليل تعافٍ.' };
  return { canClose: true, whyAr: 'نسخة جديدة متحققة بعد بداية الحادثة.' };
}

export type DriveAuthRootCause =
  | 'client_changed'
  | 'revoked_or_expired'
  | 'token_shape_suspicious'
  | 'credentials_rejected'
  | 'provider_unavailable'
  | 'storage_unreadable'
  | 'not_configured'
  | 'unknown';

export interface DriveAuthRejectionInput {
  providerCode?: string | null;
  httpStatus?: number | null;
  reason?: string | null;
  /** حالة ربط الرمز بالعميل: match | client_changed | unrecorded | unknown. */
  bindingStatus?: string | null;
  /** شكل الرمز بعد الفك: ok | suspicious | empty (بلا قيمة). */
  tokenShape?: string | null;
  clientIdSource?: string | null;
  /** آخر استخدام ناجح للرمز: يبطل فرضية الانتهاء إن كان الرمز صالحاً قبل أقل من 7 أيام. */
  lastSuccessAt?: string | null;
  nowMs?: number;
}

export interface DriveAuthRejectionReport {
  rootCause: DriveAuthRootCause;
  confidence: 'proven' | 'likely' | 'unknown';
  evidenceAr: string[];
  actionAr: string;
  /** هل الإجراء عند المالك (إعادة ربط) أم عند المهندس/المزود؟ */
  ownerAction: boolean;
}

export function explainDriveAuthRejection(input: DriveAuthRejectionInput): DriveAuthRejectionReport {
  const reason = String(input.reason ?? '');
  const providerCode = String(input.providerCode ?? '');
  const status = Number(input.httpStatus ?? 0) || null;
  const binding = String(input.bindingStatus ?? 'unknown');
  const evidenceAr: string[] = [];
  if (providerCode) evidenceAr.push(`كود المزوّد: ${providerCode}`);
  if (status) evidenceAr.push(`رمز HTTP: ${status}`);
  if (reason && reason !== providerCode) evidenceAr.push(`السبب: ${reason}`);
  if (input.tokenShape) evidenceAr.push(`شكل الرمز: ${input.tokenShape}`);
  if (input.clientIdSource) evidenceAr.push(`مصدر اعتماد العميل: ${input.clientIdSource}`);
  if (binding !== 'unknown') evidenceAr.push(`ربط الرمز بالعميل: ${binding}`);

  if (reason === 'client_missing' || reason === 'client_secret_missing') {
    return { rootCause: 'not_configured', confidence: 'proven', evidenceAr, ownerAction: true, actionAr: 'اضبط DRIVE_OAUTH_CLIENT_ID/SECRET في بيئة الخدمة ثم أعد المحاولة.' };
  }
  if (reason === 'refresh_token_undecryptable') {
    return { rootCause: 'storage_unreadable', confidence: 'proven', evidenceAr, ownerAction: true, actionAr: 'الرمز المخزّن لا يُفكّ بمفتاح التشفير الحالي: راجع مفتاح DRIVE_TOKEN_ENCRYPTION_KEY قبل إعادة الربط.' };
  }
  if (input.tokenShape === 'suspicious') {
    // رمز تالف/مقصوص يردّ Google عليه invalid_grant أيضاً — لا يُقرأ كإلغاء إذن.
    return { rootCause: 'token_shape_suspicious', confidence: 'likely', evidenceAr, ownerAction: true, actionAr: 'الرمز المخزّن غير مطابق لشكل رموز Google: أعد الربط، وتحقّق أن النسخ الاحتياطي والمركز يقرآن نفس الصف ونفس المفتاح.' };
  }
  if (providerCode === 'invalid_client' || status === 401 && !providerCode) {
    return { rootCause: 'credentials_rejected', confidence: 'proven', evidenceAr, ownerAction: true, actionAr: 'Google رفض زوج client_id/client_secret نفسه: صحّح اعتماد العميل في بيئة الخدمة (لا تُعد الربط قبل ذلك).' };
  }
  if (providerCode === 'invalid_grant' && binding === 'client_changed') {
    return { rootCause: 'client_changed', confidence: 'proven', evidenceAr, ownerAction: true, actionAr: 'بصمة العميل تغيّرت بعد التفويض: أعد اعتماد العميل القديم أو أعد ربط Drive بالعميل الحالي.' };
  }
  const transient = status != null && status >= 500;
  if (transient || /timeout|timedout|network|unavailable|backend|econn|enotfound|eai_again|socket|5\d\d/i.test(providerCode || reason)) {
    return { rootCause: 'provider_unavailable', confidence: 'likely', evidenceAr, ownerAction: false, actionAr: 'عطل مؤقت عند المزوّد: يعيد المهندس المحاولة تلقائياً بعد تراجع؛ لا حاجة لإعادة ربط.' };
  }
  if (providerCode === 'invalid_grant') {
    // invalid_grant وحده لا يميّز الإلغاء من الانتهاء، ولا حتى من رمز صُكّ بعميل آخر
    // حين لا توجد بصمة محفوظة. الحكم «محتمل» والفرضيتان مذكورتان بلا اختراع سبب.
    // لكن الرمز الذي كان يعمل قبل ساعات لا يمكن أن يكون قد انتهى بقاعدة 7 أيام،
    // فالفرضية التي ينقضها دليلنا تُسقَط ولا تُعرض كتفسير ممكن.
    const validRecently = (() => {
      const t = Date.parse(String(input.lastSuccessAt || ''));
      if (!Number.isFinite(t)) return null;
      const hours = (Number(input.nowMs ?? Date.now()) - t) / 3_600_000;
      return hours >= 0 && hours < 7 * 24 ? Math.round(hours * 10) / 10 : null;
    })();
    const hyps = validRecently != null
      ? [`إلغاء الإذن من جهة الحساب (كلمة مرور/إزالة وصول) — الرمز كان يعمل قبل ${validRecently} ساعة فانتهاء 7 أيام (Testing) مستبعَد`]
      : ['إلغاء الإذن أو انتهاء صلاحيته (شاشة OAuth في وضع Testing تُنهي الرموز بعد 7 أيام)'];
    if (validRecently != null) evidenceAr.push(`الرمز كان يعمل قبل ${validRecently} ساعة ⇒ فرضية انتهاء 7 أيام ينقضها الدليل`);
    if (binding === 'unrecorded' || binding === 'unknown') hyps.push('أو صُكّ الرمز بعميل OAuth آخر (لا بصمة محفوظة تُثبت أو تنفي)');
    return {
      rootCause: 'revoked_or_expired',
      confidence: 'likely',
      evidenceAr: [...evidenceAr, `الفرضيات: ${hyps.join(' / ')}`],
      ownerAction: true,
      actionAr: validRecently != null
        ? `الرمز كان يعمل قبل ${validRecently} ساعة ثم رُفض: أعد ربط Drive بنقرة واحدة بحساب Google نفسه (لم ينتهِ بمرور الوقت)، وتأكد أن شاشة الموافقة «In production». بعد الربط تُحفظ بصمة العميل فتُثبت أي تغيّر مستقبلي.`
        : 'أعد ربط Drive بنقرة واحدة بحساب Google نفسه، وتأكد أن شاشة الموافقة «In production». بعد الربط تُحفظ بصمة العميل فتُثبت أي تغيّر مستقبلي.',
    };
  }
  return { rootCause: 'unknown', confidence: 'unknown', evidenceAr, ownerAction: false, actionAr: 'راجع /api/dr/health/detail وتقرير المشرف؛ لا إجراء بلا دليل.' };
}
