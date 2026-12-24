import assert from 'node:assert/strict';
import { correlateIncident, correlationSummaryAr, categoryOfDefect, type DeployEvent, type ServiceNode, type TelemetrySignal } from '../ops/engineerCorrelation';

const T0 = Date.parse('2026-12-24T10:00:00Z');
const iso = (offsetMs: number) => new Date(T0 + offsetMs).toISOString();
const deploys: DeployEvent[] = [{ version: 'abc1234', at: iso(-10 * 60000), status: 'success', summary: 'Engineer v3 increment' }];

// 1) نشر سابق للعطل: فرضية ارتباط محتملة فقط، لا سبب مؤكد ولا تنفيذ تلقائي.
const beforeDeploy = correlateIncident(
  { key: 'fp-1', title: 'فشل حفظ', category: 'storage', firstAt: iso(5 * 60000), version: 'abc1234' },
  deploys, [], [], [], T0 + 10 * 60000,
);
assert.equal(beforeDeploy.deployRelation, 'after_deploy');
assert.equal(beforeDeploy.novelty, 'correlated');
assert.equal(beforeDeploy.hypotheses[0].kind, 'deploy_regression');
assert.equal(beforeDeploy.hypotheses[0].confidence, 'suspected');
assert.equal(beforeDeploy.hypotheses[0].safeToAutoApply, false);
assert.ok(beforeDeploy.hypotheses[0].cause.includes('ليس إثباتاً'));

// 2) إشارة قياس حرجة متزامنة مع خدمة العطل.
const signals: TelemetrySignal[] = [
  { name: 'rss_mb', at: iso(2 * 60000), value: 480, unit: 'MB', threshold: 430, status: 'critical', service: 'runtime' },
  { name: 'unrelated', at: iso(2 * 60000), value: 999, threshold: 1, status: 'critical', service: 'other' },
];
const resource = correlateIncident(
  { key: 'fp-2', title: 'بطء الخادم', category: 'resource', firstAt: iso(0), service: 'runtime' },
  [], signals, [], [], T0 + 10 * 60000,
);
assert.ok(resource.hypotheses.some((h) => h.kind === 'telemetry_pressure' && h.relatedSignals.includes('rss_mb')));
assert.ok(!JSON.stringify(resource).includes('unrelated'), 'الإشارة غير المرتبطة بالخدمة لا تُقحم كسبب');
assert.ok(resource.hypotheses.every((h) => String(h.confidence) !== 'confirmed'));

// 3) خدمة تابعة معطّلة: تُقدَّم على إشارات القياس الأخرى وتوضّح الاعتمادية.
const services: ServiceNode[] = [
  { service: 'database', label: 'قاعدة البيانات', dependsOn: [], status: 'down', evidence: 'connect timeout' },
  { service: 'providers', dependsOn: [], status: 'degraded', evidence: 'refresh token rejected' },
];
const storage = correlateIncident(
  { key: 'fp-3', title: 'فشل النشر والحفظ', category: 'storage', firstAt: iso(0), service: 'database' },
  [], signals, services, [], T0 + 10 * 60000,
);
assert.equal(storage.hypotheses[0].kind, 'dependency_failure');
assert.equal(storage.hypotheses[0].relatedServices[0], 'database');
assert.ok(storage.hypotheses[0].recommendedAction.includes('أولاً'));

// 4) عطل جديد بلا أي دليل: يُعلن مجهولاً صراحةً ولا يُخترع سبب.
const novel = correlateIncident(
  { key: 'fp-novel', title: 'عطل لم يُرَ قبل', category: 'unknown', firstAt: iso(0) },
  [], [], [], [], T0 + 10 * 60000,
);
assert.equal(novel.novelty, 'novel');
assert.equal(novel.hypotheses.length, 1);
assert.equal(novel.hypotheses[0].kind, 'unknown');
assert.equal(novel.hypotheses[0].confidence, 'unknown');
assert.ok(novel.hypotheses[0].cause.includes('لن أخترع'));
assert.ok(correlationSummaryAr([novel]).includes('بلا دليل كافٍ'));

// 5) سابقة متحققة: دليل ترجيح فقط، وليست إذناً بالتنفيذ.
const known = correlateIncident(
  { key: 'fp-known', title: 'فشل حفظ', category: 'storage', firstAt: iso(0) },
  [], [], [], [{ fingerprint: 'fp-known', rootCause: 'pool exhausted', verificationEvidence: 'read/write passed', verified: true }], T0 + 10 * 60000,
);
const knownH = known.hypotheses.find((h) => h.kind === 'known_verified_pattern');
assert.ok(knownH);
assert.equal(knownH?.confidence, 'suspected');
assert.ok(knownH?.cause.includes('ليست إذناً'));

// 6) النشر بعد العطل لا يُربط به.
const after = correlateIncident(
  { key: 'fp-4', title: 'عطل قديم', category: 'unknown', firstAt: iso(-3600000) },
  [{ version: 'def5678', at: iso(0), status: 'success' }], [], [], [], T0 + 10 * 60000,
);
assert.equal(after.deployRelation, 'before_deploy');

// 7) فئة العطل من القاعدة، وتنقية الأسرار.
assert.equal(categoryOfDefect({ kind: 'config', rule: 'refresh:youtube' }), 'authorization');
assert.equal(categoryOfDefect({ kind: 'provider', rule: 'http:/api/health:503' }), 'storage');
const secret = correlateIncident(
  { key: 'fp-secret', title: 'token=supersecret', category: 'unknown', firstAt: iso(0), evidence: ['api_key=abc123'] },
  [], [], [], [], T0 + 10 * 60000,
);
assert.ok(!JSON.stringify(secret).includes('supersecret'));
assert.ok(!JSON.stringify(secret).includes('abc123'));

console.log('engineer correlation safeguards: passed');
