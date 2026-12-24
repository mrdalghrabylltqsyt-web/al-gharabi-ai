/**
 * محاكاة أعطال معقدة (2026-12-24): لا تلمس الإنتاج ولا الشبكة. تُغذّي المحركات
 * الحقيقية بأحداث متسلسلة (تخزين ← مزامنة ← نشر، نشر ← ذاكرة، مزوّد ← إعادة محاولة)
 * وتثبت ثلاثة شروط: الارتباط لا يصير حكماً، والترتيب لا يتجاوز بوابة، والحكم لا يُعلن
 * جاهزية بلا دليل.
 */
import assert from 'node:assert/strict';
import { correlateIncident, type DeployEvent, type ServiceNode, type TelemetrySignal } from '../ops/engineerCorrelation';
import { planRemediation, type RemediationTask } from '../ops/engineerRemediation';
import { evaluateDeployReadiness, evaluateOwnerEscalations } from '../ops/engineerReadiness';

const T0 = Date.parse('2026-12-24T12:00:00Z');
const iso = (offsetMs: number) => new Date(T0 + offsetMs).toISOString();

// --- السيناريو 1: قاعدة البيانات تسقط، فيفشل الحفظ ثم مزامنة الأرقام ثم النشر ---
const dbDown: ServiceNode[] = [{ service: 'database', label: 'قاعدة البيانات', dependsOn: [], status: 'down', evidence: 'multiple connection timeouts' }];
const storageCorrelation = correlateIncident(
  { key: 'fp-storage', title: 'فشل الحفظ ومزامنة الأرقام', category: 'storage', firstAt: iso(0), service: 'database' },
  [], [], dbDown, [], T0,
);
assert.equal(storageCorrelation.hypotheses[0].kind, 'dependency_failure');
assert.equal(storageCorrelation.hypotheses[0].confidence, 'suspected');
assert.ok(storageCorrelation.hypotheses[0].recommendedAction.includes('قاعدة البيانات') || storageCorrelation.hypotheses[0].recommendedAction.includes('أولاً'));

const storageTasks: RemediationTask[] = [
  { id: 'persist', title: 'إعادة حفظ الحالة', service: 'database', action: 'retry_operation', safe: true, priority: 1 },
  { id: 'metrics', title: 'إعادة مزامنة الأرقام', service: 'metrics', action: 'retry_operation', safe: true, dependsOn: ['persist'], priority: 2 },
  { id: 'publish', title: 'إعادة التحقق من النشر', service: 'publishing', action: 'verify', safe: true, dependsOn: ['metrics'], priority: 3 },
];
const storagePlan = planRemediation(storageTasks);
assert.deepEqual(storagePlan.executable.map((x) => x.id), ['persist', 'metrics', 'publish']);
assert.ok(storagePlan.executable.every((x) => x.autoExecute === false));

// --- السيناريو 2: نشر جديد + ذاكرة مرتفعة + عطل شاشة حديث ---
const deploy: DeployEvent[] = [{ version: 'abc1234', at: iso(-15 * 60000), status: 'success', summary: 'release' }];
const telemetry: TelemetrySignal[] = [
  { name: 'rss_mb', at: iso(-5 * 60000), value: 478, unit: 'MB', threshold: 430, status: 'critical', service: 'runtime' },
  { name: 'loop_lag_ms', at: iso(-4 * 60000), value: 620, unit: 'ms', threshold: 400, status: 'critical', service: 'runtime' },
];
const runtime = correlateIncident(
  { key: 'fp-runtime', title: 'انهيار شاشة بعد النشر', category: 'resource', firstAt: iso(-10 * 60000), version: 'abc1234', service: 'runtime' },
  deploy, telemetry, [{ service: 'runtime', label: 'الخادم', dependsOn: ['database'], status: 'degraded', evidence: 'rss 478MB' }, { service: 'database', dependsOn: [], status: 'ok' }], [], T0,
);
assert.ok(runtime.hypotheses.some((h) => h.kind === 'deploy_regression'));
assert.ok(runtime.hypotheses.some((h) => h.kind === 'telemetry_pressure' && h.relatedSignals.includes('rss_mb')));
assert.ok(runtime.hypotheses.every((h) => String(h.confidence) !== 'confirmed' && h.safeToAutoApply === false));
assert.ok(runtime.hypotheses.find((h) => h.kind === 'dependency_failure'));

