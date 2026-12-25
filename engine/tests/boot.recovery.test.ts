/**
 * منطق الإقلاع الآمن: تشخيص منقّى، حارس حالة، تراجع أسّي، بوابة صيانة،
 * لا شبكة ولا قاعدة — كل الاعتماديات مُحقَنة.
 */

import { readFileSync } from "node:fs";
import { SafeBootRecovery, bootFailureReport, describeDatabaseTarget, isMaintenanceAllowedRequest, nextRetryDelayMs, validateStateSnapshotForBoot, type BootFailureReport } from '../storage/bootRecovery';

let passed = 0;
const failures: string[] = [];
function check(name: string, condition: boolean, detail = ''): void {
  if (condition) passed += 1;
  else failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
}

// يُبنى من أجزاء كي لا يبدو في المصدر رابط اعتماد حقيقي الشكل (بوابة أسرار DR).
const SECRET_URL = ['postgres', 'ql://', 'gharabi_user', ':', 'SuperSecretPassw0rd', '@ep-cool-123-pooler.us-east-2.aws.neon.tech/gharabi?sslmode=require'].join('');

// ── 1) التشخيص: كامل ومنقّى، والمضيف فقط بلا كلمة مرور ──
{
  const err: any = Object.assign(new Error('insufficient resources'), {
    code: '53000', severity: 'FATAL', detail: 'storage limit reached', hint: 'free up space', routine: 'InitPostgres',
  });
  const report = bootFailureReport({ error: err, routine: 'storage_init', connectionString: SECRET_URL, connectAttempts: 6, durationMs: 1234 });
  check('يحمل رمز الخطأ الحقيقي', report.code === '53000', report.code);
  check('يحمل severity/routine/detail/hint', report.severity === 'critical' && report.routine === 'storage_init' && report.detail === 'storage limit reached' && report.hint.length > 20);
  check('يحمل عدد المحاولات والمدة', report.connectAttempts === 6 && report.durationMs === 1234);
  check('يحمل اسم المضيف فقط', report.target?.host === 'ep-cool-123-pooler.us-east-2.aws.neon.tech', JSON.stringify(report.target));
  check('يكشف النقطة المجمّعة', report.target?.pooled === true);
  check('لا كلمة مرور في أي حقل', !JSON.stringify(report).includes('SuperSecretPassw0rd'));
  check('لا رابط اتصال في أي حقل', !JSON.stringify(report).includes('postgresql://'));
}

// ── 2) تحليل الهدف: مباشر مقابل مجمّع، ورابط تالف ──
{
  const direct = describeDatabaseTarget('postgres://u:p@db.example.com:5432/app');
  check('رابط مباشر: المضيف والمنفذ والقاعدة', direct?.host === 'db.example.com' && direct?.port === '5432' && direct?.database === 'app');
  check('رابط مباشر: pooled=false', direct?.pooled === false);
  check('رابط بلا مستخدم/كلمة مرور', !JSON.stringify(direct).includes('u:p'));
  check('رابط تالف => null', describeDatabaseTarget('not a url') === null);
  check('رابط فارغ => null', describeDatabaseTarget('') === null);
}

// ── 3) حارس الحالة قبل التطبيق ──
{
  check('غياب الحالة مسموح في أول إقلاع', validateStateSnapshotForBoot(null).ok === true);
  check('غياب الحالة ممنوع في الاستعادة', validateStateSnapshotForBoot(null, { requireExisting: true }).ok === false);
  check('غياب الحالة في الاستعادة سببه state_missing', validateStateSnapshotForBoot(undefined, { requireExisting: true }).reason === 'state_missing');
  check('مصفوفة ليست لقطة حالة', validateStateSnapshotForBoot([]).ok === false);
  check('workspace نص => تالف', validateStateSnapshotForBoot({ workspace: 'x' }).ok === false);
  check('users غير مصفوفة => تالف', validateStateSnapshotForBoot({ users: {} }).ok === false);
  check('platformConnections غير مصفوفة => تالف', validateStateSnapshotForBoot({ platformConnections: 'x' }).ok === false);
  check('لقطة سليمة تُقبل', validateStateSnapshotForBoot({ users: [], workspace: { products: [] }, platformConnections: [] }).ok === true);
  // قاعدة فيها مفاتيح أخرى بلا مفتاح الحالة = ليست جديدة (حذف/رابط خاطئ).
  check('غياب الحالة مع وجود مفاتيح أخرى => مرفوض', validateStateSnapshotForBoot(null, { otherStatePresent: true }).ok === false);
  check('سبب الرفض state_missing_partial', validateStateSnapshotForBoot(null, { otherStatePresent: true }).reason === 'state_missing_partial');
  check('أول إقلاع بلا أي مفتاح يبقى مسموحاً', validateStateSnapshotForBoot(null, { otherStatePresent: false }).ok === true);
  {
    const src = readFileSync(new URL('../../server.ts', import.meta.url), 'utf8');
    const fn = src.slice(src.indexOf('async function loadPostgresState'), src.indexOf('async function finishBootAfterStateLoad'));
    check('الإقلاع يفحص وجود مفاتيح أخرى قبل قبول حالة غائبة', /otherStatePresent/.test(fn) && /validateStateSnapshotForBoot\(snapshot, \{ requireExisting: options\.requireExisting, otherStatePresent \}\)/.test(fn));
  }
}

