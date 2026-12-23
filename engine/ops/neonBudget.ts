/**
 * حارس ميزانية Neon (خطة Launch) — منطق صافٍ قابل للاختبار (بلا شبكة/أسرار).
 *
 * الميزانية: **7 دولارات لكل دورة فوترة**، وحوسبة Neon على **0.25 CU**.
 * السعر الرسمي لخطة Launch هو **0.106$ لكل CU-ساعة** (Neon plans، 2026-12-21):
 * https://neon.com/docs/introduction/plans
 * إذن 7$ ≈ 66 CU-ساعة (نُقرّب لأسفل: 66 × 0.106 = 6.996$ ≤ 7$).
 *
 * **الدورة الأولى 21 كانون الأول 2026 → 1 كانون الثاني 2027** (11 يوماً،
 * كما تعرض لوحة Neon: `Dec 21 2026 → Jan 1 2027`)، ثم **شهور ميلادية كاملة**
 * (1 → 1) لأن الخصم/الفوترة أول كل شهر. ميزانية الدورة الأولى متناسبة مع 11 يوماً
 * (7$ × 11/31 ≈ 2.48$)، ولا تُحسب أي استهلاك من الخطة المجانية السابقة.
 *
 * التوزيع المطلوب:
 *   - حصة يومية = المتبقي ÷ الأيام المتبقية.
 *   - إيقاع ساعي = المتبقي ÷ ساعات نافذة العمل المتبقية.
 *   - ما لا يُصرف يبقى في `remainingCuHours` فيرفع حصة الأيام التالية (ترحيل
 *     داخل الدورة نفسها فقط؛ لا ترحيل بين الدورات).
 *
 * العتبات:
 *   60% و80% ⇒ تنبيه للمالك.
 *   90%      ⇒ تقليل الأعمال غير الحرجة.
 *   95%      ⇒ إيقاف كل عمل دوري غير ضروري (الوارد وردود الزبائن تبقى).
 *
 * القياس: إن غاب `NEON_API_KEY` + `NEON_PROJECT_ID` أو تعذّرت القراءة ⇒
 * «غير مقاس» صراحةً، ولا تُعتبر الميزانية سليمة ولا يُخترع رقم.
 */

import type { UsagePressureDecision } from './usagePressure';

/** السعر المرجعي الرسمي لخطة Neon Launch (0.106$/CU-ساعة). */
export const NEON_LAUNCH_PRICING = Object.freeze({
  cuHourUsd: 0.106,
  budgetUsd: 7,
  cuSize: 0.25,
});

/** بداية الدورة المدفوعة الأولى (21 كانون الأول 2026، UTC). */
export const NEON_PAID_CYCLE_ANCHOR_ISO = '2026-12-21T00:00:00.000Z';

export const NEON_BUDGET_DEFAULTS = Object.freeze({
  budgetUsd: NEON_LAUNCH_PRICING.budgetUsd,
  /** 66 = floor(7 / 0.106) — تقريب لأسفل يضمن عدم تجاوز 7$. */
  limitCuHours: 66,
  cuSize: NEON_LAUNCH_PRICING.cuSize,
  cycleAnchorIso: NEON_PAID_CYCLE_ANCHOR_ISO,
  /** ساعات نافذة العمل اليومية (08:00–24:00 بغداد) المستخدمة في الإيقاع الساعي. */
  windowHoursPerDay: 16,
});

export const NEON_BUDGET_THRESHOLDS = Object.freeze({
  alert60: 60,
  alert80: 80,
  reduce: 90,
  stop: 95,
});

export const NEON_BUDGET_ENV = Object.freeze({
  limitCuHours: 'NEON_MONTHLY_BUDGET_CU_HOURS',
  budgetUsd: 'NEON_MONTHLY_BUDGET_USD',
  cuHourUsd: 'NEON_CU_HOUR_USD',
  cycleAnchor: 'NEON_BILLING_CYCLE_ANCHOR',
});

