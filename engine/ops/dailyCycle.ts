/**
 * دورة اليوم الكاملة — نافذة عمل نهارية + نوم ليلي + استئناف صباحي متحقق (منطق صافٍ).
 *
 * قرار المالك (2026-12-30): الموظف الرقمي يعمل 08:00–23:00 بتوقيت بغداد (UTC+3 ثابت)،
 * وينام 23:00–08:00 لقبول نافذة انقطاع ليلية تحفظ حصة Render المجانية. كل صباح يجب أن
 * يستعرض النظام ما فاته ويستعيده، بلا ادعاء استعادة كاملة ولا نشر مزدوج ولا موافقة متجاوَزة.
 *
 * هذا الملف هو **المصدر الوحيد** للسياسة والحالة:
 *   - حدود النافذة تُقرأ من `activeWindow.ts` (لا نسخة ثانية).
 *   - آلة الحالة: QUIESCING → SLEEPING → WAKING → RECONCILING → ACTIVE، مع DEGRADED وNEEDS_OWNER.
 *   - نقطة تفتيش دائمة (checkpoint) تحمل آخر مؤشرات المزامنة والحمل والنشر والحصص والقفل.
 *   - قرار لكل نشر مجدول فات موعده أثناء النوم (لا نشر فوري بالجملة).
 *   - تقرير صباحي بأرقام حقيقية فقط؛ الغياب يُعلن «غير متاح» ولا يُخترع.
 *
 * لا شبكة ولا ساعة حقيقية هنا: الزمن والمزوّدون والحصص تُمرَّر صراحةً.
 */

import { DEFAULT_ACTIVE_WINDOW, isWithinActiveWindow, type ActiveWindowConfig } from './activeWindow';
import { acquireLease, isLeaseStale, normalizeLease, type DurableLease } from '../social/durableLease';

// ─────────────────────────────────────────────────────────────────────────────
// الحدود والثواني الثابتة
// ─────────────────────────────────────────────────────────────────────────────

const MIN_MS = 60_000;
const DAY_MS = 24 * 60 * MIN_MS;

/** الحالة الطبيعية للخدمة أثناء الليل: 9 ساعات (23:00 → 08:00 بغداد). */
export const QUIET_HOURS_EXPECTED = 9;

/**
 * أقل مدة انقطاع تُعتبر «نومة ليلية» تستحق استئنافاً صباحياً كاملاً.
 * أقل من ذلك (cold start عادي بعد 15 دقيقة خمول) لا يحتاج تقريراً صباحياً.
 */
export const MIN_OFFLINE_FOR_RECOVERY_MS = 60 * MIN_MS;

/**
 * هامش «الاستيقاظ في موعده»: أقل من هذه الدقائق بعد نهاية النافذة الهادئة يُعد
 * التزاماً بالموعد (زمن الإقلاع البارد نفسه). ما فوقه تأخر معلن لا يُخفى.
 */
export const WAKE_DELAY_TOLERANCE_MINUTES = 3;

/** أقل مدة رصد حياة خارج الجدول تُعلن — دونها قد تكون لقطة إغلاق النافذة نفسها. */
export const OFF_SCHEDULE_MIN_MINUTES = 10;

/** حكم زمني واحد يفصل النوم المخطّط عن تأخر الاستيقاظ عن استيقاظ غير مخطّط. */
export type MorningVerdict = 'planned_sleep' | 'wake_delayed' | 'woke_during_quiet' | 'unknown';

export const MORNING_VERDICT_LABELS_AR: Record<MorningVerdict, string> = {
  planned_sleep: 'نوم مخطّط ثم استيقاظ في موعده — لا عطل.',
  wake_delayed: 'استيقاظ متأخر بعد نهاية النافذة الهادئة: الخدمة كانت غير متاحة داخل نافذة العمل — تأخير إيقاظ معلن، لا انهيار مُثبت.',
  woke_during_quiet: 'استيقاظ داخل النافذة الهادئة (غير مخطّط) — راجع سببه.',
  unknown: 'لا دليل زمني كافٍ — لا حكم.',
};

/** سقوف الاستئناف الصباحي — تحفظ الحصص المجانية من اندفاع واحد عند الفتح. */
export const RECOVERY_LIMITS = Object.freeze({
  /** دورة استيعاب واحدة لكل منصة (لا حلقات متتابعة تستهلك الحصة). */
  catchUpCyclesPerPlatform: 1,
  /** أقصى عدد منصات تُستأنف في تشغيل واحد. */
  platformsPerRunCap: 10,
  /** أقصى عدد منشورات مجدولة تُصالح في تشغيل واحد. */
  maxPublishReconciliations: 25,
  /** سقف زمني كامل للاستئناف (بعده يبقى DEGRADED ويُكمَل في الدورة التالية). */
  maxRuntimeMs: 8 * MIN_MS,
  /** مدة قفل الاستئناف الدائم: يكفي لإنهاء الدورة، وينتهي تلقائياً بعد تعطّل. */
  leaseTtlMs: 10 * MIN_MS,
  /** عدد التقارير الصباحية المحفوظة. */
  reportsKept: 7,
  /** سقف إيصالات النشر المحفوظة في نقطة التفتيش. */
  receiptsKept: 200,
});

// ─────────────────────────────────────────────────────────────────────────────
// آلة الحالة
// ─────────────────────────────────────────────────────────────────────────────

export type DailyPhase = 'QUIESCING' | 'SLEEPING' | 'WAKING' | 'RECONCILING' | 'ACTIVE' | 'DEGRADED' | 'NEEDS_OWNER';

export const DAILY_PHASE_LABELS_AR: Readonly<Record<DailyPhase, string>> = Object.freeze({
  QUIESCING: 'يُجهّز نقطة تفتيش قبل النوم',
  SLEEPING: 'نائم (خارج نافذة العمل)',
  WAKING: 'يستيقظ ويتحقق من القاعدة والاعتمادات',
  RECONCILING: 'يستعيد ما فات ويصالح النشر',
  ACTIVE: 'يعمل طبيعياً داخل النافذة',
  DEGRADED: 'يعمل جزئياً — مزوّد أو خطوة استئناف ناقصة',
  NEEDS_OWNER: 'متوقف بأمان — يحتاج إجراء المالك',
});