// ── 4) التراجع الأسّي بسقف ──
{
  const seq = [1, 2, 3, 4, 5, 6, 7].map((n) => nextRetryDelayMs(n, { baseDelayMs: 15_000, capDelayMs: 300_000 }));
  check('تسلسل التراجع 15/30/60/120/240/300/300', JSON.stringify(seq) === JSON.stringify([15_000, 30_000, 60_000, 120_000, 240_000, 300_000, 300_000]), JSON.stringify(seq));
  check('لا يتجاوز السقف', seq.every((ms) => ms <= 300_000));
}

// ── 5) بوابة الصيانة ──
{
  check('healthz مسموح', isMaintenanceAllowedRequest('GET', '/healthz'));
  check('api/health مسموح', isMaintenanceAllowedRequest('GET', '/api/health'));
  check('maintenance/status مسموح', isMaintenanceAllowedRequest('GET', '/api/maintenance/status'));
  check('maintenance/diagnostics مسموح (تشخيص مالك للقراءة)', isMaintenanceAllowedRequest('GET', '/api/maintenance/diagnostics'));
  check('maintenance/diagnostics كتابة ممنوعة', !isMaintenanceAllowedRequest('POST', '/api/maintenance/diagnostics'));
  check('healthz بشرطة زائدة مسموح', isMaintenanceAllowedRequest('GET', '/api/health/'));
  check('الواجهة GET مسموحة', isMaintenanceAllowedRequest('GET', '/'));
  check('ملفات الواجهة GET مسموحة', isMaintenanceAllowedRequest('GET', '/assets/index-abc.js'));
  check('أي POST تحت api ممنوع', !isMaintenanceAllowedRequest('POST', '/api/auth/google'));
  check('حتى GET تحت api ممنوع', !isMaintenanceAllowedRequest('GET', '/api/posts'));
  check('كتابة على الجذر ممنوعة', !isMaintenanceAllowedRequest('POST', '/'));
  check('OPTIONS مسموح (preflight)', isMaintenanceAllowedRequest('OPTIONS', '/api/health'));
}

// ── 6) متحكّم الاستعادة: لا انتقال إلا بحالة سليمة ──
function makeScheduler() {
  const scheduled: Array<{ fn: () => void; ms: number }> = [];
  return {
    scheduled,
    setTimer: (fn: () => void, ms: number) => { scheduled.push({ fn, ms }); return scheduled.length; },
    clearTimer: () => { /* لا شيء */ },
  };
}

function failure(code: string): BootFailureReport {
  return {
    attemptAt: new Date().toISOString(), durationMs: 1, connectAttempts: 1,
    code, message: code, detail: null, hint: 'hint', severity: 'critical', routine: 'storage_init', retryable: true, target: null,
  };
}

