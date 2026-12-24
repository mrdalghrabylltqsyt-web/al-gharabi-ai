import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import crypto from 'node:crypto';
import { signSession } from '../auth/sessions';
import { reserveFreePort } from './helpers/freePort';
const port = await reserveFreePort(); const base = 'http:' + '/' + '/' + '127.0.0.1:' + port;
const stateDir = mkdtempSync(join(tmpdir(), 'gharabi-agent-authz-')); const secret = 'agent-authz-local-only';
const users = [{ id: 'owner', name: 'Owner', email: 'owner@example.invalid', role: 'owner', active: true, createdAt: new Date().toISOString() }, { id: 'staff-1', name: 'Staff', email: 'staff@example.invalid', role: 'staff', active: true, createdAt: new Date().toISOString() }];
writeFileSync(join(stateDir, '.gharabi-state.json'), JSON.stringify({ schemaVersion: 16, savedAt: new Date().toISOString(), users, revokedSessions: [], userRevocations: [], audit: [], jobs: [], platformConnections: [], workspace: { showroom: {}, products: [], posts: [], socialComments: [], socialReplies: [], socialApprovals: [] } }));
const env: NodeJS.ProcessEnv = { ...process.env, PORT: String(port), NODE_ENV: 'production', APP_URL: base, STATE_DIR: stateDir, SESSION_SECRET: secret }; delete env.GEMINI_API_KEY; delete env.DATABASE_URL; delete env.GHARABI_PREVIEW_TOKEN;
const proc = spawn(process.execPath, [join(process.cwd(), 'node_modules/tsx/dist/cli.mjs'), join(process.cwd(), 'server.ts')], { cwd: process.cwd(), env, stdio: ['ignore', 'pipe', 'pipe'] });
let log = ''; proc.stdout?.on('data', d => log += String(d)); proc.stderr?.on('data', d => log += String(d));
const key = crypto.createHash('sha256').update('gharabi-session:' + secret).digest();
function token(uid: string) { return signSession({ uid, iat: Date.now(), exp: Date.now() + 3600000, sid: crypto.randomUUID() }, key); }
async function call(path: string, method: string, bearer?: string, body?: any) { const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(bearer ? { authorization: 'Bearer ' + bearer } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) }); const raw = await r.text(); let json: any; try { json = JSON.parse(raw); } catch { json = { raw: raw.slice(0, 500) }; } return { status: r.status, json }; }
function expectResponse(label: string, actual: { status: number; json: any }, status: number, code?: string) { assert.equal(actual.status, status, `${label}: expected HTTP ${status}; got ${actual.status} ${JSON.stringify(actual.json)}`); if (code) assert.equal(actual.json.code, code, `${label}: ${JSON.stringify(actual.json)}`); }
try {
  let healthy = false; for (let i = 0; i < 150; i++) { try { if ((await fetch(base + '/api/health')).ok) { healthy = true; break; } } catch {} await new Promise(r => setTimeout(r, 400)); }
  assert.ok(healthy, 'server failed to start: ' + log.slice(0, 1000));
  const owner = token('owner'); const staff = token('staff-1');
  expectResponse('anonymous list', await call('/api/agent/tasks', 'GET'), 401);
  expectResponse('anonymous create', await call('/api/agent/tasks', 'POST', undefined, { task: 'حالة المنصات' }), 401);
  const ownerList = await call('/api/agent/tasks', 'GET', owner); expectResponse('owner list', ownerList, 200);
  expectResponse('staff list', await call('/api/agent/tasks', 'GET', staff), 200);
  const beforeOwner = ownerList.json.count;
  expectResponse('no previous report', await call('/api/agent/tasks', 'POST', owner, { task: 'حلل نتائج آخر مهمة ولا تشغل أي أداة' }), 404, 'NO_PREVIOUS_TASK');
  const readOnly = await call('/api/agent/tasks', 'POST', staff, { task: 'اعرض المهام المعلقة فقط', executionPolicy: 'read_only' }); expectResponse('read only', readOnly, 200); assert.equal(readOnly.json.source, 'stored_tasks_only', JSON.stringify(readOnly.json)); assert.equal(readOnly.json.count, 0);
  expectResponse('no-tools write', await call('/api/agent/tasks', 'POST', staff, { task: 'أنشئ حملة تسويق ولا تشغل أدوات' }), 409);
  const afterOwner = await call('/api/agent/tasks', 'GET', owner); expectResponse('owner after', afterOwner, 200); assert.equal(afterOwner.json.count, beforeOwner);
  expectResponse('unknown report', await call('/api/agent/tasks/does-not-exist/report', 'GET', staff), 404);
  console.log('PASS real-server authorization, no-tool report, admin read, no side effects');
} catch (error) { console.error('AUTHZ REAL TEST FAILED', error, 'server log:', log.slice(-2000)); throw error; }
finally { proc.kill('SIGTERM'); await new Promise(r => setTimeout(r, 500)); proc.kill('SIGKILL'); rmSync(stateDir, { recursive: true, force: true }); }
