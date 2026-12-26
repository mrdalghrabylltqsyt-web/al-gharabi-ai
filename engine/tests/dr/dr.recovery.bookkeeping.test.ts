/**
 * محاسبة ما بعد التعافي (2026-12-26): نجاح نسخة متحققة يجب أن يُسقط أحكام ما قبله.
 *
 * العطل المُثبت في الإنتاج: نسخة `rp-154` نجحت وتحققت، وبقيت الحالة تُعلن
 * `lastSkippedReason=owner_reauth_required`، و`hourlyReconciliation.lastReconciliationResult=sync_failed`
 * (من قبل التعافي)، و`databaseBalance.status=stale` مع `backupLagging=true` — فيقرأ المالك والمهندس
 * «النسخ متوقف ويلزم إعادة تفويض» بعد دليل تعافٍ صريح.
 *
 * كل شيء فوق Google Drive وهمي محلي (بلا شبكة وبلا مزوّد حقيقي).
 */

import express from 'express';
import type { Server } from 'node:http';
import { createFakeDriveState, makeFakeTransport } from './helpers/fakeDrive';
import { registerDriveRoutes } from '../../dr/routes';
import { DriveClient } from '../../../tools/dr/drive-client.mjs';

let passed = 0;
const failures: string[] = [];
function check(name: string, condition: boolean, detail = ''): void {
  if (condition) passed += 1;
  else failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
}

const ENV: Record<string, string> = {
  DRIVE_OAUTH_CLIENT_ID: '1234567890-test.apps.googleusercontent.com',
  DRIVE_OAUTH_CLIENT_SECRET: 'GOCSPX-not-a-real-secret-value',
  DRIVE_TOKEN_ENCRYPTION_KEY: 'c'.repeat(64),
  DRIVE_DB_BACKUP_KEY: 'd'.repeat(64),
  DR_RECOVERY_VAULT_KEY: 'e'.repeat(64),
  DR_RECOVERY_MASTER_KEY: 'f'.repeat(64),
};

function fullSource(tag = 'v1') {
  const included = [
    { path: 'server.ts', content: `export const x = '${tag}';` },
    { path: 'package.json', content: '{"name":"al-gharabi-ai"}' },
    { path: 'package-lock.json', content: '{"lockfileVersion":3}' },
  ];
  for (let i = 0; i < 14; i += 1) included.push({ path: `engine/f${i}.ts`, content: `export const f${i} = '${tag}';` });
  return { included, excluded: [], complete: true, source: 'walk', fileCount: included.length, minFiles: 10, missingRequired: [], reason: null };
}

function makeDump(productCount: number): string {
  const products = Array.from({ length: productCount }, (_, i) => ({ id: `p${i}`, name: `منتج ${i}`, price: 100000 + i }));
  return JSON.stringify({ backend: 'file', exportedAt: '2026-01-01T00:00:00.000Z', keys: { state: { schemaVersion: 1, workspace: { products, sales: [] } }, usage: {}, control: {} } }, null, 2);
}

interface Harness { server: Server; base: string; app: any; drControl: any; }

async function makeApp(drControl: any, dump: () => string): Promise<Harness> {
  const app = express();
  app.use(express.json());
  const authenticateToken: any = (req: any, res: any, next: any) => {
    if (!req.headers['x-owner']) return res.status(401).json({ success: false, error: 'no session' });
    req.user = { id: 'owner-1', role: 'owner' };
    return next();
  };
  const requireOwner: any = (_req: any, _res: any, next: any) => next();
  const state = createFakeDriveState();
  registerDriveRoutes(app, {
    authenticateToken,
    requireOwner,
    env: ENV,
    loadControl: () => drControl,
    persistControl: (partial: any) => { Object.assign(drControl, partial); },
    clientFactory: () => new DriveClient({ transport: makeFakeTransport(state), tokenProvider: () => 'tok' }),
    oauthTransport: makeFakeTransport(state) as any,
    collectSourceFiles: () => fullSource('bookkeeping'),
    dumpDatabase: async () => dump(),
    fingerprintDatabase: (text: string) => {
      try { const p = JSON.parse(text); return JSON.stringify(p?.keys?.state?.workspace?.products || []); } catch { return null; }
    },
    gitMeta: () => ({ commit: 'a'.repeat(40), branch: 'main', repository: 'r/al-gharabi-ai', project: 'al-gharabi-ai' }),
    now: () => new Date().toISOString(),
  });
  const server: Server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const port = (server.address() as any).port;
  return { server, base: `http://127.0.0.1:${port}`, app, drControl };
}

