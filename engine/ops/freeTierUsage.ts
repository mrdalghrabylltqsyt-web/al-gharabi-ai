/**
 * مؤشرات استهلاك الحصص المجانية — منطق خالص قابل للاختبار (بلا شبكة/أسرار/AI).
 *
 * الغرض: عرض تقدّم الاستهلاك مقابل حدود مخطّطات مجانية **موثّقة** بصراحة، بلا
 * ادّعاء دقة قراءة حيّة لم تُثبت. مؤشر **عرض فقط** في /api/health:
 *  - لا يحجب أي عملية ولا يغيّر أي إيقاع (لا منطق gate هنا إطلاقاً).
 *  - لا سرّ: لا مفاتيح ولا توكنات ولا روابط ولا معرّفات حساب.
 *
 * الفصل الصريح: `basis` يوضّح مصدر كل رقم — `measured` (قياس داخلي فعلي، مثل
 * بايتات الكتابة إلى قاعدة البيانات) مقابل `estimated` (تقدير بحدود المخطّط
 * المجاني الموثّقة، مثل مساحة Drive إن تعذّرت القراءة الحيّة) — فلا يُخلط قياس
 * بتقدير.
 */

/** حدود المخطّط المجاني الموثّقة (بايت). تظهر للـUI كي لا تُخفى الفرضية. */
export const FREE_TIER_QUOTAS = {
  /**
   * Neon Free: 1 GB تخزين Postgres لكل مشروع، و20 GB لكل الحساب (2026-12-14).
   * المصدر: https://neon.com/docs/introduction/plans — «Free plan users get 1 GB
   * of Postgres storage per project, up to 20 GB total across all projects».
   * عند تجاوز الحد تفشل عمليات الإدراج/التحديث/الحذف حتى تُفرَّغ مساحة.
   */
  neonStorageBytes: 1024 * 1024 * 1024,
  /** Neon Free: حصّة نقل البيانات الشهرية الموثّقة ~5 GiB (تقدير متحفظ). */
  neonMonthlyTransferBytes: 5 * 1024 * 1024 * 1024,
  /** Neon Free: compute موثّق 100 CU-ساعة/شهر (الأساس الفعلي للحد المجاني الحديث — لا نقل). */
  neonMonthlyComputeCuHours: 100,
  /** Google Drive: مساحة الحساب المجانية الموثّقة 15 GiB. */
  driveStorageBytes: 15 * 1024 * 1024 * 1024,
  /** Google Drive API: حد ما قبل الفوترة اليومي الموثّق (400M وحدة حصّة). */
  driveApiDailyQuotaUnits: 400_000_000,
  /** Render Free: 750 ساعة تشغيل شهرياً **مشتركة** بين كل خدمات Workspace. */
  renderWorkspaceMonthlyHours: 750,
} as const;

/** ذاكرة قراءة/كتابة تحفظ تراكم الاستهلاك بعد restart (تقدير صادق). */
export interface FreeTierUsageState {
  /** مفتاح الشهر (YYYY-MM) لتقدير النقل الشهري. */
  month: string | null;
  /**
   * بايتات **الصادر الفعلية** (egress: ما ترجعه القاعدة من نتائج) المتراكمة في
   * الشهر الحالي — تقديرية من جانب العميل. هذا هو ما تعدّه Neon ضمن حدّ «النقل
   * العام» (5 GiB)، خلافاً لبايتات الكتابة (ingress) التي لا تُحتسب نقلاً.
   */
  egressBytesMonth: number;
  /** بايتات الصادر المتراكمة منذ بدء تشغيل واحد (لمؤشّر المستأجر). */
  egressBytesSinceBoot: number;
  /**
   * نسخة دلالة الاحتساب. القيمة `1` (أو الغياب) = العدّاد القديم الذي كان يقيس
   * **بايتات الكتابة** (ingress) — وهو مقياس لا تعدّه Neon نقلاً، فيتضخّم كذباً.
   * القيمة الحالية `2` = الصادر الفعلي. عند قراءة لقطة بنسخة أقدم يُهمَل الرقم
   * الموروث (لا يُمزج بقياس مختلف الدلالة) ويبدأ التراكم من الصفر.
   */
  accountingVersion: number;
  updatedAt: string | null;
}

