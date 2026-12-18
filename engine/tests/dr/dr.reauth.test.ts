/**
 * عطل /api/dr/backup (2026-12-18): كان فشل تفويض Google Drive (drive_reauth_required)
 * يُرد 500 كأنه انهيار داخلي، ويتكرر كل دورة بلا فائدة. الصحيح: 409 بكود صريح وإجراء
 * جاهز للمالك، وتنبيه واحد دائم، وإيقاف المحاولات المجدولة حتى تتغيّر بصمة الرمز.
 *
 * كل شيء فوق Drive وهمي محلي؛ لا شبكة ولا مزوّد حقيقي ولا سرّ حقيقي.
 */
import express from 'express';
import type { Server } from 'node:http';
import { createFakeDriveState, makeFakeTransport } from './helpers/fakeDrive';
import { registerDriveRoutes } from '../../dr/routes';
import { DriveClient } from '../../../tools/dr/drive-client.mjs';
import { encryptDriveSecret } from '../../../tools/dr/drive-auth.mjs';

let passed = 0;
const failures: string[] = [];
function check(name: string, cond: boolean, detail = ''): void {
  if (cond) passed += 1; else failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
}

const TEST_KEY = 'c'.repeat(64);
const ENV: Record<string, string> = {
  DRIVE_OAUTH_CLIENT_ID: '1234567890-test.apps.googleusercontent.com',
  DRIVE_OAUTH_CLIENT_SECRET: 'GOCSPX-not-a-real-secret-value',
  DRIVE_TOKEN_ENCRYPTION_KEY: TEST_KEY,
  DRIVE_DB_BACKUP_KEY: 'd'.repeat(64),
  DR_RECOVERY_VAULT_KEY: 'e'.repeat(64),
  DR_RECOVERY_MASTER_KEY: 'f'.repeat(64),
};

function fullSource() {
  const included = [
    { path: 'server.ts', content: 'export const x = 1;' },
    { path: 'package.json', content: '{"name":"al-gharabi-ai"}' },
    { path: 'package-lock.json', content: '{"lockfileVersion":3}' },
  ];
  for (let i = 0; i < 14; i += 1) included.push({ path: `engine/f${i}.ts`, content: `export const f${i} = ${i};` });
  return { included, excluded: [], complete: true, source: 'walk', fileCount: included.length, minFiles: 10, missingRequired: [], reason: null };
}

async function main() {
  const app = express();
  app.use(express.json());
  const alerts: any[] = [];
  const drControl: any = { driveRefreshToken: encryptDriveSecret('fake-refresh-token', ENV), driveAlerts: {} };
  const state = createFakeDriveState();
  const authenticateToken: any = (req: any, res: any, next: any) => {
    if (!req.headers['x-owner']) return res.status(401).json({ success: false, error: 'no session' });
    req.user = { id: 'owner-1', role: 'owner' };
    return next();
  };
  registerDriveRoutes(app, {
    authenticateToken,
    requireOwner: (_req: any, _res: any, next: any) => next(),
    env: ENV,
    loadControl: () => drControl,
    persistControl: (partial) => { Object.assign(drControl, partial); },
    // الرمز مرفوض من Google: أي طلب Drive يفشل بـ invalid_grant قبل النقل.
    clientFactory: () => new DriveClient({
      transport: makeFakeTransport(state),
      tokenProvider: () => { throw Object.assign(new Error('invalid_grant'), { code: 'invalid_grant' }); },
    }),
    oauthTransport: makeFakeTransport(state) as any,
    collectSourceFiles: () => fullSource(),
    dumpDatabase: async () => 'CREATE TABLE t(id int);\n',
    fingerprintDatabase: () => 'fp',
    gitMeta: () => ({ commit: 'a'.repeat(40), branch: 'main', repository: 'r/al-gharabi-ai', project: 'al-gharabi-ai' }),
    now: () => new Date().toISOString(),
    notifyOwner: (input) => { alerts.push(input); return { delivered: true, channel: 'in_app_notification', error: null }; },
  });
  const server: Server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const port = (server.address() as any).port;
  const base = `http://127.0.0.1:${port}`;
  const ownerHeaders = { 'x-owner': 'owner-1', 'Content-Type': 'application/json' };
  try {
    const res = await fetch(`${base}/api/dr/backup`, { method: 'POST', headers: ownerHeaders });
    const body = await res.json();
    check('reauth is 409 not 500', res.status === 409, String(res.status));
    check('reauth code explicit', body.code === 'REAUTHORIZATION_NEEDED', body.code);
    check('reauth flag true', body.reauthorizationNeeded === true);
    check('reauth nextAction', body.nextAction === 'reauthorize_drive', body.nextAction);
    check('reauth ready link', body.link === 'cloud_backup' && /بنقرة واحدة/.test(body.linkLabel || ''), `${body.link} / ${body.linkLabel}`);
    check('reauth reason preserved', body.reason === 'drive_reauth_required', body.reason);
    check('reauth not success', body.success === false && body.state === 'failed');
    check('no secret leaked', !JSON.stringify(body).includes('fake-refresh-token') && !JSON.stringify(body).includes('GOCSPX'));
    check('backup state persisted failed', drControl.driveBackup?.state === 'failed' && drControl.driveBackup?.reason === 'drive_reauth_required', JSON.stringify(drControl.driveBackup));
    check('owner alerted once', alerts.length === 1, String(alerts.length));

    // الطلب الثاني: نفس الرد الصريح، لكن لا تنبيه ثانٍ (العطل بيد المالك لا يتكرر).
    const again = await fetch(`${base}/api/dr/backup`, { method: 'POST', headers: ownerHeaders });
    const againBody = await again.json();
    check('second reauth still 409', again.status === 409 && againBody.code === 'REAUTHORIZATION_NEEDED');
    check('second reauth no duplicate alert', alerts.length === 1, String(alerts.length));

    const h = await (await fetch(`${base}/api/dr/health`)).json();
    check('health points to reauth action', h.dr?.reauthorizationNeeded === true && h.dr?.nextAction === 'reauthorize_drive', JSON.stringify({ reauth: h.dr?.reauthorizationNeeded, next: h.dr?.nextAction }));
    check('health no secret', !JSON.stringify(h).includes('fake-refresh-token'));
  } finally {
    try { (app as any).drAutoBackup?.stop?.(); } catch { /* */ }
    await new Promise((resolve) => server.close(() => resolve(null)));
  }
  console.log(`dr reauth: ${passed} passed, ${failures.length} failed`);
  if (failures.length) { for (const f of failures) console.error(`  FAIL: ${f}`); process.exit(1); }
}

main().catch((err) => { console.error('DR REAUTH TESTS CRASHED:', err); process.exit(1); });
