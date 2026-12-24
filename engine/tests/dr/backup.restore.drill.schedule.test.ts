/**
 * فحص الاستعادة الأسبوعي: الجدولة، السجل، الحكم، وإثبات أنه يكشف نسخة تالفة.
 * يفشل على الكود القديم: لا فحص استعادة دوري ولا سجل قابلية استعادة.
 */
import { readFileSync } from 'node:fs';
import {
  decideRestoreDrill, buildRestoreDrillRecord, restoreDrillVerdict,
  RESTORE_DRILL_INTERVAL_MS, RESTORE_DRILL_MAX_DEFER_MS, RESTORE_DRILL_STALE_WARNING_MS,
} from '../../dr/autoBackup';
import { createFakeDriveState, makeFakeTransport } from './helpers/fakeDrive';
import { DriveClient } from '../../../tools/dr/drive-client.mjs';
import { DriveStore } from '../../../tools/dr/drive-store.mjs';
import { runBackup } from '../../../tools/dr/backup.mjs';
import { encryptDbDump } from '../../../tools/dr/db-crypto.mjs';
import { buildSecretsBundle } from '../../../tools/dr/secret-crypto.mjs';
import { verifyRecoveryPoint } from '../../../tools/dr/restore.mjs';

let passed = 0;
const failures: string[] = [];
function check(name: string, condition: boolean, detail = ''): void {
  if (condition) passed += 1;
  else failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
}

const NOW = Date.parse('2026-03-01T10:00:00.000Z');
const DAY = 86_400_000;
const BACKUP_STATE = { lastRunAt: new Date(NOW - 3_600_000).toISOString(), lastRunResult: 'backed_up', lastSuccessAt: new Date(NOW - 3_600_000).toISOString() };