/**
 * نسخة دلالة احتساب النقل الحالية. رُفعت إلى 2 عند تصحيح المقياس من الكتابة
 * (ingress) إلى الصادر الفعلي (egress). أي لقطة بلا نسخة (أو نسخة < 2) تحمل
 * رقماً بدلالة مختلفة، فيُهمَل عند الاسترجاع.
 */
export const USAGE_ACCOUNTING_VERSION = 2;

export interface UsageIndicator {
  provider: 'neon' | 'drive' | 'render' | 'driveApi';
  /** measured = قياس داخلي فعلي؛ estimated = تقدير بحدود المخطّط. */
  basis: 'measured' | 'estimated';
  usedBytes: number | null;
  limitBytes: number;
  usedPercent: number | null;
  alertThresholdPercent: number;
  warning: boolean;
  /** وصف مقروء + ملاحظة صريحة بحدود الدقة. بلا أي سرّ. */
  note: string;
  /**
   * فصل صريح لدرجة اليقين (2026-12-31): `verified` = قراءة رسمية مسجّلة من المزوّد،
   * `estimated` = حساب داخلي، `unknown` = لا رقم موثوق. الغياب يعني السلوك القديم.
   */
  verification?: 'verified' | 'estimated' | 'unknown';
  /** تفصيل الأرقام التي بُني عليها الحكم (ساعات/بايتات) — بلا سرّ. */
  detail?: Record<string, number | string | null>;
}

export const USAGE_ALERT_THRESHOLD_DEFAULT = 80;
export const USAGE_ALERT_THRESHOLD_MAX_SAFE = 95;

/** يقصّ عتبة التحذير إلى نطاق آمن [1..95] (لا تعطيل بقيمة بيئة كبيرة). */
export function resolveUsageAlertThreshold(raw: string | undefined): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0 || n > USAGE_ALERT_THRESHOLD_MAX_SAFE) return USAGE_ALERT_THRESHOLD_DEFAULT;
  return Math.floor(n);
}

export function monthKey(nowIso: string): string {
  return String(nowIso).slice(0, 7);
}

/** مفتاح اليوم (YYYY-MM-DD) لحصص يومية مثل Drive API. */
export function dayKey(nowIso: string): string {
  return String(nowIso).slice(0, 10);
}

/**
 * يحسب تقدّم الشهر الحالي: إن تغيّر مفتاح الشهر يُصفَّر التراكم الشهري (وهذا
 * ليس منطق حجب، بل مجرد عدّاد عرض). لا يعدّل أي شيء آخر.
 */
export function rollMonthlyUsage(state: FreeTierUsageState, nowIso: string): FreeTierUsageState {
  const mk = monthKey(nowIso);
  if (state.month !== mk) {
    return { month: mk, egressBytesMonth: 0, egressBytesSinceBoot: state.egressBytesSinceBoot, accountingVersion: USAGE_ACCOUNTING_VERSION, updatedAt: nowIso };
  }
  return state;
}

/**
 * يتراكم بايتات **الصادر الفعلية** (egress: ما ترجعه القاعدة) إلى مؤشّر نقل Neon.
 * idempotent على مستوى الاستدعاء: يضيف الفرق بين الإجمالي الحالي والمحفوظ.
 */
export function accrueTransfer(state: FreeTierUsageState, totalBytesSinceStart: number, nowIso: string): FreeTierUsageState {
  const rolled = rollMonthlyUsage(state, nowIso);
  const prevBoot = Number.isFinite(state.egressBytesSinceBoot) ? state.egressBytesSinceBoot : 0;
  const delta = Math.max(0, Math.floor(totalBytesSinceStart) - prevBoot);
  return {
    month: rolled.month,
    egressBytesMonth: rolled.egressBytesMonth + delta,
    egressBytesSinceBoot: Math.max(0, Math.floor(totalBytesSinceStart)),
    accountingVersion: USAGE_ACCOUNTING_VERSION,
    updatedAt: nowIso,
  };
}

