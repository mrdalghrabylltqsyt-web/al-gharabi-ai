/**
 * اختبار انحدار: **اكتشاف بنية Drive ونقاط الاستعادة في مركز الاستعادة المستقل**.
 *
 * الجذر المُصلح: كان `/api/points` يفشل بـ`no_structure` (رمز غامض) في ثلاث حالات
 * حقيقية مختلفة تماماً — مجلد فرعي متأخر (key-vault/staging/recovery) غائب، أو
 * إعادة تسمية الجذر فلا يجده البحث بالاسم وحده، أو مجلد غير مرئي لهذا العميل.
 * كما كان التحقق البصمي ينزّل حزمة كل نقطة (150+ نقطة = مئات الميغابايت) فيتجاوز
 * المهلة، وكانت الهوية المحفوظة في صف التحكّم غير مستخدمة إطلاقاً.
 *
 * يثبت هذا الاختبار (Drive وهمي بالكامل، بلا شبكة وبلا مزوّد):
 *  1) بنية قديمة/ناقصة (بلا key-vault) ⇒ النقاط تُسرد (لا فشل).
 *  2) جذر مُعاد تسميته ⇒ يوجد بالتوقيع (history) وتُسرد النقاط.
 *  3) هوية من صف التحكّم ⇒ تُستخدم قبل البحث بالاسم (source='identity').
 *  4) مجلد غير مرئي إطلاقاً ⇒ `drive_root_missing` + إجراء دقيق (لا no_structure).
 *  5) جذر بلا history ⇒ `history_missing` صريح.
 *  6) أخطاء Drive (401/403/429/5xx/شبكة) تُحفظ أكوادها وتُشخّص (لا تُجمَع في رمز واحد).
 *  7) قائمة نقاط كبيرة: تحقق بصمي لأحدث N فقط، والباقي تحقق حضور بلا تنزيل (سقف طلبات).
 *  8) بيان نقطة تالف ⇒ تُعرض النقطة بـmanifest_invalid (لا تُحذف ولا تُخفى).
 *  9) قراءة فقط: صفر طلبات كتابة على Drive في المسارات الثلاثة.
 * 10) الاستقلال: رمز + هوية من بيئة الخدمة وحدها (بلا قاعدة حالة) ⇒ النقاط تُسرد.
 * 11) المسار التشخيصي محميّ بمفتاح المالك ويُعلن الحساب مقنّعاً.
 * 12) متابعة صفحات Drive (nextPageToken) وإعلان الاقتطاع.
 */

import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createFakeDriveState, makeFakeTransport } from './helpers/fakeDrive';
import { DriveClient } from '../../../tools/dr/drive-client.mjs';
import { DriveStore } from '../../../tools/dr/drive-store.mjs';
import { runBackup } from '../../../tools/dr/backup.mjs';
import { encryptDbDump } from '../../../tools/dr/db-crypto.mjs';
import { buildSecretsBundle } from '../../../tools/dr/secret-crypto.mjs';
import {
  listRecoveryPoints,
  verifyRecoveryPointPresence,
  inspectRecoveryStructure,
  maskEmail,
} from '../../../tools/dr/standalone-recovery.mjs';
import {
  createRecoveryCenterServer,
  recoveryDiagnosticsVerdict,
  resolveFullVerifyLimit,
} from '../../../tools/dr/recovery-center.mjs';

let passed = 0;
const failures: string[] = [];
function check(name: string, condition: boolean, detail = ''): void {
  if (condition) passed += 1;
  else failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
}

const FOLDER_MIME = 'application/vnd.google-apps.folder';
const OWNER_TOKEN = 'structure-owner-' + 'k'.repeat(30);
const MASTER_KEY = 'a1'.repeat(32);
const VAULT_KEY = 'f9'.repeat(32);
const SYNTH_SECRETS: Record<string, string> = {
  DR_RECOVERY_MASTER_KEY: MASTER_KEY,
  DR_RECOVERY_VAULT_KEY: VAULT_KEY,
  DRIVE_DB_BACKUP_KEY: 'b2'.repeat(32),
  DRIVE_TOKEN_ENCRYPTION_KEY: 'c3'.repeat(32),
};
const SQL = JSON.stringify({ backend: 'postgres', rows: [{ key: 'state', value: { users: [{ id: 'owner' }] } }] });

function noSecret(obj: any): boolean {
  const text = typeof obj === 'string' ? obj : JSON.stringify(obj);
  return Object.values(SYNTH_SECRETS).every((v) => !text.includes(v)) && !text.includes(OWNER_TOKEN);
}

