import assert from 'node:assert/strict';
import { planRemediation, type RemediationTask } from '../ops/engineerRemediation';

const task = (id: string, extra: Partial<RemediationTask> = {}): RemediationTask => ({
  id, title: `مهمة ${id}`, service: 'app', action: 'verify', safe: true, ...extra,
});

// 1) سلسلة اعتماديات: تُرتَّب من الأصل إلى الفرع، ولا يتقدم تابع قبل سابقه.
const chain = planRemediation([
  task('save', { title: 'إعادة حفظ الحالة', service: 'database', action: 'retry_operation' }),
  task('sync', { dependsOn: ['save'], title: 'إعادة مزامنة الأرقام', action: 'retry_operation' }),
  task('publish', { dependsOn: ['sync'], title: 'التحقق من النشر', action: 'verify' }),
]);
assert.deepEqual(chain.executable.map((x) => x.id), ['save', 'sync', 'publish']);
assert.equal(chain.executable[0].autoExecute, false);
assert.ok(chain.summaryAr.includes('3 خطوة'));

// 2) الأولوية بين المهام المستقلة، والاعتمادية تتقدم على الأولوية.
const priority = planRemediation([
  task('low', { priority: 9 }),
  task('high', { priority: 1 }),
  task('blocked-by-low', { priority: 0, dependsOn: ['low'] }),
]);
assert.deepEqual(priority.executable.map((x) => x.id), ['high', 'low', 'blocked-by-low']);

// 3) دورة اعتماديات: تُعلن وتُحجب كلها، ولا يُنفَّذ أي عضو ولا تابع لها.
const cycle = planRemediation([
  task('a', { dependsOn: ['b'] }),
  task('b', { dependsOn: ['a'] }),
  task('downstream', { dependsOn: ['a'] }),
  task('independent'),
]);
assert.equal(cycle.cycles.length, 1);
assert.deepEqual(cycle.executable.map((x) => x.id), ['independent']);
assert.ok(cycle.blocked.filter((x) => x.reason === 'cycle').length >= 1);
assert.ok(cycle.blocked.some((x) => x.id === 'downstream' && x.reason === 'cycle'));

// 4) بوابة المالك: لا يُتجاوز تصعيدها إلى إجراء تابع.
const ownerGate = planRemediation([
  task('reconnect', { requiresOwner: true, action: 'owner', safe: false, title: 'إعادة ربط المنصة' }),
  task('metrics', { dependsOn: ['reconnect'], action: 'retry_operation' }),
]);
assert.deepEqual(ownerGate.executable, []);
assert.equal(ownerGate.gated[0].id, 'reconnect');
assert.ok(ownerGate.blocked.some((x) => x.id === 'metrics' && x.reason === 'owner_gated_dependency'));
assert.equal(ownerGate.policy.ownerApprovalRequired, true);

// 5) عيب كود (مهندس الكود) لا يتحول إلى تنفيذ آلي ولا يفتح تابعه.
const developer = planRemediation([
  task('code-fix', { action: 'developer', safe: false, title: 'إصلاح كود' }),
  task('recheck', { dependsOn: ['code-fix'] }),
]);
assert.equal(developer.executable.length, 0);
assert.ok(developer.blocked.some((x) => x.id === 'recheck' && x.reason === 'developer_gated_dependency'));

// 6) اعتمادية مفقودة تُحجب بدليل.
const missing = planRemediation([task('a', { dependsOn: ['ghost'] })]);
assert.deepEqual(missing.executable, []);
assert.ok(missing.blocked.some((x) => x.reason === 'missing_dependency'));

// 7) معرّف مكرر لا يُرتَّب مرتين، والسقف يُعلن.
const duplicate = planRemediation([task('a'), task('a'), task('b'), task('c')], { maxSteps: 2 });
assert.ok(duplicate.blocked.some((x) => x.reason === 'duplicate'));
assert.equal(duplicate.ordered.length, 2);
assert.ok(duplicate.blocked.some((x) => x.reason === 'cap'));

// 8) لا أسرار في المخرجات.
const secret = planRemediation([task('s', { title: 'token=abcdef', reason: 'api_key=xyz789' })]);
assert.ok(!JSON.stringify(secret).includes('abcdef'));
assert.ok(!JSON.stringify(secret).includes('xyz789'));

console.log('engineer remediation planning safeguards: passed');
