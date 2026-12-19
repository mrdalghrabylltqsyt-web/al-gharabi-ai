/**
 * فصل liveness عن readiness:
 * - /healthz يجب أن يبقى 200 ما دامت العملية تستجيب، حتى لو فشل التخزين كلياً.
 * - /api/health هو فحص الجاهزية، ويجب أن يعيد 503 عند فشل الكتابة/الخزن.
 *
 * الاختبار يشغّل خادماً حقيقياً بمجلد حالة غير قابل للكتابة (/dev/null/...)
 * فلا يحتاج قاعدة بيانات ولا مزوداً. هذا هو fault injection المطلوب: فشل حفظ
 * حقيقي، ثم نثبت أن liveness لم يسقط.
 */

import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { reserveFreePort } from './helpers/freePort';

let passed = 0;
const failures: string[] = [];
function check(name: string, condition: boolean, detail = ''): void {
  if (condition) passed += 1;
  else failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
}

const REPO_ROOT = process.cwd();
const tsxCli = join(REPO_ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
const serverEntry = join(REPO_ROOT, 'server.ts');
const PORT = await reserveFreePort();
const BASE = `http://127.0.0.1:${PORT}`;
const PREVIEW_TOKEN = randomBytes(24).toString('hex');
const SESSION_SECRET = 'health-liveness-test-secret-not-real';
// /dev/null ملف وليس مجلداً: mkdir/write يفشلان فعلياً، فتصبح الكتابة فاشلة.
const UNWRITABLE_STATE_DIR = '/dev/null/gharabi-liveness-test';

let proc: ChildProcess | null = null;
let log = '';

function startApp(): void {
  log = '';
  const env: Record<string, string> = {
    ...(process.env as Record<string, string>),
    PORT: String(PORT), NODE_ENV: 'production', APP_URL: BASE,
    STATE_DIR: UNWRITABLE_STATE_DIR, GHARABI_PREVIEW_TOKEN: PREVIEW_TOKEN, SESSION_SECRET,
  };
  delete env.GEMINI_API_KEY;
  delete env.DATABASE_URL;
  proc = spawn(process.execPath, [tsxCli, serverEntry], { cwd: REPO_ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  proc.stdout?.on('data', (d) => (log += String(d)));
  proc.stderr?.on('data', (d) => (log += String(d)));
}

async function waitForLiveness(timeoutMs = 180_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try { if ((await fetch(`${BASE}/healthz`)).ok) return true; } catch { /* لم يقلع بعد */ }
    await new Promise((r) => setTimeout(r, 400));
  }
  return false;
}

async function stop(): Promise<void> {
  if (!proc) return;
  try { proc.kill('SIGTERM'); } catch { /* تجاهل */ }
  await new Promise((r) => setTimeout(r, 900));
  try { proc.kill('SIGKILL'); } catch { /* تجاهل */ }
}

async function run(): Promise<void> {
  if (!existsSync(tsxCli)) { console.error('tsx CLI غير موجود — شغّل npm install أولاً.'); process.exit(1); }
  startApp();
  try {
    const up = await waitForLiveness();
    check('الخادم يقلع رغم مجلد الحالة غير القابل للكتابة', up, log.slice(0, 500));
    if (!up) throw new Error('الخادم لم يبدأ');

    console.log('\n▸ 1) /healthz liveness مستقل عن التخزين');
    const liveRes = await fetch(`${BASE}/healthz`);
    const live = await liveRes.json();
    check('/healthz يعيد 200 عند فشل الحفظ', liveRes.status === 200, String(liveRes.status));
    check('/healthz يعلن alive', live.status === 'alive', String(live.status));
    check('/healthz لا يحمل أي حقل تخزين', !('storage' in live) && !('persist' in live) && !('failStreak' in live));
    check('/healthz لا يحمل أي سرّ', !JSON.stringify(live).includes(PREVIEW_TOKEN) && !JSON.stringify(live).includes(SESSION_SECRET));

    console.log('\n▸ 2) /api/health readiness يسقط عند فشل التخزين');
    const readyRes = await fetch(`${BASE}/api/health`);
    const ready = await readyRes.json();
    check('/api/health يعيد 503 عند فشل الخزن/الحفظ', readyRes.status === 503, String(readyRes.status));
    check('/api/health يعلن degraded', ready.status === 'degraded', String(ready.status));
    check('/api/health يعلن فشل الثبات', ready.persistence?.healthy === false, JSON.stringify(ready.persistence || {}).slice(0, 200));
    check('/api/health يعلن failStreak وlastSuccessfulPersistAt', typeof ready.persistence?.persist?.failStreak === 'number' && 'lastSuccessfulPersistAt' in (ready.persistence?.persist || {}), JSON.stringify(ready.persistence?.persist || {}).slice(0, 200));
    check('/api/health يعلن attempted/succeeded/failed', ['attempted', 'succeeded', 'failed'].every((k) => typeof ready.persistence?.persist?.[k] === 'number'));

    console.log('\n▸ 3) المسارات العامة الأخرى لا تتأثر');
    const rootRes = await fetch(`${BASE}/`);
    check('الصفحة الرئيسية تبقى متاحة (ليست 5xx)', rootRes.status < 500, String(rootRes.status));
  } finally {
    await stop();
  }

  console.log(`\n=== health liveness: ${passed} passed, ${failures.length} failed ===`);
  if (failures.length) {
    for (const f of failures) console.error(`FAIL: ${f}`);
    process.exit(1);
  }
}

await run();