/**
 * يُهاجر لقطة استهلاك محفوظة إلى دلالة الاحتساب الحالية. لقطة بنسخة أقدم من
 * `USAGE_ACCOUNTING_VERSION` (أو بلا نسخة) تحمل رقماً بدلالة مختلفة (بايتات
 * الكتابة قديماً) فيُهمَل ويبدأ التراكم من الصفر — فلا يُمزج مقياسان مختلفان
 * ولا يُبالغ المؤشّر برقم موروث لا يمثّل الصادر الفعلي.
 */
export function migrateUsageState(raw: any, nowIso: string): FreeTierUsageState {
  const version = Number.isFinite(Number(raw?.accountingVersion)) ? Number(raw.accountingVersion) : 1;
  const month = typeof raw?.month === 'string' ? raw.month : null;
  if (version >= USAGE_ACCOUNTING_VERSION) {
    const monthValue = Number.isFinite(Number(raw?.egressBytesMonth))
      ? Number(raw.egressBytesMonth)
      : (Number.isFinite(Number(raw?.transferBytesMonth)) ? Number(raw.transferBytesMonth) : 0);
    return {
      month,
      egressBytesMonth: Math.max(0, Math.floor(monthValue)),
      egressBytesSinceBoot: 0,
      accountingVersion: USAGE_ACCOUNTING_VERSION,
      updatedAt: typeof raw?.updatedAt === 'string' ? raw.updatedAt : null,
    };
  }
  // نسخة قديمة: الرقم الموروث بدلالة مختلفة ⇒ يُهمَل (يبدأ من الصفر).
  return { month: null, egressBytesMonth: 0, egressBytesSinceBoot: 0, accountingVersion: USAGE_ACCOUNTING_VERSION, updatedAt: nowIso };
}

function pct(used: number | null, limit: number): number | null {
  if (used == null || !Number.isFinite(used) || limit <= 0) return null;
  return Math.min(100, Math.round((used / limit) * 100));
}

/**
 * مؤشّر مساحة Drive: `measured` عند وجود قراءة حيّة (من نسخة/مزامنة فعلية)،
 * وإلا `estimated` بلا ادّعاء قراءة عند غياب القراءة (usedBytes=null).
 */
export function buildDriveQuotaIndicator(input: {
  usageBytes: number | null;
  limitBytes: number | null;
  liveRead: boolean;
  alertThresholdPercent: number;
}): UsageIndicator {
  const limit = input.limitBytes && input.limitBytes > 0 ? input.limitBytes : FREE_TIER_QUOTAS.driveStorageBytes;
  const used = input.usageBytes != null && Number.isFinite(input.usageBytes) ? input.usageBytes : null;
  const percent = pct(used, limit);
  const basis: 'measured' | 'estimated' = input.liveRead && used != null ? 'measured' : 'estimated';
  const warning = percent != null && percent >= input.alertThresholdPercent;
  return {
    provider: 'drive',
    basis,
    usedBytes: used,
    limitBytes: limit,
    usedPercent: percent,
    alertThresholdPercent: input.alertThresholdPercent,
    warning,
    note:
      used == null
        ? 'لا قراءة مساحة Drive متاحة بعد (تُقاس عند أول نسخة/مزامنة فعلية). الحد المعروض من المخطّط المجاني الموثّق 15 GiB — مؤشر عرض فقط بلا حجب.'
        : basis === 'measured'
          ? 'قياس فعلي لمساحة Drive من عملية نسخة/مزامنة حقيقية (استدعاء about.get القائم، بلا قراءة إضافية). مؤشر عرض فقط بلا حجب. مساحة الحساب قد تشمل ملفات خارج النسخ.'
          : 'تقدير بحدود مخطّط Drive المجاني (15 GiB) — مؤشر عرض فقط بلا حجب.',
  };
}