/** هل الحالة تمنع النشر الخارجي (fail-closed)؟ */
export function phaseBlocksPublishing(phase: DailyPhase): boolean {
  return phase === 'QUIESCING' || phase === 'SLEEPING' || phase === 'WAKING' || phase === 'RECONCILING' || phase === 'NEEDS_OWNER';
}

/** هل الحالة تسمح بالعمل الدوري العادي؟ */
export function phaseAllowsPeriodicWork(phase: DailyPhase): boolean {
  return phase === 'ACTIVE' || phase === 'DEGRADED';
}

export interface PhaseInput {
  nowMs: number;
  current: DailyPhase;
  /** هل اللحظة داخل نافذة العمل؟ (من activeWindow.ts) */
  windowOpen: boolean;
  /** هل القاعدة/التخزين سليم للكتابة؟ */
  dbReady: boolean;
  /** هل كُتبت نقطة التفتيش لهذه النومة؟ */
  checkpointSaved: boolean;
  /** هل الاستئناف الصباحي أُكمل (نجح أو فشل جزئي معلن)؟ */
  recoveryDone: boolean;
  /** هل هناك نقص حرج يمنع أي عمل خارجي؟ */
  unsafeForOutbound: boolean;
}

export interface PhaseDecision {
  phase: DailyPhase;
  changed: boolean;
  reasonAr: string;
}

/**
 * يحسم الحالة التالية من الحالة الحالية والأدلة. لا يقفز مرحلة:
 *   SLEEPING → WAKING → RECONCILING → ACTIVE، والفشل الصريح يذهب إلى DEGRADED أو NEEDS_OWNER.
 */
export function nextPhase(input: PhaseInput): PhaseDecision {
  const pick = (phase: DailyPhase, reasonAr: string): PhaseDecision => ({
    phase, changed: phase !== input.current, reasonAr,
  });
  if (!input.dbReady) {
    return pick('NEEDS_OWNER', 'قاعدة البيانات غير متاحة للكتابة — لا عمل خارجي حتى تعود (fail-closed).');
  }
  if (!input.windowOpen) {
    if (input.current === 'SLEEPING') return pick('SLEEPING', 'خارج نافذة العمل، ونقطة التفتيش محفوظة.');
    if (input.checkpointSaved) return pick('SLEEPING', 'حُفظت نقطة التفتيش؛ تُترك الخدمة تنام طبيعياً.');
    return pick('QUIESCING', 'خارج نافذة العمل: يُكتب checkpoint قبل السكون.');
  }
  // داخل النافذة.
  if (input.unsafeForOutbound) {
    return pick('NEEDS_OWNER', 'الاستئناف غير آمن للنشر الخارجي (الاستقبال يُستأنف، والنشر يبقى محجوباً).');
  }
  if (input.current === 'SLEEPING' || input.current === 'QUIESCING') {
    return pick('WAKING', 'داخل نافذة العمل: بدأ التحقق من القاعدة والاعتمادات والحصص.');
  }
  if (input.current === 'WAKING') {
    return input.recoveryDone ? pick('ACTIVE', 'اكتمل الاستئناف.') : pick('RECONCILING', 'التحقق سليم: بدأ استرجاع الفترة الماضية.');
  }
  if (input.current === 'RECONCILING') {
    return input.recoveryDone ? pick('ACTIVE', 'اكتمل الاسترجاع والمصالحة.') : pick('RECONCILING', 'الاسترجاع جارٍ ضمن سقفه.');
  }
  if (input.current === 'NEEDS_OWNER') {
    return input.recoveryDone ? pick('ACTIVE', 'زال سبب الحجب (بإقرار المالك/التحقق).') : pick('NEEDS_OWNER', 'بانتظار إجراء المالك.');
  }
  return pick(input.current === 'DEGRADED' ? 'DEGRADED' : 'ACTIVE', input.current === 'DEGRADED' ? 'يعمل جزئياً؛ سبب النقص معلن.' : 'يعمل طبيعياً.');
}

// ─────────────────────────────────────────────────────────────────────────────
// نافذة النوم
// ─────────────────────────────────────────────────────────────────────────────

export interface QuietInterval {
  startMs: number;
  endMs: number;
  ongoing: boolean;
}

/**
 * آخر فترة نوم (من إغلاق النافذة إلى فتحها التالي). تُستعمل لحساب مدة الانقطاع
 * ولمعرفة هل نشر مجدول وقع أثناء النوم فعلاً.
 */
export function lastQuietInterval(nowMs: number, cfg: ActiveWindowConfig = DEFAULT_ACTIVE_WINDOW): QuietInterval | null {
  if (!cfg.enabled) return null;
  const startMin = (cfg.endUtcHour % 24) * 60;
  const endMin = (cfg.startUtcHour % 24) * 60;
  if (startMin === endMin) return null;
  const durationMin = ((endMin - startMin) + 1440) % 1440;
  if (durationMin <= 0) return null;
  const d = new Date(nowMs);
  const todayStart = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  let best: QuietInterval | null = null;
  for (const offset of [-2, -1, 0]) {
    const startMs = todayStart + offset * DAY_MS + startMin * MIN_MS;
    const endMs = startMs + durationMin * MIN_MS;
    if (startMs <= nowMs) best = { startMs, endMs, ongoing: nowMs < endMs };
  }
  return best;
}

/** هل اللحظة وقعت داخل آخر فترة نوم؟ (تُستعمل لقرار النشر المجدول). */
export function isDuringLastQuiet(epochMs: number, nowMs: number, cfg: ActiveWindowConfig = DEFAULT_ACTIVE_WINDOW): boolean {
  const q = lastQuietInterval(nowMs, cfg);
  return Boolean(q && epochMs >= q.startMs && epochMs < q.endMs);
}

// ─────────────────────────────────────────────────────────────────────────────
// نقطة التفتيش الدائمة
// ─────────────────────────────────────────────────────────────────────────────

