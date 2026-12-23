/**
 * fail-closed: مفتاح التنفيذ التلقائي للمهام المعتمدة لا يعبر إعادة التشغيل.
 * يفشل على الكود القديم: كان `autoExecuteApproved` يُسترجَع كما هو من اللقطة.
 */
import { readFileSync } from 'node:fs';
import { defaultJobAutomationState, disarmJobAutomationOnBoot, normalizeJobAutomationState, setJobAutoExecute } from '../social/jobAutomation';

let passed = 0;
const failures: string[] = [];
function check(name: string, condition: boolean, detail = ''): void {
  if (condition) passed += 1;
  else failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
}

// 1) الافتراضي معطَّل.
check('الافتراضي معطَّل', defaultJobAutomationState().autoExecuteApproved === false);

// 2) لقطة محفوظة مفعّلة: التطبيع يحفظ القيمة (لا يغيّرها)، والإقلاع يوقفها.
{
  const saved = normalizeJobAutomationState({ autoExecuteApproved: true, autoExecutedCount: 4 });
  check('التطبيع لا يوقف المفتاح', saved.autoExecuteApproved === true);
  const boot = disarmJobAutomationOnBoot(saved, '2026-12-22T09:00:00.000Z');
  check('الإقلاع يوقف المفتاح', boot.state.autoExecuteApproved === false);
  check('الإقلاع يعلن تغييراً', boot.changed === true);
  check('يُسجَّل وقت الإيقاف', boot.state.disarmedAt === '2026-12-22T09:00:00.000Z');
  check('سبب الإيقاف boot', boot.state.disarmReason === 'boot');
  check('العدّادات لا تُصفَّر', boot.state.autoExecutedCount === 4);
}

// 3) مفتاح معطَّل أصلاً: لا تغيير، ويُسجَّل وقت الفحص.
{
  const boot = disarmJobAutomationOnBoot(defaultJobAutomationState(), '2026-12-22T09:00:00.000Z');
  check('المعطَّل يبقى معطَّلاً', boot.state.autoExecuteApproved === false);
  check('لا تغيير وهمي', boot.changed === false);
}

// 4) المالك يفعّله صراحةً في الجلسة (بعد الإقلاع) — يُقبل.
check('تفعيل المالك يعمل', setJobAutoExecute(defaultJobAutomationState(), true).autoExecuteApproved === true);

// 5) الخادم يربط الإيقاف بالإقلاع ويحفظه بعد الجهوزية (يفشل على الكود القديم).
{
  const src = readFileSync(new URL('../../server.ts', import.meta.url), 'utf8');
  const apply = src.slice(src.indexOf('function applyControlSnapshot'), src.indexOf('function loadControlStateSync'));
  check('applyControlSnapshot يوقف المفتاح عند الإقلاع', /disarmJobAutomationOnBoot\(/.test(apply));
  check('applyControlSnapshot يعلّم حاجة الحفظ', /jobAutomationDisarmedNeedsPersist = true/.test(apply));
  const finishStart = src.indexOf('async function finishBootAfterStateLoad');
  const finish = src.slice(finishStart, finishStart + 4000);
  check('finishBootAfterStateLoad يحفظ الإيقاف مرة واحدة', /jobAutomationDisarmedNeedsPersist/.test(finish) && /saveControlState\(\)/.test(finish));
}

console.log(`\n${passed} checks passed, ${failures.length} failed`);
if (failures.length) { for (const f of failures) console.error('FAILED:', f); process.exit(1); }
console.log('PASSED: autoExecute disarmed on boot');