export type NeonBudgetLevel = 'unmeasured' | 'not_started' | 'ok' | 'alert60' | 'alert80' | 'reduce' | 'stop95';
export type NeonCyclePace = 'under' | 'on_pace' | 'ahead' | 'far_ahead';

export interface NeonBillingCycle {
  /** بداية الدورة (ms). */
  start: number;
  /** نهاية الدورة الحصرية (ms). */
  end: number;
  /** طول الدورة بالأيام (11 للدورة الأولى، ثم 28–31). */
  days: number;
  /** ترتيب الدورة من 21 كانون الأول 2026 (0 = الأولى، 1 = كانون الثاني 2027). */
  index: number;
  /** هل بدأت الدورة المدفوعة فعلاً؟ */
  started: boolean;
  /** هل هذه الدورة الأولى القصيرة (21 كانون الأول → 1 كانون الثاني)؟ */
  short: boolean;
  /** معامل الميزانية: 11/31 للدورة الأولى، 1 لبقية الشهور الميلادية. */
  budgetFactor: number;
  /** عدد أيام شهر المرجع (31 للدورة الأولى) — للعرض والاختبار. */
  monthDays: number;
  anchorIso: string;
}

export interface NeonCyclePlan {
  cycle: NeonBillingCycle;
  totalCuHours: number;
  totalUsd: number;
  cuHourUsd: number;
  /** معامل ميزانية الدورة (11/31 للدورة الأولى، 1 لغيرها). */
  budgetFactor: number;
  elapsedDays: number;
  daysLeft: number;
  elapsedWindowHours: number;
  remainingWindowHours: number;
  /** المسموح استهلاكه حتى الآن (خط الإيقاع + هامش بداية يتناقص). */
  allowedCuHoursToDate: number;
}

export interface NeonBudgetDecision {
  /** هل الرقم مقاس من Neon API فعلاً؟ false = غير مقاس. */
  measured: boolean;
  /** هل بدأت دورة الفوترة المدفوعة؟ */
  cycleStarted: boolean;
  level: NeonBudgetLevel;
  computeCuHours: number | null;
  limitCuHours: number;
  /** نسبة الاستهلاك من ميزانية الدورة (0..∞) أو null عند غياب القياس. */
  usedPercent: number | null;
  /** المتبقي من الميزانية (CU-ساعة). */
  remainingCuHours: number | null;
  /** حصة اليوم المتبقي (CU-ساعة) — ترحيل ما لم يُصرف داخل الدورة. */
  dailyQuotaCuHours: number | null;
  /** الإيقاع الساعي المتبقي (CU-ساعة لكل ساعة عمل). */
  hourlyQuotaCuHours: number | null;
  /** ما لم يُصرف اليوم (إن مُرّر usedTodayCuHours) ويُضاف إلى المتبقي. */
  carryoverCuHours: number | null;
  /** المسموح حتى الآن وفق الإيقاع. */
  allowedCuHoursToDate: number;
  /** كم CU-ساعة سبق بها الإيقاع (سالب = تحت الإيقاع). */
  aheadCuHours: number;
  pace: NeonCyclePace;
  /** المصروف بالدولار (تقديري من CU-ساعة الرسمية). */
  spentUsd: number | null;
  budgetUsd: number;
  /** الإسقاط لنهاية الدورة بنفس الإيقاع. */
  projectedCuHours: number | null;
  projectedUsd: number | null;
  /** هل تُقلَّص المهام غير الحرجة الآن؟ (90%+ أو سبق الإيقاع كثيراً) */
  reduceNonCritical: boolean;
  /** هل تُوقف كل الأعمال الدورية غير الضرورية؟ (95%+) */
  stopNonEssential: boolean;
  /** عتبات تجاوزها المستهلك ولم يُنبَّه عنها بعد (60/80/90/95). */
  alertsToFire: number[];
  cycleStartAt: string | null;
  cycleEndAt: string | null;
  cycleDays: number | null;
  /** معامل ميزانية الدورة (11/31 للدورة الأولى). */
  budgetFactor: number;
  /** هل هذه دورة أولى قصيرة (11 يوماً)؟ */
  shortCycle: boolean;
  note: string;
}

