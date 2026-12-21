/**
 * حارس ميزانية Neon — منطق صافٍ قابل للاختبار (بلا شبكة/أسرار).
 *
 * الميزانية الشهرية: 7$ ≈ 66 CU-ساعة على 0.25 CU (سعر CU-ساعة ≈ 7/66 ≈ 0.106$).
 * الهدف: ألا نكتشف التجاوز بعد الفاتورة. الحارس يقرأ **الاستهلاك الفعلي** من
 * `neonActualUsage` (الذي يجلبه `engine/ops/neonUsage.ts` من واجهة Neon عند توفّر
 * `NEON_API_KEY` + `NEON_PROJECT_ID`) ويحكم:
 *   - 60% و80%: تنبيه للمالك.
 *   - 90%: تقليل المهام غير الحرجة (الاستقبال يبقى مستمراً).
 *   - بلا اعتماد: «غير مقاس» صراحةً — لا يُعتبر سليماً ولا يُخترع رقم.
 *
 * لا يمسّ أي سرّ ولا يرمي: غياب القياس أو رقم غير صالح = unmeasured.
 */

import type { UsagePressureDecision } from './usagePressure';

/** السعر المرجعي: 7$ شهرياً ≈ 66 CU-ساعة. قابل للضبط من البيئة. */
export const NEON_BUDGET_DEFAULTS = Object.freeze({
  budgetUsd: 7,
  limitCuHours: 66,
  cuSize: 0.25,
});

/** عتبات الحارس المطلوبة. */
export const NEON_BUDGET_THRESHOLDS = Object.freeze({
  alert60: 60,
  alert80: 80,
  reduce: 90,
});

export const NEON_BUDGET_ENV = Object.freeze({
  limitCuHours: 'NEON_MONTHLY_BUDGET_CU_HOURS',
  budgetUsd: 'NEON_MONTHLY_BUDGET_USD',
});

export type NeonBudgetLevel = 'unmeasured' | 'ok' | 'alert60' | 'alert80' | 'reduce';

export interface NeonBudgetDecision {
  /** هل الرقم مقاس من Neon API فعلاً؟ false = غير مقاس. */
  measured: boolean;
  level: NeonBudgetLevel;
  computeCuHours: number | null;
  limitCuHours: number;
  /** نسبة الاستهلاك من الميزانية (0..∞) أو null عند غياب القياس. */
  usedPercent: number | null;
  /** هل تُقلَّص المهام غير الحرجة الآن؟ (عند 90%+) */
  reduceNonCritical: boolean;
  /** عتبات تجاوزها المستهلك ولم يُنبَّه عنها بعد (60/80/90). */
  alertsToFire: number[];
  note: string;
}

/** حدّ الميزانية (CU-ساعة): من البيئة إن صحّ، وإلا 66 (≈7$). */
export function neonBudgetLimitCuHours(env: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env): number {
  const raw = Number((env as any)?.[NEON_BUDGET_ENV.limitCuHours]);
  if (Number.isFinite(raw) && raw > 0) return Math.min(10_000, Math.floor(raw * 100) / 100);
  const usd = Number((env as any)?.[NEON_BUDGET_ENV.budgetUsd]);
  if (Number.isFinite(usd) && usd > 0) {
    // 66 CU-ساعة مقابل 7$ هي النسبة المرجعية؛ أي ميزانية أخرى تتناسب خطياً.
    return Math.round((usd / NEON_BUDGET_DEFAULTS.budgetUsd) * NEON_BUDGET_DEFAULTS.limitCuHours * 100) / 100;
  }
  return NEON_BUDGET_DEFAULTS.limitCuHours;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

/**
 * يحكم على الاستهلاك مقابل الميزانية. `computeCuHours=null` (أو غير صالح) ⇒
 * «غير مقاس». `notified` هي العتبات التي أُنذر عنها سابقاً فلا تتكرر.
 */
export function evaluateNeonBudget(input: {
  computeCuHours: number | null;
  limitCuHours?: number;
  notified?: readonly number[];
}): NeonBudgetDecision {
  const limit = input.limitCuHours && input.limitCuHours > 0 ? input.limitCuHours : NEON_BUDGET_DEFAULTS.limitCuHours;
  const notified = new Set((input.notified || []).map((x) => Number(x)));
  const cu = input.computeCuHours;
  if (cu == null || !Number.isFinite(Number(cu)) || Number(cu) < 0) {
    return {
      measured: false,
      level: 'unmeasured',
      computeCuHours: null,
      limitCuHours: limit,
      usedPercent: null,
      reduceNonCritical: false,
      alertsToFire: [],
      note: 'حوسبة Neon غير مقاسة — اضبط NEON_API_KEY + NEON_PROJECT_ID لقراءة الاستهلاك الفعلي. لا تُعتبر الميزانية سليمة بلا قياس.',
    };
  }
  const used = round1((Number(cu) / limit) * 100);
  const alertsToFire: number[] = [];
  for (const t of [NEON_BUDGET_THRESHOLDS.alert60, NEON_BUDGET_THRESHOLDS.alert80, NEON_BUDGET_THRESHOLDS.reduce]) {
    if (used >= t && !notified.has(t)) alertsToFire.push(t);
  }
  const level: NeonBudgetLevel = used >= NEON_BUDGET_THRESHOLDS.reduce
    ? 'reduce'
    : used >= NEON_BUDGET_THRESHOLDS.alert80
      ? 'alert80'
      : used >= NEON_BUDGET_THRESHOLDS.alert60
        ? 'alert60'
        : 'ok';
  const reduceNonCritical = used >= NEON_BUDGET_THRESHOLDS.reduce;
  const note = reduceNonCritical
    ? `استهلاك حوسبة Neon ${used}% من ${limit} CU-ساعة ⇒ تقليل المهام غير الحرجة (الاستقبال الخفيف مستمر).`
    : level === 'alert80'
      ? `استهلاك حوسبة Neon ${used}% من ${limit} CU-ساعة ⇒ تنبيه 80%.`
      : level === 'alert60'
        ? `استهلاك حوسبة Neon ${used}% من ${limit} CU-ساعة ⇒ تنبيه 60%.`
        : `استهلاك حوسبة Neon ${used}% من ${limit} CU-ساعة — داخل الميزانية.`;
  return {
    measured: true,
    level,
    computeCuHours: round1(Number(cu)),
    limitCuHours: limit,
    usedPercent: used,
    reduceNonCritical,
    alertsToFire,
    note,
  };
}

/**
 * يدمج حارس ميزانية Neon في قرار ضغط الاستهلاك: عند 90%+ يرفع `deferNonCritical`
 * (الأعمال الثقيلة) ويُبقي `deferIngest` كما هو (false دائماً) — فلا تتوقف قراءة
 * التعليقات/الرسائل ولا ردود الزبائن. لا يغيّر `level` كي لا تُضاعف دورات الاستقبال.
 */
export function applyNeonBudgetToPressure(base: UsagePressureDecision, budget: NeonBudgetDecision): UsagePressureDecision {
  if (!budget.measured || !budget.reduceNonCritical) return base;
  return {
    ...base,
    slowDown: true,
    deferNonCritical: true,
    note: `${base.note} · حارس ميزانية Neon: ${budget.usedPercent}% من ${budget.limitCuHours} CU-ساعة ⇒ تُقلَّص المهام غير الحرجة والاستقبال مستمر.`,
  };
}