async function main() {
  // ---------- 1) نجاح متحقق يمحو «سبب آخر تخطٍّ» ----------
  {
    const drControl: any = {
      driveOAuthStates: [],
      driveRefreshToken: { alg: 'aes-256-gcm', iv: 'x', tag: 'y', data: 'z' },
      driveLastError: null,
      // حالة الإنتاج نفسها: آخر دورة تخطّت بسبب إعادة التفويض قبل التعافي.
      driveAutoBackup: { lastSkippedAt: '2026-12-26T09:22:17.094Z', lastSkippedReason: 'owner_reauth_required', skippedCount: 263 },
    };
    const h = await makeApp(drControl, () => makeDump(3));
    try {
      const before = h.app.drAutoBackup.status();
      check('قبل: سبب التخطّي معروض (owner_reauth_required)', before.lastSkippedReason === 'owner_reauth_required', String(before.lastSkippedReason));
      const result = await h.app.drAutoBackup.runCycle('scheduled');
      check('الدورة المجدولة نفّذت نسخة', result.outcome === 'ran' && result.state === 'backed_up', JSON.stringify(result));
      const after = h.app.drAutoBackup.status();
      check('بعد النجاح: سبب التخطّي لا يبقى حالة', after.lastSkippedReason === null, String(after.lastSkippedReason));
      check('بعد النجاح: لا خطأ ولا فشل متتالٍ', after.lastError === null && after.consecutiveFailures === 0, JSON.stringify(after));
      check('بعد النجاح: نقطة الاستعادة محفوظة', /^rp-\d+/.test(String(after.lastRecoveryPointId || '')), String(after.lastRecoveryPointId));
    } finally { h.server.close(); }
  }

  // ---------- 2) نسخة متحققة تُسقط حكم الموازنة السابق ----------
  {
    const drControl: any = {
      driveOAuthStates: [],
      driveRefreshToken: { alg: 'aes-256-gcm', iv: 'x', tag: 'y', data: 'z' },
      driveLastError: null,
      // حكم سابق (قبل التعافي) يقول: البيانات تغيّرت والنسخ متأخرة.
      driveDbBalance: {
        at: '2026-12-26T06:33:04.241Z', status: 'stale', changed: true, reason: 'database_changed_since_last_backup',
        backupLagging: true, liveFingerprint: 'old-live', pointFingerprint: 'old-point', productCount: 81, saleCount: 0, checkCount: 1609,
      },
      driveReconciliation: {
        lastReconciliationAt: '2026-12-26T06:33:10.892Z',
        lastReconciliationResult: 'sync_failed',
        lastReconciliationReason: 'drive_reauth_required',
        reconciliationCount: 1606,
        databaseBalance: { at: '2026-12-26T06:33:04.241Z', status: 'stale', backupLagging: true },
      },
    };
    const h = await makeApp(drControl, () => makeDump(5));
    try {
      const rec = await h.app.drAutoBackup.runFullBackup('manual');
      check('نسخة كاملة ناجحة ومتحققة', rec.status === 200 && rec.body.state === 'backed_up' && rec.body.verified === true, JSON.stringify({ s: rec.status, st: rec.body?.state, v: rec.body?.verified }));
      const bal = h.drControl.driveDbBalance;
      check('الموازنة صارت in_balance بدليل النسخة', bal?.status === 'in_balance', JSON.stringify(bal));
      check('قاعدة الموازنة معلنة (verified_backup_snapshot)', bal?.basis === 'verified_backup_snapshot', String(bal?.basis));
      check('لم يبقَ «النسخ متأخر»', bal?.backupLagging === false, String(bal?.backupLagging));
      check('بصمة النقطة = بصمة الحكم (مصدر واحد)', bal?.pointFingerprint === bal?.liveFingerprint, `${bal?.pointFingerprint}/${bal?.liveFingerprint}`);

      const st = h.app.drReconciliation.status();
      check('آخر فحص ساعي فاشل لم يُحذف (تاريخ محفوظ)', st.lastReconciliationResult === 'sync_failed', String(st.lastReconciliationResult));
      check('لكن الحكم الفعّال متجاوَز بنسخة متحققة', st.lastReconciliationSuperseded === true && st.effectiveResult === 'superseded_by_verified_backup', `${st.lastReconciliationSuperseded}/${st.effectiveResult}`);
      check('تاريخ التجاوز معلن', st.lastReconciliationSupersededBy === h.drControl.driveBackup?.lastSuccessAt, String(st.lastReconciliationSupersededBy));

      const health = await (await fetch(`${h.base}/api/dr/health`)).json();
      check('الصحة تعرض in_balance بعد التعافي', health.dr?.databaseBalance?.status === 'in_balance', JSON.stringify(health.dr?.databaseBalance));
      check('الصحة لا تعرض backupLagging صحيحاً', health.dr?.databaseBalance?.backupLagging !== true, String(health.dr?.databaseBalance?.backupLagging));
      check('الصحة تحفظ سجل الفحص الساعي', health.dr?.hourlyReconciliation?.lastReconciliationResult === 'sync_failed', String(health.dr?.hourlyReconciliation?.lastReconciliationResult));
      check('الصحة تعلن التجاوز', health.dr?.hourlyReconciliation?.effectiveResult === 'superseded_by_verified_backup', String(health.dr?.hourlyReconciliation?.effectiveResult));
      check('لا سرّ في الاستجابة', !/GOCSPX|client_secret=|Bearer [A-Za-z0-9]/.test(JSON.stringify(health)));
    } finally { h.server.close(); }
  }

  // ---------- 3) فحص لاحق أحدث يُعيد الحكم الحقيقي (لا يُثبَّت in_balance) ----------
  {
    const drControl: any = {
      driveOAuthStates: [],
      driveRefreshToken: { alg: 'aes-256-gcm', iv: 'x', tag: 'y', data: 'z' },
      driveLastError: null,
    };
    let products = 4;
    const h = await makeApp(drControl, () => makeDump(products));
    try {
      await h.app.drAutoBackup.runFullBackup('manual');
      check('بعد النسخة: in_balance', h.drControl.driveDbBalance?.status === 'in_balance');
      // المالك يضيف منتجاً بعد النسخة: الفحص الحقيقي يجب أن يكشف التغيّر (لا تجميد للحكم).
      products = 9;
      const recon = await h.app.drReconciliation.runCycle('manual');
      check('فحص أحدث يكشف تغيّر البيانات', recon.databaseBalance?.status === 'stale', JSON.stringify(recon.databaseBalance));
      check('الفحص الأحدث يتجاوز حكم النسخة', recon.databaseBalance?.basis !== 'verified_backup_snapshot', String(recon.databaseBalance?.basis));
      check('النسخ غير متأخر (نسخة قبل دقائق)', recon.databaseBalance?.backupLagging === false, String(recon.databaseBalance?.backupLagging));
    } finally { h.server.close(); }
  }

  console.log(`\n[dr.recovery.bookkeeping] ${passed} passed, ${failures.length} failed`);
  if (failures.length) { for (const f of failures) console.error('  ✗ ' + f); process.exitCode = 1; }
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