const DAY_MS = 86_400_000;
const CYCLE_BURST = 0.05;

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function envNumber(env: Record<string, string | undefined>, name: string): number | null {
  const raw = Number((env as any)?.[name]);
  return Number.isFinite(raw) && raw > 0 ? raw : null;
}

/** حدّ الميزانية (CU-ساعة): لا يتجاوز أبداً ما تسمح به الميزانية بالدولار. */
export function neonBudgetLimitCuHours(env: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env): number {
  const cuHourUsd = envNumber(env, NEON_BUDGET_ENV.cuHourUsd) ?? NEON_LAUNCH_PRICING.cuHourUsd;
  // السقف الحقيقي = الميزانية ÷ سعر CU-ساعة (7 ÷ 0.106 = 66). أي قيمة بيئة
  // أعلى (مثل 100 الموروثة من الخطة المجانية) تُقصّ إلى السقف فلا تتجاوز 7$.
  const usdCap = Math.max(1, Math.floor(neonBudgetUsd(env) / cuHourUsd));
  const explicit = envNumber(env, NEON_BUDGET_ENV.limitCuHours);
  if (explicit) return Math.min(usdCap, Math.floor(explicit * 100) / 100);
  return usdCap;
}

/** ميزانية الدورة بالدولار من البيئة أو 7$ الافتراضية. */
export function neonBudgetUsd(env: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env): number {
  return envNumber(env, NEON_BUDGET_ENV.budgetUsd) ?? NEON_BUDGET_DEFAULTS.budgetUsd;
}

/** سعر CU-ساعة من البيئة أو السعر الرسمي. */
export function neonCuHourUsd(env: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env): number {
  return envNumber(env, NEON_BUDGET_ENV.cuHourUsd) ?? NEON_LAUNCH_PRICING.cuHourUsd;
}

/**
 * دورة الفوترة التي تحتوي `nowMs`:
 *  - الدورة الأولى: من مرساة 21 كانون الأول 2026 حتى **1 كانون الثاني 2027** (11 يوماً).
 *  - بعدها: الشهر الميلادي الكامل (1 → 1) لأن الفوترة/الخصم أول كل شهر.
 * قبل المرساة تُعلن الدورة «لم تبدأ» ولا يُحسب استهلاك مدفوع.
 */
export function billingCycleBounds(
  nowMs: number,
  anchorIso: string = NEON_BUDGET_DEFAULTS.cycleAnchorIso,
): NeonBillingCycle {
  const anchor = Date.parse(anchorIso);
  if (!Number.isFinite(anchor)) {
    return billingCycleBounds(nowMs, NEON_BUDGET_DEFAULTS.cycleAnchorIso);
  }
  const anchorDate = new Date(anchor);
  const anchorDay = anchorDate.getUTCDate();
  const anchorYear = anchorDate.getUTCFullYear();
  const anchorMonth = anchorDate.getUTCMonth();
  // أول الشهر التالي للمرساة = نهاية الدورة الأولى (2027-01-01 للمرساة الافتراضية).
  const firstEnd = Date.UTC(anchorYear, anchorMonth + 1, 1);
  const firstDays = Math.max(1, Math.round((firstEnd - anchor) / DAY_MS));
  // عدد أيام شهر المرساة (31 لكانون الأول) — أساس تناسب ميزانية الدورة الأولى.
  const anchorMonthDays = new Date(Date.UTC(anchorYear, anchorMonth + 1, 0)).getUTCDate();
  const firstCycle: NeonBillingCycle = {
    start: anchor,
    end: firstEnd,
    days: firstDays,
    index: 0,
    started: true,
    short: true,
    budgetFactor: firstDays / anchorMonthDays,
    monthDays: anchorMonthDays,
    anchorIso,
  };
  if (!Number.isFinite(nowMs) || nowMs < anchor) {
    return { ...firstCycle, index: -1, started: false };
  }
  if (nowMs < firstEnd) return firstCycle;
  const d = new Date(nowMs);
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth();
  const start = Date.UTC(year, month, 1);
  const end = Date.UTC(year, month + 1, 1);
  const days = Math.max(1, Math.round((end - start) / DAY_MS));
  return {
    start,
    end,
    days,
    index: (year - anchorYear) * 12 + (month - anchorMonth),
    started: true,
    short: false,
    budgetFactor: 1,
    monthDays: days,
    anchorIso,
  };
}

