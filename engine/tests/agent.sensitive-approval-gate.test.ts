import assert from 'node:assert/strict';
import { canUseTool, toolRequiresApproval } from '../agent/permissions';
assert.equal(canUseTool('owner', 'SENSITIVE').allowed, true, 'owner role is necessary');
assert.equal(canUseTool('staff', 'SENSITIVE').allowed, false);
assert.equal(canUseTool('system', 'SENSITIVE').allowed, false);
assert.equal(toolRequiresApproval('SENSITIVE'), true, 'owner role alone must not execute sensitive tools');
assert.equal(toolRequiresApproval('EXTERNAL_ACTION'), true);
for (const permission of ['READ', 'WRITE', 'EXECUTE'] as const) {
  assert.equal(toolRequiresApproval(permission), false);
}
console.log('PASS agent sensitive approval gate');
