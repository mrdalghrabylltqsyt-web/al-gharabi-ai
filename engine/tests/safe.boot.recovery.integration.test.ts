/**
 * استعادة القاعدة داخل نفس العملية — على `dist/server.cjs` وقاعدة Postgres حقيقية.
 *
 * لا يُشغَّل في CI بلا قاعدة: يتطلب `GHARABI_TEST_DATABASE_URL` (قاعدة اختبار فقط).
 * محلياً: `node tools/local-verification/verify-recovery.mjs` (يشغّل Postgres مدمجاً).
 *
 * السيناريو:
 * 1) القاعدة غير متاحة (proxy مغلق) ⇒ الخادم في الصيانة.
 * 2) تُفتح القاعدة لكن مفتاح الحالة محذوف ⇒ يبقى في الصيانة (`state_missing`)
 *    ولا يكتب حالة فارغة (fail-closed).
 * 3) تُعاد الحالة الأصلية ⇒ انتقال تلقائي لتشغيل كامل بالحالة الأصلية نفسها
 *    (نثبته من `/api/owner/state-export`)، وبلا كتابة فوق صف الحالة.
 * 4) حالة تالفة عند الإقلاع ⇒ يبقى في الصيانة ولا يُستبدل الصف.
 */

import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import crypto from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { createRequire } from 'node:module';
import { signSession } from '../auth/sessions';
import { buildServerTestEnv } from './helpers/serverTestEnv';
import { reserveFreePort } from './helpers/freePort';

const require = createRequire(import.meta.url);
const { Client } = require('pg');

let passed = 0;
const failures: string[] = [];
function check(name: string, condition: boolean, detail = ''): void {
  if (condition) passed += 1;
  else failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
}

const DB_URL = (process.env.GHARABI_TEST_DATABASE_URL || '').trim();
const REPO_ROOT = process.cwd();
const ENTRY = join(REPO_ROOT, 'dist', 'server.cjs');
const SESSION_SECRET_VALUE = 'safe-boot-recovery-secret-not-real';
const SESSION_SECRET = crypto.createHash('sha256').update(`gharabi-session:${SESSION_SECRET_VALUE}`).digest();
const OWNER_ID = 'owner-recovery-probe';
const MARKER = `MARKER-${crypto.randomBytes(6).toString('hex')}`;

function sleep(ms: number): Promise<void> { return new Promise((r) => setTimeout(r, ms)); }

async function waitFor(fn: () => Promise<boolean>, timeoutMs = 60_000, intervalMs = 300): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try { if (await fn()) return true; } catch { /* بعد */ }
    await sleep(intervalMs);
  }
  return false;
}

