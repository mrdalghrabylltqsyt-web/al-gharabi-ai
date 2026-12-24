import assert from 'node:assert/strict';
import { emptyLedger, type DefectGroup } from '../ops/defectLedger';
import { emptyEngineerState } from '../ops/siteEngineer';
import { diagnoseIncident } from '../ops/engineerDiagnosis';
import { engineerDiagnosisReports } from '../ops/engineerReport';
import { knowledgeFromDefectLedger } from '../ops/engineerKnowledge';

const ledger = emptyLedger();
const verified: DefectGroup = {
  fp: 'provider-1', kind: 'provider', severity: 'warning', owner: 'engineer', title: 'YouTube read failed',
  diagnosis: '', fix: 'retry read', where: [], frame: null, count: 2, firstAt: '2026-01-01', lastAt: '2026-01-02',
  samples: ['quota exceeded'], status: 'resolved', resolvedAt: '2026-01-02', resolvedBy: 'engineer', rule: 'r',
  lastMethod: 'GET', lastPath: '/api/agent/youtube/watcher', regressions: 0, firstVersion: null, lastVersion: null,
  repair: { at: '2026-01-02', outcome: 'fixed', summary: 'read recovered', steps: [], attempts: 1, closure: 'repair', rootCause: 'quota window exhausted', action: 'wait for quota window then read', verification: 'read probe returned 200', verifiedAt: '2026-01-02' },
};
ledger.groups[verified.fp] = verified;
const lessons = knowledgeFromDefectLedger(ledger);
assert.equal(lessons.length, 1);

const state = emptyEngineerState();
const diagnosis = diagnoseIncident({ key: 'youtube_errors', kind: 'youtube_errors', module: 'external', severity: 'warning', title: 'YouTube read', evidence: ['quota exceeded'] });
state.incidents.youtube_errors = { attempts: 1, lastAttemptAt: null, escalatedAt: null, firstSeenAt: Date.now(), title: 'YouTube read', diagnosis };

const withKnowledge = engineerDiagnosisReports(state, lessons);
assert.equal(withKnowledge.length, 1);
assert.ok(withKnowledge[0].hypotheses.length >= 2, 'diagnosis plus historical hypotheses expected');
assert.equal(withKnowledge[0].hypotheses[0].confidence, 'suspected');
assert.ok(withKnowledge[0].hypotheses[0].recommendedAction.includes('لا تنفذه تلقائياً'));
assert.ok(withKnowledge[0].hypotheses[0].support.some((s) => s.includes('provider-1')));

const withoutKnowledge = engineerDiagnosisReports(state);
assert.equal(withoutKnowledge[0].hypotheses.length, 1, 'no historical lessons means no invented hypotheses');
assert.equal(withoutKnowledge[0].hypotheses[0].confidence, 'suspected');

// resolved without verification is not knowledge and cannot support a hypothesis.
ledger.groups[verified.fp] = { ...verified, repair: { ...verified.repair!, verification: '' } };
assert.equal(knowledgeFromDefectLedger(ledger).length, 0);
assert.equal(engineerDiagnosisReports(state, knowledgeFromDefectLedger(ledger))[0].hypotheses.length, 1);

// secrets never leave through the hypothesis path.
ledger.groups[verified.fp] = { ...verified, repair: { ...verified.repair!, verification: 'token=topsecret ok' } };
const leakCheck = JSON.stringify(engineerDiagnosisReports(state, knowledgeFromDefectLedger(ledger)));
assert.ok(!leakCheck.includes('topsecret'));
console.log('engineer knowledge report integration: passed');