/**
 * مؤشّر نقل Neon: تقدير من جانب العميل لبايتات **الصادر الفعلية** (egress: ما
 * ترجعه القاعدة من نتائج) مقابل حدّ «النقل العام» الشهري الموثّق (~5 GiB).
 *
 * تصحيح جذري (2026-10-20): كان المؤشّر يقيس **بايتات الكتابة** (الصادر نحن ⇒
 * ingress) ويقارنها بحدّ النقل، فيبالغ جوهرياً — فبلغ 96% على الإنتاج بينما
 * لوحة Neon الحقيقية أظهرت ~188 MB. وثيقة Neon: «Public network transfer (egress)
 * is the total volume of data sent **from** your databases» — أي الصادر من القاعدة
 * لا ما يُكتب إليها. الآن نقيس الصادر الفعلي، ونُعلنه **تقديراً من جانب العميل**
 * (لا يشمل كل الاتصالات ولا تراكيب البروتوكول/الاستعلامات) لا قياساً تاماً.
 */
export function buildNeonTransferIndicator(input: {
  egressBytesMonth: number;
  alertThresholdPercent: number;
  backend: 'file' | 'postgres';
  /**
   * القياس الفعلي من Neon API عند توفّره (أولوية أعلى من التقدير). عند وجوده
   * يصير `basis: 'measured'` ويُقارن الرقم الفعلي لا المُقدَّر.
   */
  actualTransferBytes?: number | null;
}): UsageIndicator {
  const actual = input.actualTransferBytes != null && Number.isFinite(Number(input.actualTransferBytes))
    ? Math.max(0, Math.floor(Number(input.actualTransferBytes)))
    : null;
  const estimated = Math.max(0, Math.floor(Number(input.egressBytesMonth) || 0));
  const used = actual != null ? actual : estimated;
  const limit = FREE_TIER_QUOTAS.neonMonthlyTransferBytes;
  const percent = pct(used, limit);
  const warning = percent != null && percent >= input.alertThresholdPercent;
  const base =
    'حدّ نقل Neon المجاني الموثّق ~5 GiB/شهر. ما تعدّه Neon ضمن النقل العام هو **الصادر** («data sent from your databases») لا بايتات الكتابة (ingress) التي لا تُحتسب نقلاً — وكانت المقياس الخاطئ سابقاً (بالغ حتى 96% بينما اللوحة ~188MB). مؤشر عرض فقط بلا حجب ولا يمنع أي عملية بسبب هذا الرقم وحده.';
  if (actual != null) {
    return {
      provider: 'neon',
      basis: 'measured',
      usedBytes: used,
      limitBytes: limit,
      usedPercent: percent,
      alertThresholdPercent: input.alertThresholdPercent,
      warning,
      note: `قياس فعلي من Neon API (consumption_history) للنقل العام هذا الشهر. ${base}`,
    };
  }
  return {
    provider: 'neon',
    basis: 'estimated',
    usedBytes: used,
    limitBytes: limit,
    usedPercent: percent,
    alertThresholdPercent: input.alertThresholdPercent,
    warning,
    note: input.backend === 'postgres'
      ? `تقدير من جانب العميل لبايتات الصادر الفعلية (egress: ما ترجعه قاعدة الحالة من نتائج SELECT). لا يشمل كل الاتصالات ولا تراكيب البروتوكول/الاستعلامات، فلا يُعلن قياساً تاماً. ${base}`
      : `الخلفية الحالية «ملف» لا Postgres — لا نقل Neon فعلي. ${base}`,
  };
}

// ---------------------------------------------------------------------------
// عدّاد ساعات تشغيل Render — تقدير صادق (لا نملك API حقيقي من Render).
// ---------------------------------------------------------------------------