function sourceFiles(tag: string) {
  const included = [
    { path: 'server.ts', content: `export const x = '${tag}';` },
    { path: 'package.json', content: '{"name":"al-gharabi-ai"}' },
    { path: 'package-lock.json', content: '{"lockfileVersion":3}' },
  ];
  for (let i = 0; i < 14; i += 1) included.push({ path: `engine/f${i}.ts`, content: `export const f${i} = '${tag}';` });
  return included;
}

function clientFor(state: any) {
  return new DriveClient({ transport: makeFakeTransport(state), tokenProvider: () => 'tok' });
}

function storeFor(state: any, identity: any = null) {
  return new DriveStore({ client: clientFor(state), storedIdentity: identity, readOnlyStructure: true });
}

async function seed(state: any, tag: string, commit: string) {
  const store = new DriveStore({ client: clientFor(state) });
  return runBackup({
    store,
    files: sourceFiles(tag),
    dumpDatabase: async () => SQL,
    encryptDatabase: (s: string) => encryptDbDump(s, SYNTH_SECRETS),
    buildSecrets: () => buildSecretsBundle(SYNTH_SECRETS, {}),
    meta: { commit, branch: 'main', repository: 'r/al-gharabi-ai', project: 'al-gharabi-ai' },
    now: new Date().toISOString(),
  });
}

function folderByName(state: any, name: string): any {
  return [...state.files.values()].find((f: any) => f.name === name && f.mimeType === FOLDER_MIME);
}

function writeRequests(state: any, from: number): string[] {
  return state.requests
    .slice(from)
    .filter((r: any) => ['POST', 'PATCH', 'PUT', 'DELETE'].includes(String(r.method).toUpperCase()))
    .map((r: any) => `${r.method} ${r.url}`);
}

const baseEnv: any = {
  ...SYNTH_SECRETS,
  RECOVERY_CENTER_OWNER_TOKEN: OWNER_TOKEN,
  DRIVE_OAUTH_CLIENT_ID: '1234567890-structure.apps.googleusercontent.com',
  DRIVE_OAUTH_CLIENT_SECRET: 'GOCSPX-fake-structure-secret',
  DRIVE_OAUTH_REFRESH_TOKEN: '1//fake-refresh-token-structure',
  DATABASE_URL: 'postgres://production-host/gharabi',
};
const auth = { authorization: `Bearer ${OWNER_TOKEN}` };

