import assert from 'node:assert/strict';
import { buildAgentPlan } from '../agent/planner';
import { canReplayWithoutNewAuthorization } from '../agent/replayGuard';
assert.equal(canReplayWithoutNewAuthorization(null), false);
assert.equal(canReplayWithoutNewAuthorization(buildAgentPlan('حالة المنصات')), true);
assert.equal(canReplayWithoutNewAuthorization(buildAgentPlan('اعرض المهام المعلقة')), false);
assert.equal(canReplayWithoutNewAuthorization(buildAgentPlan('تحقق من صحة النظام')), false);
assert.equal(canReplayWithoutNewAuthorization(buildAgentPlan('اكتب مسودة محتوى')), false);
console.log('PASS agent replay guard');