/** حالة تراكم ساعات التشغيل (تصمد بعد restart عبر محوّل الحالة). */
export interface RenderUptimeState {
  /** مفتاح الشهر (YYYY-MM). */
  month: string | null;
  /** ساعات التشغيل **الملاحَظة** المتراكمة في الشهر الحالي. */
  hoursThisMonth: number;
  /** آخر لحظة محسوبة (ISO) لحساب الفرق — أساس عدّاد المنحدر. */
  lastAccruedAt: string | null;
  /** أول لحظة بدأ فيها العدّ (ISO) للتوثيق. */
  firstSeenAt: string | null;
  updatedAt: string | null;
  /**
   * زمن مضى بين قراءتين أكبر من خطوة الملاحظة (نوم/توقّف/إعادة نشر) — **لم نلاحظه**
   * فلا يُحتسب تشغيلاً. يُعرض للمالك كهامش عدم يقين صريح بدل نسبه إلى الاستهلاك.
   */
  unobservedMsThisMonth?: number;
  /** نسخة طريقة الاحتساب (انظر `RENDER_UPTIME_ACCRUAL_VERSION`). */
  accrualVersion?: number;
  /**
   * ساعات لقطة قديمة أُهملت لأنها حُسبت بطريقة مبالغة (قبل النسخة 2). تُعلن للتوثيق
   * ولا تُحذف بصمت، لكنها لا تُستخدم حكماً.
   */
  legacyHoursDiscarded?: number | null;
}

/**
 * خطوة الملاحظة: أقصى زمن يُنسب إلى التشغيل الفعلي بين قراءتين. دورة flush المركزية
 * 15 دقيقة (periodicFlush) ونبضة الصحة كل 10 دقائق ⇒ خطوتان لهامش. أي فرق أكبر = فترة لم نلاحظ فيها
 * العملية (نوم Render المجاني/توقّف/تبديل نسخة) فلا يُنسب إلى الاستهلاك.
 *
 * إصلاح جذري (2026-12-31): كان السقف ساعة، فأي استيقاظ بعد نوم ليلي (8–9 ساعات) يضيف
 * ساعة كاملة كأنها تشغيل مؤكد — فيتضخّم العدّاد بلا دليل ويبلغ 98% فيوقف العمل الثقيل.
 * الآن يُنسب الملاحَظ فقط ويُعلن الباقي `unobservedMsThisMonth` (هامش عدم يقين).
 */
export const RENDER_UPTIME_OBSERVED_STEP_MS = 30 * 60 * 1000;
export const RENDER_UPTIME_MAX_STEP_HOURS = 1;
/** للتوافق: يُبقى الاسم لكن القيمة صارت خطوة الملاحظة الصادقة. */
export const RENDER_UPTIME_MAX_STEP_MS = RENDER_UPTIME_OBSERVED_STEP_MS;

/**
 * نسخة طريقة احتساب ساعات Render. 1 = الطريقة القديمة (تنسب حتى ساعة لكل فجوة غير
 * ملاحَظة). 2 = الملاحَظ فقط + إعلان الفجوات. أي لقطة بنسخة أقدم تُهمل ساعاتها
 * (لا نملك دليلاً على صحتها) ويبدأ العدّ النزيه، مع الإعلان عبر `legacyHoursDiscarded`.
 */
export const RENDER_UPTIME_ACCRUAL_VERSION = 2;

