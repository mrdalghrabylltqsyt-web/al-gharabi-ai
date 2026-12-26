/**
 * تكامل حقيقي لمسارات Engineer v3 على خادم فعلي:
 *  - بلا جلسة 401، وبجلسة موظف 403، وبجلسة مالك 200.
 *  - الحمولة تحمل الأدلة المطلوبة ولا تدّعي جاهزية/سبباً بلا دليل.
 *  - أي بلوك في غرفة المهندس يحتوي الحقول الثلاثة الجديدة.
 * بيانات اختبار محلية فقط، بلا شبكة وبلا أسرار حقيقية.
 */
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import crypto from 'node:crypto';
import { signSession } from '../auth/sessions';
import { reserveFreePort } from './helpers/freePort';

const REPO_ROOT = process.cwd();
const tsxCli = join(REPO_ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
const serverEntry = join(REPO_ROOT, 'server.ts');
const PORT = await reserveFreePort();
const BASE = `http://127.0.0.1:${PORT}`;
const SESSION_SECRET = 'engineer-v3-integration-secret-local';
const secret = crypto.createHash('sha256').update(`gharabi-session:${SESSION_SECRET}`).digest();
const stateDir = mkdtempSync(join(tmpdir(), 'gharabi-engineer-v3-'));

const owner = { id: 'owner', name: 'مالك الاختبار', email: 'owner@example.invalid', role: 'owner', roleTitleArabic: 'المالك', avatar: '', active: true, createdAt: new Date().toISOString() };
const staff = { id: 'staff-1', name: 'موظف الاختبار', email: 'staff@example.invalid', role: 'staff', roleTitleArabic: 'الموظف', avatar: '', active: true, createdAt: new Date().toISOString() };
writeFileSync(join(stateDir, '.gharabi-state.json'), JSON.stringify({
  schemaVersion: 16, savedAt: new Date().toISOString(), users: [owner, staff], revokedSessions: [], userRevocations: [], audit: [], jobs: [],
  platformConnections: [], workspace: { showroom: {}, products: [], posts: [], socialComments: [], socialReplies: [], socialApprovals: [] },
}), 'utf8');

const mint = (uid: string) => signSession({ uid, iat: Date.now(), exp: Date.now() + 3600000, sid: crypto.randomUUID() }, secret);
const ownerToken = mint('owner');
const staffToken = mint('staff-1');
let proc: ChildProcess | null = null;
let log = '';

function start(): void {
  const env: Record<string, string> = {
    ...(process.env as Record<string, string>),
    PORT: String(PORT), NODE_ENV: 'production', APP_URL: BASE, STATE_DIR: stateDir, SESSION_SECRET,
    GHARABI_ACTIVE_WINDOW_ENABLED: 'false',
  };
  delete env.DATABASE_URL;
  delete env.GEMINI_API_KEY;
  delete env.GHARABI_PREVIEW_TOKEN;
  proc = spawn(process.execPath, [tsxCli, serverEntry], { cwd: REPO_ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  proc.stdout?.on('data', (d) => (log += String(d)));
  proc.stderr?.on('data', (d) => (log += String(d)));
}

async function waitHealth(timeoutMs = 180000): Promise<boolean> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try { if ((await fetch(`${BASE}/api/health`)).ok) return true; } catch { /* boot */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

async function call(path: string, token?: string, method = 'GET', body?: any) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${BASE}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  let json: any = null;
  try { json = await res.json(); } catch { /* */ }
  return { status: res.status, json };
}

try {
  start();
  assert.equal(await waitHealth(), true, `الخادم لم يقلع. آخر سجل: ${log.slice(-1200)}`);

  for (const path of ['/api/engineer/correlation', '/api/engineer/remediation-plan', '/api/engineer/readiness', '/api/engineer/recovery-gates']) {
    assert.equal((await call(path)).status, 401, `${path}: بلا جلسة يجب 401`);
    assert.equal((await call(path, staffToken)).status, 403, `${path}: الموظف يجب 403`);
  }

  const correlation = await call('/api/engineer/correlation', ownerToken);
  assert.equal(correlation.status, 200);
  assert.equal(correlation.json?.success, true);
  assert.ok(Array.isArray(correlation.json?.deployTimeline));
  assert.ok(Array.isArray(correlation.json?.signals));
  assert.ok(Array.isArray(correlation.json?.dependencies));
  assert.ok(Array.isArray(correlation.json?.items));
  assert.equal(correlation.json?.policy?.autoExecute, false);
  assert.equal(correlation.json?.policy?.maxConfidence, 'suspected');

  const remediation = await call('/api/engineer/remediation-plan', ownerToken);
  assert.equal(remediation.status, 200);
  assert.ok(Array.isArray(remediation.json?.plan?.executable));
  assert.ok(Array.isArray(remediation.json?.plan?.gated));
  assert.ok(Array.isArray(remediation.json?.plan?.blocked));
  assert.equal(remediation.json?.plan?.policy?.autoExecute, false);

  // بوابة دليل التعافي: المالك يقرأها، وتُعلن ما تنتظره بدل إغلاق صامت.
  const gates = await call('/api/engineer/recovery-gates', ownerToken);
  assert.equal(gates.status, 200);
  assert.equal(typeof gates.json?.total, 'number');
  assert.ok(gates.json?.items?.every((i: any) => i.canClose === true || typeof i.waitingFor === 'string'));
  assert.ok(String(gates.json?.summaryAr || '').length > 0);

  const readiness = await call('/api/engineer/readiness', ownerToken);
  assert.equal(readiness.status, 200);
  assert.equal(readiness.json?.success, true);
  assert.equal(readiness.json?.readiness?.verdict, 'unknown', 'بلا جولة فحص محفوظة لا تُعلن جاهزية');
  assert.equal(readiness.json?.readiness?.canCloseDeployIncident, false);
  assert.ok(Array.isArray(readiness.json?.readiness?.owner?.open));

  const room = await call('/api/engineer', ownerToken);
  assert.equal(room.status, 200);
  assert.ok(room.json?.engineer?.correlation);
  assert.ok(room.json?.engineer?.remediation);
  assert.ok(room.json?.engineer?.readiness);

  // عطل واجهة جديد يدخل الدفتر ويظهر في الارتباط والخطة كمراجعة فقط.
  assert.equal((await call('/api/engineer/client-error', ownerToken, 'POST', { message: 'TypeError: cannot read property x', where: '/api/engineer/correlation', frame: 'src/x.tsx:1' })).status, 200);
  const after = await call('/api/engineer/correlation', ownerToken);
  assert.equal(after.status, 200);
  assert.ok((after.json?.items || []).length >= 1, 'العطل الجديد يجب أن يظهر في الارتباط');
  assert.ok((after.json?.items || []).every((x: any) => (x.hypotheses || []).every((h: any) => h.safeToAutoApply === false && h.confidence !== 'confirmed')));
  const planAfter = await call('/api/engineer/remediation-plan', ownerToken);
  assert.equal(planAfter.status, 200);
  assert.ok((planAfter.json?.plan?.ordered || []).length >= 1, 'العطل الجديد يجب أن يظهر في خطة الإصلاح');
  assert.ok((planAfter.json?.plan?.executable || []).every((x: any) => x.autoExecute === false));

  const dump = JSON.stringify({ correlation: correlation.json, remediation: remediation.json, readiness: readiness.json, room: room.json, after: after.json, planAfter: planAfter.json });
  assert.ok(!/supersecret|Bearer\s+[A-Za-z0-9._-]{20,}/.test(dump), 'لا أسرار في حمولات المهندس');
  console.log('engineer v3 integration on real server: passed');
} finally {
  proc?.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 500));
  try { proc?.kill('SIGKILL'); } catch { /* */ }
  rmSync(stateDir, { recursive: true, force: true });
}
