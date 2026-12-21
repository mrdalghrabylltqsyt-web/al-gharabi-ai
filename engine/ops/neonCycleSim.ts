/**
 * محاكاة دورة فوترة Neon (30/31 يوماً) بساعة وهمية — بلا شبكة وبلا قاعدة.
 *
 * النموذج صادق بالحد الأدنى:
 *  - الحوسبة تبقى صاحية `idleSuspendMs` (5 د) بعد آخر لمسة قاعدة (scale-to-zero).
 *  - كل دقيقة استيقاظ = (1/60) ساعة × 0.25 CU.
 *  - العمل الدوري (flush/نسخة/مزامنة) داخل نافذة العمل فقط، ويمرّ بحارس
 *    `evaluateNeonBudget` نفسه: 90% يقلّل غير الحرج، 95% يوقف الدوري كله.
 *  - الوارد (رسائل/تعليقات الزبائن) **لا يمرّ بالحارس**: يُعالج دائماً ويوقظ
 *    القاعدة. هذا هو المصدر الوحيد القادر على تجاوز 7$ رغم الحارس.
 *
 * الهدف: إثبات متى تبقى الفاتورة ≤ 7$، ومتى يتعذّر ذلك حتماً (وارد متصل يبقي
 * القاعدة صاحية 24/7) مع الوقت التقريبي لتجاوز السقف.
 */

import { isWithinActiveWindow, DEFAULT_ACTIVE_WINDOW, type ActiveWindowConfig } from './activeWindow';
import { evaluateNeonBudget, NEON_LAUNCH_PRICING } from './neonBudget';

const MIN_MS = 60_000;
const DAY_MS = 86_400_000;

export interface NeonCycleSimInput {
  /** بداية دورة الفوترة (21 من الشهر) — ms. */
  startMs: number;
  /** طول الدورة بالأيام: 30 أو 31 (أو أي طول فعلي). */
  days: number;
  cfg?: ActiveWindowConfig;
  /** رسائل/تعليقات الزبائن الواردة يومياً، موزّعة على 24 ساعة. */
  customerPerDay?: number;
  /** الفاصل الدوري (flush) — افتراضياً 15 د. */
  periodicEveryMs?: number;
  /** العمل الثقيل (نسخة/مزامنة) — افتراضياً 6 س. */
  heavyEveryMs?: number;
  /** مدة بقاء الحوسبة صاحية بعد آخر لمسة — افتراضياً 5 د. */
  idleSuspendMs?: number;
  cuSize?: number;
  /**
   * حدّ الشهر الكامل (CU-ساعة) قبل تناسب الدورة. الافتراضي 66. تُحسب ميزانية الدورة
   * فعلياً من `evaluateNeonBudget` (23 للدورة الأولى 21 ديسمبر → 1 يناير، 66 للشهور).
   */
  budgetCuHours?: number;
  cuHourUsd?: number;
  /** تفعيل الحارس (افتراضياً true). false = قياس التكلفة الخام بلا تقليص. */
  gating?: boolean;
}