/** يُهاجر لقطة ساعات تشغيل محفوظة إلى طريقة الاحتساب الحالية. */
export function migrateRenderUptime(raw: any): RenderUptimeState {
  const str = (v: any): string | null => (typeof v === 'string' ? v : null);
  const version = Number.isFinite(Number(raw?.accrualVersion)) ? Number(raw.accrualVersion) : 1;
  const legacyHours = Number.isFinite(Number(raw?.hoursThisMonth)) ? Math.max(0, Number(raw.hoursThisMonth)) : 0;
  if (version < RENDER_UPTIME_ACCRUAL_VERSION) {
    return {
      month: str(raw?.month),
      hoursThisMonth: 0,
      lastAccruedAt: str(raw?.lastAccruedAt),
      firstSeenAt: str(raw?.firstSeenAt),
      updatedAt: new Date().toISOString(),
      unobservedMsThisMonth: 0,
      accrualVersion: RENDER_UPTIME_ACCRUAL_VERSION,
      legacyHoursDiscarded: legacyHours > 0 ? Math.round(legacyHours * 10) / 10 : null,
    };
  }
  return {
    month: str(raw?.month),
    hoursThisMonth: Math.max(0, legacyHours),
    lastAccruedAt: str(raw?.lastAccruedAt),
    firstSeenAt: str(raw?.firstSeenAt),
    updatedAt: str(raw?.updatedAt),
    unobservedMsThisMonth: Number.isFinite(Number(raw?.unobservedMsThisMonth)) ? Math.max(0, Number(raw.unobservedMsThisMonth)) : 0,
    accrualVersion: RENDER_UPTIME_ACCRUAL_VERSION,
    legacyHoursDiscarded: Number.isFinite(Number(raw?.legacyHoursDiscarded)) ? Number(raw.legacyHoursDiscarded) : null,
  };
}

/**
 * هامش موثّق بالاحتساب الأسوأ لخدمة مركز الاستعادة (بلا نبضة ⇒ تنام غالباً).
 * تقدير متحفظ: 2 ساعة/يوم (60 ساعة/شهر) تغطّي فتحات المالك + الاستيقاظات الباردة.
 * الحصّة 750 ساعة **مشتركة**، فنضيف هذا الهامش على ساعات خدمتنا المقيسة.
 */
export const RENDER_RECOVERY_CENTER_ALLOWANCE_HOURS = 60;

/**
 * يتراكم ساعات تشغيل العملية من الزمن **الملاحَظ** بين القراءات (لا API حقيقي من
 * Render). الفجوة الأطول من خطوة الملاحظة تحتوي زمناً لم نرَ فيه العملية (نوم Render
 * المجاني، توقّف، تبديل نسخة) فلا تُنسب إلى الاستهلاك بل تُعلن في
 * `unobservedMsThisMonth`. القرار الحارس يعتمد الملاحَظ + هامش موثّق
 * (`RENDER_RECOVERY_CENTER_ALLOWANCE_HOURS`) للخدمة المشتركة في نفس الحصّة.
 */
export function accrueRenderUptime(state: RenderUptimeState, nowIso: string): RenderUptimeState {
  const nowMs = Date.parse(nowIso);
  if (!Number.isFinite(nowMs)) return state;
  const mk = monthKey(nowIso);
  const monthRolled = state.month !== mk;
  const base: RenderUptimeState = monthRolled
    ? {
        month: mk, hoursThisMonth: 0, lastAccruedAt: nowIso, firstSeenAt: state.firstSeenAt ?? nowIso, updatedAt: nowIso,
        unobservedMsThisMonth: 0, accrualVersion: RENDER_UPTIME_ACCRUAL_VERSION, legacyHoursDiscarded: state.legacyHoursDiscarded ?? null,
      }
    : {
        month: state.month,
        hoursThisMonth: Number.isFinite(state.hoursThisMonth) ? state.hoursThisMonth : 0,
        lastAccruedAt: state.lastAccruedAt ?? nowIso,
        firstSeenAt: state.firstSeenAt ?? nowIso,
        updatedAt: nowIso,
        unobservedMsThisMonth: Number.isFinite(Number(state.unobservedMsThisMonth)) ? Number(state.unobservedMsThisMonth) : 0,
        accrualVersion: RENDER_UPTIME_ACCRUAL_VERSION,
        legacyHoursDiscarded: state.legacyHoursDiscarded ?? null,
      };
  if (!base.lastAccruedAt) return { ...base, lastAccruedAt: nowIso };
  const lastMs = Date.parse(base.lastAccruedAt);
  if (!Number.isFinite(lastMs)) return { ...base, lastAccruedAt: nowIso };
  const deltaMs = nowMs - lastMs;
  if (deltaMs <= 0) return { ...base, lastAccruedAt: nowIso };
  // الملاحَظ فقط: الفجوة الأطول من خطوة الملاحظة تشمل زمناً لم نرَ فيه العملية
  // (نوم/توقّف/تبديل نسخة) فلا يُنسب تشغيلاً — يُعلن كهامش عدم يقين بدل تضخيم.
  const observedMs = Math.min(deltaMs, RENDER_UPTIME_OBSERVED_STEP_MS);
  const unobservedMs = Math.max(0, deltaMs - observedMs);
  return {
    ...base,
    hoursThisMonth: base.hoursThisMonth + observedMs / 3_600_000,
    unobservedMsThisMonth: (base.unobservedMsThisMonth ?? 0) + unobservedMs,
    lastAccruedAt: nowIso,
    firstSeenAt: base.firstSeenAt ?? nowIso,
    updatedAt: nowIso,
  };
}

