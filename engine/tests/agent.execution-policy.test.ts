import assert from 'node:assert/strict';
import { requestedPolicy, isPlanAllowed } from '../agent/executionPolicy';
import { buildAgentPlan } from '../agent/planner';
assert.equal(requestedPolicy('حلل نتائج آخر مهمة ولا تشغل أي أداة', undefined), 'no_tools');
assert.equal(requestedPolicy('لا تعيد تشغيل أي أدوات', 'normal'), 'no_tools');
assert.equal(requestedPolicy('اعرض المهام المعلقة للقراءة فقط', undefined), 'read_only');
assert.equal(requestedPolicy('اعرض الحالة', 'read_only'), 'read_only');
assert.throws(() => requestedPolicy('hello', 'unsafe'));
assert.equal(isPlanAllowed(buildAgentPlan('حلل نتائج آخر مهمة ولا تشغل أي أداة'), 'no_tools'), false);
assert.equal(isPlanAllowed(buildAgentPlan('اعرض المهام المعلقة فقط'), 'read_only'), false, 'jobs plan includes WRITE job_create');
assert.equal(isPlanAllowed(buildAgentPlan('تحقق من صحة النظام'), 'read_only'), false, 'system_verification is EXECUTE');
assert.equal(isPlanAllowed(buildAgentPlan('اكتب مسودة محتوى'), 'read_only'), false, 'ai_draft is EXECUTE');
// A marketing analysis is semantically off-target for an administrative request,
// but all tools in its existing plan are registered READ tools. Policy must not
// misrepresent this as a permission violation; intent relevance is a separate fix.
assert.equal(isPlanAllowed(buildAgentPlan('حلل الأداء التسويقي'), 'read_only'), true);
assert.equal(isPlanAllowed(buildAgentPlan('حالة المنصات'), 'read_only'), true);
console.log('PASS agent execution policy');
