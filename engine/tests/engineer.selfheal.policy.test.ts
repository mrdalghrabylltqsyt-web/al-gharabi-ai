/**
 * ضوابط المهندس المشرف (المرحلة 2): القائمة البيضاء، مفتاح الإيقاف، القاطع،
 * سقف المحاولات، اقتراحات المالك، وكشف ارتفاع الأخطاء.
 * يفشل على الكود القديم: لا بوابة قائمة بيضاء قبل تنفيذ خطوات الإصلاح.
 */
import { readFileSync } from 'node:fs';
import {
  classifyEngineerAction, engineerSafetyGate, recordEngineerSafetyOutcome,
  emptyEngineerSafety, buildOwnerProposal, addOwnerProposal, summarizeEngineerSafety,
  detectErrorSpike, ENGINEER_EXECUTABLE_ACTIONS, ENGINEER_PROPOSAL_ACTIONS,
  ENGINEER_SAFETY_POLICY,
} from '../../engine/ops/engineerSelfHeal';
import { SAFE_REPAIR_ACTIONS } from '../../engine/ops/repairCycle';

let passed = 0;
const failures: string[] = [];
function check(name: string, condition: boolean, detail = ''): void {
  if (condition) passed += 1;
  else failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
}

const NOW = Date.parse('2026-04-01T10:00:00.000Z');