async function main(): Promise<void> {
  // 1) الجدولة.
  check('بلا نسخة ناجحة: لا فحص', decideRestoreDrill({ state: {}, nowMs: NOW, withinActiveWindow: true }).reason === 'no_backup_yet');
  check('أول فحص بعد أول نسخة', decideRestoreDrill({ state: BACKUP_STATE, nowMs: NOW, withinActiveWindow: true }).reason === 'first_verification');
  {
    const verified = { ...BACKUP_STATE, lastDrillAt: new Date(NOW - DAY).toISOString(), lastDrillOk: true };
    check('قبل الأسبوع: ليس مستحقاً', decideRestoreDrill({ state: verified, nowMs: NOW, withinActiveWindow: true }).reason === 'not_due');
    const weekOld = { ...BACKUP_STATE, lastDrillAt: new Date(NOW - RESTORE_DRILL_INTERVAL_MS - 1000).toISOString(), lastDrillOk: true };
    check('بعد الأسبوع: مستحق', decideRestoreDrill({ state: weekOld, nowMs: NOW, withinActiveWindow: true }).reason === 'due');
    check('خارج النافذة: مؤجّل', decideRestoreDrill({ state: weekOld, nowMs: NOW, withinActiveWindow: false }).reason === 'outside_window');
    check('ضغط الاستهلاك: مؤجّل', decideRestoreDrill({ state: weekOld, nowMs: NOW, withinActiveWindow: true, pressureDefer: true }).reason === 'pressure_defer');
    const overdue = { ...BACKUP_STATE, lastDrillAt: new Date(NOW - RESTORE_DRILL_INTERVAL_MS - RESTORE_DRILL_MAX_DEFER_MS - 1000).toISOString() };
    check('تأخّر 24 ساعة: يتجاوز الليل والضغط', decideRestoreDrill({ state: overdue, nowMs: NOW, withinActiveWindow: false, pressureDefer: true }).run === true);
  }

  // 2) السجل: فشل يزيد العدّاد، نجاح يصفّره ويحفظ آخر نجاح.
  {
    const r1 = buildRestoreDrillRecord({}, { ok: false, problems: ['source_hash_mismatch'], checks: ['manifest_present'], at: '2026-03-01T10:00:00.000Z' });
    check('الفشل يُسجَّل بسببه', r1.lastDrillOk === false && r1.lastDrillProblems[0] === 'source_hash_mismatch');
    check('عدّاد الفشل = 1', r1.consecutiveDrillFailures === 1);
    const r2 = buildRestoreDrillRecord(r1, { ok: true, checks: ['manifest_present', 'source_hash_match'], at: '2026-03-08T10:00:00.000Z' });
    check('النجاح يصفّر العدّاد', r2.consecutiveDrillFailures === 0);
    check('النجاح يحفظ وقت التحقق', r2.lastDrillSuccessAt === '2026-03-08T10:00:00.000Z');
    check('عدد الفحوص يتراكم', r2.drillCount === 2);
  }

  // 3) الحكم الصادق.
  check('لا نسخة: critical', restoreDrillVerdict({}, NOW).level === 'critical');
  check('نسخة بلا فحص: warning', restoreDrillVerdict(BACKUP_STATE, NOW).level === 'warning');
  check('فحص فاشل: critical', restoreDrillVerdict({ ...BACKUP_STATE, lastDrillAt: new Date(NOW - DAY).toISOString(), lastDrillOk: false, lastDrillProblems: ['database_hash_mismatch'] }, NOW).level === 'critical');
  check('فحص ناجح حديث: ok', restoreDrillVerdict({ ...BACKUP_STATE, lastDrillAt: new Date(NOW - DAY).toISOString(), lastDrillOk: true }, NOW).level === 'ok');
  check('فحص ناجح قديم: warning', restoreDrillVerdict({ ...BACKUP_STATE, lastDrillAt: new Date(NOW - RESTORE_DRILL_STALE_WARNING_MS - 1000).toISOString(), lastDrillOk: true }, NOW).level === 'warning');

  // 4) إثبات فعلي: نسخة سليمة تُتحقق، ونسخة ببصمة خاطئة تُرفض.
  {
    const KEY = 'c3'.repeat(32);
    const ENV: Record<string, string> = { DRIVE_DB_BACKUP_KEY: KEY, SESSION_SECRET: 'sess-' + 'w'.repeat(30) };
    const SQL = JSON.stringify({ backend: 'postgres', rows: [{ key: 'workspace', value: { products: 1 } }] });
    const state = createFakeDriveState();
    const store = new DriveStore({ client: new DriveClient({ transport: makeFakeTransport(state), tokenProvider: () => 'tok' }) });
    const result: any = await runBackup({
      store,
      files: [{ path: 'server.ts', content: 'export const x = 1;' }, { path: 'package.json', content: '{"name":"x"}' }, { path: 'src/App.tsx', content: 'x' }],
      dumpDatabase: async () => SQL,
      encryptDatabase: (sql: string) => encryptDbDump(sql, ENV),
      buildSecrets: () => buildSecretsBundle(ENV, { now: '2026-03-01T00:00:00.000Z' }),
      meta: { commit: 'c1', branch: 'main', repository: 'r/x', project: 'x' },
      now: '2026-03-01T00:00:00.000Z',
    });
    check('النسخة أُنشئت', result.state === 'backed_up', JSON.stringify(result));
    const points = await store.listRestorePoints();
    const point = points.data[points.data.length - 1];
    const good = await verifyRecoveryPoint(store, point);
    check('فحص النسخة السليمة ينجح', good.ok === true, JSON.stringify(good.problems));
    // تلف البصمة: نتحقق من نقطة ببيان مُعدَّل (كما لو رُفعت حزمة مختلفة).
    const bad = await verifyRecoveryPoint(store, { ...point, manifest: { ...point.manifest, sourceHash: 'f'.repeat(64) } });
    check('البصمة الخاطئة تُرفض', bad.ok === false && bad.problems.includes('source_hash_mismatch'), JSON.stringify(bad.problems));
  }

  // 5) الخادم يجدول الفحص ويعرضه (يفشل على الكود القديم).
  {
    const routes = readFileSync(new URL('../../dr/routes.ts', import.meta.url), 'utf8');
    check('الجدولة تستدعي runRestoreDrill', /runAutoBackupCycle\('scheduled'\)[\s\S]{0,200}runRestoreDrill\(\)/.test(routes));
    check('مسار فحص يدوي للمالك', routes.includes("'/api/dr/restore/verify'"));
    check('الحالة تعرض حكم الاستعادة', /restoreDrill: \{ \.\.\.restoreDrillVerdict\(/.test(routes));
    const server = readFileSync(new URL('../../../server.ts', import.meta.url), 'utf8');
    check('server يمرّر نافذة العمل', /withinActiveWindow: \(\) => periodicWorkAllowed\(\)/.test(server));
  }

  console.log(`\n${passed} checks passed, ${failures.length} failed`);
  if (failures.length) { for (const f of failures) console.error('FAILED:', f); process.exit(1); }
  console.log('PASSED: weekly restore drill');
}

main().catch((e) => { console.error('FAILED: exception', e); process.exit(1); });
