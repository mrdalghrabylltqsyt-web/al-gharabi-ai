import assert from 'node:assert/strict';
import { diagnoseIncident, normalizeDiagnosis, verifiedOutcome } from '../ops/engineerDiagnosis';
import type { Incident } from '../ops/siteEngineer';
const sample = (changes: Partial<Incident> = {}): Incident => ({ key: 'x', kind: 'cycle_stale', module: 'automation', severity: 'warning', title: 'stale', evidence: ['missed 3 cycles'], ...changes });
const owner = diagnoseIncident(sample({ needsOwner: 'أعد ربط المنصة' }));
assert.equal(owner.canAutoRepair, false);
assert.equal(owner.requiresOwner, true);
const resource = diagnoseIncident(sample({ kind: 'memory_high', observeOnly: true }));
assert.equal(resource.canAutoRepair, false);
assert.equal(verifiedOutcome(resource, { checked: false, ok: true }).status, 'unverified');
assert.equal(verifiedOutcome(resource, { checked: true, ok: true }).status, 'unverified');
assert.equal(verifiedOutcome(resource, { checked: true, ok: true, evidence: '   ' }).status, 'unverified');
assert.equal(verifiedOutcome(resource, { checked: true, ok: true, evidence: 'memory normal' }).status, 'resolved');
const unknown = diagnoseIncident(sample({ kind: 'defect_fix', evidence: ['token=abc123 Bearer abc123'] }));
assert.equal(unknown.canAutoRepair, false);
assert.ok(!JSON.stringify(unknown).includes('abc123'));

// التشخيص المحفوظ يُعاد بناؤه بلا فقد الحقول وبلا منح ثقة من التخزين.
const stored = normalizeDiagnosis({ ...unknown, evidence: ['api_key=abc123'], canAutoRepair: true }, 'x');
assert.ok(stored);
assert.equal(stored.category, 'unknown');
assert.equal(stored.confidence, 'unknown');
assert.equal(stored.canAutoRepair, false);
assert.ok(!JSON.stringify(stored).includes('abc123'));
assert.equal(normalizeDiagnosis({ ...unknown, category: 'made-up' }, 'x'), null);
assert.equal(normalizeDiagnosis(null, 'x'), null);
console.log('engineer diagnosis guard: passed');
