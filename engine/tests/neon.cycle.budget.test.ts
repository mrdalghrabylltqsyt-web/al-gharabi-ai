/**
 * اختبار دورة الفوترة Neon بساعة وهمية: 30 و31 يوماً، حركة عادية وكثيفة.
 *
 * يثبت بالأرقام:
 *  - الحركة العادية/الكثيفة المعقولة تبقى ≤ 7$ مع الحارس.
 *  - العمل الدوري وحده لو تُرك بلا حارس يتجاوز 7$؛ والحارس (95%) يوقفه فيبقى ≤ 7$.
 *  - الوارد المتصل 24/7 يتجاوز 7$ حتماً حتى بعد إيقاف الدوري — ويُعلن متى.
 */

import { simulateNeonCycle } from '../ops/neonCycleSim';
import { evaluateNeonBudget, NEON_BUDGET_DEFAULTS } from '../ops/neonBudget';

let passed = 0;
const failures: string[] = [];
function check(name: string, ok: boolean, info = ''): void { if (ok) passed += 1; else failures.push(name + (info ? ` — ${info}` : '')); }
function group(t: string): void { console.log(`\n▸ ${t}`); }

const BUDGET = NEON_BUDGET_DEFAULTS.limitCuHours; // 66
const CYCLE_FIRST = Date.parse('2026-12-21T00:00:00Z'); // 21 Dec → 1 Jan (11 يوماً)
const CYCLE_31 = Date.parse('2027-01-01T00:00:00Z'); // 1 Jan → 1 Feb (31 يوماً)
const CYCLE_30 = Date.parse('2027-04-01T00:00:00Z'); // 1 Apr → 1 May (30 يوماً)
const usd = (n: number) => `${n.toFixed(2)}$`;

function report(label: string, r: ReturnType<typeof simulateNeonCycle>): void {
  console.log(
    `   ${label}: budget=${r.budgetCuHours}CU/${usd(r.budgetUsd)} CU-h=${r.cuHours} spent=${usd(r.spentUsd)} awake=${r.awakeHours}h ` +
    `periodic=${r.periodicRuns}/skip=${r.periodicSkipped} heavy=${r.heavyRuns}/skip=${r.heavySkipped} ` +
    `inbound=${r.inboundTouches}/after95=${r.inboundAfterStop} stop95=${r.stopAtMs ? new Date(r.stopAtMs).toISOString() : '—'} exceeded=${r.exceeded}`,
  );
}