export interface ProviderCursor {
  platform: string;
  /** آخر استقبال ناجح معروف لهذه المنصة (ISO) — من سجل الاستيعاب الحقيقي. */
  lastSuccessfulAt: string | null;
  /** آخر معرّف خارجي مُعالَج (دليل منع التكرار). */
  lastExternalId: string | null;
  /** حدّ احتفاظ المزوّد المعلن (بلا ادعاء استعادة ما لا يعرضه المزوّد). */
  retentionNoteAr: string | null;
}

export interface PublishReceiptRef {
  postId: string;
  platform: string;
  providerPostId: string;
  at: string;
}

export interface QuotaSnapshot {
  renderHoursThisMonth: number | null;
  renderLimitHours: number;
  renderBasis: 'estimated' | 'measured';
  noteAr: string;
  /**
   * لحظة أخذ اللقطة. اللقطة تُحفظ في نقطة التفتيش وتشيخ، بينما مؤشّر الحصة الحيّ
   * في `/api/health` يُحسب لكل طلب — بلا هذا الطابع يظهر رقمان مختلفان بالاسم نفسه
   * (2.5 مقابل 4.8 ساعة) ولا يعرف القارئ أيّهما الآن.
   */
  asOf?: string | null;
}

export interface MorningReport {
  id: string;
  generatedAt: string;
  shutdownAt: string | null;
  startupAt: string | null;
  /** الفجوة بين آخر نقطة تفتيش واستيقاظ العملية (ليست كامل النافذة الهادئة). */
  offlineMinutes: number | null;
  /** مدة النافذة الهادئة المخططة من الجدول (مثلاً 540 = 9 ساعات). */
  plannedQuietMinutes?: number;
  quietWindowStartAt?: string | null;
  quietWindowEndAt?: string | null;
  /** الفترة بين آخر نقطة تفتيش وبدء الاستئناف (بلا معالجة). */
  unprocessedIntervalMinutes?: number | null;
  recoveryStartedAt?: string | null;
  recoveryCompletedAt?: string | null;
  /** مدة الاستعادة الفعلية (بدء الاستئناف → اكتماله) بالثواني. */
  recoveryDurationSeconds?: number | null;
  /** دقائق تأخر الاستيقاظ بعد نهاية النافذة الهادئة المخطّطة (0 = في موعده). */
  wakeDelayMinutes?: number | null;
  /** حكم زمني واحد: نوم مخطّط / تأخر إيقاظ / استيقاظ داخل النوم / بلا دليل. */
  verdict?: MorningVerdict;
  verdictAr?: string;
  /** آخر لحظة رُصدت فيها العملية حيّة **بعد** إغلاق النافذة (دليل تشغيل خارج الجدول). */
  offScheduleObservedUntil?: string | null;
  offScheduleMinutes?: number | null;
  offScheduleNoteAr?: string | null;
  /** آخر دورة مكتملة للعقل المركزي كما رُئيت لحظة التقرير (لقطة، لا ادعاء). */
  brainLastCycleAt?: string | null;
  /** هل أكمل العقل دورة **بعد** الاستيقاظ المتحقق؟ null = لا دليل. */
  brainCycleAfterWake?: boolean | null;
  lastActivityAt?: string | null;
  platforms: Array<{
    platform: string;
    connected: boolean;
    providerVerified: boolean;
    lastInboundAt: string | null;
    catchUp: 'ok' | 'failed' | 'skipped_not_connected' | 'not_attempted';
    recoveredEvents: number;
    noteAr: string;
  }>;
  recovered: { messages: number; comments: number; seriousBuyers: number; processed: number };
  pending: { inquiries: number; comments: number; scheduledPosts: number; uncertainOperations: number };
  duplicatesPrevented: number;
  missedSchedules: number;
  rescheduled: number;
  heldForOwner: number;
  uncertainPublishing: number;
  unrecoverableGaps: Array<{ platform: string; reasonAr: string }>;
  quota: QuotaSnapshot;
  quotaResetDetected: boolean;
  ownerActions: string[];
  limitationsAr: string[];
}

export interface DailyCheckpoint {
  version: 1;
  updatedAt: string;
  phase: DailyPhase;
  phaseChangedAt: string;
  /** آخر لحظة كان النظام فيها ACTIVE (قبل النوم). */
  lastActiveAt: string | null;
  /** لحظة إغلاق النافذة وحفظ checkpoint (بداية الانقطاع الفعلي). */
  lastQuiescedAt: string | null;
  /** لحظة أول طلب استيقاظ ناجح بعد النوم (وقت البدء الفعلي). */
  lastWakeVerifiedAt: string | null;
  lastReconciledAt: string | null;
  cursors: ProviderCursor[];
  pending: { inquiries: number; comments: number; approvedDrafts: number; scheduledPosts: number; uncertainOperations: number };
  receipts: PublishReceiptRef[];
  quota: QuotaSnapshot;
  lease: DurableLease | null;
  recovery: {
    attempt: number;
    startedAt: string | null;
    completedAt: string | null;
    lastError: string | null;
    degradedReasonAr: string | null;
    lastReport: MorningReport | null;
    reports: MorningReport[];
  };
}

export function defaultQuotaSnapshot(): QuotaSnapshot {
  return {
    renderHoursThisMonth: null,
    renderLimitHours: 750,
    renderBasis: 'estimated',
    noteAr: 'ساعات Render تقدير من العملية (لا API مجاني من Render)؛ الرقم الفعلي للحصة المشتركة يُقرأ من لوحة Render للمالك.',
  };
}

export function defaultDailyCheckpoint(nowIso: string): DailyCheckpoint {
  return {
    version: 1,
    updatedAt: nowIso,
    phase: 'ACTIVE',
    phaseChangedAt: nowIso,
    lastActiveAt: nowIso,
    lastQuiescedAt: null,
    lastWakeVerifiedAt: null,
    lastReconciledAt: null,
    cursors: [],
    pending: { inquiries: 0, comments: 0, approvedDrafts: 0, scheduledPosts: 0, uncertainOperations: 0 },
    receipts: [],
    quota: defaultQuotaSnapshot(),
    lease: null,
    recovery: { attempt: 0, startedAt: null, completedAt: null, lastError: null, degradedReasonAr: null, lastReport: null, reports: [] },
  };
}

const isIso = (v: unknown): v is string => typeof v === 'string' && Number.isFinite(Date.parse(v));

