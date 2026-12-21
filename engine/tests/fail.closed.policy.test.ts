/**
 * اختبار سياسة fail-closed للعمليات الخارجية:
 * - التلقائي يُحجب عند فشل الحفظ.
 * - اليدوي يُحاول تثبيت الحالة أولاً (retry_persist_then_allow)، ثم يُسمح أو يُحجب.
 * - الخزن غير الجاهز يحجب الجميع.
 * - القراءة لا تمر بهذه البوابة أصلاً (اختبار liveness/readiness منفصل).
 */

import { evaluateExternalOperationGate } from '../ops/failClosedPolicy';
import { withTimeout } from '../ops/siteEngineer';

let passed = 0;
const failures: string[] = [];
function check(name: string, condition: boolean, detail = ''): void {
  if (condition) passed += 1;
  else failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
}

console.log('\n▸ 1) الخزن غير الجاهز يحجب الجميع');
check('تلقائي + خزن غير جاهز => block/storage_unavailable',
  JSON.stringify(evaluateExternalOperationGate({ storageReady: false, storageHealthy: false, failStreak: 0, mode: 'automatic' })) ===
  JSON.stringify({ decision: 'block', reason: 'storage_unavailable' }));
check('يدوي + خزن غير جاهز => block/storage_unavailable',
  JSON.stringify(evaluateExternalOperationGate({ storageReady: true, storageHealthy: false, failStreak: 0, mode: 'owner_manual' })) ===
  JSON.stringify({ decision: 'block', reason: 'storage_unavailable' }));

console.log('\n▸ 2) فشل الحفظ يحجب التلقائي فوراً');
check('تلقائي + failStreak>0 => block/automatic_persist_failing',
  JSON.stringify(evaluateExternalOperationGate({ storageReady: true, storageHealthy: true, failStreak: 3, mode: 'automatic' })) ===
  JSON.stringify({ decision: 'block', reason: 'automatic_persist_failing' }));

console.log('\n▸ 3) الإجراء اليدوي يُحاول تثبيت الحالة أولاً');
check('يدوي + failStreak>0 => retry_persist_then_allow',
  JSON.stringify(evaluateExternalOperationGate({ storageReady: true, storageHealthy: true, failStreak: 1, mode: 'owner_manual' })) ===
  JSON.stringify({ decision: 'retry_persist_then_allow', reason: 'manual_persist_recovery' }));

console.log('\n▸ 4) الحفظ السليم يسمح للجميع');
check('تلقائي + حفظ سليم => allow',
  evaluateExternalOperationGate({ storageReady: true, storageHealthy: true, failStreak: 0, mode: 'automatic' }).decision === 'allow');
check('يدوي + حفظ سليم => allow',
  evaluateExternalOperationGate({ storageReady: true, storageHealthy: true, failStreak: 0, mode: 'owner_manual' }).decision === 'allow');

console.log('\n▸ 5) مهلة تثبيت الحالة اليدوية');
const t0 = Date.now();
let timedOut = false;
const keepAlive = setTimeout(() => {}, 300);
try {
  await withTimeout(new Promise<never>(() => {}), 40, 'manual_persist');
} catch {
  timedOut = true;
} finally {
  clearTimeout(keepAlive);
}
check('withTimeout يرمي بعد المهلة', timedOut && Date.now() - t0 >= 30, `${Date.now() - t0}ms`);
const resolved = await withTimeout(Promise.resolve(7), 1000, 'manual_persist');
check('withTimeout لا يقطع النجاح السريع', resolved === 7);

console.log(`\n=== fail-closed policy: ${passed} passed, ${failures.length} failed ===`);
if (failures.length) {
  for (const f of failures) console.error(`FAIL: ${f}`);
  process.exit(1);
}
