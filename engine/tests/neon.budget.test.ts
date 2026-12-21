/**
 * اختبار حارس ميزانية Neon: 60%/80% تنبيه، 90% تقليل غير الحرجة، و«غير مقاس»
 * عند غياب الاعتماد. ويؤكد أن الخادم موصول فعلاً بالحارس ولا يخترع رقماً.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  evaluateNeonBudget,
  neonBudgetLimitCuHours,
  applyNeonBudgetToPressure,
  NEON_BUDGET_DEFAULTS,
  NEON_BUDGET_THRESHOLDS,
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

function main(): void {
  group('1) الحدّ والميزانية');
  check('★ الافتراضي 66 CU-ساعة ≈ 7$', LIMIT === 66 && neonBudgetLimitCuHours({}) === 66, `${LIMIT}/${neonBudgetLimitCuHours({})}`);
  check('حدّ من البيئة يُحترم', neonBudgetLimitCuHours({ NEON_MONTHLY_BUDGET_CU_HOURS: '50' }) === 50);
  check('ميزانية بالدولار تتناسب خطياً', neonBudgetLimitCuHours({ NEON_MONTHLY_BUDGET_USD: '14' }) === 132);
  check('قيمة غير صالحة تعود للافتراضي', neonBudgetLimitCuHours({ NEON_MONTHLY_BUDGET_CU_HOURS: '-5' }) === 66);

  group('2) عتبات 60/80/90');
  const cases: Array<[number, string]> = [
    [0, 'ok'],
    [Math.round(LIMIT * 0.59 * 100) / 100, 'ok'],
    [Math.round(LIMIT * 0.60 * 100) / 100, 'alert60'],
    [Math.round(LIMIT * 0.79 * 100) / 100, 'alert60'],
    [Math.round(LIMIT * 0.80 * 100) / 100, 'alert80'],
    [Math.round(LIMIT * 0.89 * 100) / 100, 'alert80'],
    [Math.round(LIMIT * 0.90 * 100) / 100, 'reduce'],
    [LIMIT + 10, 'reduce'],
  ];
  for (const [cu, expected] of cases) {
    const d = evaluateNeonBudget({ computeCuHours: cu, limitCuHours: LIMIT });
    check(`CU=${cu} ⇒ ${expected}`, d.level === expected, `${d.level} (${d.usedPercent}%)`);
  }
  const r90 = evaluateNeonBudget({ computeCuHours: LIMIT * 0.9, limitCuHours: LIMIT });
  check('★ 90%: reduceNonCritical=true', r90.reduceNonCritical === true && r90.measured === true);
  const r89 = evaluateNeonBudget({ computeCuHours: LIMIT * 0.89, limitCuHours: LIMIT });
  check('★ 89%: لا تقليل', r89.reduceNonCritical === false);

  group('3) التنبيهات لا تتكرر (notified)');
  const first = evaluateNeonBudget({ computeCuHours: LIMIT * 0.95, limitCuHours: LIMIT });
  check('★ 95%: تنبيه 60 و80 و90', first.alertsToFire.join(',') === '60,80,90', first.alertsToFire.join(','));
  const again = evaluateNeonBudget({ computeCuHours: LIMIT * 0.95, limitCuHours: LIMIT, notified: [60, 80, 90] });
  check('★ بعد الإبلاغ: لا تنبيه مكرر', again.alertsToFire.length === 0);
  const partial = evaluateNeonBudget({ computeCuHours: LIMIT * 0.95, limitCuHours: LIMIT, notified: [60] });
  check('ينبّه العتبات الجديدة فقط', partial.alertsToFire.join(',') === '80,90', partial.alertsToFire.join(','));

  group('4) «غير مقاس» عند غياب الاعتماد');
  const un = evaluateNeonBudget({ computeCuHours: null, limitCuHours: LIMIT });
  check('★ measured=false وlevel=unmeasured', un.measured === false && un.level === 'unmeasured');
  check('★ لا يُخترع رقم ولا تنبيه', un.usedPercent === null && un.alertsToFire.length === 0 && un.reduceNonCritical === false);
  check('★ النص يذكر الاعتماد', un.note.includes('NEON_API_KEY') && un.note.includes('NEON_PROJECT_ID'));
  check('قيمة NaN تُعدّ غير مقاسة', evaluateNeonBudget({ computeCuHours: NaN }).level === 'unmeasured');

  group('5) نوع تنبيه المالك «ميزانية Neon»');
  check('★ التسمية العربية موجودة', OWNER_ALERT_KIND_LABELS_AR.quota_pressure === 'ميزانية Neon تقترب من الحد', OWNER_ALERT_KIND_LABELS_AR.quota_pressure);
  const item = { key: ownerAlertKey('quota_pressure', 'neon', 'cu60:2026-12'), kind: 'quota_pressure' as const, platform: 'neon', title: 't', snippet: 's', at: new Date().toISOString() };
  const q = enqueueOwnerAlert(defaultOwnerAlertState(), item);
  check('يصمد في الطابور ويظهر في الملخص', q.pending[0]?.kind === 'quota_pressure' && /ميزانية Neon/.test(buildOwnerAlertDigest(q, null).text));

  group('6) الخادم موصول فعلاً (حراسة ضد التراجع)');
  const srv = read('server.ts');
  check('★ checkNeonBudgetAlerts موجود ويُستدعى بعد قراءة Neon', srv.includes('function checkNeonBudgetAlerts') && srv.includes('checkNeonBudgetAlerts();'));
  check('★ القرار يقرأ الحوسبة الفعلية فقط', srv.includes('computeCuHours(neonActualUsage.computeSeconds)') && srv.includes('evaluateNeonBudget('));
  check(
    '★ 90% يرفع deferNonCritical في currentUsagePressure',
    srv.includes('applyNeonBudgetToPressure(base, neonBudgetDecision())')
      && read('engine/ops/neonBudget.ts').includes('deferNonCritical: true'),
  );
  check('★ مسار المالك لعرض الميزانية', srv.includes('"/api/owner/neon-budget"') && srv.includes('credentialConfigured: neonUsageApiConfig().configured'));
  check('★ الحارس يعرض «غير مقاس» صراحةً', srv.includes('الحوسبة غير مقاسة') && srv.includes('unmeasured: true'));
  check('★ لم يُلمس رمز /api/health', srv.includes('freeTierUsage: freeTierUsageHealthBlock()'));

  group('7) الميزانية الحقيقية 66 CU-ساعة مع 110.58 مستهلكة');
  const over = evaluateNeonBudget({ computeCuHours: 110.58, limitCuHours: LIMIT });
  check('★ 110.58/66 = 167.5%', over.usedPercent === 167.5 && over.measured === true, String(over.usedPercent));
  check('★ المستوى reduce', over.level === 'reduce' && over.reduceNonCritical === true, over.level);
  check('★ تنبيهات 60 و80 و90 كلها مستحقة', over.alertsToFire.join(',') === '60,80,90', over.alertsToFire.join(','));

  const baseNormal = resolveUsagePressure(
    [{ usedPercent: 12, provider: 'gemini', period: 'day_utc' }],
    { nowMs: Date.UTC(2026, 11, 21, 12) },
  );
  const applied = applyNeonBudgetToPressure(baseNormal, over);
  check('★ ما يتوقف: deferNonCritical=true (الأعمال الثقيلة)', applied.deferNonCritical === true);
  check('★ ما يستمر: deferIngest=false (الاستقبال/الردود)', applied.deferIngest === false);
  check('★ لا يرفع level (لا يبطئ دورات الاستقبال)', applied.level === baseNormal.level, `${baseNormal.level}→${applied.level}`);
  check('النص يشرح النسبة والحد', applied.note.includes('167.5%') && applied.note.includes('66 CU-ساعة'), applied.note);

  const baseCritical = resolveUsagePressure([{ usedPercent: 99, provider: 'x' }], { nowMs: Date.UTC(2026, 11, 21, 12) });
  const appliedCritical = applyNeonBudgetToPressure(baseCritical, over);
  check('★ حتى فوق الحرِج: الاستقبال لا يُؤجَّل', appliedCritical.deferIngest === false && appliedCritical.deferNonCritical === true);

  const below = evaluateNeonBudget({ computeCuHours: 20, limitCuHours: LIMIT });
  check('تحت 90%: القرار الأساسي لا يتغيّر', applyNeonBudgetToPressure(baseNormal, below) === baseNormal);
  check('غير مقاس: القرار الأساسي لا يتغيّر', applyNeonBudgetToPressure(baseNormal, evaluateNeonBudget({ computeCuHours: null })) === baseNormal);

  group('8) رد الزبائن لا يمر بحارس ميزانية Neon');
  const routeBody = (marker: string): string => {
    const start = srv.indexOf(marker);
    if (start < 0) return '';
    const end = srv.indexOf('\napp.', start + marker.length);
    return srv.slice(start, end > 0 ? end : start + 2500);
  };
  const decisionRoute = routeBody('app.post("/api/commercial/approvals/:id/decision"');
  const bulkRoute = routeBody('app.post("/api/commercial/approvals/bulk"');
  const webhookRoute = routeBody('app.post("/api/webhooks/:platform"');
  check('★ قرار المالك لا يفحص ضغط الاستهلاك', decisionRoute.length > 0 && !decisionRoute.includes('currentUsagePressure'));
  check('★ «أرسل كل الجاهز» لا يفحص ضغط الاستهلاك', bulkRoute.length > 0 && !bulkRoute.includes('currentUsagePressure'));
  check('★ webhook الوارد لا يفحص ضغط الاستهلاك', webhookRoute.length > 0 && !webhookRoute.includes('currentUsagePressure'));
  check('★ currentUsagePressure يستخدم الدالة الصرفة', /function currentUsagePressure\(\): UsagePressureDecision \{[\s\S]{0,400}applyNeonBudgetToPressure\(base, neonBudgetDecision\(\)\)/.test(srv));

  console.log('\n' + '='.repeat(60));
  if (failures.length) {
    console.error(`FAILED: ${failures.length} — passed ${passed}`);
    for (const f of failures) console.error('  ✗ ' + f);
    process.exit(1);
  }
  console.log(`PASSED: ${passed} neon-budget checks`);
}

main();
