import assert from 'node:assert/strict';
import { test } from 'node:test';
import { once } from 'node:events';
import express from 'express';
import { AgentOrchestrator } from '../agent/orchestrator';
import { registerAgentRoutes } from '../agent/routes';

test('agent HTTP authentication, role isolation, replay and idempotency', async () => {
  const app = express();
  app.use(express.json());
  let writes = 0;
  let externalCalls = 0;
  const context = (operator: 'owner' | 'staff' | 'system', userId: string) => ({
    operator, userId, healthSnapshot: () => ({ ok: true }),
    platformStatuses: () => [], readinessMatrix: () => [], connectionStatus: () => [],
    credentialIntrospection: () => ({}), workspaceSummary: () => ({}), listJobs: () => [],
    createJob: () => { writes++; return { id: 'job-1', status: 'queued' }; },
    approveJob: () => ({}), cancelJob: () => ({}), retryJob: () => ({}),
    executeJob: async () => { externalCalls++; return {}; },
    listComments: () => [], listCampaigns: () => [], buildWeekPlan: () => ({}),
    marketingDecision: () => ({}), memorySnapshot: () => ({}), brainSnapshot: () => ({}),
    brainContentPlan: () => ({}), systemVerification: () => ({}),
    aiGenerate: async () => ({ text: 'draft', usedProvider: false, source: 'fallback' }),
    youtubeStatus: () => ({}), youtubeVideos: async () => ({ ok: true, videos: [] }),
    youtubeAnalytics: async () => ({ ok: true }), youtubeComments: async () => ({ ok: true, comments: [] }),
    youtubeLearning: async () => ({ ok: true }), youtubeReply: async () => ({}),
    youtubeReplyVerify: async () => ({ real: false, note: 'not found' }),
    youtubePublish: async () => ({}), youtubeVideoUpdate: async () => ({}),
    delegationCheck: () => ({ allowed: false, code: 'DELEGATION_NOT_GRANTED' }),
  });
  let seq = 0;
  const orchestrator = new AgentOrchestrator({ toolContext: context('owner', 'owner') as any, newId: () => `http-authz-${++seq}` });
  const authenticateToken: express.RequestHandler = (req, res, next) => {
    const identity = req.header('x-test-identity');
    if (!identity || !['owner', 'alice', 'bob'].includes(identity)) { res.sendStatus(401); return; }
    (req as any).user = { id: identity, role: identity === 'owner' ? 'owner' : 'staff' };
    next();
  };
  registerAgentRoutes(app, { authenticateToken, requireOwner: (_req, _res, next) => next(), orchestrator,
    toolContextFor: (operator, userId) => context(operator, userId) as any,
    persistState: () => {}, projectVersion: 'test', env: {} });
  const server = app.listen(0, '127.0.0.1');
  try {
    if (!server.listening) await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const base = 'http://<scrubbed-url-domain>:' + address.port;
    const request = (path: string, identity?: string, body?: object) => fetch(base + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { ...(identity ? { 'x-test-identity': identity } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    assert.equal((await request('/api/agent/tasks')).status, 401);
    const staff = await request('/api/agent/tasks', 'alice', { task: 'مهمة', mode: 'jobs', operator: 'owner', userId: 'owner' });
    assert.equal(staff.status, 201);
    const staffTask = (await staff.json()).task;
    assert.equal(staffTask.operator, 'staff');
    assert.equal(writes, 0, 'role spoofing must not allow writes');
    const owner = await request('/api/agent/tasks', 'owner', { task: 'مهمة', mode: 'jobs', idempotencyKey: 'k1' });
    assert.equal(owner.status, 201);
    const ownerTask = (await owner.json()).task;
    assert.equal(ownerTask.operator, 'owner');
    assert.ok(writes > 0);
    assert.equal((await request('/api/agent/tasks/' + ownerTask.id, 'alice')).status, 403);
    assert.equal((await request('/api/agent/tasks/' + ownerTask.id + '/replay', 'bob', {})).status, 403);
    assert.equal((await request('/api/agent/tasks/' + staffTask.id + '/replay', 'alice', {})).status, 201);
    const duplicate = await request('/api/agent/tasks', 'owner', { task: 'مهمة', mode: 'jobs', idempotencyKey: 'k1' });
    assert.equal((await duplicate.json()).duplicate, true);
    assert.equal(externalCalls, 0);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
  }
});
