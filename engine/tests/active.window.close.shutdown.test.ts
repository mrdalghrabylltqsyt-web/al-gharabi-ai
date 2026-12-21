/**
 * SIGTERM قرب إغلاق نافذة العمل لا يفقد كتابة معلّقة.
 *
 * يشغّل الخادم الحقيقي بنافذة تنتهي عند الدقيقة التالية (دقة الدقيقة في
 * engine/ops/activeWindow.ts)، يكتب كتابة مالك قبل الإغلاق بلحظات، ينتظر سطر
 * `[window] CLOSED`، ثم يرسل SIGTERM فوراً — أي أن الإغلاق الدوري وإغلاق
 * العملية يتسابقان. يثبت أن الكتابة وصلت القرص وأن الخروج نظيف ≤10 ثوانٍ.
 */

import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildServerTestEnv } from './helpers/serverTestEnv';
import { reserveFreePort } from './helpers/freePort';
import { PendingFlushQueue } from '../ops/pendingFlush';

let passed = 0;
const failures: string[] = [];
function check(name: string, condition: boolean, detail = ''): void {
  if (condition) passed += 1;
  else failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
}

const REPO_ROOT = process.cwd();
const tsxCli = join(REPO_ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
const serverEntry = join(REPO_ROOT, 'server.ts');
const OWNER_EMAIL = 'owner-window-close@example.invalid';
const SECRET = 'window-close-secret-not-real';
const TOKEN = 'window-close-token-0001';
const USER_EMAIL = 'window-close-pending@example.invalid';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, Math.max(0, ms)));

function hoursOfUtcMs(ms: number): number {
  const d = new Date(ms);
  return (d.getUTCHours() * 60 + d.getUTCMinutes()) / 60;
}

function startApp(port: number, dir: string, startUtcHour: number, endUtcHour: number): { proc: ChildProcess; log: () => string } {
  let log = '';
  const env = buildServerTestEnv({
    stateDir: dir,
    prefix: 'gharabi-window-close-',
    overrides: {
      PORT: String(port), NODE_ENV: 'production', OWNER_EMAIL, SESSION_SECRET: SECRET,
      GHARABI_PREVIEW_TOKEN: TOKEN, APP_URL: `http://127.0.0.1:${port}`,
      GHARABI_ACTIVE_WINDOW_ENABLED: 'true',
      GHARABI_ACTIVE_WINDOW_START_UTC: String(startUtcHour),
      GHARABI_ACTIVE_WINDOW_END_UTC: String(endUtcHour),
      NEON_API_KEY: undefined, NEON_PROJECT_ID: undefined,
    },
  });
  const proc = spawn(process.execPath, [tsxCli, serverEntry], { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'] });
  proc.stdout?.on('data', (d) => (log += String(d)));
  proc.stderr?.on('data', (d) => (log += String(d)));
  return { proc, log: () => log };
}

async function waitForHealth(base: string, timeoutMs = 40_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try { const r = await fetch(`${base}/api/health`); if (r.status > 0) return true; } catch { /* لم يقلع */ }
    await sleep(300);
  }
  return false;
}

async function waitForLog(app: { log: () => string }, needle: string, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (app.log().includes(needle)) return true;
    await sleep(100);
  }
  return app.log().includes(needle);
}