/**
 * تصفير عدّاد التنبيهات عند تبدّل الدورة (1 كانون الثاني ثم أول كل شهر).
 * يمنع تنبيهات الدورة السابقة من كتم تنبيهات الدورة الجديدة.
 */
export function resetCycleNotifications(
  previousCycleStart: number | null,
  cycle: NeonBillingCycle,
  notified: readonly number[],
): { cycleStart: number; notified: number[] } {
  const same = previousCycleStart != null && Number(previousCycleStart) === cycle.start;
  return { cycleStart: cycle.start, notified: same ? [...notified] : [] };
}

/**
 * عدّاد الحوسبة الصالح للدورة الحالية فقط: قراءة سابقة لبداية الدورة لا تُحمل
 * عليها (تصفير العدّاد عند 1 كانون الثاني). null = لا قياس صالح بعد.
 */
export function computeCuHoursInCycle(
  usage: { computeCuHours: number; fetchedAt: string } | null,
  cycle: NeonBillingCycle,
): number | null {
  if (!usage) return null;
  const fetchedAt = Date.parse(usage.fetchedAt);
  const value = Number(usage.computeCuHours);
  if (!Number.isFinite(fetchedAt) || fetchedAt < cycle.start) return null;
  if (!Number.isFinite(value) || value < 0) return null;
  return value;
}

/** خطة الدورة: الميزانية، الأيام المتبقية، الحصة اليومية والإيقاع الساعي. */
export function neonCyclePlan(input: {
  nowMs: number;
  limitCuHours?: number;
  budgetUsd?: number;
  cuHourUsd?: number;
  cycleAnchorIso?: string;
  windowHoursPerDay?: number;
}): NeonCyclePlan {
  const cuHourUsd = input.cuHourUsd && input.cuHourUsd > 0 ? input.cuHourUsd : NEON_LAUNCH_PRICING.cuHourUsd;
  const budgetUsd = input.budgetUsd && input.budgetUsd > 0 ? input.budgetUsd : NEON_BUDGET_DEFAULTS.budgetUsd;
  const cycle = billingCycleBounds(input.nowMs, input.cycleAnchorIso);
  // ميزانية الدورة الأولى متناسبة مع 11 يوماً (7$ × 11/31)، وبقية الشهور كاملة.
  const budgetFactor = cycle.budgetFactor > 0 && cycle.budgetFactor <= 1 ? cycle.budgetFactor : 1;
  const monthlyCap = Math.max(1, Math.floor(budgetUsd / cuHourUsd));
  const capByUsd = Math.max(1, Math.floor((budgetUsd * budgetFactor) / cuHourUsd));
  const requested = input.limitCuHours && input.limitCuHours > 0 ? input.limitCuHours : monthlyCap;
  // الحدّ المطلوب شهري؛ يُضرب في معامل الدورة ثم يُقصّ بسقف الدولار للدورة نفسها.
  const requestedForCycle = Math.max(1, Math.floor(requested * budgetFactor * 100) / 100);
  const limit = Math.min(requestedForCycle, capByUsd);
  const windowHoursPerDay = input.windowHoursPerDay && input.windowHoursPerDay > 0
    ? input.windowHoursPerDay
    : NEON_BUDGET_DEFAULTS.windowHoursPerDay;
  const span = Math.max(1, cycle.end - cycle.start);
  const elapsedMs = Math.min(span, Math.max(0, input.nowMs - cycle.start));
  const remainingMs = Math.max(0, cycle.end - input.nowMs);
  const elapsedFrac = elapsedMs / span;
  // هامش بداية يتناقص حتى الصفر عند نهاية الدورة: لا تنفد الميزانية قبل آخر يوم.
  const allowedCuHoursToDate = limit * Math.min(1, elapsedFrac + CYCLE_BURST * (1 - elapsedFrac));
  const totalWindowHours = cycle.days * windowHoursPerDay;
  const remainingWindowHours = (remainingMs / DAY_MS) * windowHoursPerDay;
  return {
    cycle,
    totalCuHours: limit,
    totalUsd: round2(limit * cuHourUsd),
    cuHourUsd,
    budgetFactor,
    elapsedDays: round1(elapsedMs / DAY_MS),
    daysLeft: Math.max(1, Math.ceil(remainingMs / DAY_MS)),
    elapsedWindowHours: round1(Math.max(0, totalWindowHours - remainingWindowHours)),
    remainingWindowHours: round1(remainingWindowHours),
    allowedCuHoursToDate: round2(allowedCuHoursToDate),
  };
}

