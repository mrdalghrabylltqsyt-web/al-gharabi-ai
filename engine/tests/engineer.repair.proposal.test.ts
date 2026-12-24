import assert from 'node:assert/strict';
import { emptyLedger, type DefectGroup } from '../ops/defectLedger';
import { buildRepairProposal, repairProposals, sensitiveRepairPath } from '../ops/engineerRepairProposal';

const group = (changes: Partial<DefectGroup>): DefectGroup => ({
  fp: 'g', kind: 'code', severity: 'warning', owner: 'developer', title: 't', diagnosis: 'd', fix: 'f',
  where: [], frame: null, count: 1, firstAt: '2026-01-01', lastAt: '2026-01-01', samples: [], status: 'open',
  resolvedAt: null, resolvedBy: null, rule: 'r', lastMethod: null, lastPath: null, repair: null, regressions: 0,
  firstVersion: null, lastVersion: null, ...changes,
});

const codeDefect = group({ fp: 'code-1', severity: 'critical', title: 'TypeError in publish', diagnosis: 'cannot read property', fix: 'guard null', frame: 'engine/social/publishing.ts:42', lastAt: '2026-01-02' });
const proposal = buildRepairProposal(codeDefect);
assert.equal(proposal.branch, 'claude/code-engineer-code1');
assert.ok(proposal.suspectedFiles.includes('engine/social/publishing.ts'));
assert.equal(proposal.autoExecute, false);
assert.equal(proposal.requiresOwnerApproval, false);
assert.ok(proposal.rootCauseHypothesis.startsWith('فرضية غير مؤكدة'));
assert.ok(proposal.verification.includes('npm test'));
assert.ok(proposal.regressionTest.includes('code-1'));
assert.equal(proposal.failureInjection.length, 4);
assert.ok(proposal.failureInjection.some((x) => x.includes('الاعتمادية')));
assert.ok(proposal.recurrenceGuard.includes('code-1'));
assert.equal(proposal.verificationLayers.length, 3);
assert.ok(proposal.verificationLayers.some((x) => x.layer.includes('ما بعد النشر')));
assert.ok(proposal.dependsOnServices.includes('providers') && proposal.dependsOnServices.includes('database'));

// sensitive paths always require explicit owner approval.
const sensitive = buildRepairProposal(group({ fp: 'wf', frame: '.github/workflows/ci.yml:10' }));
assert.equal(sensitive.requiresOwnerApproval, true);
assert.equal(sensitiveRepairPath('.github/workflows/ci.yml'), true);
assert.equal(sensitiveRepairPath('engine/social/publishing.ts'), false);
assert.equal(sensitiveRepairPath('engine/storage/migrations/001.sql'), true);

// secrets never leak into a proposal.
const leak = buildRepairProposal(group({ fp: 'leak', diagnosis: 'token=topsecret failed', fix: 'api_key=abc123' }));
assert.ok(!JSON.stringify(leak).includes('topsecret'));
assert.ok(!JSON.stringify(leak).includes('abc123'));

const ledger = emptyLedger();
ledger.groups.code = codeDefect;
ledger.groups.owner = group({ fp: 'owner', owner: 'owner', severity: 'critical' });
ledger.groups.resolved = group({ fp: 'resolved', status: 'resolved' });
ledger.groups.warning = group({ fp: 'warning', severity: 'warning', lastAt: '2026-01-03' });
const items = repairProposals(ledger);
assert.equal(items.length, 2, 'only open developer-owned defects become proposals');
assert.equal(items[0].fingerprint, 'code-1', 'critical first');
assert.equal(repairProposals(ledger, 0).length, 0);
console.log('engineer repair proposals: passed');