/**
 * مؤشّر ساعات تشغيل Render بثلاث درجات يقين صريحة:
 *  - `verified`  : قراءة رسمية سجّلها المالك من لوحة Render (الحصّة مشتركة وتشمل كل الخدمات).
 *  - `estimated` : حساب داخلي = ساعاتنا **الملاحَظة** + هامش موثّق لمركز الاستعادة.
 *  - `unknown`   : لا ساعات ملاحَظة ولا قراءة رسمية.
 * الفجوات غير الملاحَظة تُعلن ولا تُنسب إلى الاستهلاك. الأرقام لا تُختلق.
 */
export function buildRenderUptimeIndicator(input: {
  measuredHoursThisMonth: number;
  /** توافق خلفي: احتساب أسوأ جاهز من المستدعي. */
  worstCaseWorkspaceHours?: number;
  allowanceHours?: number;
  unobservedHoursThisMonth?: number;
  /** قراءة رسمية من لوحة Render إن سجّلها المالك لهذا الشهر. */
  verifiedHoursThisMonth?: number | null;
  verifiedAt?: string | null;
  legacyHoursDiscarded?: number | null;
  limitHours: number;
  alertThresholdPercent: number;
}): UsageIndicator {
  const measured = Math.max(0, Number(input.measuredHoursThisMonth) || 0);
  const allowance = Math.max(0, Number(input.allowanceHours ?? RENDER_RECOVERY_CENTER_ALLOWANCE_HOURS) || 0);
  const unobservedHours = Math.max(0, Number(input.unobservedHoursThisMonth) || 0);
  const worstInput = Math.max(0, Number(input.worstCaseWorkspaceHours) || 0);
  const estimatedWorst = Math.max(measured + allowance, worstInput);
  const verified = input.verifiedHoursThisMonth != null && Number.isFinite(Number(input.verifiedHoursThisMonth))
    ? Math.max(0, Number(input.verifiedHoursThisMonth))
    : null;
  const limit = input.limitHours > 0 ? input.limitHours : FREE_TIER_QUOTAS.renderWorkspaceMonthlyHours;
  const used = verified != null ? verified : estimatedWorst;
  const percent = pct(used, limit);
  const warning = percent != null && percent >= input.alertThresholdPercent;
  const verification: 'verified' | 'estimated' | 'unknown' = verified != null ? 'verified' : (measured > 0 ? 'estimated' : 'unknown');
  const round1 = (n: number) => Math.round(n * 10) / 10;
  const detail: Record<string, number | string | null> = {
    observedHours: round1(measured),
    allowanceHours: round1(allowance),
    estimatedWorstHours: round1(estimatedWorst),
    unobservedHours: round1(unobservedHours),
    verifiedHours: verified == null ? null : round1(verified),
    verifiedAt: input.verifiedAt ?? null,
    legacyHoursDiscarded: input.legacyHoursDiscarded ?? null,
    source: verified != null ? 'owner_reported_dashboard' : 'process_observed_uptime',
  };
  const base = `الحد 750 ساعة **مشتركة** بين خدمات Workspace كلها، ولا يوجد API مجاني من Render للقراءة الرسمية.`;
  const note = verified != null
    ? `قراءة رسمية سجّلها المالك من لوحة Render${input.verifiedAt ? ` بتاريخ ${String(input.verifiedAt).slice(0, 10)}` : ''}: ${round1(verified)} ساعة (${percent ?? 0}%). ${base}`
    : measured > 0
      ? `تقدير **غير متحقق**: ${round1(measured)} ساعة تشغيل **ملاحَظة** لخدمتنا هذا الشهر + هامش موثّق ${round1(allowance)} ساعة لمركز الاستعادة = ${round1(estimatedWorst)} ساعة (${percent ?? 0}%). ` +
        `${unobservedHours > 0 ? `فجوات غير ملاحَظة (نوم/توقّف) ${round1(unobservedHours)} ساعة **لم تُحتسب** تشغيلاً. ` : ''}` +
        `${input.legacyHoursDiscarded ? `لقطة قديمة بطريقة احتساب مبالغة أُهملت (${round1(Number(input.legacyHoursDiscarded))} ساعة) ولا تُستخدم حكماً. ` : ''}${base} الرقم الرسمي يحتاج تسجيل المالك من لوحة Render (POST /api/owner/render-usage).`
      : `غير معروف: لم تُلاحَظ ساعات تشغيل بعد في هذه العملية، ولا قراءة رسمية مسجّلة. ${base}`;
  return {
    provider: 'render',
    basis: verified != null ? 'measured' : 'estimated',
    usedBytes: verified != null ? Math.round(verified) : Math.round(measured),
    limitBytes: limit,
    usedPercent: percent,
    alertThresholdPercent: input.alertThresholdPercent,
    warning,
    note,
    verification,
    detail,
  };
}

