import assert from 'node:assert/strict';
import { emptyLedger, type DefectGroup } from '../ops/defectLedger';
import { buildKnowledgeView, recurrenceReport, repairEffectiveness } from '../ops/engineerKnowledge';

const group = (changes: Partial<DefectGroup>): DefectGroup => ({
  fp: 'g', kind: 'provider', severity: 'warning', owner: 'engineer', title: 't', diagnosis: '', fix: 'f',
  where: [], frame: null, count: 1, firstAt: '2026-01-01', lastAt: '2026-01-01', samples: [], status: 'open',
  resolvedAt: null, resolvedBy: null, rule: 'r', lastMethod: null, lastPath: null, repair: null, regressions: 0,
  firstVersion: null, lastVersion: null, ...changes,
});

const ledger = emptyLedger();
ledger.groups.once = group({ fp: 'once', count: 1 });
ledger.groups.repeat = group({ fp: 'repeat', count: 7, lastAt: '2026-01-05' });
ledger.groups.regressed = group({ fp: 'regressed', count: 3, regressions: 2, lastAt: '2026-01-04' });

const recurrence = recurrenceReport(ledger);
assert.equal(recurrence.length, 2, 'single occurrence without regression is not recurrence');
assert.equal(recurrence[0].fingerprint, 'regressed');
assert.equal(recurrence[1].fingerprint, 'repeat');
assert.equal(recurrenceReport(ledger, 0).length, 0);

const verifiedRepair = { at: '2026-01-02', outcome: 'fixed' as const, summary: '', steps: [], attempts: 1, closure: 'repair' as const, rootCause: 'cause', action: 'action', verification: 'probe ok', verifiedAt: '2026-01-02' };
ledger.groups.verified = group({ fp: 'verified', status: 'resolved', resolvedAt: '2026-01-02', repair: verifiedRepair });
ledger.groups.unverified = group({ fp: 'unverified', status: 'resolved', resolvedAt: '2026-01-02', repair: { ...verifiedRepair, verification: '' } });
ledger.groups.ownerClosed = group({ fp: 'ownerClosed', status: 'resolved', resolvedAt: '2026-01-02', repair: { ...verifiedRepair, closure: undefined } });

const eff = repairEffectiveness(ledger);
assert.equal(eff.resolved, 3);
assert.equal(eff.verified, 1, 'only repair/verified_gone with evidence counts');
assert.equal(eff.unverified, 2);
assert.equal(eff.regressed, 2);
assert.equal(eff.verifiedRate, 0.333);

const view = buildKnowledgeView(ledger);
assert.equal(view.lessons.length, 1);
assert.equal(view.summary.total, 1);
assert.equal(view.summary.categories.provider, 1);
assert.equal(view.summary.newestObservedAt, '2026-01-02');
assert.equal(view.recurrence.length, 2, 'only repeated or regressed groups appear');
assert.equal(JSON.stringify(view).includes('undefined'), false);
console.log('engineer knowledge recurrence and effectiveness: passed');
