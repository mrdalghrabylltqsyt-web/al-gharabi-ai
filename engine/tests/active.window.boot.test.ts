/**
 * إقلاع حقيقي داخل نافذة العمل 08:00–24:00 بغداد وخارجها.
 *
 * يثبت على خادم فعلي (tsx server.ts) لا على نص المصدر فقط:
 *  - الإقلاع داخل النافذة: `/api/owner/neon-budget` يعلن active=true، ومؤقّت flush بدأ.
 *  - الإقلاع خارجها (webhook ليلي أيقظ Render): active=false، ومؤقّت flush لم يبدأ،
 *    والخدمة تبقى تخدم الطلبات (ليست في صيانة) لأن الوارد لا يُحجب.
 *  - الحد التالي مُسلَّح صراحةً: إغلاق إن كنا داخل النافذة، وفتح إن كنا خارجها.
 */

import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildServerTestEnv } from './helpers/serverTestEnv';
import { reserveFreePort } from './helpers/freePort';

let passed = 0;
const failures: string[] = [];
function check(name: string, condition: boolean, detail = ''): void {
  if (condition) passed += 1;
  else failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
}
function group(title: string): void { console.log(`\n▸ ${title}`); }

const REPO_ROOT = process.cwd();
const tsxCli = join(REPO_ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
const serverEntry = join(REPO_ROOT, 'server.ts');
const OWNER_EMAIL = 'owner-active-window-boot@example.invalid';
const SECRET = 'active-window-boot-secret-not-real';
const TOKEN = 'active-window-boot-token-0001';

function startApp(port: number, dir: string, startUtcHour: number, endUtcHour: number): { proc: ChildProcess; log: () => string } {
  let log = '';
  const env = buildServerTestEnv({
    stateDir: dir,
    prefix: 'gharabi-aw-boot-',
    overrides: {
      PORT: String(port), NODE_ENV: 'production', OWNER_EMAIL, SESSION_SECRET: SECRET,
      GHARABI_PREVIEW_TOKEN: TOKEN, APP_URL: `http://127.0.0.1:${port}`,
      GHARABI_ACTIVE_WINDOW_ENABLED: 'true',
      GHARABI_ACTIVE_WINDOW_START_UTC: String(startUtcHour),
      GHARABI_ACTIVE_WINDOW_END_UTC: String(endUtcHour),
      // لا نداء Neon حقيقي من اختبار الإقلاع.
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
    await new Promise((r) => setTimeout(r, 400));
  }
  return false;
}

async function waitForExit(proc: ChildProcess, timeoutMs = 12_000): Promise<number | null> {
  if (proc.exitCode !== null || proc.signalCode !== null) return proc.exitCode;
  return Promise.race([
    new Promise<number | null>((resolve) => proc.once('exit', (code) => resolve(code))),
    new Promise<number | null>((resolve) => { const t = setTimeout(() => resolve(proc.exitCode), timeoutMs); t.unref?.(); }),
  ]);
}

/** نافذة تشمل الساعة الحالية (داخل) أو تستبعدها (خارج) — بلا انتظار أي حد. */
function windowHours(inside: boolean, nowMs = Date.now()): { start: number; end: number } {
  const hour = new Date(nowMs).getUTCHours();
  const start = ((hour + (inside ? -1 : 2)) % 24 + 24) % 24;
  const end = ((hour + (inside ? 2 : 3)) % 24 + 24) % 24;
  return { start, end };
}

async function bootCase(inside: boolean): Promise<void> {
  group(inside ? '1) إقلاع داخل النافذة' : '2) إقلاع خارج النافذة');
  const PORT = await reserveFreePort();
  const base = `http://127.0.0.1:${PORT}`;
  const dir = mkdtempSync(join(tmpdir(), 'gharabi-aw-boot-'));
  const { start, end } = windowHours(inside);
  let app: { proc: ChildProcess; log: () => string } | null = null;
  try {
    app = startApp(PORT, dir, start, end);
    check('الخادم يقلع ويخدم الصحة', await waitForHealth(base), app.log().slice(0, 400));

    const login = await fetch(`${base}/api/auth/preview-login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: TOKEN }),
    });
    const ownerToken: string = (await login.json()).token || '';
    check('جلسة المالك متاحة', Boolean(ownerToken), `status=${login.status}`);

    const res = await fetch(`${base}/api/owner/neon-budget`, { headers: { Authorization: `Bearer ${ownerToken}` } });
    const body: any = await res.json().catch(() => ({}));
    check('مسار الميزانية/النافذة يرد للمالك', res.status === 200 && body?.success === true, `status=${res.status}`);
    const w = body?.window || {};
    check(`★ النافذة المعلنة ${inside ? 'مفتوحة' : 'مغلقة'} فعلاً`, w.active === inside, JSON.stringify(w));
    check('★ الحد التالي مُسلَّح', Number.isFinite(w.nextBoundaryAtMs) && w.nextBoundaryAtMs > Date.now(), String(w.nextBoundaryAtMs));
    check(
      `★ الحد التالي ${inside ? 'إغلاق' : 'فتح'}`,
      w.nextBoundaryOpening === !inside,
      `opening=${w.nextBoundaryOpening}`,
    );
    check('الوصف العربي يذكر بغداد', String(w.labelAr || '').includes('بتوقيت بغداد'), String(w.labelAr));
    check('الخادم ليس في صيانة (الوارد يُخدم خارج النافذة أيضاً)', res.status === 200);

    const text = app.log();
    check('سطر النافذة مكتوب عند الإقلاع', text.includes('[window] active window'), text.slice(-500));
    check(`★ الحالة المكتوبة ${inside ? 'OPEN' : 'CLOSED'}`, text.includes(`currently ${inside ? 'OPEN' : 'CLOSED'}`), text.slice(-500));
    check(
      inside ? '★ داخل النافذة: مؤقّت flush بدأ' : '★ خارج النافذة: مؤقّت flush لم يبدأ',
      inside ? !text.includes('paused outside active window') : text.includes('paused outside active window'),
      text.slice(-500),
    );

    app.proc.kill('SIGTERM');
    const code = await waitForExit(app.proc);
    check('إغلاق نظيف برمز 0', code === 0, `code=${code}`);
    app = null;
  } finally {
    if (app) { try { app.proc.kill('SIGKILL'); } catch { /* */ } }
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* */ }
  }
}

async function main(): Promise<void> {
  await bootCase(true);
  await bootCase(false);
  console.log('\n' + '='.repeat(64));
  if (failures.length) {
    console.error(`FAILED: ${failures.length} — passed ${passed}`);
    for (const f of failures) console.error('  ✗ ' + f);
    process.exit(1);
  }
  console.log(`PASSED: ${passed} active-window-boot checks`);
}

main().catch((e) => { console.error(e); process.exit(1); });