/**
 * مؤشّر حصة طلبات Google Drive API. سخيّة جداً في حالتنا (نسخة كل 6 ساعات +
 * فحص ساعي)، لكنه موثّق صراحةً: الافتراضي ما قبل الفوترة 400M وحدة/يوم للمشروع
 * (list=100، get=5، download=200 وحدة). أساسه `measured` **لنداءاتنا وحدها**
 * (عدّاد داخلي) مقابل الحدّ الموثّق، ويُعلن بوضوح أنه لا يمثّل كل استهلاك المشروع.
 */
export function buildDriveApiIndicator(input: {
  callsToday: number;
  unitsToday: number;
  limitUnits: number;
  alertThresholdPercent: number;
}): UsageIndicator {
  const units = Math.max(0, Math.floor(Number(input.unitsToday) || 0));
  const limit = input.limitUnits > 0 ? input.limitUnits : FREE_TIER_QUOTAS.driveApiDailyQuotaUnits;
  const percent = pct(units, limit);
  const warning = percent != null && percent >= input.alertThresholdPercent;
  return {
    provider: 'driveApi',
    basis: 'measured',
    usedBytes: units,
    limitBytes: limit,
    usedPercent: percent,
    alertThresholdPercent: input.alertThresholdPercent,
    warning,
    note:
      `قياس داخلي لنداءاتنا وحدها: ${Math.max(0, Math.floor(Number(input.callsToday) || 0))} نداء = ${units} وحدة اليوم، مقابل الحدّ الموثّق ` +
      `${limit} وحدة/يوم للمشروع (list=100، get=5، download=200). هامشنا ضخم جداً (الافتراضي سخيّ)؛ الرقم لا يمثّل كل استهلاك المشروع، وقد تتغيّر السياسة عند بدء فوترة تجاوز الحصّة في 2026.`,
  };
}