function paceOf(used: number, allowed: number, dailyQuota: number): NeonCyclePace {
  const ahead = used - allowed;
  if (ahead > Math.max(0.01, dailyQuota)) return 'far_ahead';
  if (ahead > 0.01) return 'ahead';
  if (ahead > -Math.max(0.01, dailyQuota)) return 'on_pace';
  return 'under';
}

/**
 * يحكم على الاستهلاك مقابل ميزانية الدورة. `computeCuHours=null` (أو غير صالح)
 * ⇒ «غير مقاس». `notified` هي العتبات التي أُنذر عنها سابقاً فلا تتكرر.
 */
export function evaluateNeonBudget(input: {
  computeCuHours: number | null;
  limitCuHours?: number;
  budgetUsd?: number;
  cuHourUsd?: number;
  cycleAnchorIso?: string;
  windowHoursPerDay?: number;
  nowMs?: number;
  usedTodayCuHours?: number | null;
  notified?: readonly number[];
}): NeonBudgetDecision {
  const nowMs = Number.isFinite(Number(input.nowMs)) ? Number(input.nowMs) : Date.now();
  const plan = neonCyclePlan({
    nowMs,
    limitCuHours: input.limitCuHours,
    budgetUsd: input.budgetUsd,
    cuHourUsd: input.cuHourUsd,
    cycleAnchorIso: input.cycleAnchorIso,
    windowHoursPerDay: input.windowHoursPerDay,
  });
  const notified = new Set((input.notified || []).map((x) => Number(x)));
  const cycleStartAt = new Date(plan.cycle.start).toISOString();
  const cycleEndAt = new Date(plan.cycle.end).toISOString();
  const base = {
    limitCuHours: plan.totalCuHours,
    budgetUsd: plan.totalUsd,
    allowedCuHoursToDate: plan.allowedCuHoursToDate,
    cycleStartAt,
    cycleEndAt,
    cycleDays: plan.cycle.days,
    budgetFactor: plan.budgetFactor,
    shortCycle: plan.cycle.short,
  };
  if (!plan.cycle.started) {
    return {
      ...base,
      measured: false,
      cycleStarted: false,
      level: 'not_started',
      computeCuHours: null,
      usedPercent: null,
      remainingCuHours: null,
      dailyQuotaCuHours: null,
      hourlyQuotaCuHours: null,
      carryoverCuHours: null,
      aheadCuHours: 0,
      pace: 'under',
      spentUsd: null,
      projectedCuHours: null,
      projectedUsd: null,
      reduceNonCritical: false,
      stopNonEssential: false,
      alertsToFire: [],
      note: `دورة الفوترة المدفوعة لم تبدأ بعد (تبدأ ${NEON_PAID_CYCLE_ANCHOR_ISO}). لا يُحسب أي استهلاك من الخطة المجانية السابقة.`,
    };
  }
  const cu = input.computeCuHours;
  if (cu == null || !Number.isFinite(Number(cu)) || Number(cu) < 0) {
    return {
      ...base,
      measured: false,
      cycleStarted: true,
      level: 'unmeasured',
      computeCuHours: null,
      usedPercent: null,
      remainingCuHours: null,
      dailyQuotaCuHours: null,
      hourlyQuotaCuHours: null,
      carryoverCuHours: null,
      aheadCuHours: 0,
      pace: 'under',
      spentUsd: null,
      projectedCuHours: null,
      projectedUsd: null,
      reduceNonCritical: false,
      stopNonEssential: false,
      alertsToFire: [],
      note: 'حوسبة Neon غير مقاسة — اضبط NEON_API_KEY + NEON_PROJECT_ID لقراءة الاستهلاك الفعلي من بداية دورة الفوترة. لا تُعتبر الميزانية سليمة بلا قياس.',
    };
  }

  const used = round2(Math.max(0, Number(cu)));
  const usedPercent = round1((used / plan.totalCuHours) * 100);
  const remaining = Math.max(0, round2(plan.totalCuHours - used));
  const dailyQuota = round2(remaining / plan.daysLeft);
  const hourlyQuota = plan.remainingWindowHours > 0 ? round2(remaining / plan.remainingWindowHours) : 0;
  const carryover = input.usedTodayCuHours != null && Number.isFinite(Number(input.usedTodayCuHours))
    ? round2(Math.max(0, dailyQuota - Math.max(0, Number(input.usedTodayCuHours))))
    : null;
  const ahead = round2(used - plan.allowedCuHoursToDate);
  const pace = paceOf(used, plan.allowedCuHoursToDate, dailyQuota);
  const elapsedFrac = plan.cycle.days > 0 ? plan.elapsedDays / plan.cycle.days : 0;
  const projectedCuHours = elapsedFrac >= 0.1 ? round2(used / elapsedFrac) : null;
  const projectedUsd = projectedCuHours != null ? round2(projectedCuHours * plan.cuHourUsd) : null;
  const spentUsd = round2(used * plan.cuHourUsd);

  const alertsToFire: number[] = [];
  for (const t of [NEON_BUDGET_THRESHOLDS.alert60, NEON_BUDGET_THRESHOLDS.alert80, NEON_BUDGET_THRESHOLDS.reduce, NEON_BUDGET_THRESHOLDS.stop]) {
    if (usedPercent >= t && !notified.has(t)) alertsToFire.push(t);
  }
  const level: NeonBudgetLevel = usedPercent >= NEON_BUDGET_THRESHOLDS.stop
    ? 'stop95'
    : usedPercent >= NEON_BUDGET_THRESHOLDS.reduce
      ? 'reduce'
      : usedPercent >= NEON_BUDGET_THRESHOLDS.alert80
        ? 'alert80'
        : usedPercent >= NEON_BUDGET_THRESHOLDS.alert60
          ? 'alert60'
          : 'ok';
  const stopNonEssential = usedPercent >= NEON_BUDGET_THRESHOLDS.stop;
  const reduceNonCritical = usedPercent >= NEON_BUDGET_THRESHOLDS.reduce || pace === 'far_ahead';

  const carryText = carryover != null ? ` · المتبقي اليوم ${carryover} CU-ساعة يُرحَّل داخل الدورة` : '';
  const note = stopNonEssential
    ? `استهلاك حوسبة Neon ${usedPercent}% من ${plan.totalCuHours} CU-ساعة (${spentUsd}$ من ${plan.totalUsd}$) ⇒ إيقاف كل عمل دوري غير ضروري؛ الوارد وردود الزبائن مستمرة. الحصة اليومية ${dailyQuota} CU-ساعة والإيقاع الساعي ${hourlyQuota} CU-ساعة/ساعة عمل.${carryText}`
    : reduceNonCritical
      ? `استهلاك حوسبة Neon ${usedPercent}% من ${plan.totalCuHours} CU-ساعة (${spentUsd}$) ⇒ تقليل الأعمال غير الحرجة${pace === 'far_ahead' ? ' لأن الاستهلاك سبق الإيقاع كثيراً' : ''}؛ الاستقبال وردود الزبائن مستمرة. الحصة اليومية ${dailyQuota} CU-ساعة والإيقاع الساعي ${hourlyQuota} CU-ساعة/ساعة عمل.${carryText}`
      : level === 'alert80'
        ? `استهلاك حوسبة Neon ${usedPercent}% من ${plan.totalCuHours} CU-ساعة (${spentUsd}$) ⇒ تنبيه 80%. الحصة اليومية ${dailyQuota} CU-ساعة والإيقاع الساعي ${hourlyQuota} CU-ساعة/ساعة عمل.${carryText}`
        : level === 'alert60'
          ? `استهلاك حوسبة Neon ${usedPercent}% من ${plan.totalCuHours} CU-ساعة (${spentUsd}$) ⇒ تنبيه 60%. الحصة اليومية ${dailyQuota} CU-ساعة والإيقاع الساعي ${hourlyQuota} CU-ساعة/ساعة عمل.${carryText}`
          : `استهلاك حوسبة Neon ${usedPercent}% من ${plan.totalCuHours} CU-ساعة (${spentUsd}$ من ${plan.totalUsd}$) — داخل الميزانية. الحصة اليومية ${dailyQuota} CU-ساعة والإيقاع الساعي ${hourlyQuota} CU-ساعة/ساعة عمل.${carryText}`;

  return {
    ...base,
    measured: true,
    cycleStarted: true,
    level,
    computeCuHours: used,
    usedPercent,
    remainingCuHours: remaining,
    dailyQuotaCuHours: dailyQuota,
    hourlyQuotaCuHours: hourlyQuota,
    carryoverCuHours: carryover,
    aheadCuHours: ahead,
    pace,
    spentUsd,
    projectedCuHours,
    projectedUsd,
    reduceNonCritical,
    stopNonEssential,
    alertsToFire,
    note,
  };
}