async function main(): Promise<void> {
  // الوحدة الصافية: الطابور يحتفظ بالمعلّق عند فشل الكتابة ويُفرّغه لاحقاً — لا إسقاط.
  {
    const written: string[] = [];
    let failNext = true;
    const q = new PendingFlushQueue<string>(async (key, value) => {
      if (failNext) { failNext = false; throw Object.assign(new Error('53000'), { code: '53000' }); }
      written.push(`${key}:${value}`);
    });
    q.enqueue('k', 'v');
    const first = await q.flush(1);
    check('★ فشل الكتابة يُبقي المعلّق (لا إسقاط)', first.failed === 1 && q.size() === 1 && q.lastFailure()?.code === '53000', JSON.stringify({ first, size: q.size() }));
    const second = await q.flush(2);
    check('★ flush التالي يكتب المعلّق مرة واحدة', second.written === 1 && q.size() === 0 && written.join(',') === 'k:v', JSON.stringify({ second, written }));
  }

  const PORT = await reserveFreePort();
  const base = `http://127.0.0.1:${PORT}`;
  const dir = mkdtempSync(join(tmpdir(), 'gharabi-window-close-'));
  // أقرب دقيقة كاملة تبعد ≥20 ثانية: يتّسع الإقلاع، ويقع الإغلاق داخل عمر الاختبار.
  const closeAtMs = Math.ceil((Date.now() + 20_000) / 60_000) * 60_000;
  const endUtcHour = hoursOfUtcMs(closeAtMs);
  const startUtcHour = (endUtcHour + 23) % 24; // نافذة ساعة واحدة تنتهي عند closeAt
  let app: { proc: ChildProcess; log: () => string } | null = null;
  try {
    app = startApp(PORT, dir, startUtcHour, endUtcHour);
    check('الخادم يقلع', await waitForHealth(base), app.log().slice(0, 400));

    const login = await fetch(`${base}/api/auth/preview-login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: TOKEN }),
    });
    const ownerToken: string = (await login.json()).token || '';
    check('جلسة المالك متاحة', Boolean(ownerToken), `status=${login.status}`);

    const before = await fetch(`${base}/api/owner/neon-budget`, { headers: { Authorization: `Bearer ${ownerToken}` } });
    const beforeBody: any = await before.json().catch(() => ({}));
    check('النافذة مفتوحة قبل الإغلاق', beforeBody?.window?.active === true, JSON.stringify(beforeBody?.window));
    check(
      'الحد التالي هو لحظة الإغلاق المحسوبة',
      Math.abs(Number(beforeBody?.window?.nextBoundaryAtMs) - closeAtMs) <= 90_000,
      `${beforeBody?.window?.nextBoundaryAtMs} vs ${closeAtMs}`,
    );

    // كتابة مالك قبل الإغلاق بلحظات: persistState غير منتظرة فتبقى معلّقة.
    await sleep(closeAtMs - Date.now() - 1500);
    const created = await fetch(`${base}/api/users`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({ name: 'كتابة عند الإغلاق', email: USER_EMAIL, role: 'staff' }),
    });
    check('كتابة المالك قبل الإغلاق تنجح', created.status === 200, `status=${created.status}`);

    const closed = await waitForLog(app, '[window] CLOSED', 20_000);
    check('★ الإغلاق الدوري وقع', closed === true, app.log().slice(-800));

    // SIGTERM فور الإغلاق: الإغلاق الدوري بدأ (تجديد رموز/تفريغ) وإغلاق العملية يتسابقان.
    const exitPromise = new Promise<number | null>((resolve) => {
      if (app!.proc.exitCode !== null || app!.proc.signalCode !== null) return resolve(app!.proc.exitCode);
      app!.proc.once('exit', (code) => resolve(code));
    });
    const startedAt = Date.now();
    app.proc.kill('SIGTERM');
    const exitCode: number | null = await Promise.race([
      exitPromise,
      new Promise<number | null>((resolve) => { const t = setTimeout(() => resolve(app ? app.proc.exitCode : null), 12_000); t.unref?.(); }),
    ]);
    if (exitCode !== 0) console.error('[window-close server log]\n' + app.log().slice(-1500));
    check('★ خروج نظيف برمز 0', exitCode === 0, `code=${exitCode}`);
    check('★ الخروج ≤10 ثوانٍ', Date.now() - startedAt <= 10_500, `ms=${Date.now() - startedAt}`);
    app = null;

    const stateFile = join(dir, '.gharabi-state.json');
    const stateText = existsSync(stateFile) ? readFileSync(stateFile, 'utf8') : '';
    check('★ الكتابة المعلّقة لم تُفقد عند تزامن الإغلاق مع SIGTERM', stateText.includes(USER_EMAIL));
  } finally {
    if (app) { try { app.proc.kill('SIGKILL'); } catch { /* */ } }
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* */ }
  }

  console.log('\n' + '='.repeat(64));
  if (failures.length) {
    console.error(`FAILED: ${failures.length} — passed ${passed}`);
    for (const f of failures) console.error('  ✗ ' + f);
    process.exit(1);
  }
  console.log(`PASSED: ${passed} active-window-close checks`);
}

main().catch((e) => { console.error(e); process.exit(1); });
