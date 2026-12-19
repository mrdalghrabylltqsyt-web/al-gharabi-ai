/**
 * اختبار سياسة fail-closed للعمليات الخارجية:
 * - التلقائي يُحجب عند فشل الحفظ.
 * - اليدوي يُحاول تثبيت الحالة أولاً (retry_persist_then_allow)، ثم يُسمح أو يُحجب.
 * - الخزن غير الجاهز يحجب الجميع.
 * - القراءة لا تمر بهذه البوابة أصلاً (اختبار liveness/readiness منفصل).
 */

import { evaluateExternalOperationGate } from '../ops/failClosedPolicy';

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

console.log(`\n=== fail-closed policy: ${passed} passed, ${failures.length} failed ===`);
if (failures.length) {
  for (const f of failures) console.error(`FAIL: ${f}`);
  process.exit(1);
}