/**
 * يدمج حارس ميزانية Neon في قرار ضغط الاستهلاك:
 *  - 90%+ أو سبق الإيقاع كثيراً ⇒ `deferNonCritical` (الأعمال الثقيلة فقط) وإبطاء
 *    استقبال الزبائن ×2 (لا إيقاف).
 *  - 95%+ ⇒ `stopNonEssential` يوقف كل عمل دوري غير ضروري، **لكن استقبال تعليقات
 *    ورسائل الزبائن لا يتوقف**: يُبطَّأ ×4 فقط. الوارد/الردود لا تمرّ من هذا الحارس.
 * لا يغيّر `level` كي لا تُضاعف دورات الاستقبال مرتين.
 */
export function applyNeonBudgetToPressure(base: UsagePressureDecision, budget: NeonBudgetDecision): UsagePressureDecision {
  if (!budget.measured) return base;
  if (budget.stopNonEssential) {
    return {
      ...base,
      slowDown: true,
      deferNonCritical: true,
      deferIngest: false,
      deferCriticalTick: true,
      ingestSlowdownFactor: Math.max(1, Number(base.ingestSlowdownFactor) || 1, 4),
      note: `${base.note} · حارس ميزانية Neon: ${budget.usedPercent}% من ${budget.limitCuHours} CU-ساعة ⇒ إيقاف كل عمل دوري غير ضروري؛ استقبال تعليقات/رسائل الزبائن مستمر بإيقاع أبطأ (×4) ولا يتوقف.`,
    };
  }
  if (!budget.reduceNonCritical) return base;
  return {
    ...base,
    slowDown: true,
    deferNonCritical: true,
    deferIngest: false,
    ingestSlowdownFactor: Math.max(1, Number(base.ingestSlowdownFactor) || 1, 2),
    note: `${base.note} · حارس ميزانية Neon: ${budget.usedPercent}% من ${budget.limitCuHours} CU-ساعة ⇒ تُقلَّص المهام غير الحرجة، والاستقبال مستمر بإيقاع أبطأ (×2).`,
  };
}
