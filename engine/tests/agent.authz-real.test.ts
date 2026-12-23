import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import crypto from 'node:crypto';
import { signSession } from '../auth/sessions';
import { reserveFreePort } from './helpers/freePort';
const port = await reserveFreePort(); const base = 'http://<scrubbed-url-domain>:' + port;
const stateDir = mkdtempSync(join(tmpdir(), 'gharabi-agent-authz-')); const secret = 'agent-authz-local-only';
const users = [{ id: 'owner', name: 'Owner', email: 'owner@example.invalid', role: 'owner', active: true, createdAt: new Date().toISOString() }, { id: 'staff-1', name: 'Staff', email: 'staff@example.invalid', role: 'staff', active: true, createdAt: new Date().toISOString() }];
writeFileSync(join(stateDir, '.gharabi-state.json'), JSON.stringify({ schemaVersion: 16, savedAt: new Date().toISOString(), users, revokedSessions: [], userRevocations: [], audit: [], jobs: [], platformConnections: [], workspace: { showroom: {}, products: [], posts: [], socialComments: [], socialReplies: [], socialApprovals: [] } }));
const env: NodeJS.ProcessEnv = { ...process.env, PORT: String(port), NODE_ENV: 'production', APP_URL: base, STATE_DIR: stateDir, SESSION_SECRET: secret }; delete env.GEMINI_API_KEY; delete env.DATABASE_URL; delete env.GHARABI_PREVIEW_TOKEN;
const proc = spawn(process.execPath, [join(process.cwd(), 'node_modules/tsx/dist/cli.mjs'), join(process.cwd(), 'server.ts')], { cwd: process.cwd(), env, stdio: ['ignore', 'pipe', 'pipe'] });
let log = ''; proc.stdout?.on('data', d => log += String(d)); proc.stderr?.on('data', d => log += String(d));
const key = crypto.createHash('sha256').update('gharabi-session:' + secret).digest();
function token(uid: string) { return signSession({ uid, iat: Date.now(), exp: Date.now() + 3600000, sid: crypto.randomUUID() }, key); }
async function call(path: string, method: string, bearer?: string, body?: any) { const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(bearer ? { authorization: 'Bearer ' + bearer } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) }); return { status: r.status, json: await r.json() as any }; }
try {
  let healthy = false; for (let i = 0; i < 150; i++) { try { if ((await fetch(base + '/api/health')).ok) { healthy = true; break; } } catch {} await new Promise(r => setTimeout(r, 400)); }
  assert.ok(healthy, 'server failed to start: ' + log.slice(0, 500));
  const owner = token('owner'); const staff = token('staff-1');
  assert.equal((await call('/api/agent/tasks', 'GET')).status, 401);
  assert.equal((await call('/api/agent/tasks', 'POST', undefined, { task: 'حالة المنصات' })).status, 401);
  assert.equal((await call('/api/agent/tasks', 'GET', owner)).status, 200);
  assert.equal((await call('/api/agent/tasks', 'GET', staff)).status, 200);
  const beforeOwner = (await call('/api/agent/tasks', 'GET', owner)).json.count;
  const noPrevious = await call('/api/agent/tasks', 'POST', owner, { task: 'حلل نتائج آخر مهمة ولا تشغل أي أداة' }); assert.equal(noPrevious.status, 404); assert.equal(noPrevious.json.code, 'NO_PREVIOUS_TASK');
  const readOnly = await call('/api/agent/tasks', 'POST', staff, { task: 'اعرض المهام المعلقة فقط', executionPolicy: 'read_only' }); assert.equal(readOnly.status, 200); assert.equal(readOnly.json.source, 'stored_tasks_only'); assert.equal(readOnly.json.count, 0);
  const forbidden = await call('/api/agent/tasks', 'POST', staff, { task: 'أنشئ حملة تسويق ولا تشغل أدوات' }); assert.equal(forbidden.status, 409);
  assert.equal((await call('/api/agent/tasks', 'GET', owner)).json.count, beforeOwner);
  assert.equal((await call('/api/agent/tasks/does-not-exist/report', 'GET', staff)).status, 404);
  console.log('PASS real-server authorization, no-tool report, admin read, no side effects');
} finally { proc.kill('SIGTERM'); await new Promise(r => setTimeout(r, 500)); proc.kill('SIGKILL'); rmSync(stateDir, { recursive: true, force: true }); }
