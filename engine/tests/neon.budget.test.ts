/**
 * اختبار حارس ميزانية Neon (Launch): 7$ لكل دورة فوترة تبدأ 21 كانون الأول
 * 2026 على 0.25 CU. يثبت: 60/80 تنبيه، 90 تقليل، 95 إيقاف الدوري، «غير مقاس»
 * بلا اعتماد، والحساب من بداية الدورة المدفوعة لا من الشهر الميلادي.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  evaluateNeonBudget,
  neonBudgetLimitCuHours,
  neonBudgetUsd,
  billingCycleBounds,
  neonCyclePlan,
  resetCycleNotifications,
  computeCuHoursInCycle,
  applyNeonBudgetToPressure,
  NEON_BUDGET_DEFAULTS,
  NEON_BUDGET_THRESHOLDS,
  NEON_PAID_CYCLE_ANCHOR_ISO,
} from '../ops/neonBudget';
import { resolveUsagePressure, ingestIntervalMultiplier } from '../ops/usagePressure';
import { OWNER_ALERT_KIND_LABELS_AR, defaultOwnerAlertState, enqueueOwnerAlert, ownerAlertKey, buildOwnerAlertDigest } from '../notifications/ownerAlerts';

const ROOT = process.cwd();
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');
let passed = 0;
const failures: string[] = [];
function check(name: string, ok: boolean, info = ''): void { if (ok) passed += 1; else failures.push(name + (info ? ` — ${info}` : '')); }
function group(t: string): void { console.log(`\n▸ ${t}`); }

const LIMIT = NEON_BUDGET_DEFAULTS.limitCuHours; // 66
const MID = Date.parse('2027-01-05T12:00:00Z'); // داخل دورة 21 ديسمبر → 21 يناير

function main(): void {
  group('1) الحدّ والميزانية (7$ على 0.106$/CU-ساعة)');
  check('★ الافتراضي 66 CU-ساعة ≈ 7$ (66×0.106=6.996)', LIMIT === 66 && neonBudgetLimitCuHours({}) === 66, `${LIMIT}/${neonBudgetLimitCuHours({})}`);
  check('ميزانية الدورة الافتراضية 7$', neonBudgetUsd({}) === 7);
  check('حدّ من البيئة يُحترم', neonBudgetLimitCuHours({ NEON_MONTHLY_BUDGET_CU_HOURS: '50' }) === 50);
  check('★ قيمة 100 الموروثة تُقصّ إلى 66 (لا تتجاوز 7$)', neonBudgetLimitCuHours({ NEON_MONTHLY_BUDGET_CU_HOURS: '100' }) === 66, String(neonBudgetLimitCuHours({ NEON_MONTHLY_BUDGET_CU_HOURS: '100' })));
  check('★ حتى مع budget=14 وlimit=200: السقف 132', neonBudgetLimitCuHours({ NEON_MONTHLY_BUDGET_USD: '14', NEON_MONTHLY_BUDGET_CU_HOURS: '200' }) === 132);
  check('ميزانية بالدولار تتناسب خطياً', neonBudgetLimitCuHours({ NEON_MONTHLY_BUDGET_USD: '14' }) === 132);
  check('قيمة غير صالحة تعود للافتراضي', neonBudgetLimitCuHours({ NEON_MONTHLY_BUDGET_CU_HOURS: '-5' }) === 66);
  const forced = evaluateNeonBudget({ computeCuHours: 0, limitCuHours: 100, budgetUsd: 7, nowMs: MID });
  check('★ limit=100 مع budget=7 يُقصّ إلى 66 في الحكم نفسه', forced.limitCuHours === 66, String(forced.limitCuHours));

  group('2) الدورة الأولى 21 ديسمبر → 1 يناير، ثم شهور ميلادية كاملة');
  const first = billingCycleBounds(Date.parse('2026-12-21T00:00:00Z'));
  check('★ الدورة الأولى 21 ديسمبر → 1 يناير = 11 يوماً', first.started && first.short && first.days === 11 && new Date(first.end).toISOString() === '2027-01-01T00:00:00.000Z', JSON.stringify(first));
  check('★ ميزانية الدورة الأولى متناسبة مع 11 يوماً (11/31)', Math.abs(first.budgetFactor - 11 / 31) < 1e-9, String(first.budgetFactor));
  const jan = billingCycleBounds(Date.parse('2027-01-01T00:00:00Z'));
  check('★ 1 يناير يبدأ دورة ميلادية 31 يوماً (1 → 1)', jan.started && !jan.short && jan.days === 31 && new Date(jan.start).toISOString() === '2027-01-01T00:00:00.000Z' && new Date(jan.end).toISOString() === '2027-02-01T00:00:00.000Z' && jan.index === 1, JSON.stringify(jan));
  const feb = billingCycleBounds(Date.parse('2027-02-15T00:00:00Z'));
  check('★ فبراير دورة 28 يوماً', feb.days === 28 && feb.index === 2 && new Date(feb.end).toISOString() === '2027-03-01T00:00:00.000Z', JSON.stringify(feb));
  const apr = billingCycleBounds(Date.parse('2027-04-15T00:00:00Z'));
  check('★ أبريل دورة 30 يوماً', apr.days === 30 && apr.index === 4 && new Date(apr.end).toISOString() === '2027-05-01T00:00:00.000Z', JSON.stringify(apr));
  const before = billingCycleBounds(Date.parse('2026-12-20T23:59:00Z'));
  check('★ قبل 21 ديسمبر: لم تبدأ (لا استهلاك مجاني سابق)', before.started === false && before.index === -1 && before.days === 11);
  check('★ 31 ديسمبر 23:59 يخص الدورة الأولى لا الشهر الميلادي', billingCycleBounds(Date.parse('2026-12-31T23:59:00Z')).start === Date.parse('2026-12-21T00:00:00.000Z'));
  check('المرساة الرسمية صحيحة', NEON_PAID_CYCLE_ANCHOR_ISO === '2026-12-21T00:00:00.000Z');

  group('2ب) تصفير العدّاد والتنبيهات عند 1 كانون الثاني');
  const dec31 = billingCycleBounds(Date.parse('2026-12-31T23:59:00Z'));
  const jan1 = billingCycleBounds(Date.parse('2027-01-01T00:00:00Z'));
  const reset = resetCycleNotifications(dec31.start, jan1, [60, 80, 90, 95]);
  check('★ التنبيهات تُصفَّر عند تبدّل الدورة', reset.cycleStart === jan1.start && reset.notified.length === 0, JSON.stringify(reset));
  const kept = resetCycleNotifications(jan1.start, jan1, [60, 80]);
  check('داخل الدورة نفسها تبقى التنبيهات', kept.notified.join(',') === '60,80', kept.notified.join(','));
  check('★ قراءة 31 ديسمبر لا تُحمل على دورة يناير (تصفير العدّاد)', computeCuHoursInCycle({ computeCuHours: 22.9, fetchedAt: '2026-12-31T20:00:00Z' }, jan1) === null);
  check('★ قراءة بعد بداية يناير تُقبل', computeCuHoursInCycle({ computeCuHours: 0.05, fetchedAt: '2027-01-01T05:10:00Z' }, jan1) === 0.05);
  const staleDecision = evaluateNeonBudget({ computeCuHours: computeCuHoursInCycle({ computeCuHours: 22.9, fetchedAt: '2026-12-31T20:00:00Z' }, jan1), nowMs: Date.parse('2027-01-01T00:05:00Z') });
  check('★ بلا قراءة جديدة: «غير مقاس» لا 100% من دورة سابقة', staleDecision.level === 'unmeasured' && staleDecision.computeCuHours === null, staleDecision.level);
  const jan1Decision = evaluateNeonBudget({ computeCuHours: 0.05, nowMs: Date.parse('2027-01-01T05:10:00Z') });
  check('★ 1 يناير: عدّاد جديد (0.05 CU-ساعة) وميزانية شهر كامل 66', jan1Decision.limitCuHours === 66 && jan1Decision.usedPercent === 0.1 && jan1Decision.alertsToFire.length === 0, `${jan1Decision.limitCuHours}/${jan1Decision.usedPercent}%`);

  group('3) توزيع المتبقي: حصة يومية + إيقاع ساعي + ترحيل');
  const plan = neonCyclePlan({ nowMs: Date.parse('2026-12-21T00:00:00Z') });
  check('★ الدورة الأولى: 23 CU-ساعة ≈ 2.44$ (7$ × 11/31)', plan.totalCuHours === 23 && plan.totalUsd <= 7 * 11 / 31 && plan.budgetFactor === first.budgetFactor, `${plan.totalCuHours}/${plan.totalUsd}`);
  check('11 يوماً و16 ساعة نافذة/يوم ⇒ 176 ساعة عمل', plan.cycle.days === 11 && plan.remainingWindowHours === 176, `${plan.cycle.days}/${plan.remainingWindowHours}`);
  const day1 = evaluateNeonBudget({ computeCuHours: 0, nowMs: Date.parse('2026-12-21T00:00:00Z') });
  check('★ الحصة اليومية للدورة الأولى = 23/11 ≈ 2.09 CU-ساعة', day1.dailyQuotaCuHours === 2.09, String(day1.dailyQuotaCuHours));
  check('★ الإيقاع الساعي = 23/176 ≈ 0.13 CU-ساعة/ساعة عمل', day1.hourlyQuotaCuHours === 0.13, String(day1.hourlyQuotaCuHours));
  const janPlan = neonCyclePlan({ nowMs: Date.parse('2027-01-01T00:00:00Z') });
  check('★ يناير: 66 CU-ساعة و31 يوماً و496 ساعة عمل', janPlan.totalCuHours === 66 && janPlan.cycle.days === 31 && janPlan.remainingWindowHours === 496, `${janPlan.totalCuHours}/${janPlan.cycle.days}/${janPlan.remainingWindowHours}`);
  const janDay1 = evaluateNeonBudget({ computeCuHours: 0, nowMs: Date.parse('2027-01-01T00:00:00Z') });
  check('★ يناير: الحصة اليومية = 66/31 ≈ 2.13', janDay1.dailyQuotaCuHours === 2.13, String(janDay1.dailyQuotaCuHours));
  // ترحيل: إذا صُرف اليوم أقل من الحصة، المتبقي يرفع حصة الغد.
  const carryDay = evaluateNeonBudget({ computeCuHours: 1, usedTodayCuHours: 0.5, nowMs: Date.parse('2026-12-21T23:00:00Z') });
  check('★ ما لم يُصرف اليوم يُرحَّل (carryover > 0)', carryDay.carryoverCuHours != null && carryDay.carryoverCuHours > 0, String(carryDay.carryoverCuHours));
  const noCarry = evaluateNeonBudget({ computeCuHours: 1, usedTodayCuHours: 5, nowMs: Date.parse('2026-12-21T23:00:00Z') });
  check('تجاوز حصة اليوم لا يُنتج ترحيلاً سالباً', noCarry.carryoverCuHours === 0, String(noCarry.carryoverCuHours));
  const later = evaluateNeonBudget({ computeCuHours: 2, nowMs: Date.parse('2026-12-28T00:00:00Z') });
  check('★ الترحيل يرفع الحصة اليومية عند استهلاك أقل من الإيقاع', later.dailyQuotaCuHours != null && later.dailyQuotaCuHours > day1.dailyQuotaCuHours!, `${later.dailyQuotaCuHours} > ${day1.dailyQuotaCuHours}`);

  group('4) العتبات 60/80/90/95');
  const cases: Array<[number, string]> = [
    [0, 'ok'],
    [Math.round(LIMIT * 0.59 * 100) / 100, 'ok'],
    [Math.round(LIMIT * 0.60 * 100) / 100, 'alert60'],
    [Math.round(LIMIT * 0.79 * 100) / 100, 'alert60'],
    [Math.round(LIMIT * 0.80 * 100) / 100, 'alert80'],
    [Math.round(LIMIT * 0.89 * 100) / 100, 'alert80'],
    [Math.round(LIMIT * 0.90 * 100) / 100, 'reduce'],
    [Math.round(LIMIT * 0.94 * 100) / 100, 'reduce'],
    [Math.round(LIMIT * 0.95 * 100) / 100, 'stop95'],
    [LIMIT + 10, 'stop95'],
  ];
  for (const [cu, expected] of cases) {
    const d = evaluateNeonBudget({ computeCuHours: cu, limitCuHours: LIMIT, nowMs: MID });
    check(`CU=${cu} ⇒ ${expected}`, d.level === expected, `${d.level} (${d.usedPercent}%)`);
  }
  const r90 = evaluateNeonBudget({ computeCuHours: LIMIT * 0.9, limitCuHours: LIMIT, nowMs: MID });
  check('★ 90%: reduceNonCritical=true وليس stop', r90.reduceNonCritical === true && r90.stopNonEssential === false);
  const r95 = evaluateNeonBudget({ computeCuHours: LIMIT * 0.95, limitCuHours: LIMIT, nowMs: MID });
  check('★ 95%: stopNonEssential=true', r95.stopNonEssential === true && r95.reduceNonCritical === true);
  check('★ 95%: المصروف ≤ 7$', r95.spentUsd != null && r95.spentUsd <= 7, String(r95.spentUsd));

  group('5) التنبيهات لا تتكرر (notified)');
  const first95 = evaluateNeonBudget({ computeCuHours: LIMIT * 0.95, limitCuHours: LIMIT, nowMs: MID });
  check('★ 95%: التنبيهات 60,80,90,95', first95.alertsToFire.join(',') === '60,80,90,95', first95.alertsToFire.join(','));
  const again = evaluateNeonBudget({ computeCuHours: LIMIT * 0.95, limitCuHours: LIMIT, nowMs: MID, notified: [60, 80, 90, 95] });
  check('★ بعد الإبلاغ: لا تنبيه مكرر', again.alertsToFire.length === 0);
  const partial = evaluateNeonBudget({ computeCuHours: LIMIT * 0.95, limitCuHours: LIMIT, nowMs: MID, notified: [60] });
  check('ينبّه العتبات الجديدة فقط', partial.alertsToFire.join(',') === '80,90,95', partial.alertsToFire.join(','));

  group('6) «غير مقاس» عند غياب الاعتماد');
  const un = evaluateNeonBudget({ computeCuHours: null, nowMs: MID });
  check('★ measured=false وlevel=unmeasured', un.measured === false && un.level === 'unmeasured');
  check('★ لا يُخترع رقم ولا تنبيه', un.usedPercent === null && un.alertsToFire.length === 0 && un.reduceNonCritical === false && un.stopNonEssential === false);
  check('★ النص يذكر الاعتماد', un.note.includes('NEON_API_KEY') && un.note.includes('NEON_PROJECT_ID'));
  check('قيمة NaN تُعدّ غير مقاسة', evaluateNeonBudget({ computeCuHours: NaN, nowMs: MID }).level === 'unmeasured');
  const notStarted = evaluateNeonBudget({ computeCuHours: 10, nowMs: Date.parse('2026-12-20T00:00:00Z') });
  check('قبل الدورة: not_started ولا يُحسب المجاني السابق', notStarted.level === 'not_started' && notStarted.computeCuHours === null);

  group('7) نوع تنبيه المالك «ميزانية Neon»');
  check('★ التسمية العربية موجودة', OWNER_ALERT_KIND_LABELS_AR.quota_pressure === 'ميزانية Neon تقترب من الحد', OWNER_ALERT_KIND_LABELS_AR.quota_pressure);
  const item = { key: ownerAlertKey('quota_pressure', 'neon', 'cu60:2026-12'), kind: 'quota_pressure' as const, platform: 'neon', title: 't', snippet: 's', at: new Date().toISOString() };
  const q = enqueueOwnerAlert(defaultOwnerAlertState(), item);
  check('يصمد في الطابور ويظهر في الملخص', q.pending[0]?.kind === 'quota_pressure' && /ميزانية Neon/.test(buildOwnerAlertDigest(q, null).text));

  group('8) الخادم موصول فعلاً (حراسة ضد التراجع)');
  const srv = read('server.ts');
  check('★ checkNeonBudgetAlerts موجود ويُستدعى بعد قراءة Neon', srv.includes('function checkNeonBudgetAlerts') && srv.includes('checkNeonBudgetAlerts();'));
  check('★ القرار يقرأ الحوسبة الفعلية من الدورة الحالية', srv.includes('computeCuHours(neonActualUsage.computeSeconds)') && srv.includes('evaluateNeonBudget('));
  check('★ القراءة من بداية دورة الفوترة لا الشهر الميلادي', srv.includes('const fromIso = new Date(cycle.start).toISOString();'));
  check('★ الدورة الأولى تنتهي 1 يناير ثم شهور ميلادية', read('engine/ops/neonBudget.ts').includes('Date.UTC(anchorYear, anchorMonth + 1, 1)') && read('engine/ops/neonBudget.ts').includes('Date.UTC(year, month, 1)'));
  check('★ الخادم يصفّر العدّاد والتنبيهات عند 1 يناير', srv.includes('computeCuHoursInCycle(') && srv.includes('resetCycleNotifications(') && srv.includes('neonBudgetNotifiedCycle: number | null'));
  check('★ 95% يوقف العمل الدوري عبر periodicWorkAllowed', /function periodicWorkAllowed\(\): boolean \{ return activeWindowOpen && !budgetStopActive\(\); \}/.test(srv));
  check('★ 90% يرفع deferNonCritical في currentUsagePressure', srv.includes('applyNeonBudgetToPressure(base, neonBudgetDecision())'));
  check('★ مسار المالك لعرض الميزانية', srv.includes('"/api/owner/neon-budget"') && srv.includes('credentialConfigured: neonUsageApiConfig().configured'));
  check('★ مفتاح التنبيه لكل دورة لا لكل شهر', srv.includes('cu${threshold}:${cycleKey}') && srv.includes('(decision.cycleStartAt ||'));
  check('★ الحارس يعرض «غير مقاس» صراحةً', read('engine/ops/neonBudget.ts').includes('غير مقاسة') && srv.includes('unmeasured: true'));
  check('★ لم يُلمس رمز /api/health', srv.includes('freeTierUsage: freeTierUsageHealthBlock()'));

  group('9) عند 95%: الدوري يتوقف، الوارد/الردود لا تمر بالحارس');
  const over = evaluateNeonBudget({ computeCuHours: 110.58, limitCuHours: LIMIT, nowMs: MID });
  check('★ 110.58/66 = 167.5%', over.usedPercent === 167.5 && over.measured === true, String(over.usedPercent));
  const baseNormal = resolveUsagePressure([{ usedPercent: 12, provider: 'gemini', period: 'day_utc' }], { nowMs: MID });
  const applied = applyNeonBudgetToPressure(baseNormal, over);
  check('★ 95%: إيقاف الدوري غير الضروري مع استمرار الاستقبال (deferIngest=false وتباطؤ ×4)', applied.deferNonCritical === true && applied.deferIngest === false && applied.ingestSlowdownFactor === 4);
  check('★ 95%: تأجيل نبضة النسخة الحرجة أيضاً', applied.deferCriticalTick === true);
  check('★ 95%: استقبال الزبائن يُبطَّأ ×4 ولا يتوقف', applied.deferIngest === false && ingestIntervalMultiplier(applied) === 4, String(ingestIntervalMultiplier(applied)));
  check('★ المراقبون يستخدمون حارس الاستقبال لا حارس الميزانية', (srv.match(/if \(!inboundReceptionAllowed\(\)\) \{ record\w+WatcherDeferral\(/g) || []).length >= 3 && (srv.match(/ingestIntervalMultiplier\(currentUsagePressure\(\)\)/g) || []).length >= 6);
  check('★ لا يُغيّر level (كي لا يُبطئ دورات الاستقبال مرتين)', applied.level === baseNormal.level, `${baseNormal.level}→${applied.level}`);
  check('النص يشرح النسبة والحد', applied.note.includes('167.5%') && applied.note.includes('66 CU-ساعة'), applied.note);
  const reduced = applyNeonBudgetToPressure(baseNormal, r90);
  check('★ 90%: التأجيل للثقيل فقط والاستقبال مستمر بإيقاع أبطأ ×2', reduced.deferNonCritical === true && reduced.deferIngest === false && reduced.ingestSlowdownFactor === 2);
  check('★ 90%: استقبال الزبائن يُبطَّأ ×2 ولا يتوقف', reduced.deferIngest === false && ingestIntervalMultiplier(reduced) === 2, String(ingestIntervalMultiplier(reduced)));
  check('★ 90%: النسخة الحرجة لا تُؤجَّل بعد', reduced.deferCriticalTick === false);
  const below = evaluateNeonBudget({ computeCuHours: 5, limitCuHours: LIMIT, nowMs: MID });
  check('تحت 90%: القرار الأساسي لا يتغيّر', applyNeonBudgetToPressure(baseNormal, below) === baseNormal);
  check('غير مقاس: القرار الأساسي لا يتغيّر', applyNeonBudgetToPressure(baseNormal, un) === baseNormal);

  group('10) رد الزبائن لا يمر بحارس الميزانية');
  const routeBody = (marker: string): string => {
    const start = srv.indexOf(marker);
    if (start < 0) return '';
    const end = srv.indexOf('\napp.', start + marker.length);
    return srv.slice(start, end > 0 ? end : start + 2500);
  };
  const decisionRoute = routeBody('app.post("/api/commercial/approvals/:id/decision"');
  const bulkRoute = routeBody('app.post("/api/commercial/approvals/bulk"');
  const webhookRoute = routeBody('app.post("/api/webhooks/:platform"');
  check('★ قرار المالك لا يفحص ضغط الاستهلاك', decisionRoute.length > 0 && !decisionRoute.includes('currentUsagePressure') && !decisionRoute.includes('periodicWorkAllowed'));
  check('★ «أرسل كل الجاهز» لا يفحص ضغط الاستهلاك', bulkRoute.length > 0 && !bulkRoute.includes('currentUsagePressure') && !bulkRoute.includes('periodicWorkAllowed'));
  check('★ webhook الوارد لا يفحص ضغط الاستهلاك', webhookRoute.length > 0 && !webhookRoute.includes('currentUsagePressure') && !webhookRoute.includes('periodicWorkAllowed'));
  check('★ قياس الميزانية يبقى متاحاً عند 95% (لا يوقظ القاعدة)', /neonUsageTimer = setInterval\(\(\) => \{ if \(!activeWindowOpen\) return;/.test(srv));
  check('★ عند 95% لا تُكتب القاعدة من القياس', srv.includes('if (storageReady && !budgetStopActive())'));

  console.log('\n' + '='.repeat(60));
  if (failures.length) {
    console.error(`FAILED: ${failures.length} — passed ${passed}`);
    for (const f of failures) console.error('  ✗ ' + f);
    process.exit(1);
  }
  console.log(`PASSED: ${passed} neon-budget checks`);
}

main();