const round = {
  at: iso(-2 * 60000), trigger: 'deploy' as const, version: 'abc1234',
  results: [
    { path: '/api/health', label: 'صحة الخادم', screen: 'مراقبة', status: 200, ms: 80, at: iso(-2 * 60000), ok: true, slow: false, detail: '200' },
    { path: '/api/engineer', label: 'المهندس', screen: 'غرفة', status: 503, ms: 120, at: iso(-2 * 60000), ok: false, slow: false, detail: '503' },
  ],
  ok: 1, failed: 1, slow: 0,
};
const readiness = evaluateDeployReadiness({
  version: 'abc1234', deployAt: iso(-15 * 60000), round, previousRound: null,
  openDefects: [{ fp: 'fp-runtime', title: 'انهيار شاشة بعد النشر', kind: 'client', severity: 'critical', owner: 'developer', firstVersion: 'abc1234', firstAt: iso(-10 * 60000), status: 'open' }],
  persistence: { ready: true, failStreak: 0, lastSuccessAt: iso(-60000) },
  escalations: [{ key: 'drive', code: 'drive_reauth_required', title: 'إعادة ربط Drive', at: iso(-86400000), severity: 'critical' }],
  clearedEvidence: {}, nowMs: T0,
});
assert.equal(readiness.verdict, 'blocked');
assert.equal(readiness.canCloseDeployIncident, false);
assert.equal(readiness.rollbackRecommended, true);
assert.ok(readiness.blockers.length >= 2);
assert.equal(readiness.owner.open.length, 1);

// --- السيناريو 3: عطل جديد تماماً + بوابة مالك + دورة اعتماديات ---
const novel = correlateIncident({ key: 'fp-new', title: 'عطل جديد', category: 'unknown', firstAt: iso(0) }, [], [], [], [], T0);
assert.equal(novel.novelty, 'novel');
assert.equal(novel.hypotheses[0].confidence, 'unknown');

const complex = planRemediation([
  { id: 'owner', title: 'إعادة ربط الحساب', service: 'providers', action: 'owner', safe: false, requiresOwner: true },
  { id: 'retry', title: 'إعادة قراءة المنصة', service: 'providers', action: 'retry_operation', safe: true, dependsOn: ['owner'] },
  { id: 'a', title: 'A', service: 'app', action: 'verify', safe: true, dependsOn: ['b'] },
  { id: 'b', title: 'B', service: 'app', action: 'verify', safe: true, dependsOn: ['a'] },
  { id: 'safe', title: 'فحص مستقل', service: 'app', action: 'verify', safe: true },
]);
assert.deepEqual(complex.executable.map((x) => x.id), ['safe']);
assert.equal(complex.cycles.length, 1);
assert.ok(complex.blocked.some((x) => x.id === 'retry' && x.reason === 'owner_gated_dependency'));

// --- السيناريو 4: إعادة المحاولة لا تكفي وحدها لإغلاق تصعيد المالك ---
const escalations = [{ key: 'provider', code: 'platform_token_expired', title: 'رمز منصة منتهٍ', at: iso(-2 * 86400000), severity: 'critical' as const }];
assert.equal(evaluateOwnerEscalations(escalations, { nowMs: T0 }).open.length, 1);
assert.equal(evaluateOwnerEscalations(escalations, { nowMs: T0, clearedEvidence: { provider: 'أعاد المالك الربط ونجح التحقق الحي' } }).resolved.length, 1);
assert.equal(evaluateOwnerEscalations(escalations, { nowMs: T0, clearedEvidence: { provider: 'محاولة' } }).resolved.length, 1, 'أي دليل زوال غير فارغ يُقبل؛ الدليل نفسه يُعرض للمالك');
assert.equal(evaluateOwnerEscalations(escalations, { nowMs: T0, clearedEvidence: { } }).open.length, 1);

console.log('engineer complex failure injection: passed');
