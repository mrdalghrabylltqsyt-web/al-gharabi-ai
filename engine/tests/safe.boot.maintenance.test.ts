/**
 * وضع الصيانة الآمن — على النسخة المبنية `dist/server.cjs` بقاعدة وهمية غير متاحة.
 *
 * يُثبت فعلياً:
 * (أ) القاعدة غير متاحة => العملية تقلع وتبقى حيّة: /healthz=200 mode=maintenance،
 *     و/api/health=503 بسببه المنقّى، ولا انهيار ولا حلقة إعادة تشغيل.
 * (ب) لا كتابة إلى أي مخزن، ولا مؤقتات/مراقبين/أتمتة، ولا أي تنفيذ خارجي:
 *     كل مسار API آخر يُرفض 503 MAINTENANCE_MODE قبل معالجته، ومجلد الحالة يبقى فارغاً.
 * كما يثبت أن التشخيص الكامل يظهر (code/host/attempts) بلا رابط اتصال ولا كلمة مرور.
 *
 * يتطلب `npm run build` أولاً (مثل اختبار runtime smoke).
 */

import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import crypto from 'node:crypto';
import { signSession } from '../auth/sessions';
import { buildServerTestEnv } from './helpers/serverTestEnv';
import { reserveFreePort } from './helpers/freePort';

let passed = 0;
const failures: string[] = [];
function check(name: string, condition: boolean, detail = ''): void {
  if (condition) passed += 1;
  else failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
}

const REPO_ROOT = process.cwd();
const ENTRY = join(REPO_ROOT, 'dist', 'server.cjs');
const SECRET = 'safe-boot-test-secret-not-real';
// مضيف غير موجود فعلياً + منفذ مغلق: فشل اتصال حقيقي وسريع (ECONNREFUSED/ENOTFOUND).
// كلمة المرور هنا اختبارية ويجب ألا تظهر في أي سجل أو استجابة.
const FAKE_DB_PASSWORD = 'probe-password-should-never-appear';
const FAKE_DB = `postgresql://gharabi_probe:${FAKE_DB_PASSWORD}@127.0.0.1:1/gharabi?sslmode=disable`;

async function waitFor(checkFn: () => Promise<boolean>, timeoutMs = 90_000, intervalMs = 300): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try { if (await checkFn()) return true; } catch { /* لم يقلع بعد */ }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  return false;
}

