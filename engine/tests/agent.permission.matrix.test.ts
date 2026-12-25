import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canUseTool, toolRequiresApproval, type AgentOperator, type ToolPermission } from '../agent/permissions';
import { evaluateGovernance } from '../agent/governanceGuard';

const operators: AgentOperator[] = ['staff', 'owner', 'system'];
const permissions: ToolPermission[] = ['READ', 'WRITE', 'EXECUTE', 'EXTERNAL_ACTION', 'SENSITIVE'];
const allowed: Record<AgentOperator, ToolPermission[]> = {
  staff: ['READ', 'EXECUTE'],
  owner: ['READ', 'WRITE', 'EXECUTE', 'EXTERNAL_ACTION', 'SENSITIVE'],
  system: ['READ', 'WRITE', 'EXECUTE'],
};

test('permission matrix: all operator and permission combinations', () => {
  for (const operator of operators) {
    for (const permission of permissions) {
      const decision = canUseTool(operator, permission);
      assert.equal(decision.allowed, allowed[operator].includes(permission), `${operator}/${permission}`);
      if (!decision.allowed) assert.equal(decision.code, 'OPERATOR_NOT_ALLOWED');
    }
  }
});

test('only external action permission requires explicit tool approval', () => {
  for (const permission of permissions) {
    assert.equal(toolRequiresApproval(permission), permission === 'EXTERNAL_ACTION');
  }
});

test('sensitive actions are never automatically allowed, even for owner', () => {
  for (const operator of operators) {
    const result = evaluateGovernance({ operator, permission: 'SENSITIVE', externalAction: true, approved: true, claimVerified: true, sensitive: true });
    assert.equal(result.allowed, false);
    assert.equal(result.code, 'SENSITIVE_HUMAN_REQUIRED');
    assert.equal(result.requiresHuman, true);
  }
});

test('external actions without approval fail closed for every operator', () => {
  for (const operator of operators) {
    const result = evaluateGovernance({ operator, permission: 'EXTERNAL_ACTION', externalAction: true, approved: false, claimVerified: true, sensitive: false });
    assert.equal(result.allowed, false);
    assert.notEqual(result.code, 'ALLOWED');
  }
});

test('unverified claims block approved owner external action', () => {
  const result = evaluateGovernance({ operator: 'owner', permission: 'EXTERNAL_ACTION', externalAction: true, approved: true, claimVerified: false, sensitive: false });
  assert.equal(result.allowed, false);
  assert.equal(result.code, 'UNVERIFIED_CLAIM');
});

test('staff cannot gain write access by supplying approval', () => {
  const result = evaluateGovernance({ operator: 'staff', permission: 'WRITE', externalAction: false, approved: true, claimVerified: true, sensitive: false });
  assert.equal(result.allowed, false);
  assert.equal(result.code, 'PERMISSION_DENIED');
});

test('owner may execute verified, explicitly approved non-sensitive external action', () => {
  const result = evaluateGovernance({ operator: 'owner', permission: 'EXTERNAL_ACTION', externalAction: true, approved: true, claimVerified: true, sensitive: false });
  assert.equal(result.allowed, true);
  assert.equal(result.code, 'ALLOWED');
});