function main(): void {
  group('0) الدورة الأولى 21 ديسمبر → 1 يناير (11 يوماً) — ميزانية متناسبة 23 CU-ساعة');
  const firstNormal = simulateNeonCycle({ startMs: CYCLE_FIRST, days: 11, customerPerDay: 24 });
  report('first 11d normal24', firstNormal);
  check('★ الدورة الأولى: الميزانية 23 CU-ساعة ≈ 2.44$ (11/31)', firstNormal.budgetCuHours === 23 && firstNormal.budgetUsd === 2.44 && Math.abs(firstNormal.budgetFactor - 11 / 31) < 1e-4, `${firstNormal.budgetCuHours}/${firstNormal.budgetUsd}/${firstNormal.budgetFactor}`);
  check('★ 24/يوم في 11 يوماً: ≤ 2.44$ ولا إيقاف', firstNormal.spentUsd <= 2.44 && !firstNormal.exceeded && firstNormal.stopAtMs === null, usd(firstNormal.spentUsd));
  check('الدورة الأولى: الدوري يعمل فعلاً', firstNormal.periodicRuns > 500 && firstNormal.heavyRuns > 20, `${firstNormal.periodicRuns}/${firstNormal.heavyRuns}`);
  const firstHeavy = simulateNeonCycle({ startMs: CYCLE_FIRST, days: 11, customerPerDay: 60 });
  report('first 11d heavy60', firstHeavy);
  check('★ 60/يوم في 11 يوماً: تجاوز طفيف معلن (2.52$)', firstHeavy.exceeded === true && firstHeavy.spentUsd > 2.44 && firstHeavy.spentUsd < 2.6, usd(firstHeavy.spentUsd));
  check('★ بعد إيقاف الدوري عند 95%: الاستقبال مستمر (وارد > 0)', firstHeavy.stopAtMs != null && firstHeavy.inboundAfterStop > 0, `${firstHeavy.stopAtMs}/${firstHeavy.inboundAfterStop}`);

  group('1) دورة 31 يوماً — حركة عادية (24 رسالة/يوم)');
  const normal31 = simulateNeonCycle({ startMs: CYCLE_31, days: 31, customerPerDay: 24 });
  report('31d normal', normal31);
  check('★ 31 يوماً عادي: ≤ 7$', normal31.spentUsd <= 7 && !normal31.exceeded, usd(normal31.spentUsd));
  check('★ 31 يوماً عادي: لم يُوقف الدوري (تحت 95%)', normal31.stopAtMs === null, String(normal31.stopAtMs));
  check('31 يوماً عادي: الدوري يعمل فعلاً', normal31.periodicRuns > 1000 && normal31.heavyRuns > 50, `${normal31.periodicRuns}/${normal31.heavyRuns}`);

  group('2) دورة 30 يوماً — حركة عادية (24 رسالة/يوم)');
  const normal30 = simulateNeonCycle({ startMs: CYCLE_30, days: 30, customerPerDay: 24 });
  report('30d normal', normal30);
  check('★ 30 يوماً عادي: ≤ 7$', normal30.spentUsd <= 7 && !normal30.exceeded, usd(normal30.spentUsd));
  check('30 يوماً عادي: لم يُوقف الدوري', normal30.stopAtMs === null);

  group('3) حركة كثيفة (60 رسالة/يوم): تتجاوز 7$ بقليل في 30 و31 يوماً');
  const heavy31 = simulateNeonCycle({ startMs: CYCLE_31, days: 31, customerPerDay: 60 });
  report('31d heavy60', heavy31);
  check('★ 31 يوماً كثيف 60/يوم: تجاوز طفيف معلن (7.14$)', heavy31.exceeded === true && heavy31.spentUsd > 7 && heavy31.spentUsd < 7.25, usd(heavy31.spentUsd));
  check('★ 31 يوماً كثيف: الحارس أوقف الدوري عند 95%', heavy31.stopAtMs != null, String(heavy31.stopAtMs));
  check('★ 31 يوماً كثيف: التجاوز بعد الإيقاف سببه الوارد', heavy31.inboundCausedExceed === true, String(heavy31.inboundCausedExceed));
  check('★ 31 يوماً كثيف: استقبال الزبائن استمر بعد 95% (وارد > 0)', heavy31.inboundAfterStop > 0, String(heavy31.inboundAfterStop));
  const heavy30 = simulateNeonCycle({ startMs: CYCLE_30, days: 30, customerPerDay: 60 });
  report('30d heavy60', heavy30);
  check('★ 30 يوماً كثيف 60/يوم: تجاوز 0.01$ معلن (7.01$)', heavy30.exceeded === true && heavy30.spentUsd > 7 && heavy30.spentUsd < 7.1, usd(heavy30.spentUsd));
  check('★ 30 يوماً كثيف: التجاوز بعد الإيقاف سببه الوارد', heavy30.inboundCausedExceed === true, String(heavy30.inboundCausedExceed));
  check('★ 30 يوماً كثيف: استقبال الزبائن استمر بعد 95% (وارد > 0)', heavy30.inboundAfterStop > 0, String(heavy30.inboundAfterStop));

  group('3ب) حدّ القدرة: 72 رسالة/يوم على 31 يوماً يتجاوز أكثر');
  const edge31 = simulateNeonCycle({ startMs: CYCLE_31, days: 31, customerPerDay: 72 });
  report('31d edge72', edge31);
  check('★ 72/يوم على 31 يوماً يتجاوز 7$', edge31.exceeded === true && edge31.spentUsd > 7 && edge31.spentUsd < 7.7, usd(edge31.spentUsd));
  check('★ الحارس أوقف الدوري لكن الوارد وحده بلغ السقف', edge31.stopAtMs != null && edge31.inboundCausedExceed === true, String(edge31.stopAtMs));

  group('4) الحارس 95% يمنع تجاوز الدوري وحده');
  const ungated = simulateNeonCycle({ startMs: CYCLE_31, days: 31, customerPerDay: 0, periodicEveryMs: 60_000, gating: false });
  report('31d periodic-1m ungated', ungated);
  check('★ بلا حارس: الدوري كل دقيقة يتجاوز 7$', ungated.exceeded === true && ungated.spentUsd > 7, usd(ungated.spentUsd));
  const gated = simulateNeonCycle({ startMs: CYCLE_31, days: 31, customerPerDay: 0, periodicEveryMs: 60_000, gating: true });
  report('31d periodic-1m gated', gated);
  check('★ مع الحارس: ≤ 7$ رغم الدوري كل دقيقة', gated.spentUsd <= 7 && gated.exceeded === false, usd(gated.spentUsd));
  check('★ الحارس أوقف الدوري عند 95%', gated.stopAtMs != null && gated.maxUsedPercent >= 95, `${gated.stopAtMs}/${gated.maxUsedPercent}`);
  check('الحارس وفّر عملاً دورياً فعلاً', gated.periodicSkipped > 1000, `${gated.periodicRuns}/${gated.periodicSkipped}`);

  group('5) الوارد المتصل 24/7 — يتعذّر البقاء ضمن 7$ ويُعلن متى');
  const flood31 = simulateNeonCycle({ startMs: CYCLE_31, days: 31, customerPerDay: 480 });
  report('31d flood480', flood31);
  check('★ 31 يوماً وارد متصل: تجاوز السقف', flood31.exceeded === true && flood31.spentUsd > 7, usd(flood31.spentUsd));
  check('★ التجاوز بعد إيقاف الدوري ⇒ سببه الوارد', flood31.inboundCausedExceed === true, String(flood31.inboundCausedExceed));
  check('★ وارد متصل: الاستقبال لم يتوقف بعد 95% (آلاف الرسائل)', flood31.inboundAfterStop > 1000, String(flood31.inboundAfterStop));
  check('★ يُعلن وقت التجاوز بدقة', flood31.exceededAtMs != null && /تعذّر البقاء/.test(flood31.note), flood31.note);
  console.log(`   → تعذّر فعلاً: الوارد وحده يبقي حوسبة Neon صاحية 24/7. وقت التجاوز: ${new Date(flood31.exceededAtMs!).toISOString()}`);
  const flood30 = simulateNeonCycle({ startMs: CYCLE_30, days: 30, customerPerDay: 480 });
  report('30d flood480', flood30);
  check('★ 30 يوماً وارد متصل: تجاوز السقف أيضاً', flood30.exceeded === true && flood30.spentUsd > 7, usd(flood30.spentUsd));

  group('6) حسبة السقف نفسها: 66 CU-ساعة × 0.106 = 6.996$');
  const atLimit = evaluateNeonBudget({ computeCuHours: BUDGET, limitCuHours: BUDGET, nowMs: Date.parse('2027-01-20T00:00:00Z') });
  check('★ 100% = 6.99$ ≤ 7$', atLimit.spentUsd != null && atLimit.spentUsd <= 7, String(atLimit.spentUsd));
  check('★ 100% ⇒ stop95', atLimit.stopNonEssential === true);

  console.log('\n' + '='.repeat(64));
  if (failures.length) { console.error(`FAILED: ${failures.length} — passed ${passed}`); for (const f of failures) console.error('  ✗ ' + f); process.exit(1); }
  console.log(`PASSED: ${passed} neon-cycle-budget checks`);
}

main();
