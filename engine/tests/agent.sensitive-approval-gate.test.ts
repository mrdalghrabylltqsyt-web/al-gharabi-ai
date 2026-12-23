import assert from 'node:assert/strict';
import { canUseTool, toolRequiresApproval } from '../agent/permissions';
for (const operator of ['owner', 'staff', 'system'] as const) {
  assert.equal(canUseTool(operator, 'SENSITIVE').allowed, false, `${operator} must not execute sensitive actions via automatic agent`);
}
assert.equal(canUseTool('owner', 'EXTERNAL_ACTION').allowed, true);
assert.equal(canUseTool('staff', 'EXTERNAL_ACTION').allowed, false);
assert.equal(toolRequiresApproval('SENSITIVE'), true);
assert.equal(toolRequiresApproval('EXTERNAL_ACTION'), true);
for (const permission of ['READ', 'WRITE', 'EXECUTE'] as const) {
  assert.equal(toolRequiresApproval(permission), false);
}
console.log('PASS agent sensitive approval gate');