/** تطبيع checkpoint محفوظ: أي حقل تالف يُستبدل بالافتراضي، ولا تُخترع أرقام. */
export function normalizeDailyCheckpoint(raw: unknown, nowIso: string): DailyCheckpoint {
  const base = defaultDailyCheckpoint(nowIso);
  if (!raw || typeof raw !== 'object') return base;
  const r = raw as Record<string, any>;
  const phase: DailyPhase = (Object.keys(DAILY_PHASE_LABELS_AR) as DailyPhase[]).includes(r.phase) ? r.phase : base.phase;
  const num = (v: unknown) => (Number.isFinite(Number(v)) ? Math.max(0, Math.floor(Number(v))) : 0);
  const cursors: ProviderCursor[] = Array.isArray(r.cursors)
    ? r.cursors
        .filter((c: any) => c && typeof c === 'object' && String(c.platform || '').trim())
        .slice(0, 20)
        .map((c: any) => ({
          platform: String(c.platform).slice(0, 40),
          lastSuccessfulAt: isIso(c.lastSuccessfulAt) ? c.lastSuccessfulAt : null,
          lastExternalId: c.lastExternalId == null ? null : String(c.lastExternalId).slice(0, 200),
          retentionNoteAr: c.retentionNoteAr == null ? null : String(c.retentionNoteAr).slice(0, 300),
        }))
    : [];
  const receipts: PublishReceiptRef[] = Array.isArray(r.receipts)
    ? r.receipts
        .filter((x: any) => x && typeof x === 'object' && String(x.postId || '').trim() && String(x.providerPostId || '').trim())
        .slice(-RECOVERY_LIMITS.receiptsKept)
        .map((x: any) => ({
          postId: String(x.postId).slice(0, 100),
          platform: String(x.platform || '').slice(0, 40),
          providerPostId: String(x.providerPostId).slice(0, 200),
          at: isIso(x.at) ? x.at : nowIso,
        }))
    : [];
  const reports: MorningReport[] = Array.isArray(r.recovery?.reports)
    ? r.recovery.reports.filter((x: any) => x && typeof x === 'object' && typeof x.id === 'string').slice(-RECOVERY_LIMITS.reportsKept)
    : [];
  const quota = r.quota && typeof r.quota === 'object'
    ? {
        renderHoursThisMonth: Number.isFinite(Number(r.quota.renderHoursThisMonth)) ? Number(r.quota.renderHoursThisMonth) : null,
        renderLimitHours: Number.isFinite(Number(r.quota.renderLimitHours)) && Number(r.quota.renderLimitHours) > 0 ? Number(r.quota.renderLimitHours) : 750,
        renderBasis: r.quota.renderBasis === 'measured' ? 'measured' as const : 'estimated' as const,
        noteAr: String(r.quota.noteAr || base.quota.noteAr).slice(0, 400),
        asOf: isIso(r.quota.asOf) ? r.quota.asOf : null,
      }
    : base.quota;
  return {
    version: 1,
    updatedAt: isIso(r.updatedAt) ? r.updatedAt : nowIso,
    phase,
    phaseChangedAt: isIso(r.phaseChangedAt) ? r.phaseChangedAt : nowIso,
    lastActiveAt: isIso(r.lastActiveAt) ? r.lastActiveAt : null,
    lastQuiescedAt: isIso(r.lastQuiescedAt) ? r.lastQuiescedAt : null,
    lastWakeVerifiedAt: isIso(r.lastWakeVerifiedAt) ? r.lastWakeVerifiedAt : null,
    lastReconciledAt: isIso(r.lastReconciledAt) ? r.lastReconciledAt : null,
    cursors,
    pending: {
      inquiries: num(r.pending?.inquiries),
      comments: num(r.pending?.comments),
      approvedDrafts: num(r.pending?.approvedDrafts),
      scheduledPosts: num(r.pending?.scheduledPosts),
      uncertainOperations: num(r.pending?.uncertainOperations),
    },
    receipts,
    quota,
    lease: normalizeLease(r.lease),
    recovery: {
      attempt: num(r.recovery?.attempt),
      startedAt: isIso(r.recovery?.startedAt) ? r.recovery.startedAt : null,
      completedAt: isIso(r.recovery?.completedAt) ? r.recovery.completedAt : null,
      lastError: r.recovery?.lastError == null ? null : String(r.recovery.lastError).slice(0, 120),
      degradedReasonAr: r.recovery?.degradedReasonAr == null ? null : String(r.recovery.degradedReasonAr).slice(0, 300),
      lastReport: reports.length ? reports[reports.length - 1] : (r.recovery?.lastReport && typeof r.recovery.lastReport === 'object' ? r.recovery.lastReport as MorningReport : null),
      reports,
    },
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// قفل الاستئناف (dirable lease) — يمنع استئنافين متزامنين
// ─────────────────────────────────────────────────────────────────────────────

export function tryAcquireRecoveryLease(
  checkpoint: DailyCheckpoint,
  input: { owner: string; nowMs: number },
): { acquired: boolean; checkpoint: DailyCheckpoint; reasonAr: string } {
  const res = acquireLease(checkpoint.lease, { owner: input.owner, nowMs: input.nowMs, ttlMs: RECOVERY_LIMITS.leaseTtlMs });
  if (!res.acquired) {
    return {
      acquired: false,
      checkpoint,
      reasonAr: `استئناف آخر ما زال يملك القفل حتى ${new Date(Number(checkpoint.lease?.expiresAtMs) || input.nowMs).toISOString()} — لا تشغيل مزدوج.`,
    };
  }
  return {
    acquired: true,
    checkpoint: { ...checkpoint, lease: res.lease },
    reasonAr: res.recovered ? 'قفل استئناف متقادم استُردّ (نسخة سابقة توقفت).' : 'أُخذ قفل الاستئناف.',
  };
}

export function recoveryLeaseHeld(checkpoint: DailyCheckpoint, nowMs: number): boolean {
  return Boolean(checkpoint.lease && !isLeaseStale(checkpoint.lease, nowMs));
}

/**
 * هل أُنجز استئناف هذه النومة فعلاً؟ الهوية هي **آخر نقطة تفتيش** لا الوقت: إعادة تشغيل
 * الخادم أثناء الاستئناف (أو بعده قبل حفظ `lastReconciledAt`) كانت تُنتج نوبة ثانية
 * وتقريراً/تنبيهاً مكرراً لنفس النومة. تقرير محفوظ لنفس نقطة التفتيش = لا تكرار.
 */
export function recoveryAlreadyReportedFor(checkpoint: DailyCheckpoint, shutdownAt: string | null): boolean {
  if (!shutdownAt) return false;
  const all = [checkpoint.recovery.lastReport, ...(checkpoint.recovery.reports || [])];
  return all.some((r) => Boolean(r && r.shutdownAt && r.shutdownAt === shutdownAt));
}

// ─────────────────────────────────────────────────────────────────────────────
// مصالحة النشر المجدول الذي فات أثناء النوم
// ─────────────────────────────────────────────────────────────────────────────

export interface MissedPublishInput {
  id: string;
  title: string;
  status: string;
  /** جدار بغداد المحلي (YYYY-MM-DDTHH:mm). */
  scheduledFor: string | null;
  approved: boolean;
  /** موافقة المالك الصريحة على إعادة الجدولة عند فوات الموعد. */
  allowRescheduleOnMiss: boolean;
  /** إيصال مزوّد مسجّل مسبقاً (providerPostId) — يمنع النشر المزدوج. */
  providerPostId: string | null;
  /** المنصات المستهدفة المتصلة والموثقة الآن. */
  readyPlatforms: string[];
  /** هل الوسيط (صورة/فيديو) متاح فعلاً على الخادم؟ */
  mediaAvailable: boolean;
}

export type MissedPublishAction =
  | 'already_published'
  | 'not_due'
  | 'reschedule'
  | 'hold_for_owner'
  | 'blocked_no_connection'
  | 'blocked_media';

export interface MissedPublishDecision {
  postId: string;
  title: string;
  action: MissedPublishAction;
  reasonAr: string;
  /** الموعد الجديد (جدار بغداد) عند action=reschedule. */
  newWall: string | null;
  missedDuringSleep: boolean;
}

export interface MissedPublishContext {
  nowMs: number;
  cfg: ActiveWindowConfig;
  /** موعد إعادة الجدولة المقترح (جدار بغداد) من استراتيجية الجدولة القائمة. */
  rescheduleWall: (input: { scheduledFor: string | null; nowMs: number }) => string | null;
  /** تحويل جدار بغداد إلى epoch (نفس دالة المشروع). */
  wallToEpoch: (wall: string) => number;
}

/**
 * قرار واحد لكل منشور مجدول فات موعده. الترتيب مقصود:
 *   1) إيصال مزوّد ⇒ منشور فعلاً (لا إعادة نشر أبداً).
 *   2) لم يفت بعد ⇒ لا شيء.
 *   3) بلا موافقة ⇒ بيد المالك.
 *   4) وسيط مفقود ⇒ بيد المالك (لا بناء على بايتات غائبة).
 *   5) بلا اتصال موثّق ⇒ يبقى مجدولاً (لا فشل نهائي).
 *   6) فات أثناء النوم وموافقة إعادة الجدولة ⇒ موعد جديد صريح.
 *   7) غير ذلك ⇒ بيد المالك (لا نشر فوري بالجملة، ولا تغيير موعد بلا إذن).
 */
export function decideMissedPublish(input: MissedPublishInput, ctx: MissedPublishContext): MissedPublishDecision {
  const base = { postId: input.id, title: input.title };
  if (input.providerPostId) {
    return { ...base, action: 'already_published', reasonAr: 'يوجد إيصال مزوّد مسجّل: المحتوى منشور فعلاً — لا إعادة نشر.', newWall: null, missedDuringSleep: false };
  }
  const epoch = input.scheduledFor ? ctx.wallToEpoch(input.scheduledFor) : NaN;
  if (!Number.isFinite(epoch) || epoch > ctx.nowMs) {
    return { ...base, action: 'not_due', reasonAr: 'لم يفت موعده بعد.', newWall: null, missedDuringSleep: false };
  }
  const missedDuringSleep = isDuringLastQuiet(epoch, ctx.nowMs, ctx.cfg);
  if (!input.approved) {
    return { ...base, action: 'hold_for_owner', reasonAr: 'لا موافقة مالك على النشر — يبقى بانتظار الاعتماد.', newWall: null, missedDuringSleep };
  }
  if (!input.mediaAvailable) {
    return { ...base, action: 'blocked_media', reasonAr: 'وسيط المنشور غير متاح على الخادم — لا نشر بوسيط مفقود.', newWall: null, missedDuringSleep };
  }
  if (!input.readyPlatforms.length) {
    return { ...base, action: 'blocked_no_connection', reasonAr: 'لا منصة متصلة وموثقة الآن — يبقى مجدولاً ولا يُعلن فشلاً.', newWall: null, missedDuringSleep };
  }
  if (missedDuringSleep && input.allowRescheduleOnMiss) {
    const newWall = ctx.rescheduleWall({ scheduledFor: input.scheduledFor, nowMs: ctx.nowMs });
    if (newWall) {
      return { ...base, action: 'reschedule', reasonAr: 'فات أثناء النوم، والمالك أجاز إعادة الجدولة: يُنقل إلى أقرب موعد لاحق صريح.', newWall, missedDuringSleep };
    }
  }
  return {
    ...base,
    action: 'hold_for_owner',
    reasonAr: missedDuringSleep
      ? 'فات أثناء نافذة النوم بلا إجازة إعادة جدولة — يُعاد للمالك (لا نشر فوري عند الاستيقاظ).'
      : 'فات موعده خارج نافذة النوم — يُعاد للمالك بدل النشر المتأخر.',
    newWall: null,
    missedDuringSleep,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// أولويات الاستئناف (قرار المالك)
// ─────────────────────────────────────────────────────────────────────────────

export const RECOVERY_PRIORITIES = Object.freeze([
  { rank: 1, id: 'serious_buyers', labelAr: 'زبائن جادّون محتملون', owner: 'existing_serious_buyer' },
  { rank: 2, id: 'unanswered_messages', labelAr: 'رسائل زبائن بلا رد', owner: 'existing_owner_alerts' },
  { rank: 3, id: 'product_inquiries', labelAr: 'استفسارات منتجات جديدة', owner: 'existing_owner_alerts' },
  { rank: 4, id: 'comments_needing_attention', labelAr: 'تعليقات تحتاج انتباهاً', owner: 'existing_escalation' },
  { rank: 5, id: 'approved_campaigns', labelAr: 'حملات معتمدة ونشر مجدول', owner: 'existing_scheduler' },
  { rank: 6, id: 'analytics', labelAr: 'تحليلات غير حرجة', owner: 'existing_metrics' },
]);

export interface RecoveryWorkItem {
  id: string;
  priority: number;
}

/** ترتيب ثابت حتمي: الأولوية ثم المعرّف (لا ترتيب عشوائي يتغيّر بين التشغيلات). */
export function orderRecoveryWork<T extends RecoveryWorkItem>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id));
}

// ─────────────────────────────────────────────────────────────────────────────
// التقرير الصباحي
// ─────────────────────────────────────────────────────────────────────────────

export interface MorningReportInput {
  nowMs: number;
  checkpoint: DailyCheckpoint;
  platforms: MorningReport['platforms'];
  recovered: MorningReport['recovered'];
  pending: MorningReport['pending'];
  duplicatesPrevented: number;
  publishDecisions: MissedPublishDecision[];
  uncertainPublishing: number;
  unrecoverableGaps: MorningReport['unrecoverableGaps'];
  quota: QuotaSnapshot;
  /** هل تغيّر شهر الحصة أثناء الانقطاع؟ */
  quotaMonthReset: boolean;
  /** إجراءات المالك المطلوبة من أنظمة قائمة (تصعيدات/إعادة ربط…). */
  ownerActions: string[];
  /** النافذة الهادئة المخطّطة (تُحسب من الجدول في الخادم) — لفصلها عن فجوة آخر نقطة تفتيش. */
  quiet?: QuietInterval | null;
  /**
   * آخر لحظة محفوظة رُصدت فيها العملية حيّة (لقطة مؤشر الحصة المحفوظة قبل الإقلاع).
   * إن وقعت **بعد** إغلاق النافذة فهي دليل على تشغيل خارج الجدول يُعلن ولا يُخفى.
   */
  lastOffScheduleAliveAt?: string | null;
  /** آخر دورة مكتملة للعقل المركزي (حقيقي من حالة التشغيل، لا تقدير). */
  brainLastCycleAt?: string | null;
}

export function buildMorningReport(input: MorningReportInput): MorningReport {
  const shutdownMs = input.checkpoint.lastQuiescedAt ? Date.parse(input.checkpoint.lastQuiescedAt) : NaN;
  const startupMs = input.checkpoint.lastWakeVerifiedAt ? Date.parse(input.checkpoint.lastWakeVerifiedAt) : NaN;
  const offlineMinutes = Number.isFinite(shutdownMs) && Number.isFinite(startupMs) && startupMs > shutdownMs
    ? Math.round((startupMs - shutdownMs) / MIN_MS)
    : null;
  // النافذة الهادئة المخطّطة من الجدول — منفصلة تماماً عن فجوة «آخر نقطة تفتيش → الاستيقاظ»
  // (قد يكون آخر checkpoint متأخراً عن بداية النافذة بسبب نشر/إعادة تشغيل أثناء النوم).
  const quiet = input.quiet ?? lastQuietInterval(input.nowMs, DEFAULT_ACTIVE_WINDOW);
  const plannedQuietMinutes = quiet ? Math.round((quiet.endMs - quiet.startMs) / MIN_MS) : 0;
  const recoveryStartMs = input.checkpoint.recovery.startedAt ? Date.parse(input.checkpoint.recovery.startedAt) : NaN;
  const unprocessedIntervalMinutes = Number.isFinite(shutdownMs) && Number.isFinite(recoveryStartMs) && recoveryStartMs > shutdownMs
    ? Math.round((recoveryStartMs - shutdownMs) / MIN_MS)
    : null;
  // الصدق الزمني: اكتمال أقدم من البدء ليس دليلاً على هذه النوبة (بقايا نوبة سابقة في
  // checkpoint محفوظ) — يُعلن غير مسجّل بدل تقرير «اكتمل قبل أن يبدأ».
  const recoveryDoneRawMs = input.checkpoint.recovery.completedAt ? Date.parse(input.checkpoint.recovery.completedAt) : NaN;
  const recoveryDoneMs = Number.isFinite(recoveryDoneRawMs) && Number.isFinite(recoveryStartMs) && recoveryDoneRawMs >= recoveryStartMs
    ? recoveryDoneRawMs
    : NaN;
  const recoveryCompletedAt = Number.isFinite(recoveryDoneMs) ? input.checkpoint.recovery.completedAt ?? null : null;
  const recoveryDurationSeconds = Number.isFinite(recoveryDoneMs)
    ? Math.max(0, Math.round((recoveryDoneMs - recoveryStartMs) / 1000))
    : null;
  // تأخر الاستيقاظ: من نهاية النافذة الهادئة إلى لحظة التحقق الفعلي. منفصل تماماً عن
  // طول النافذة المخطّطة وعن فجوة نقطة التفتيش — ثلاثة أرقام لا رقم واحد.
  const wakeDelayMinutes = Number.isFinite(startupMs) && quiet
    ? Math.max(0, Math.round((startupMs - quiet.endMs) / MIN_MS))
    : null;
  const verdict: MorningVerdict = (() => {
    if (!Number.isFinite(startupMs) || !Number.isFinite(shutdownMs) || startupMs <= shutdownMs) return 'unknown';
    if (quiet && startupMs < quiet.endMs) return startupMs >= quiet.startMs ? 'woke_during_quiet' : 'planned_sleep';
    return (wakeDelayMinutes ?? 0) >= WAKE_DELAY_TOLERANCE_MINUTES ? 'wake_delayed' : 'planned_sleep';
  })();
  // تشغيل خارج الجدول: لقطة محفوظة تثبت أن العملية كانت حيّة بعد إغلاق النافذة.
  const offAliveMs = input.lastOffScheduleAliveAt ? Date.parse(input.lastOffScheduleAliveAt) : NaN;
  const offScheduleObserved = Boolean(quiet)
    && Number.isFinite(offAliveMs)
    && offAliveMs > (quiet as QuietInterval).startMs + OFF_SCHEDULE_MIN_MINUTES * MIN_MS
    && offAliveMs < (quiet as QuietInterval).endMs;
  const offScheduleMinutes = offScheduleObserved ? Math.round((offAliveMs - (quiet as QuietInterval).startMs) / MIN_MS) : null;
  // العقل المركزي: هل أكمل دورة **بعد** الاستيقاظ؟ دليل من وقت دورة حقيقي، لا ادعاء تشغيل.
  const brainLastCycleMs = input.brainLastCycleAt ? Date.parse(input.brainLastCycleAt) : NaN;
  const brainCycleAfterWake = Number.isFinite(brainLastCycleMs) && Number.isFinite(startupMs)
    ? brainLastCycleMs >= startupMs
    : null;
  const decisions = input.publishDecisions.slice(0, RECOVERY_LIMITS.maxPublishReconciliations);
  const missed = decisions.filter((d) => d.action !== 'not_due' && d.action !== 'already_published').length;
  const rescheduled = decisions.filter((d) => d.action === 'reschedule').length;
  const held = decisions.filter((d) => d.action === 'hold_for_owner' || d.action === 'blocked_media' || d.action === 'blocked_no_connection').length;
  const limitations = [
    'الاستعادة محدودة بما يعرضه المزوّد فعلاً: لا تُستعاد أحداث حُذفت أو تجاوزت حدّ الاحتفاظ لديه.',
    'Webhooks التي لم تصل أثناء النوم لا تُخترع؛ ما لم يُقرأ من المزوّد يُعلن فجوة صريحة.',
    'ساعات Render تقدير من العملية؛ الرقم الفعلي للحصة المشتركة يُقرأ من لوحة Render.',
  ];
  if (input.platforms.some((p) => p.catchUp === 'failed')) limitations.push('منصة أو أكثر تعذّر استرجاعها هذه الدورة — تُعاد في الدورة التالية بلا إعلان نجاح.');
  if (input.quotaMonthReset) limitations.push('تغيّر شهر الحصة أثناء الانقطاع: أرقام الحصة أدناه لقطة لحظة الاستئناف لا مجموع الشهر السابق.');
  if (verdict === 'wake_delayed') {
    limitations.push('تأخر الاستيقاظ معلن: جدولة GitHub Actions المجانية قد تتأخر أو تُسقط التشغيل، والاستيقاظ يحتاج طلباً وارداً — لا ضمان لموعد 08:00 بالضبط.');
  }
  if (verdict === 'woke_during_quiet') limitations.push('استيقاظ داخل النافذة الهادئة (غير مخطّط): السبب غير مُثبت من داخل التطبيق — يحتاج سجل المزوّد.');
  if (offScheduleMinutes != null) {
    limitations.push(`تشغيل خارج الجدول: رُصدت العملية حيّة بعد إغلاق النافذة (${offScheduleMinutes} دقيقة بعد بدء النوم) — هذه الدقائق داخل الساعات الملاحَظة ولا تُحتسب نومًا.`);
  }
  // التأخر الزمني إجراء مالك صريح يُشتق من الأرقام نفسها (مصدر واحد، بلا تكرار في الخادم).
  const ownerActions = [...input.ownerActions];
  if (verdict === 'wake_delayed' && wakeDelayMinutes != null) {
    ownerActions.push(`تأخر الاستيقاظ ${wakeDelayMinutes} دقيقة بعد نهاية النافذة الهادئة: تحقّق من جدولة النبضة (GitHub Actions قد يتأخر أو يُسقط التشغيل) ومن وجود طلب وارد يوقظ الخدمة.`);
  }
  return {
    id: `morning-${new Date(input.nowMs).toISOString().replace(/[:.]/g, '-')}`,
    generatedAt: new Date(input.nowMs).toISOString(),
    shutdownAt: input.checkpoint.lastQuiescedAt,
    startupAt: input.checkpoint.lastWakeVerifiedAt,
    offlineMinutes,
    plannedQuietMinutes,
    quietWindowStartAt: quiet ? new Date(quiet.startMs).toISOString() : null,
    quietWindowEndAt: quiet ? new Date(quiet.endMs).toISOString() : null,
    unprocessedIntervalMinutes,
    recoveryStartedAt: input.checkpoint.recovery.startedAt ?? null,
    recoveryCompletedAt,
    recoveryDurationSeconds,
    wakeDelayMinutes,
    verdict,
    verdictAr: MORNING_VERDICT_LABELS_AR[verdict],
    offScheduleObservedUntil: offScheduleMinutes != null ? input.lastOffScheduleAliveAt ?? null : null,
    offScheduleMinutes,
    offScheduleNoteAr: offScheduleMinutes != null
      ? 'آخر لقطة محفوظة تُثبت أن العملية كانت حيّة بعد إغلاق النافذة (قد تتأخر اللقطة حتى ~30 دقيقة). زمن التشغيل خارج الجدول يُحتسب ضمن الساعات الملاحَظة، فلا يُقدَّم النوم المخطّط كله انقطاعاً.'
      : null,
    brainLastCycleAt: Number.isFinite(brainLastCycleMs) ? input.brainLastCycleAt ?? null : null,
    brainCycleAfterWake,
    lastActivityAt: input.checkpoint.lastActiveAt ?? null,
    platforms: input.platforms,
    recovered: input.recovered,
    pending: input.pending,
    duplicatesPrevented: Math.max(0, Math.floor(input.duplicatesPrevented)),
    missedSchedules: missed,
    rescheduled,
    heldForOwner: held,
    uncertainPublishing: Math.max(0, Math.floor(input.uncertainPublishing)),
    unrecoverableGaps: input.unrecoverableGaps,
    quota: input.quota,
    quotaResetDetected: input.quotaMonthReset,
    ownerActions: [...new Set(ownerActions.filter(Boolean))],
    limitationsAr: limitations,
  };
}

/** سطور التقرير العربية (لعرض المالك/Telegram) — من أرقام التقرير نفسها. */
export function morningReportLinesAr(report: MorningReport): string[] {
  const lines: string[] = [];
  const stamp = (v: string | null | undefined) => (v ? v.replace('T', ' ').slice(0, 16) + ' UTC' : 'غير مسجّل');
  lines.push('تقرير استئناف الغرابي AI الصباحي');
  lines.push(`آخر نقطة تفتيش: ${stamp(report.shutdownAt)}`);
  lines.push(`البدء الفعلي: ${report.startupAt ? stamp(report.startupAt) : 'غير متحقق'}`);
  const pq = Number(report.plannedQuietMinutes);
  if (Number.isFinite(pq) && pq > 0) {
    const qs = report.quietWindowStartAt ? stamp(report.quietWindowStartAt) : null;
    const qe = report.quietWindowEndAt ? stamp(report.quietWindowEndAt) : null;
    lines.push(`النافذة الهادئة المخطّطة: ${pq} دقيقة${qs && qe ? ` (${qs} → ${qe})` : ''}`);
  }
  // الصدق: هذه فجوة آخر نقطة تفتيش → الاستيقاظ، وقد تكون أقصر من النافذة المخطّطة
  // إن حدث نشر/إعادة تشغيل أثناء النوم. لا تُقدَّم على أنها كامل الانقطاع المخطّط.
  lines.push(`آخر نقطة تفتيش ← الاستيقاظ: ${report.offlineMinutes == null ? 'غير معروفة' : `${report.offlineMinutes} دقيقة`} (ليست كامل النافذة الهادئة)`);
  // أربعة أرقام منفصلة: النوم المخطّط · تأخر الاستيقاظ · مدة الاستعادة · أي تشغيل خارج الجدول.
  if (report.wakeDelayMinutes != null) {
    lines.push(report.wakeDelayMinutes > 0
      ? `تأخر الاستيقاظ بعد نهاية النافذة الهادئة: ${report.wakeDelayMinutes} دقيقة (الخدمة كانت غير متاحة داخل نافذة العمل)`
      : 'الاستيقاظ في موعده: بلا تأخر بعد نهاية النافذة الهادئة');
  }
  if (report.verdict) lines.push(`الحكم: ${report.verdictAr || report.verdict}`);
  if (report.recoveryStartedAt || report.recoveryCompletedAt) {
    const dur = report.recoveryDurationSeconds != null ? ` (${report.recoveryDurationSeconds} ثانية)` : '';
    lines.push(`بدأ الاستئناف: ${stamp(report.recoveryStartedAt)} · اكتمل: ${stamp(report.recoveryCompletedAt)}${dur}`);
  }
  if (report.offScheduleMinutes != null) {
    lines.push(`تشغيل خارج الجدول: رُصدت العملية حيّة حتى ${stamp(report.offScheduleObservedUntil)} (${report.offScheduleMinutes} دقيقة بعد بدء النوم) — تُحتسب ضمن الساعات الملاحَظة`);
  }
  // العقل المركزي: لقطة لحظة التقرير — الدورة الأولى بعد الاستيقاظ قد تقع بعد التقرير.
  if (report.brainCycleAfterWake === true) {
    lines.push(`العقل المركزي: أكمل دورة بعد الاستيقاظ (${stamp(report.brainLastCycleAt)})`);
  } else if (report.brainCycleAfterWake === false) {
    lines.push(`العقل المركزي: أول دورة بعد الاستيقاظ لم تكتمل لحظة التقرير (آخر دورة مكتملة: ${stamp(report.brainLastCycleAt)}) — تُرى في /api/health`);
  } else {
    lines.push('العقل المركزي: لا دليل على دورة بعد الاستيقاظ (غير متاح) — لا ادعاء تشغيل');
  }
  if (report.unprocessedIntervalMinutes != null) {
    lines.push(`الفترة غير المعالجة (آخر نقطة تفتيش → بدء الاستئناف): ${report.unprocessedIntervalMinutes} دقيقة`);
  }
  const connected = report.platforms.filter((p) => p.connected && p.providerVerified).length;
  lines.push(`المنصات: ${connected}/${report.platforms.length} متصلة وموثقة`);
  lines.push(`استُعيد: ${report.recovered.messages} رسالة، ${report.recovered.comments} تعليق، ${report.recovered.seriousBuyers} زبون جاد`);
  lines.push(`عولج: ${report.recovered.processed} حدثاً · مكرر مُنع: ${report.duplicatesPrevented}`);
  lines.push(`معلّق: ${report.pending.inquiries} استفسار، ${report.pending.comments} تعليق، ${report.pending.scheduledPosts} نشر مجدول، ${report.pending.uncertainOperations} عملية غير محسومة`);
  lines.push(`جداول فاتت: ${report.missedSchedules} · أُعيدت جدولتها: ${report.rescheduled} · بيد المالك: ${report.heldForOwner}`);
  lines.push(`نشر غير محسوم: ${report.uncertainPublishing} · فجوات غير قابلة للاستعادة: ${report.unrecoverableGaps.length}`);
  lines.push(`حصة Render: ${report.quota.renderHoursThisMonth == null ? 'غير متاحة' : `${report.quota.renderHoursThisMonth} من ${report.quota.renderLimitHours} ساعة (${report.quota.renderBasis === 'measured' ? 'مقيسة' : 'تقديرية'})`}`);
  if (report.ownerActions.length) lines.push(`مطلوب من المالك: ${report.ownerActions.join(' · ')}`);
  return lines;
}

// ─────────────────────────────────────────────────────────────────────────────
// سياق نافذة العمل (يُستعمل في الخادم بلا تكرار)
// ─────────────────────────────────────────────────────────────────────────────

export interface DailyContext {
  windowOpen: boolean;
  quiet: QuietInterval | null;
  phase: DailyPhase;
  blocksPublishing: boolean;
  allowsPeriodicWork: boolean;
}

export function dailyContext(nowMs: number, phase: DailyPhase, cfg: ActiveWindowConfig = DEFAULT_ACTIVE_WINDOW): DailyContext {
  return {
    windowOpen: isWithinActiveWindow(nowMs, cfg),
    quiet: lastQuietInterval(nowMs, cfg),
    phase,
    blocksPublishing: phaseBlocksPublishing(phase),
    allowsPeriodicWork: phaseAllowsPeriodicWork(phase),
  };
}