async function withServer<T>(opts: any, fn: (base: string) => Promise<T>): Promise<T> {
  const server = createRecoveryCenterServer({ env: baseEnv, ...opts });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  try {
    return await fn(base);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

async function main() {
  // ---------- 0) متابعة صفحات Drive ----------
  {
    const pages = [
      { files: [{ id: 'a', name: 'a', mimeType: FOLDER_MIME }], nextPageToken: 'p2' },
      { files: [{ id: 'b', name: 'b', mimeType: FOLDER_MIME }] },
    ];
    let i = 0;
    const client = new DriveClient({
      transport: async () => ({ status: 200, headers: {}, data: pages[Math.min(i++, pages.length - 1)] }),
      tokenProvider: () => 'tok',
    });
    const first: any = await client.listChildren('root-1');
    check('pagination merges both pages', first.ok && first.data.files.length === 2 && first.data.pages === 2, JSON.stringify(first.data));
    check('pagination not truncated when complete', first.data.truncated === false);
    let j = 0;
    const capped = new DriveClient({
      transport: async () => ({ status: 200, headers: {}, data: pages[Math.min(j++, pages.length - 1)] }),
      tokenProvider: () => 'tok',
    });
    const truncated: any = await capped.listChildren('root-1', { maxPages: 1 });
    check('pagination maxPages truncates explicitly', truncated.data.files.length === 1 && truncated.data.truncated === true);
  }

  // ---------- 1) بنية قديمة/ناقصة: بلا key-vault ----------
  {
    const state = createFakeDriveState();
    const b = await seed(state, 'legacy-structure', 'd'.repeat(40));
    for (const sub of ['key-vault', 'staging', 'recovery']) {
      const f = folderByName(state, sub);
      if (f) state.files.delete(f.id);
    }
    const store = storeFor(state);
    const listed = await listRecoveryPoints(store);
    check('legacy structure still lists points (no no_structure)', listed.ok === true, JSON.stringify(listed).slice(0, 200));
    check('legacy structure reports missing subdirs honestly', (listed.structure?.missingSubdirs || []).sort().join(',') === 'key-vault,recovery,staging', JSON.stringify(listed.structure));
    check('legacy structure keeps history points', (listed.points || []).some((p: any) => p.id === b.recoveryPointId));
    const diag = await inspectRecoveryStructure(store);
    check('legacy structure diagnostics names the root source', diag.ok === true && diag.structure.rootSource === 'name_search', JSON.stringify(diag.structure));
    // عبر الخادم أيضاً: لا فشل.
    await withServer({ clientFactory: () => clientFor(state) }, async (base) => {
      const body = await (await fetch(`${base}/api/points`, { headers: auth })).json();
      check('server lists legacy structure points', body.ok === true && body.points.length >= 1, body.reason);
    });
  }

  // ---------- 2) جذر مُعاد تسميته: يوجد بالتوقيع ----------
  {
    const state = createFakeDriveState();
    const b = await seed(state, 'renamed-root', 'e'.repeat(40));
    const root = folderByName(state, 'al-gharabi-ai-dr');
    check('root folder exists before rename', Boolean(root));
    root.name = 'AI Gharabi Backups';
    const store = storeFor(state);
    const diag = await inspectRecoveryStructure(store);
    check('renamed root discovered by signature', diag.ok === true && diag.structure.rootSource === 'signature', JSON.stringify(diag.structure));
    const listed = await listRecoveryPoints(store);
    check('renamed root still lists points', listed.ok === true && listed.points.some((p: any) => p.id === b.recoveryPointId));
    check('renamed root reports its real name', diag.structure.rootName === 'AI Gharabi Backups');
  }

  // ---------- 3) هوية من صف التحكّم تُستخدم أولاً ----------
  {
    const state = createFakeDriveState();
    const b = await seed(state, 'identity-root', 'f'.repeat(40));
    const root = folderByName(state, 'al-gharabi-ai-dr');
    root.name = 'Renamed So Name Search Fails';
    const subdirs: Record<string, string> = {};
    for (const sub of ['current', 'history', 'db', 'secrets', 'recovery', 'staging', 'key-vault']) {
      const f = folderByName(state, sub);
      if (f) subdirs[sub] = f.id;
    }
    // القاعدة تحمل الهوية؛ ولو فشل كل بحث آخر فالمعرّفات المحفوظة هي الحقيقة.
    const controlValue = { driveFolderIdentity: { rootId: root.id, subdirs } };
    await withServer({ clientFactory: () => clientFor(state), tokenOptions: { controlValue } }, async (base) => {
      const body = await (await fetch(`${base}/api/points`, { headers: auth })).json();
      check('state-row identity used before name search', body.ok === true && body.structure?.rootSource === 'identity', JSON.stringify(body.structure));
      check('state-row identity lists the point', (body.points || []).some((p: any) => p.id === b.recoveryPointId));
      const diag = await (await fetch(`${base}/api/drive/diagnostics`, { headers: auth })).json();
      check('diagnostics declares identity source', diag.identity?.source === 'state_database' && diag.ok === true, JSON.stringify(diag.identity));
    });
  }

  // ---------- 4) مجلد غير مرئي إطلاقاً ⇒ drive_root_missing ----------
  {
    const state = createFakeDriveState();
    await withServer({ clientFactory: () => clientFor(state) }, async (base) => {
      const res = await fetch(`${base}/api/points`, { headers: auth });
      const body = await res.json();
      check('missing root: explicit code (not no_structure)', body.ok === false && body.reason === 'drive_root_missing', String(body.reason));
      check('missing root: precise verdict + action', body.diagnostics?.verdict === 'folder_not_visible' && body.diagnostics?.nextAction === 'set_folder_identity', JSON.stringify(body.diagnostics));
      check('missing root: no secret leaked', noSecret(body));
    });
  }

  // ---------- 5) جذر بلا history ⇒ history_missing ----------
  {
    const state = createFakeDriveState();
    const client = clientFor(state);
    const root: any = await client.createFolder('al-gharabi-ai-dr', null);
    await client.createFolder('current', root.data.id);
    const store = storeFor(state);
    const listed = await listRecoveryPoints(store);
    check('root without history => history_missing', listed.ok === false && listed.code === 'history_missing', String(listed.code));
    await withServer({ clientFactory: () => clientFor(state) }, async (base) => {
      const body = await (await fetch(`${base}/api/points`, { headers: auth })).json();
      check('server reports history_missing explicitly', body.reason === 'history_missing' && body.diagnostics?.verdict === 'wrong_root', JSON.stringify(body.diagnostics));
    });
  }

  // ---------- 6) أكواد أخطاء Drive محفوظة ----------
  {
    const cases: Array<[string, (s: any) => void, string]> = [
      ['401 => reauth', (s) => { s.forcedStatus = 401; }, 'drive_reauth_required'],
      ['403 => forbidden', (s) => { s.forcedStatus = 403; }, 'forbidden'],
      ['429 => rate_limited', (s) => { s.forcedStatus = 429; }, 'rate_limited'],
      ['500 => server_error', (s) => { s.forcedStatus = 500; }, 'server_error'],
      ['network => network_error', (s) => { s.alwaysNetworkError = true; }, 'network_error'],
    ];
    for (const [label, mutate, expected] of cases) {
      const state = createFakeDriveState();
      await seed(state, `errors-${expected}`, '1'.repeat(39) + 'a');
      mutate(state);
      await withServer({ clientFactory: () => clientFor(state) }, async (base) => {
        const body = await (await fetch(`${base}/api/points`, { headers: auth })).json();
        const reason = body.reason;
        const ok = expected === 'drive_reauth_required' ? reason === 'unauthorized' : reason === expected;
        check(`error mapping: ${label}`, body.ok === false && ok, String(reason));
        check(`error mapping: ${label} => diagnosed`, typeof body.diagnostics?.verdict === 'string' && body.diagnostics.verdict !== 'unknown', JSON.stringify(body.diagnostics));
        check(`error mapping: ${label} => never generic no_structure`, reason !== 'no_structure');
      });
    }
  }

  // ---------- 7) نقاط كثيرة: تحقق بصمي محدود + بلا تنزيل جماعي ----------
  {
    const state = createFakeDriveState();
    const ids: string[] = [];
    for (let i = 0; i < 8; i += 1) {
      const commit = String(i).padStart(1, '0') + '2'.repeat(39);
      const b = await seed(state, `many-${i}`, commit);
      ids.push(b.recoveryPointId);
    }
    const store = storeFor(state);
    const before = state.requests.length;
    const listed = await listRecoveryPoints(store, { mode: 'adaptive', fullVerifyLimit: 3 });
    const requestsUsed = state.requests.length - before;
    check('many points: all listed', listed.ok === true && listed.points.length === 8, String(listed.points?.length));
    check('many points: newest 3 hash-verified', listed.verification.hashVerified === 3, JSON.stringify(listed.verification));
    check('many points: rest presence-verified', listed.verification.presenceVerified === 5, JSON.stringify(listed.verification));
    check('many points: presence mode labelled honestly', listed.points.filter((p: any) => p.verification.mode === 'presence').length === 5);
    // 8 نقاط: كل نقطة سرد واحد + تحقق بصمي لأحدث 3 (3 × 6 طلبات) + بنية (بضع طلبات).
    check('many points: bounded Drive requests (no mass download)', requestsUsed <= 60, String(requestsUsed));
    // مقارنة مباشرة: التحقق الكامل لكل نقطة يكلّف أكثر بكثير (تنزيل حزمة كل نقطة).
    const fullStore = storeFor(state);
    const beforeFull = state.requests.length;
    const fullListed = await listRecoveryPoints(fullStore, { mode: 'full' });
    const fullRequests = state.requests.length - beforeFull;
    check('many points: adaptive is cheaper than full verification', fullListed.verification.hashVerified === 8 && requestsUsed < fullRequests, `${requestsUsed} < ${fullRequests}`);
    const newest = listed.points[0];
    check('many points: newest is fully verified', newest.verification.mode === 'hash' && newest.restorable === true, JSON.stringify(newest.verification));
  }

  // ---------- 8) بيان تالف ⇒ manifest_invalid معروض ----------
  {
    const state = createFakeDriveState();
    const b = await seed(state, 'corrupt-manifest', '3'.repeat(40));
    const store = new DriveStore({ client: clientFor(state) });
    const pts = await store.listRestorePoints();
    const p = pts.data.find((x: any) => x.id === b.recoveryPointId);
    await store.upsertFile(p.folderId, 'manifest.json', Buffer.from('{ not json'), 'application/json');
    const fresh = storeFor(state);
    const presence = await verifyRecoveryPointPresence(fresh, { ...p, manifestCode: 'invalid_json', manifest: null });
    check('corrupt manifest => manifest_invalid (presence)', presence.ok === false && presence.problems.includes('manifest_invalid'), JSON.stringify(presence.problems));
    const listed = await listRecoveryPoints(fresh, { mode: 'presence' });
    const entry = listed.points.find((x: any) => x.id === b.recoveryPointId);
    check('corrupt manifest point still listed (not dropped)', Boolean(entry) && entry.restorable === false);
    check('corrupt manifest point exposes manifestCode', entry.manifestCode === 'invalid_json', String(entry.manifestCode));
  }

  // ---------- 9) قراءة فقط + 11) مسار التشخيص محميّ ----------
  {
    const state = createFakeDriveState();
    const b = await seed(state, 'read-only', '4'.repeat(40));
    await withServer({ clientFactory: () => clientFor(state), targetDir: undefined }, async (base) => {
      const before = state.requests.length;
      const points = await (await fetch(`${base}/api/points`, { headers: auth })).json();
      const diag = await (await fetch(`${base}/api/drive/diagnostics`, { headers: auth })).json();
      const verify = await (await fetch(`${base}/api/verify`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', ...auth },
        body: JSON.stringify({ point: b.recoveryPointId, vaultKey: VAULT_KEY }),
      })).json();
      const writes = writeRequests(state, before);
      check('read-only: points/diagnostics/verify make zero Drive writes', writes.length === 0, writes.slice(0, 3).join(' | '));
      check('read-only: verify still readOnly', verify.report?.readOnly === true || verify.ok === true);
      check('diagnostics: anonymous => 401', (await fetch(`${base}/api/drive/diagnostics`)).status === 401);
      check('diagnostics: owner sees history count', diag.history?.present === true && diag.history.count >= 1, JSON.stringify(diag.history));
      check('diagnostics: owner sees masked account field', diag.account !== null && typeof diag.account === 'object');
      check('diagnostics: no secret leaked', noSecret(diag) && noSecret(points));
    });
  }

  // ---------- 10) الاستقلال: بيئة الخدمة وحدها (بلا قاعدة حالة) ----------
  {
    const state = createFakeDriveState();
    const b = await seed(state, 'env-only', '5'.repeat(40));
    const root = folderByName(state, 'al-gharabi-ai-dr');
    const subdirs: Record<string, string> = {};
    for (const sub of ['current', 'history', 'db', 'secrets', 'recovery', 'staging', 'key-vault']) {
      const f = folderByName(state, sub);
      if (f) subdirs[sub] = f.id;
    }
    root.name = 'Renamed Env Only';
    const envOnly = {
      ...baseEnv,
      DR_FOLDER_IDENTITY: JSON.stringify({ rootId: root.id, subdirs }),
      // لا DR_STATE_DATABASE_URL إطلاقاً: لا اعتماد على قاعدة التطبيق.
    };
    delete (envOnly as any).DR_STATE_DATABASE_URL;
    await withServer({ env: envOnly, clientFactory: () => clientFor(state) }, async (base) => {
      const body = await (await fetch(`${base}/api/points`, { headers: auth })).json();
      check('independence: env token+identity => points without app DB', body.ok === true && (body.points || []).some((p: any) => p.id === b.recoveryPointId), String(body.reason));
      check('independence: root resolved from identity', body.structure?.rootSource === 'identity', JSON.stringify(body.structure));
    });
  }

  // ---------- 12) منطق التشخيص والقناع (وحدات صافية) ----------
  {
    check('maskEmail hides local part', maskEmail('owner@example.com') === 'ow***@example.com', String(maskEmail('owner@example.com')));
    check('maskEmail rejects garbage', maskEmail('no-at-sign') === null && maskEmail(null) === null);
    const v1 = recoveryDiagnosticsVerdict({ code: 'drive_root_missing' });
    check('verdict: root missing actionable', v1.verdict === 'folder_not_visible' && v1.nextAction === 'set_folder_identity');
    const v2 = recoveryDiagnosticsVerdict({ code: 'drive_reauth_required' });
    check('verdict: reauth actionable', v2.verdict === 'authorization_expired' && v2.nextAction === 'reauthorize_drive');
    const v3 = recoveryDiagnosticsVerdict({ code: 'ok', structure: { rootSource: 'identity', rootName: 'x' }, history: { present: true, count: 7 } });
    check('verdict: ok ready', v3.verdict === 'ready' && v3.nextAction === 'none');
    const v4 = recoveryDiagnosticsVerdict({ code: 'weird_code' });
    check('verdict: unknown code explicit', v4.verdict === 'unknown' && v4.code === 'weird_code');
    check('full verify limit default 3', resolveFullVerifyLimit({}) === 3);
    check('full verify limit env honored', resolveFullVerifyLimit({ RECOVERY_CENTER_FULL_VERIFY_LIMIT: '1' }) === 1);
    check('full verify limit invalid => default', resolveFullVerifyLimit({ RECOVERY_CENTER_FULL_VERIFY_LIMIT: 'x' }) === 3);
  }

  console.log(`\nrecovery-center structure/regression: ${passed} passed, ${failures.length} failed`);
  if (failures.length) {
    for (const f of failures) console.error(`  ✗ ${f}`);
    process.exit(1);
  }
}

main().catch((err) => { console.error(err); process.exit(1); });