async function main(): Promise<void> {
  if (!existsSync(ENTRY)) {
    console.error('dist/server.cjs غير موجود — شغّل npm run build أولاً.');
    process.exit(1);
  }
  const stateDir = mkdtempSync(join(tmpdir(), 'gharabi-safe-boot-'));
  const port = await reserveFreePort();
  const base = `http://127.0.0.1:${port}`;
  let log = '';
  let proc: ChildProcess | null = null;

  try {
    const env = buildServerTestEnv({
      stateDir,
      prefix: 'gharabi-safe-boot-env-',
      overrides: {
        PORT: String(port),
        NODE_ENV: 'production',
        APP_URL: base,
        SESSION_SECRET: SECRET,
        OWNER_EMAIL: 'owner-safe-boot@example.invalid',
        DATABASE_URL: FAKE_DB,
        PG_TLS_VERIFY: 'off',
        // لا محاولة ثانية أثناء الاختبار: نريد قياس حالة الصيانة الثابتة.
        GHARABI_BOOT_RETRY_BASE_MS: '600000',
        GHARABI_BOOT_RETRY_CAP_MS: '600000',
      },
    });
    delete env.GEMINI_API_KEY;
    const spawnAt = Date.now();
    proc = spawn(process.execPath, [ENTRY], { cwd: REPO_ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
    proc.stdout?.on('data', (d) => { log += String(d); });
    proc.stderr?.on('data', (d) => { log += String(d); });

    const up = await waitFor(async () => {
      const r = await fetch(`${base}/healthz`);
      return r.status === 200;
    });
    const firstHealthzMs = Date.now() - spawnAt;
    check('(أ) الخدمة تقلع رغم تعذّر القاعدة', up, log.slice(0, 800));
    check('(أ) العملية لم تنهَر', proc.exitCode === null && proc.signalCode === null, `exit=${proc.exitCode} signal=${proc.signalCode}`);
    if (!up) throw new Error('الخادم لم يقلع في وضع الصيانة');

    // صيانة الإقلاع تُعلن `booting` ثم تتحول لحالة الفشل الحقيقية بعد أول محاولة اتصال.
    const settled = await waitFor(async () => {
      const r = await fetch(`${base}/api/maintenance/status`);
      const b: any = await r.json();
      return b?.reason === 'database_unavailable' && Boolean(b?.failure?.code) && typeof b?.nextRetryAt === 'string';
    }, 60_000);
    check('(أ) صيانة الإقلاع تتحول لحالة الفشل الحقيقية', settled, log.slice(0, 800));

    // ── liveness ──
    const hzRes = await fetch(`${base}/healthz`);
    const hz: any = await hzRes.json();
    check('(أ) /healthz = 200', hzRes.status === 200, String(hzRes.status));
    check('(أ) /healthz mode=maintenance', hz.mode === 'maintenance', String(hz.mode));
    check('(أ) /healthz status=alive', hz.status === 'alive', String(hz.status));

    // ── readiness ──
    const healthRes = await fetch(`${base}/api/health`);
    const healthText = await healthRes.text();
    let health: any = null;
    try { health = JSON.parse(healthText); } catch { /* يُفحص أدناه */ }
    check('(أ) /api/health = 503', healthRes.status === 503, String(healthRes.status));
    check('(أ) /api/health status=maintenance', health?.status === 'maintenance', String(health?.status));
    check('(أ) /api/health يعلن القاعدة غير متاحة', health?.database?.available === false && health?.database?.reason === 'database_unavailable', JSON.stringify(health?.database?.reason));
    check('(أ) التشخيص يحمل الرمز', typeof health?.database?.failure?.code === 'string' && health.database.failure.code.length > 0, String(health?.database?.failure?.code));
    check('(أ) التشخيص يحمل المضيف بلا كلمة مرور', health?.database?.failure?.target?.host === '127.0.0.1', JSON.stringify(health?.database?.failure?.target));
    check('(أ) التشخيص يحمل عدد المحاولات', Number(health?.database?.failure?.connectAttempts) >= 1, String(health?.database?.failure?.connectAttempts));

    // ── (هـ) المنفذ يُفتح قبل أي محاولة اتصال بالقاعدة ──
    const connectDurationMs = Number(health?.database?.failure?.durationMs || 0);
    check('(هـ) /healthz استجاب 200 قبل انتهاء محاولة الاتصال بالقاعدة', up && firstHealthzMs < connectDurationMs, `${firstHealthzMs}ms < ${connectDurationMs}ms`);
    check('(هـ) المنفذ استجاب خلال ثوانٍ من الإقلاع', firstHealthzMs < 10_000, `${firstHealthzMs}ms`);
    const listenIdx = log.indexOf('running on http://0.0.0.0:');
    const bootIdx = log.indexOf('[boot] maintenance_mode');
    check('(هـ) سجل: الاستماع سبق محاولة الاتصال', listenIdx >= 0 && bootIdx > listenIdx, `listen@${listenIdx} boot@${bootIdx}`);

    // ── status العامة للمالك ──
    const stRes = await fetch(`${base}/api/maintenance/status`);
    const st: any = await stRes.json();
    check('حالة الصيانة العامة متاحة بلا مصادقة', stRes.status === 200 && st.active === true, `${stRes.status}/${st?.active}`);
    check('حالة الصيانة تعرض محاولة قادمة', typeof st.nextRetryAt === 'string' && st.nextRetryAt.length > 0, String(st.nextRetryAt));

    // ── لا سرّ ولا رابط اتصال في أي استجابة ──
    const allBodies = `${healthText}\n${JSON.stringify(st)}`;
    check('لا كلمة مرور في الاستجابات', !allBodies.includes(FAKE_DB_PASSWORD));
    check('لا رابط اتصال في الاستجابات', !/postgres(ql)?:\/\//i.test(allBodies));
    check('لا كلمة مرور في السجل', !log.includes(FAKE_DB_PASSWORD));
    check('لا رابط اتصال في السجل', !/postgres(ql)?:\/\//i.test(log));

    // ── (ب) لا تنفيذ خارجي ولا كتابة: كل API آخر مرفوض قبل المعالجة ──
    const postRes = await fetch(`${base}/api/auth/google`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    const postBody: any = await postRes.json().catch(() => null);
    check('(ب) POST /api مرفوض 503', postRes.status === 503, String(postRes.status));
    check('(ب) رمز الرفض MAINTENANCE_MODE', postBody?.code === 'MAINTENANCE_MODE', String(postBody?.code));

    const getApi = await fetch(`${base}/api/posts`);
    check('(ب) GET /api مرفوض 503 (لا قراءة حالة فارغة)', getApi.status === 503, String(getApi.status));

    const ownerRead = await fetch(`${base}/api/owner/storage-diagnostics`);
    check('(ب) مسار المالك العادي مرفوض 503 في الصيانة', ownerRead.status === 503, String(ownerRead.status));

    // ── تشخيص المالك للقراءة فقط: يحتاج جلسة مالك موقّعة، ولا يكتب شيئاً ──
    const diagNoAuth = await fetch(`${base}/api/maintenance/diagnostics`);
    check('تشخيص المالك بلا جلسة = 401', diagNoAuth.status === 401, String(diagNoAuth.status));
    const secret = crypto.createHash('sha256').update(`gharabi-session:${SECRET}`).digest();
    const ownerToken = signSession({ uid: 'owner', iat: Date.now(), exp: Date.now() + 3_600_000, sid: crypto.randomUUID() }, secret);
    const diagRes = await fetch(`${base}/api/maintenance/diagnostics`, { headers: { authorization: `Bearer ${ownerToken}` } });
    const diagText = await diagRes.text();
    let diag: any = null;
    try { diag = JSON.parse(diagText); } catch { /* يُفحص أدناه */ }
    check('تشخيص المالك بجلسة صالحة = 200', diagRes.status === 200, `${diagRes.status} ${diagText.slice(0, 200)}`);
    check('تشخيص المالك readOnly=true', diag?.readOnly === true, String(diag?.readOnly));
    check('تشخيص المالك mode=maintenance', diag?.mode === 'maintenance', String(diag?.mode));
    check('تشخيص المالك يعرض المضيف بلا كلمة مرور', diag?.target?.host === '127.0.0.1' && !JSON.stringify(diag).includes(FAKE_DB_PASSWORD), JSON.stringify(diag?.target));
    check('تشخيص المالك بلا رابط اتصال', !/postgres(ql)?:\/\//i.test(diagText), diagText.slice(0, 200));

    // ── الواجهة تبقى متاحة مع اللافتة ──
    const ui = await fetch(`${base}/`);
    const uiHtml = await ui.text();
    check('الواجهة تُخدَم في الصيانة', ui.status === 200 && /<div id="root"|<html/i.test(uiHtml), String(ui.status));

    // ── لا مؤقتات/مراقبين/أتمتة ──
    check('(ب) لا تشغيل لخدمات الخلفية', !log.includes('Commercial Brain disabled by default'), 'ظهر سطر بدء الأتمتة');
    check('(ب) لا انتقال وهمي للتشغيل الكامل', !log.includes('full_operation_restored'));
    check('(ب) سجل يعلن الصيانة صراحةً', log.includes('SAFE MAINTENANCE MODE') || log.includes('maintenance_mode'), log.slice(0, 500));
    check('(ب) سطر تشخيص [boot] موجود', log.includes('[boot] maintenance_mode'), log.slice(0, 500));

    // ── لا كتابة إلى أي مخزن ──
    const files = readdirSync(stateDir).filter((f) => f !== 'lost+found');
    check('(ب) مجلد الحالة فارغ تماماً (لا كتابة)', files.length === 0, files.join(', '));
  } finally {
    if (proc) {
      try { proc.kill('SIGTERM'); } catch { /* تجاهل */ }
      await new Promise((r) => setTimeout(r, 1500));
      if (proc.exitCode === null) { try { proc.kill('SIGKILL'); } catch { /* تجاهل */ } }
    }
    rmSync(stateDir, { recursive: true, force: true });
  }

  if (failures.length) {
    console.error(`\n✗ فشل ${failures.length} فحصاً من ${passed + failures.length}:`);
    for (const f of failures) console.error(`  - ${f}`);
    process.exit(1);
  }
  console.log(`✓ نجحت ${passed} فحصاً: وضع الصيانة الآمن على dist/server.cjs بقاعدة غير متاحة.`);
}

main().catch((error) => {
  console.error('✗ انهار اختبار الصيانة:', error?.message || error);
  process.exit(1);
});