function dbParts(url: string) {
  const u = new URL(url.replace(/^postgres(ql)?:/i, 'postgres:'));
  return {
    host: u.hostname,
    port: Number(u.port || 5432),
    user: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password),
    database: decodeURIComponent(u.pathname.replace(/^\//, '')),
  };
}

async function withClient<T>(fn: (c: any) => Promise<T>): Promise<T> {
  const parts = dbParts(DB_URL);
  const client = new Client({
    ...parts,
    connectionTimeoutMillis: 10_000,
    ssl: /sslmode=disable/i.test(DB_URL) ? false : { rejectUnauthorized: false },
  });
  await client.connect();
  try { return await fn(client); } finally { try { await client.end(); } catch { /* تجاهل */ } }
}

const VALID_STATE = {
  schemaVersion: 16,
  users: [{ id: OWNER_ID, name: 'Probe Owner', email: 'owner-recovery@example.invalid', role: 'owner', roleTitleArabic: 'مالك النظام (Owner)', active: true }],
  workspace: { showroom: { name: 'showroom-probe' }, products: [{ id: MARKER, name: 'منتج اختبار الاستعادة', price: 1 }] },
};

async function resetState(): Promise<void> {
  await withClient(async (c) => {
    await c.query(`CREATE TABLE IF NOT EXISTS gharabi_state (key text PRIMARY KEY, value jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now())`);
    await c.query('DELETE FROM gharabi_state');
  });
}

async function seedState(state: unknown): Promise<string> {
  return withClient(async (c) => {
    await c.query(`CREATE TABLE IF NOT EXISTS gharabi_state (key text PRIMARY KEY, value jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now())`);
    const r = await c.query(
      `INSERT INTO gharabi_state (key, value, updated_at) VALUES ('state', $1::jsonb, now())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()
       RETURNING updated_at`,
      [JSON.stringify(state)],
    );
    return new Date(r.rows[0].updated_at).toISOString();
  });
}

async function readStateRow(): Promise<{ value: any; updatedAt: string } | null> {
  return withClient(async (c) => {
    const r = await c.query(`SELECT value, updated_at FROM gharabi_state WHERE key = 'state'`);
    if (!r.rows.length) return null;
    return { value: r.rows[0].value, updatedAt: new Date(r.rows[0].updated_at).toISOString() };
  });
}

interface ProxyHandle { start: () => Promise<void>; stop: () => Promise<void>; port: number; }

function makeProxy(targetHost: string, targetPort: number, port: number): ProxyHandle {
  let server: net.Server | null = null;
  return {
    port,
    start: () => new Promise<void>((resolve, reject) => {
      if (server) return resolve();
      server = net.createServer((client) => {
        const upstream = net.connect(targetPort, targetHost);
        const close = () => { client.destroy(); upstream.destroy(); };
        client.on('error', close);
        upstream.on('error', close);
        client.pipe(upstream);
        upstream.pipe(client);
      });
      server.once('error', reject);
      server.listen(port, '127.0.0.1', () => resolve());
    }),
    stop: () => new Promise<void>((resolve) => {
      if (!server) return resolve();
      const s = server;
      server = null;
      try { (s as any).closeAllConnections?.(); } catch { /* تجاهل */ }
      s.close(() => resolve());
      setTimeout(resolve, 500);
    }),
  };
}

function startServer(port: number, stateDir: string, dbUrl: string): { proc: ChildProcess; log: () => string } {
  let log = '';
  const env = buildServerTestEnv({
    stateDir,
    prefix: 'gharabi-recovery-env-',
    overrides: {
      PORT: String(port),
      NODE_ENV: 'production',
      APP_URL: `http://127.0.0.1:${port}`,
      SESSION_SECRET: SESSION_SECRET_VALUE,
      OWNER_EMAIL: 'owner-recovery@example.invalid',
      DATABASE_URL: dbUrl,
      PG_TLS_VERIFY: 'off',
      GHARABI_BOOT_RETRY_BASE_MS: '800',
      GHARABI_BOOT_RETRY_CAP_MS: '1200',
    },
  });
  delete env.GEMINI_API_KEY;
  const proc = spawn(process.execPath, [ENTRY], { cwd: REPO_ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  proc.stdout?.on('data', (d) => { log += String(d); });
  proc.stderr?.on('data', (d) => { log += String(d); });
  return { proc, log: () => log };
}

async function stopServer(proc: ChildProcess | null): Promise<void> {
  if (!proc) return;
  try { proc.kill('SIGTERM'); } catch { /* تجاهل */ }
  await sleep(1200);
  if (proc.exitCode === null) { try { proc.kill('SIGKILL'); } catch { /* تجاهل */ } }
}

async function getJson(url: string, headers: Record<string, string> = {}): Promise<{ status: number; body: any }> {
  const res = await fetch(url, { headers });
  const text = await res.text();
  let body: any = null;
  try { body = JSON.parse(text); } catch { body = text; }
  return { status: res.status, body };
}

async function scenarioRecovery(parts: ReturnType<typeof dbParts>): Promise<void> {
  const proxyPort = await reserveFreePort();
  const appPort = await reserveFreePort();
  const base = `http://127.0.0.1:${appPort}`;
  const proxy = makeProxy(parts.host, parts.port, proxyPort);
  const dbUrl = `postgresql://${encodeURIComponent(parts.user)}:${encodeURIComponent(parts.password)}@127.0.0.1:${proxyPort}/${encodeURIComponent(parts.database)}?sslmode=disable`;
  const stateDir = mkdtempSync(join(tmpdir(), 'gharabi-recovery-'));
  let proc: ChildProcess | null = null;

  try {
    await resetState();
    const seededUpdatedAt = await seedState(VALID_STATE);

    // (1) القاعدة غير متاحة (proxy مغلق).
    const app = startServer(appPort, stateDir, dbUrl);
    proc = app.proc;
    const up = await waitFor(async () => (await fetch(`${base}/healthz`)).status === 200, 90_000);
    check('(1) يقلع في الصيانة رغم تعذّر القاعدة', up, app.log().slice(0, 600));
    if (!up) throw new Error('لم يقلع');
    const down = await getJson(`${base}/api/health`);
    check('(1) /api/health=503', down.status === 503, String(down.status));
    check('(1) mode=maintenance', down.body?.mode === 'maintenance', String(down.body?.mode));
    // صيانة الإقلاع تسبق محاولة الاتصال؛ ننتظر استقرار فشل المحاولة الأولى قبل
    // تغيير القاعدة، وإلا قرأ الإقلاع الأول قاعدةً عادت للتوّ.
    const settled = await waitFor(async () => {
      const s = await getJson(`${base}/api/maintenance/status`);
      return s.body?.reason === 'database_unavailable' && Number(s.body?.attempts) >= 1;
    }, 30_000);
    check('(1) استقرت الصيانة بعد فشل المحاولة الأولى', settled, JSON.stringify((await getJson(`${base}/api/maintenance/status`)).body));

    // (2) القاعدة عادت لكن مفتاح الحالة محذوف: يبقى في الصيانة ولا يكتب حالة فارغة.
    await withClient(async (c) => { await c.query('DELETE FROM gharabi_state'); });
    await proxy.start();
    const stayed = await waitFor(async () => {
      const s = await getJson(`${base}/api/maintenance/status`);
      return s.body?.attempts >= 2 && s.body?.active === true;
    }, 30_000);
    check('(2) يبقى في الصيانة عند غياب الحالة', stayed, JSON.stringify((await getJson(`${base}/api/maintenance/status`)).body));
    await sleep(500);
    const stillMissing = await readStateRow();
    check('(2) لم يكتب حالة فارغة فوق القاعدة', stillMissing === null, JSON.stringify(stillMissing)?.slice(0, 120));

    // (3) إعادة الحالة الأصلية => انتقال تلقائي بالحالة الأصلية.
    const restoredUpdatedAt = await seedState(VALID_STATE);
    const recovered = await waitFor(async () => (await fetch(`${base}/api/health`)).status === 200, 60_000);
    check('(3) انتقل لتشغيل كامل بلا restart يدوي', recovered, (await getJson(`${base}/api/health`)).status + ' ' + app.log().slice(-500));
    const hz = await getJson(`${base}/healthz`);
    check('(3) /healthz mode=ready', hz.body?.mode === 'ready', String(hz.body?.mode));
    const st = await getJson(`${base}/api/maintenance/status`);
    check('(3) active=false و recoveredAt موجود', st.body?.active === false && typeof st.body?.recoveredAt === 'string', JSON.stringify(st.body));

    // الحالة الأصلية وصلت للذاكرة: تصدير المالك يحمل علامتنا.
    const token = signSession({ uid: OWNER_ID, iat: Date.now(), exp: Date.now() + 60_000, sid: crypto.randomUUID() }, SESSION_SECRET);
    const exp = await fetch(`${base}/api/owner/state-export`, { headers: { authorization: `Bearer ${token}` } });
    check('(3) تصدير الحالة متاح للمالك بعد الاستعادة', exp.status === 200, String(exp.status));
    const raw = Buffer.from(await exp.arrayBuffer());
    let text = '';
    try { text = gunzipSync(raw).toString('utf8'); } catch { text = raw.toString('utf8'); }
    check('(3) الحالة المحمّلة هي الأصلية (علامة المنتج موجودة)', text.includes(MARKER), text.slice(0, 200));

    // لا كتابة فوق صف الحالة الأصلي.
    const row = await readStateRow();
    check('(3) لم يُكتب فوق صف الحالة (updated_at ثابت)', row?.updatedAt === restoredUpdatedAt, `${row?.updatedAt} ≠ ${restoredUpdatedAt}`);
    check('(3) الصف ما زال يحمل العلامة', JSON.stringify(row?.value).includes(MARKER));
    check('(3) سجل يعلن الاستعادة', app.log().includes('full_operation_restored'), app.log().slice(-400));
    void seededUpdatedAt;
  } finally {
    await stopServer(proc);
    await proxy.stop();
    rmSync(stateDir, { recursive: true, force: true });
  }
}

async function scenarioCorrupt(parts: ReturnType<typeof dbParts>): Promise<void> {
  const proxyPort = await reserveFreePort();
  const appPort = await reserveFreePort();
  const base = `http://127.0.0.1:${appPort}`;
  const proxy = makeProxy(parts.host, parts.port, proxyPort);
  const dbUrl = `postgresql://${encodeURIComponent(parts.user)}:${encodeURIComponent(parts.password)}@127.0.0.1:${proxyPort}/${encodeURIComponent(parts.database)}?sslmode=disable`;
  const stateDir = mkdtempSync(join(tmpdir(), 'gharabi-corrupt-'));
  let proc: ChildProcess | null = null;

  try {
    await proxy.start();
    const corrupt = { workspace: 'not-an-object' };
    const updatedAt = await seedState(corrupt);
    const app = startServer(appPort, stateDir, dbUrl);
    proc = app.proc;
    const up = await waitFor(async () => (await fetch(`${base}/healthz`)).status === 200, 90_000);
    check('(4) يقلع في الصيانة عند حالة تالفة', up, app.log().slice(0, 600));
    await sleep(2500);
    const health = await getJson(`${base}/api/health`);
    check('(4) يبقى 503 (لا يُعلن جاهزية)', health.status === 503, String(health.status));
    check('(4) السبب state_corrupt:workspace', String(health.body?.database?.failure?.code).includes('state_corrupt'), String(health.body?.database?.failure?.code));
    const row = await readStateRow();
    check('(4) لم يُستبدل الصف التالف بحالة افتراضية', row?.updatedAt === updatedAt && row?.value?.workspace === 'not-an-object', JSON.stringify(row)?.slice(0, 160));
  } finally {
    await stopServer(proc);
    await proxy.stop();
    rmSync(stateDir, { recursive: true, force: true });
  }
}

async function main(): Promise<void> {
  if (!DB_URL) {
    console.log('↷ تخطٍّ: GHARABI_TEST_DATABASE_URL غير مضبوط (اختبار استعادة Postgres حقيقي).');
    return;
  }
  if (!existsSync(ENTRY)) {
    console.error('dist/server.cjs غير موجود — شغّل npm run build أولاً.');
    process.exit(1);
  }
  const parts = dbParts(DB_URL);
  try {
    await scenarioRecovery(parts);
    await scenarioCorrupt(parts);
  } finally {
    try { await resetState(); } catch { /* تجاهل */ }
  }

  if (failures.length) {
    console.error(`\n✗ فشل ${failures.length} فحصاً من ${passed + failures.length}:`);
    for (const f of failures) console.error(`  - ${f}`);
    process.exit(1);
  }
  console.log(`✓ نجحت ${passed} فحصاً: صيانة → غياب حالة (fail-closed) → استعادة تلقائية بالحالة الأصلية → حالة تالفة تبقى محمية.`);
}

main().catch((error) => {
  console.error('✗ انهار اختبار الاستعادة:', error?.message || error);
  process.exit(1);
});
