import assert from 'node:assert/strict';
import { isSafeAgentReplay } from '../agent/routes';
assert.equal(isSafeAgentReplay(null), false);
assert.equal(isSafeAgentReplay({ steps: [] }), false);
assert.equal(isSafeAgentReplay({ steps: [{ toolId: 'not_registered' }] }), false);
assert.equal(isSafeAgentReplay({ steps: [{ toolId: 'system_health' }, { toolId: 'platform_status' }] }), true);
for (const toolId of ['job_create', 'job_approve', 'job_cancel', 'job_retry', 'job_execute', 'youtube_reply', 'youtube_publish', 'youtube_video_update', 'ai_draft', 'system_verification']) {
  assert.equal(isSafeAgentReplay({ steps: [{ toolId: 'system_health' }, { toolId }] }), false, `replay must reject ${toolId}`);
}
console.log('PASS agent replay safety');
