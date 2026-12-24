import assert from 'node:assert/strict';
import express from 'express';
import { registerAgentRoutes } from '../agent/routes';
import { reserveFreePort } from './helpers/freePort';
const app = express(); app.use(express.json());
const records = new Map<string, any>(); let created = 0; let executed = 0;
records.set('existing', { id: 'existing', task: 'اكتب مسودة محتوى', mode: 'auto', userId: 'owner', operator: 'owner', status: 'completed', verified: true, journal: [{ toolId: 'ai_draft', status: 'success' }], result: { sample: true }, plan: { kind: 'content', steps: [{ toolId: 'ai_draft', label: 'draft', args: {} }] } });
const orchestrator = { getTask: (id: string) => records.get(id), listTasks: (uid: string, operator: string) => [...records.values()].filter(t => operator === 'owner' || t.userId === uid), findIdempotent: () => null, createTask: (data: any) => { created++; const item = { ...data, id: `new-${created}`, status: 'queued', journal: [], plan: { steps: [] } }; records.set(item.id, item); return item; }, run: async (id: string) => { executed++; return records.get(id); } };
registerAgentRoutes(app, { authenticateToken: (req: any, res: any, next: any) => { const role = req.headers['x-test-user']; if (!role) return res.status(401).json({ success: false }); req.user = { id: role === 'owner' ? 'owner' : 'staff', role }; next(); }, requireOwner: (_req: any, _res: any, next: any) => next(), orchestrator: orchestrator as any, toolContextFor: () => ({}), persistState: () => {}, projectVersion: 'test', env: {} });
const port = await reserveFreePort(); const server = app.listen(port); const base = 'http://' + '127.0.0.1:' + port;
async function call(path: string, method: string, user?: string, body?: any) { const response = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(user ? { 'x-test-user': user } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) }); return { status: response.status, json: await response.json() as any }; }
try {
  assert.equal((await call('/api/agent/tasks', 'POST', undefined, { task: 'حالة المنصات' })).status, 401);
  const report = await call('/api/agent/tasks', 'POST', 'owner', { task: 'حلل نتائج آخر مهمة ولا تشغل أي أداة' });
  assert.equal(report.status, 200); assert.equal(report.json.source, 'stored_task_only'); assert.equal(report.json.toolsExecutedForReport, 0); assert.deepEqual(report.json.report.result, { sample: true });
  const staffReport = await call('/api/agent/tasks', 'POST', 'staff', { task: 'حلل نتائج آخر مهمة ولا تشغل أي أداة' }); assert.equal(staffReport.status, 404);
  const readonly = await call('/api/agent/tasks', 'POST', 'owner', { task: 'اعرض المهام المعلقة فقط', executionPolicy: 'read_only' }); assert.equal(readonly.status, 200); assert.equal(readonly.json.source, 'stored_tasks_only');
  const status = await call('/api/agent/tasks', 'POST', 'owner', { task: 'افحص حالة النظام' }); assert.equal(status.status, 200); assert.equal(status.json.source, 'agent_status_only');
  const noTools = await call('/api/agent/tasks', 'POST', 'owner', { task: 'سوق منتج ولا تشغل أي أداة' }); assert.equal(noTools.status, 409);
  assert.equal((await call('/api/agent/tasks', 'POST', 'owner', { task: 'حالة المنصات', executionPolicy: 'unknown' })).status, 400);
  assert.equal((await call('/api/agent/tasks/latest/report', 'GET', 'staff')).status, 404);
  assert.equal((await call('/api/agent/tasks/existing/report', 'GET', 'staff')).status, 403);
  assert.equal((await call('/api/agent/tasks/existing/report', 'GET', 'owner')).status, 200);
  const replay = await call('/api/agent/tasks/existing/replay', 'POST', 'owner', {}); assert.equal(replay.status, 409); assert.equal(replay.json.code, 'REPLAY_REQUIRES_NEW_AUTHORIZATION');
  assert.equal(created, 0); assert.equal(executed, 0);
  console.log('PASS HTTP stored reports, Iraqi administrative intent, permissions, no side effects');
} finally { server.close(); }
