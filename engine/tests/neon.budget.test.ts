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
  applyNeonBudgetToPressure,
  NEON_BUDGET_DEFAULTS,
  NEON_BUDGET_THRESHOLDS,
  NEON_PAID_CYCLE_ANCHOR_ISO,
} from '../ops/neonBudget';
import { resolveUsagePressure } from '../ops/usagePressure';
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

  group('2) دورة الفوترة تبدأ 21 ديسمبر 2026 (لا الشهر الميلادي)');
  const c31 = billingCycleBounds(Date.parse('2026-12-21T00:00:00Z'));
  check('★ الدورة الأولى 21 ديسمبر → 21 يناير = 31 يوماً', c31.started && c31.days === 31 && new Date(c31.end).toISOString() === '2027-01-21T00:00:00.000Z', JSON.stringify(c31));
  const c30 = billingCycleBounds(Date.parse('2027-04-22T00:00:00Z'));
  check('★ دورة 30 يوماً (21 أبريل → 21 مايو)', c30.started && c30.days === 30, JSON.stringify(c30));
  const before = billingCycleBounds(Date.parse('2026-12-20T23:59:00Z'));
  check('★ قبل 21 ديسمبر: لم تبدأ (لا استهلاك مجاني سابق)', before.started === false && before.index === -1);
  check('★ يوم 20 من الشهر يخص دورة بدأت 21 سابقاً', billingCycleBounds(Date.parse('2027-01-20T12:00:00Z')).start === Date.parse('2026-12-21T00:00:00Z'));
  check('المرساة الرسمية صحيحة', NEON_PAID_CYCLE_ANCHOR_ISO === '2026-12-21T00:00:00.000Z');

  group('3) توزيع المتبقي: حصة يومية + إيقاع ساعي + ترحيل');
  const plan = neonCyclePlan({ nowMs: Date.parse('2026-12-21T00:00:00Z') });
  check('★ إجمالي الدورة 66 CU-ساعة و66×0.106 ≤ 7$', plan.totalCuHours === 66 && plan.totalCuHours * plan.cuHourUsd <= 7, `${plan.totalCuHours}/${plan.totalCuHours * plan.cuHourUsd}`);
  check('31 يوماً و16 ساعة نافذة/يوم ⇒ 496 ساعة عمل', plan.cycle.days === 31 && plan.remainingWindowHours === 496, `${plan.cycle.days}/${plan.remainingWindowHours}`);
  const day1 = evaluateNeonBudget({ computeCuHours: 0, nowMs: Date.parse('2026-12-21T00:00:00Z') });
  check('★ الحصة اليومية = 66/31 ≈ 2.13 CU-ساعة', day1.dailyQuotaCuHours === 2.13, String(day1.dailyQuotaCuHours));
  check('★ الإيقاع الساعي = 66/496 ≈ 0.13 CU-ساعة/ساعة عمل', day1.hourlyQuotaCuHours === 0.13, String(day1.hourlyQuotaCuHours));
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
  const first = evaluateNeonBudget({ computeCuHours: LIMIT * 0.95, limitCuHours: LIMIT, nowMs: MID });
  check('★ 95%: التنبيهات 60,80,90,95', first.alertsToFire.join(',') === '60,80,90,95', first.alertsToFire.join(','));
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
  check('★ 95%: إيقاف الدوري (deferNonCritical وdeferIngest)', applied.deferNonCritical === true && applied.deferIngest === true);
  check('★ 95%: تأجيل نبضة النسخة الحرجة أيضاً', applied.deferCriticalTick === true);
  check('★ لا يُغيّر level (كي لا يُبطئ دورات الاستقبال مرتين)', applied.level === baseNormal.level, `${baseNormal.level}→${applied.level}`);
  check('النص يشرح النسبة والحد', applied.note.includes('167.5%') && applied.note.includes('66 CU-ساعة'), applied.note);
  const reduced = applyNeonBudgetToPressure(baseNormal, r90);
  check('★ 90%: التأجيل للثقيل فقط والاستقبال مستمر', reduced.deferNonCritical === true && reduced.deferIngest === false);
  check('★ 90%: النسخة الحرجة لا تُؤجَّل بعد', reduced.deferCriticalTick === false);
  const below = evaluateNeonBudget({ computeCuHours: 20, limitCuHours: LIMIT, nowMs: MID });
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