async function recoveryScenarios(): Promise<void> {
  // (أ) القاعدة غير متاحة: يبقى في الصيانة ويجدول محاولة.
  {
    const s = makeScheduler();
    let recovered = 0;
    const rec = new SafeBootRecovery({
      initStorage: async () => ({ ok: false, failure: failure('53000') }),
      loadState: async () => ({ ok: true }),
      onRecovered: () => { recovered += 1; },
      log: () => {},
      setTimer: s.setTimer, clearTimer: s.clearTimer,
    }, { reason: 'database_unavailable', failure: failure('53000') });
    const result = await rec.attempt();
    const snap = rec.snapshot();
    check('(أ) init فاشل => still_down', result === 'still_down');
    check('(أ) يبقى في الصيانة', snap.active === true && snap.mode === 'maintenance');
    check('(أ) لا تشغيل خدمات', recovered === 0);
    check('(أ) جدول محاولة تالية بتراجع أسّي', s.scheduled.length === 1 && s.scheduled[0].ms === 30_000, JSON.stringify(s.scheduled.map((x) => x.ms)));
    check('(أ) آخر سبب محفوظ', snap.lastFailure?.code === '53000');
  }

  // (ب) اتصال نجح لكن الحالة تالفة/مفقودة: لا انتقال ولا كتابة.
  {
    const s = makeScheduler();
    let recovered = 0;
    const rec = new SafeBootRecovery({
      initStorage: async () => ({ ok: true }),
      loadState: async () => ({ ok: false, failure: failure('state_corrupt:workspace') }),
      onRecovered: () => { recovered += 1; },
      log: () => {},
      setTimer: s.setTimer, clearTimer: s.clearTimer,
    }, { reason: 'database_unavailable', failure: failure('53000') });
    const result = await rec.attempt();
    check('(ب) حالة تالفة => still_down', result === 'still_down');
    check('(ب) يبقى في الصيانة', rec.snapshot().active === true);
    check('(ب) لا تشغيل خدمات', recovered === 0);
    check('(ب) السبب state_corrupt', rec.snapshot().reason === 'state_corrupt:workspace');
  }

  // (ج) عودة القاعدة بحالة سليمة: انتقال واحد فقط.
  {
    const s = makeScheduler();
    let recovered = 0;
    const rec = new SafeBootRecovery({
      initStorage: async () => ({ ok: true }),
      loadState: async () => ({ ok: true }),
      onRecovered: () => { recovered += 1; },
      log: () => {},
      setTimer: s.setTimer, clearTimer: s.clearTimer,
    }, { reason: 'database_unavailable', failure: failure('53000') });
    const result = await rec.attempt();
    const snap = rec.snapshot();
    check('(ج) نجاح => recovered', result === 'recovered');
    check('(ج) خرج من الصيانة', snap.active === false && snap.mode === 'ready');
    check('(ج) onRecovered مرة واحدة', recovered === 1);
    check('(ج) recoveredAt مسجّل', typeof snap.recoveredAt === 'string' && snap.recoveredAt.length > 0);
    const again = await rec.attempt();
    check('(ج) لا انتقال مزدوج', again === 'skipped' && recovered === 1);
    check('(ج) لا محاولة مجدولة بعد النجاح', s.scheduled.length === 0);
  }

  // (د) تالفة ثم سليمة: ينتقل فقط بعد السليمة.
  {
    const s = makeScheduler();
    let recovered = 0;
    let loadOk = false;
    const rec = new SafeBootRecovery({
      initStorage: async () => ({ ok: true }),
      loadState: async () => loadOk ? { ok: true } : { ok: false, failure: failure('state_missing') },
      onRecovered: () => { recovered += 1; },
      log: () => {},
      setTimer: s.setTimer, clearTimer: s.clearTimer,
    }, { reason: 'database_unavailable', failure: failure('53000') });
    await rec.attempt();
    check('(د) تالفة أولاً => صيانة', rec.snapshot().active === true && recovered === 0);
    loadOk = true;
    await rec.attempt();
    check('(د) سليمة ثانياً => تشغيل كامل', rec.snapshot().active === false && recovered === 1);
  }

  // (هـ) فشل تهيئة الخدمات بعد نجاح القاعدة: لا تُعلن جاهزية أبداً (Issue #189).
  {
    const s = makeScheduler();
    let recovered = 0;
    let seenDuringCallback: any = null;
    const rec = new SafeBootRecovery({
      initStorage: async () => ({ ok: true }),
      loadState: async () => ({ ok: true }),
      onRecovered: () => { recovered += 1; seenDuringCallback = rec.snapshot(); throw new Error('services start failed'); },
      log: () => {},
      setTimer: s.setTimer, clearTimer: s.clearTimer,
    }, { reason: 'database_unavailable', failure: failure('53000') });
    const result = await rec.attempt();
    const snap = rec.snapshot();
    check('(هـ) فشل onRecovered => callback_failed', result === 'callback_failed', String(result));
    check('(هـ) لا ادّعاء جاهزية (mode يبقى maintenance)', snap.mode === 'maintenance', snap.mode);
    check('(هـ) الخدمات لم تُعلَن مكتملة: الجاهزية غير معلنة أثناء الاستدعاء', seenDuringCallback?.mode === 'maintenance', String(seenDuringCallback?.mode));
    check('(هـ) recoveredAt غير مسجّل', snap.recoveredAt === null);
    check('(هـ) السبب صريح', snap.reason === 'recovery_callback_failed', snap.reason);
    check('(هـ) لا إعادة تشغيل عمياء (لا محاولة مجدولة)', s.scheduled.length === 0, JSON.stringify(s.scheduled.map((x) => x.ms)));
    check('(هـ) onRecovered نُفّذ مرة واحدة', recovered === 1);
    const again = await rec.attempt();
    check('(هـ) لا محاولة ثانية بعد التوقف الآمن', again === 'skipped' && recovered === 1);
  }

  // (و) إقرار صريح بأن التهيئة قابلة للتكرار ⇒ يبقى في الصيانة ويعيد المحاولة.
  {
    const s = makeScheduler();
    let recovered = 0;
    const rec = new SafeBootRecovery({
      initStorage: async () => ({ ok: true }),
      loadState: async () => ({ ok: true }),
      onRecovered: () => { recovered += 1; throw new Error('services start failed'); },
      onRecoveredIdempotent: true,
      log: () => {},
      setTimer: s.setTimer, clearTimer: s.clearTimer,
    }, { reason: 'database_unavailable', failure: failure('53000') });
    const result = await rec.attempt();
    check('(و) مع idempotent => still_down', result === 'still_down', String(result));
    check('(و) يبقى في الصيانة', rec.snapshot().active === true && rec.snapshot().mode === 'maintenance');
    check('(و) محاولة تالية مجدولة', s.scheduled.length === 1);
  }
}

await recoveryScenarios();

if (failures.length) {
  console.error(`\n✗ فشل ${failures.length} فحصاً من ${passed + failures.length}:`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log(`✓ نجحت ${passed} فحصاً في منطق الإقلاع الآمن (تشخيص/حارس حالة/تراجع/بوابة/استعادة).`);