export interface NeonCycleSimResult {
  days: number;
  budgetCuHours: number;
  budgetUsd: number;
  /** معامل ميزانية الدورة (11/31 للدورة الأولى، 1 للشهور). */
  budgetFactor: number;
  periodicRuns: number;
  closeFlushes: number;
  periodicSkipped: number;
  heavyRuns: number;
  heavySkipped: number;
  inboundTouches: number;
  /** وارد الزبائن الذي عُولج **بعد** إيقاف الدوري عند 95% (إثبات أن الاستقبال لم يتوقف). */
  inboundAfterStop: number;
  awakeHours: number;
  cuHours: number;
  spentUsd: number;
  exceeded: boolean;
  exceededAtMs: number | null;
  /** أول لحظة بلغ فيها الحارس 95% وأوقف الدوري (null إن لم يبلغها). */
  stopAtMs: number | null;
  maxUsedPercent: number;
  /** هل التجاوز (إن وقع) بسبب الوارد وحده بعد إيقاف الدوري؟ */
  inboundCausedExceed: boolean;
  note: string;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function simulateNeonCycle(input: NeonCycleSimInput): NeonCycleSimResult {
  const cfg = input.cfg ?? DEFAULT_ACTIVE_WINDOW;
  const days = Math.max(1, Math.floor(input.days));
  const start = input.startMs;
  const end = start + days * DAY_MS;
  const customerPerDay = Math.max(0, Number(input.customerPerDay) || 0);
  const periodicEveryMs = Math.max(MIN_MS, input.periodicEveryMs ?? 15 * MIN_MS);
  const heavyEveryMs = Math.max(MIN_MS, input.heavyEveryMs ?? 6 * 3_600_000);
  const idleMs = Math.max(0, input.idleSuspendMs ?? 5 * MIN_MS);
  const cuSize = input.cuSize && input.cuSize > 0 ? input.cuSize : NEON_LAUNCH_PRICING.cuSize;
  const monthlyLimitCuHours = input.budgetCuHours && input.budgetCuHours > 0 ? input.budgetCuHours : 66;
  const cuHourUsd = input.cuHourUsd && input.cuHourUsd > 0 ? input.cuHourUsd : NEON_LAUNCH_PRICING.cuHourUsd;
  // ميزانية الدورة الفعلية من الحارس نفسه (23 للدورة الأولى 21 ديسمبر → 1 يناير، 66 للشهور).
  const initialDecision = evaluateNeonBudget({
    computeCuHours: 0,
    limitCuHours: monthlyLimitCuHours,
    cuHourUsd,
    nowMs: start,
    windowHoursPerDay: cfg.enabled ? (cfg.endUtcHour - cfg.startUtcHour) : 24,
  });
  const budgetCuHours = initialDecision.limitCuHours;
  const budgetFactor = initialDecision.budgetFactor;
  const budgetUsd = budgetCuHours * cuHourUsd;
  const gating = input.gating !== false;

  let awakeUntil = -1;
  let awakeMinutes = 0;
  let periodicRuns = 0;
  let closeFlushes = 0;
  let periodicSkipped = 0;
  let heavyRuns = 0;
  let heavySkipped = 0;
  let inboundTouches = 0;
  let inboundAfterStop = 0;
  let exceededAtMs: number | null = null;
  let stopAtMs: number | null = null;
  let maxUsedPercent = 0;
  let inboundCausedExceed = false;
  let inboundAcc = 0;

  for (let t = start; t < end; t += MIN_MS) {
    const inWindow = isWithinActiveWindow(t, cfg);
    // عند 21:00 UTC (إغلاق النافذة) flush واحد لتفريغ المعلّق قبل النوم — كتابة
    // حقيقية توقظ القاعدة 5 دقائق، لذلك تُحتسب في المحاكاة.
    const closeNow = cfg.enabled && !inWindow && isWithinActiveWindow(t - MIN_MS, cfg);
    if (closeNow) closeFlushes += 1;
    const periodicDue = inWindow && (t - start) % periodicEveryMs === 0;
    const heavyDue = inWindow && (t - start) % heavyEveryMs === 0;

    inboundAcc += customerPerDay / 1440;
    let inbound = false;
    if (inboundAcc >= 1) {
      inboundAcc -= 1;
      inbound = true;
    }

    const cuBefore = (awakeMinutes / 60) * cuSize;
    const decision = evaluateNeonBudget({
      computeCuHours: cuBefore,
      limitCuHours: monthlyLimitCuHours,
      cuHourUsd,
      nowMs: t,
      windowHoursPerDay: cfg.enabled ? (cfg.endUtcHour - cfg.startUtcHour) : 24,
    });
    maxUsedPercent = Math.max(maxUsedPercent, decision.usedPercent ?? 0);

    let runPeriodic = periodicDue;
    let runHeavy = heavyDue;
    if (gating) {
      if (decision.stopNonEssential) {
        if (stopAtMs == null) stopAtMs = t;
        if (runPeriodic) periodicSkipped += 1;
        if (runHeavy) heavySkipped += 1;
        runPeriodic = false;
        runHeavy = false;
      } else if (decision.reduceNonCritical) {
        // تقليل غير الحرج: العمل الثقيل (نسخة/مزامنة) يُؤجَّل. flush الحالة الدوري
        // يبقى لأن إسقاطه يفقد بيانات؛ الحارس الحقيقي لا يخفضه في `server.ts`.
        if (runHeavy) heavySkipped += 1;
        runHeavy = false;
      } else if (decision.pace === 'ahead' && runHeavy) {
        heavySkipped += 1;
        runHeavy = false;
      }
    }

    if (runPeriodic) periodicRuns += 1;
    if (runHeavy) heavyRuns += 1;
    if (inbound) {
      inboundTouches += 1;
      // الاستقبال لا يتوقف عند 95%؛ هذا العدّاد يثبته بالأرقام.
      if (stopAtMs != null && t > stopAtMs) inboundAfterStop += 1;
    }

    if (runPeriodic || runHeavy || inbound || closeNow) {
      awakeUntil = Math.max(awakeUntil, t + idleMs);
    }
    if (t < awakeUntil) awakeMinutes += 1;

    const cuNow = (awakeMinutes / 60) * cuSize;
    if (exceededAtMs == null && cuNow * cuHourUsd > budgetUsd) {
      exceededAtMs = t;
      // إن كان الدوري متوقفاً منذ 95% فالتجاوز من الوارد حصراً.
      inboundCausedExceed = gating && stopAtMs != null && t > stopAtMs;
    }
  }

  const awakeHours = awakeMinutes / 60;
  const cuHours = round2(awakeHours * cuSize);
  const spentUsd = round2(cuHours * cuHourUsd);
  const exceeded = spentUsd > budgetUsd;
  const note = exceeded
    ? inboundCausedExceed
      ? `تعذّر البقاء ضمن ${round2(budgetUsd)}$: الوارد وحده أبقي الحوسبة صاحية بعد إيقاف الدوري عند 95%، وتجاوز السقف عند ${new Date(exceededAtMs!).toISOString()}.`
      : `تجاوز السقف ${round2(budgetUsd)}$ عند ${new Date(exceededAtMs!).toISOString()} — راجع توزيع العمل الدوري/الوارد.`
    : `داخل السقف: ${spentUsd}$ من ${round2(budgetUsd)}$ (${cuHours} CU-ساعة).`;

  return {
    days,
    budgetCuHours,
    budgetUsd: round2(budgetUsd),
    budgetFactor: Math.round(budgetFactor * 10000) / 10000,
    periodicRuns,
    closeFlushes,
    periodicSkipped,
    heavyRuns,
    heavySkipped,
    inboundTouches,
    inboundAfterStop,
    awakeHours: round2(awakeHours),
    cuHours,
    spentUsd,
    exceeded,
    exceededAtMs,
    stopAtMs,
    maxUsedPercent: round2(maxUsedPercent),
    inboundCausedExceed,
    note,
  };
}
