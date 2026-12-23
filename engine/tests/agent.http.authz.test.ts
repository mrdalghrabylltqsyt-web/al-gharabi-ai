import assert from 'node:assert/strict';
import { test } from 'node:test';
import express from 'express';
import { AgentOrchestrator } from '../agent/orchestrator';
import { registerAgentRoutes } from '../agent/routes';

/** Tests the actual Express routes with an isolated fake authenticator and no provider calls. */
test('agent HTTP access, owner/staff separation, replay and idempotency', async () => {
  const app = express();
  app.use(express.json());
  let writes = 0;
  let externalCalls = 0;
  const toolContextFor = (operator: 'owner' | 'staff' | 'system', userId: string) => ({
    operator, userId,
    healthSnapshot: () => ({ ok: true }),
    platformStatuses: () => [], readinessMatrix: () => [], connectionStatus: () => [],
    credentialIntrospection: () => ({}), workspaceSummary: () => ({}),
    listJobs: () => [],
    createJob: () => { writes += 1; return { id: 'fake-job', status: 'queued' }; },
    approveJob: () => ({ ok: true }), cancelJob: () => ({ ok: true }), retryJob: () => ({ ok: true }),
    executeJob: async () => { externalCalls += 1; return { ok: true }; },
    listComments: () => [], listCampaigns: () => [], buildWeekPlan: () => ({}),
    marketingDecision: () => ({}), memorySnapshot: () => ({}), brainSnapshot: () => ({}),
    brainContentPlan: () => ({}), systemVerification: () => ({ ok: true }),
    aiGenerate: async () => ({ text: 'draft', usedProvider: false, source: 'fallback' }),
    youtubeStatus: () => ({}), youtubeVideos: async () => ({ ok: true, videos: [] }),
    youtubeAnalytics: async () => ({ ok: true }), youtubeComments: async () => ({ ok: true, comments: [] }),
    youtubeLearning: async () => ({ ok: true }), youtubeReply: async () => ({}),
    youtubeReplyVerify: async () => ({ real: false, note: 'not found' }),
    youtubePublish: async () => ({}), youtubeVideoUpdate: async () => ({}),
    delegationCheck: () => ({ allowed: false, code: 'DELEGATION_NOT_GRANTED' }),
  });
  let seq = 0;
  const orchestrator = new AgentOrchestrator({ toolContext: toolContextFor('owner', 'owner') as any, newId: () => `http-authz-${++seq}` });
  const authenticateToken: express.RequestHandler = (req, res, next) => {
    const identity = req.header('x-test-identity');
    if (!identity || !['owner', 'alice', 'bob'].includes(identity)) { res.sendStatus(401); return; }
    (req as any).user = { id: identity, role: identity === 'owner' ? 'owner' : 'staff' };
    next();
  };
  registerAgentRoutes(app, {
    authenticateToken,
    requireOwner: (_req, _res, next) => next(),
    orchestrator,
    toolContextFor: (operator, userId) => toolContextFor(operator, userId) as any,
    persistState: () => {}, projectVersion: 'test', env: {},
  });
  const server = app.listen(0, '127.0.0.1');
  try {
    const addr = server.address();
    assert.ok(addr && typeof addr !== 'string');
    const url = `<scrubbed-url-domain>;
    const request = (path: string, identity?: string, body?: object) => fetch(url + path, {
      method: body ? 'POST' : 'GET',
      headers: { ...(identity ? { 'x-test-identity': identity } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    assert.equal((await request('/api/agent/tasks')).status, 401);
    assert.equal((await request('/api/agent/tasks', 'alice', { task: 'مهمة', mode: 'jobs', operator: 'owner', userId: 'owner' })).status, 201);
    assert.equal(writes, 0, 'staff must not write, even when body spoofs owner');
    const ownerRes = await request('/api/agent/tasks', 'owner', { task: 'مهمة', mode: 'jobs', idempotencyKey: 'k1' });
    assert.equal(ownerRes.status, 201);
    const ownerTask = (await ownerRes.json()).task;
    assert.equal(ownerTask.operator, 'owner');
    assert.equal(ownerTask.userId, undefined, 'public task view does not expose userId');
    assert.ok(writes > 0, 'owner can create internal job');
    assert.equal(externalCalls, 0, 'external action must remain blocked without delegation');
    assert.equal((await request(`/api/agent/tasks/${ownerTask.id}`, 'alice')).status, 403);
    assert.equal((await request(`/api/agent/tasks/${ownerTask.id}/replay`, 'bob', {})).status, 403);
    assert.equal((await request(`/api/agent/tasks/${ownerTask.id}/replay`, 'owner', {})).status, 201);
    const duplicate = await request('/api/agent/tasks', 'owner', { task: 'مهمة', mode: 'jobs', idempotencyKey: 'k1' });
    const dupBody = await duplicate.json();
    assert.equal(dupBody.duplicate, true);
    assert.equal(dupBody.task.id, ownerTask.id);
    assert.equal(externalCalls, 0);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
  }
});