function main(): void {
  // 1) القائمة البيضاء = إجراءات الإصلاح الآمنة حصراً.
  check('القائمة البيضاء مطابقة لإجراءات الإصلاح الآمنة', JSON.stringify([...ENGINEER_EXECUTABLE_ACTIONS]) === JSON.stringify([...SAFE_REPAIR_ACTIONS]));
  for (const a of ['retry_operation', 'restart_internal', 'clean_stuck', 'verify', 'reconcile']) {
    check(`«${a}» يُنفَّذ`, classifyEngineerAction(a) === 'execute');
  }
  for (const a of ['owner', 'developer', 'change_env', 'change_secret', 'change_schema', 'delete_data', 'deploy', 'merge', 'upgrade_plan']) {
    check(`«${a}» اقتراح فقط`, classifyEngineerAction(a) === 'propose');
  }
  check('إجراء مجهول يُرفض', classifyEngineerAction('drop_database') === 'deny');
  check('null يُرفض', classifyEngineerAction(null) === 'deny');

  // 2) البوابة.
  {
    const s = emptyEngineerSafety();
    check('إجراء آمن مسموح', engineerSafetyGate(s, { action: 'retry_operation', nowMs: NOW }).allow === true);
    const owner = engineerSafetyGate(s, { action: 'change_schema', nowMs: NOW });
    check('تغيير مخطط: لا يُنفَّذ', owner.allow === false && owner.mode === 'propose');
    const unknown = engineerSafetyGate(s, { action: 'rm_rf', nowMs: NOW });
    check('مجهول: مرفوض', unknown.allow === false && unknown.mode === 'deny');
    s.killSwitch = true;
    check('مفتاح الإيقاف يمنع كل شيء', engineerSafetyGate(s, { action: 'retry_operation', nowMs: NOW }).allow === false);
    s.killSwitch = false;
    s.attemptsByKey['defect:x'] = ENGINEER_SAFETY_POLICY.maxAttemptsPerKey;
    check('سقف المحاولات لكل عطل', engineerSafetyGate(s, { action: 'retry_operation', incidentKey: 'defect:x', nowMs: NOW }).allow === false);
    s.attemptsByKey = {};
    s.actions = Array.from({ length: ENGINEER_SAFETY_POLICY.maxActionsPerHour }, (_, i) => NOW - i * 1000);
    check('سقف الإجراءات في الساعة', engineerSafetyGate(s, { action: 'retry_operation', nowMs: NOW }).allow === false);
    s.actions = [];
    check('إصلاح ثقيل يُؤجَّل تحت الضغط', engineerSafetyGate(s, { action: 'retry_operation', heavy: true, pressureCritical: true, nowMs: NOW }).allow === false);
    check('إصلاح خفيف يمرّ تحت الضغط', engineerSafetyGate(s, { action: 'verify', heavy: false, pressureCritical: true, nowMs: NOW }).allow === true);
  }

  // 3) القاطع: 5 فشل متتالٍ يفتحه ساعة، والنجاح يصفّره.
  {
    const s = emptyEngineerSafety();
    for (let i = 0; i < ENGINEER_SAFETY_POLICY.breakerFailureThreshold; i += 1) {
      recordEngineerSafetyOutcome(s, { ok: false, action: 'retry_operation', incidentKey: `k${i}`, nowMs: NOW + i * 1000 });
    }
    check('القاطع فُتح بعد 5 فشل', s.pausedUntilMs > NOW);
    check('البوابة تحجب أثناء فتح القاطع', engineerSafetyGate(s, { action: 'retry_operation', nowMs: NOW + 60_000 }).allow === false);
    check('تعود بعد انتهاء التهدئة', engineerSafetyGate(s, { action: 'retry_operation', nowMs: s.pausedUntilMs + 1 }).allow === true);
    const s2 = emptyEngineerSafety();
    recordEngineerSafetyOutcome(s2, { ok: false, action: 'retry_operation', nowMs: NOW });
    recordEngineerSafetyOutcome(s2, { ok: true, action: 'retry_operation', nowMs: NOW + 1 });
    check('النجاح يصفّر عدّاد الفشل', s2.consecutiveFailures === 0 && s2.pausedUntilMs === 0);
    check('الإجراءات تُسجَّل بالساعة', s2.actions.length === 2);
  }

  // 4) الاقتراحات: غير قابلة للتنفيذ، بلا تكرار.
  {
    const s = emptyEngineerSafety();
    const p = buildOwnerProposal({ action: 'change_secret', title: 'تدوير مفتاح Drive', detail: 'يلزم قرارك', evidence: ['E1'], nowMs: NOW, id: 'p1' });
    check('الاقتراح يعلن أنه بيد المالك', p.requiresOwnerApproval === true && p.executable === false);
    check('الاقتراح يُضاف مرة', addOwnerProposal(s, p) === true && addOwnerProposal(s, p) === false && s.proposals.length === 1);
    check('الاقتراح لا يظهر كإجراء تنفيذي', !(ENGINEER_EXECUTABLE_ACTIONS as readonly string[]).includes(p.action));
    check('كل اقتراحات المالك خارج القائمة البيضاء', ENGINEER_PROPOSAL_ACTIONS.every((a) => !(ENGINEER_EXECUTABLE_ACTIONS as readonly string[]).includes(a)));
    const view = summarizeEngineerSafety(s, NOW);
    check('العرض يحمل الاقتراحات والسياسة', view.proposals.length === 1 && view.policy.proposalOnly.length > 0);
  }

  // 5) ارتفاع الأخطاء.
  check('خط أساس طبيعي: لا إنذار', detectErrorSpike({ errorsLastMinute: 3, baselinePerMinute: 2 }).spike === false);
  check('ارتفاع حقيقي: إنذار', detectErrorSpike({ errorsLastMinute: 20, baselinePerMinute: 2 }).spike === true);
  check('ارتفاع كبير: حرج', detectErrorSpike({ errorsLastMinute: 40, baselinePerMinute: 2 }).severity === 'critical');
  check('تحت الحد المطلق: لا إنذار', detectErrorSpike({ errorsLastMinute: 4, baselinePerMinute: 0 }).spike === false);

  // 6) الربط في الخادم: البوابة قبل أي خطوة، ومفتاح الإيقاف، ومسار الاقتراحات.
  {
    const server = readFileSync(new URL('../../server.ts', import.meta.url), 'utf8');
    const gateAt = server.indexOf('engineerSafetyGate(engineerState.safety');
    const stepsAt = server.indexOf('for (const st of plan.steps)');
    check('البوابة موجودة قبل تنفيذ الخطوات', gateAt > 0 && stepsAt > gateAt, `gate=${gateAt} steps=${stepsAt}`);
    check('لا تنفيذ خارج القائمة البيضاء', server.includes('if (!safety.allow)') && server.includes('recordEngineerSafetyOutcome(engineerState.safety'));
    check('مفتاح الإيقاف يضبط killSwitch', /engineerState\.safety\.killSwitch = !enabled/.test(server));
    check('مسار قرار الاقتراحات موجود', server.includes('"/api/engineer/proposals/:id/decision"'));
    check('العرض يعرض safety', /safety: \(\(\) => \{ try \{ return summarizeEngineerSafety/.test(server));
    check('كشف ارتفاع الأخطاء موصول', /detectErrorSpike\(\{ errorsLastMinute/.test(server));
  }

  console.log(`\n${passed} checks passed, ${failures.length} failed`);
  if (failures.length) { for (const f of failures) console.error('FAILED:', f); process.exit(1); }
  console.log('PASSED: engineer self-heal policy');
}

main();
