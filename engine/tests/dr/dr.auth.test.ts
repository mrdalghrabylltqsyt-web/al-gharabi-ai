/**
 * اختبارات تفويض Drive — بخادم رمز وهمي (transporter محقون) بلا Google حقيقي.
 *
 * يثبت: توليد رابط التفويض (offline + drive.file + state)، فرض النطاق ومنع
 * `auth/drive`، حماية CSRF (state أحادي الاستخدام + TTL + ربط المستخدم/redirect)،
 * تبادل الرمز وتجديده وتصنيف الفشل، تشفير رمز التجديد (لا نص صريح)، وأن البيئة
 * لا تُكشف قيمها.
 */

import {
  enforceDriveFileScope,
  buildDriveAuthorizationUrl,
  exchangeDriveAuthCode,
  refreshDriveAccessToken,
  createRefreshTokenProvider,
  encryptDriveSecret,
  decryptDriveSecret,
  decodeTokenEncryptionKey,
  inspectTokenEncryptionKey,
  inspectDriveAuthEnv,
  diagnoseDriveRefreshToken,
  inspectDriveOAuthClient,
  trimmedEnvValue,
} from '../../../tools/dr/drive-auth.mjs';
import { DriveStateStore } from '../../../tools/dr/drive-auth-url.mjs';
import { DRIVE_FILE_SCOPE, DRIVE_OAUTH_REDIRECT_URI } from '../../../tools/dr/cloud-lib.mjs';
import { Gaxios } from 'gaxios';

let passed = 0;
const failures: string[] = [];
function check(name: string, condition: boolean, detail = ''): void {
  if (condition) passed += 1;
  else failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
}

const TEST_KEY = 'a'.repeat(64); // 32 بايت hex (اختباري فقط)
const AUTH_ENV: Record<string, string> = {
  DRIVE_OAUTH_CLIENT_ID: '1234567890-test.apps.googleusercontent.com',
  DRIVE_OAUTH_CLIENT_SECRET: 'GOCSPX-not-a-real-secret-value',
  DRIVE_TOKEN_ENCRYPTION_KEY: TEST_KEY,
};

/** خادم رمز وهمي: Gaxios حقيقي مع `request` مُستبدل (يوفّر interceptors). */
function makeFakeTokenTransport(state: { fail?: string; status?: number; lastBody?: any; lastUrl?: string }) {
  const g = new Gaxios();
  g.request = (async (opts: any) => {
    state.lastUrl = opts.url;
    state.lastBody = opts.data ?? opts.body;
    if (state.fail) {
      // gaxios يرمي عند غير 2xx؛ نحاكي ذلك بنفس شكل الخطأ (response.status/data).
      const err: any = new Error(state.fail);
      err.response = { status: state.status || 400, data: { error: state.fail } };
      throw err;
    }
    return {
      status: 200,
      headers: {},
      config: {},
      data: {
        access_token: 'ya29.fake-access-token',
        expires_in: 3600,
        refresh_token: '1//fake-refresh-token-not-real-abcdefghijklmnop',
        scope: DRIVE_FILE_SCOPE,
        token_type: 'Bearer',
      },
    };
  }) as any;
  return g;
}

async function main() {
  // --- فرض النطاق ---
  check('drive.file accepted', enforceDriveFileScope([DRIVE_FILE_SCOPE]).ok === true);
  check('full drive rejected', enforceDriveFileScope(['https://www.googleapis.com/auth/drive']).ok === false);
  check('drive.readonly rejected', enforceDriveFileScope(['https://www.googleapis.com/auth/drive.readonly']).ok === false);
  check('missing drive.file rejected', enforceDriveFileScope(['https://www.googleapis.com/auth/userinfo.email']).code === 'missing_drive_file_scope');
  check('mixed forbidden rejected', enforceDriveFileScope([DRIVE_FILE_SCOPE, 'https://www.googleapis.com/auth/drive']).ok === false);

  // --- رابط التفويض ---
  {
    const res = buildDriveAuthorizationUrl({ env: AUTH_ENV, state: 'state-abc', redirectUri: DRIVE_OAUTH_REDIRECT_URI });
    check('auth url built', res.ok === true && typeof res.url === 'string');
    check('auth url has drive.file scope', res.url.includes(encodeURIComponent(DRIVE_FILE_SCOPE)));
    check('auth url offline', /access_type=offline/.test(res.url));
    check('auth url has state', /state=state-abc/.test(res.url));
    check('auth url redirect matches', res.url.includes(encodeURIComponent(DRIVE_OAUTH_REDIRECT_URI)));
    const scopeParam = decodeURIComponent(/[?&]scope=([^&]*)/.exec(res.url)?.[1] || '');
    check('auth url scope param is drive.file only', scopeParam.split(/\s+/).every((s) => s === DRIVE_FILE_SCOPE) && scopeParam.includes(DRIVE_FILE_SCOPE));
    const bad = buildDriveAuthorizationUrl({ env: AUTH_ENV, state: 's', scopes: ['https://www.googleapis.com/auth/drive'] });
    check('auth url rejects forbidden scope', bad.ok === false && bad.code === 'forbidden_scope');
  }

  // --- CSRF state store ---
  {
    const persisted: any[] = [];
    const store = new DriveStateStore({ persist: (s) => persisted.push(s), env: AUTH_ENV, now: () => 1_000_000 });
    const created = store.create('user-1', { env: AUTH_ENV });
    check('state created', created.ok === true && created.state.length >= 32);
    check('state url built', typeof created.url === 'string' && created.url.includes('drive.file'));
    const consume = store.consume(created.state, { userId: 'user-1' });
    check('state consumed once', consume.ok === true);
    const reuse = store.consume(created.state, { userId: 'user-1' });
    check('state single-use', reuse.ok === false && reuse.code === 'state_reused');
    const unknown = store.consume('nope', {});
    check('unknown state rejected', unknown.ok === false && unknown.code === 'unknown_state');
    // TTL
    let clock = 2_000_000;
    const s2 = new DriveStateStore({ now: () => clock });
    const c2 = s2.create('u', { env: AUTH_ENV });
    check('state url created with env', c2.ok === true && Boolean(c2.state));
    clock += 11 * 60 * 1000; // > 10 دقائق
    const exp = s2.consume(c2.state, {});
    check('state expired after TTL', exp.ok === false && exp.code === 'state_expired');
    // mismatch المستخدم وredirect
    const s3 = new DriveStateStore({ now: () => 5 });
    const c3 = s3.create('owner', { env: AUTH_ENV, redirectUri: DRIVE_OAUTH_REDIRECT_URI });
    check('state user mismatch', s3.consume(c3.state, { userId: 'other' }).code === 'state_user_mismatch');
    check('state redirect mismatch', s3.consume(c3.state, { redirectUri: 'https://evil.example/cb' }).code === 'state_redirect_mismatch');
    const c4 = s3.create('owner', { env: AUTH_ENV, redirectUri: DRIVE_OAUTH_REDIRECT_URI });
    check('state redirect match ok', s3.consume(c4.state, { userId: 'owner', redirectUri: DRIVE_OAUTH_REDIRECT_URI }).ok === true);
    check('state forbidden scope rejected', s3.create('owner', { env: AUTH_ENV, scopes: ['https://www.googleapis.com/auth/drive'] }).ok === false);
    check('state persisted', persisted.length > 0);
  }

  // --- تبادل الرمز ---
  {
    const state: any = {};
    const res = await exchangeDriveAuthCode('auth-code-123', { env: AUTH_ENV, transporter: makeFakeTokenTransport(state) });
    check('exchange ok', res.ok === true && Boolean(res.refreshToken));
    check('exchange got refresh token', /^1\/\//.test(res.refreshToken));
    check('exchange scope enforced', enforceDriveFileScope(res.scope).ok === true);
    check('exchange missing code', (await exchangeDriveAuthCode('', { env: AUTH_ENV })).code === 'missing_code');
  }

  // --- تجديد الرمز ---
  {
    const state: any = {};
    const res = await refreshDriveAccessToken('1//refresh', { env: AUTH_ENV, transporter: makeFakeTokenTransport(state) });
    check('refresh ok', res.ok === true && Boolean(res.accessToken));
    const fail: any = { fail: 'invalid_grant', status: 400 };
    const bad = await refreshDriveAccessToken('1//refresh', { env: AUTH_ENV, transporter: makeFakeTokenTransport(fail) });
    check('refresh invalid_grant classified', bad.ok === false && bad.code === 'invalid_grant');
    const unauth: any = { fail: 'invalid_client', status: 401 };
    const u = await refreshDriveAccessToken('1//refresh', { env: AUTH_ENV, transporter: makeFakeTokenTransport(unauth) });
    check('invalid_client distinct from unauthorized', u.code === 'invalid_client');
    const srv: any = { fail: 'backend_error', status: 503 };
    const s = await refreshDriveAccessToken('1//refresh', { env: AUTH_ENV, transporter: makeFakeTokenTransport(srv) });
    check('refresh server_error classified', s.code === 'server_error');
    // 401 بلا invalid_client => كود دقيق لا `unauthorized` عام
    const plain401: any = { fail: 'unauthorized', status: 401 };
    const p401 = await refreshDriveAccessToken('1//refresh', { env: AUTH_ENV, transporter: makeFakeTokenTransport(plain401) });
    check('token_refresh_unauthorized distinct', p401.code === 'token_refresh_unauthorized');
    // أي خطأ آخر => token_refresh_other_error لا unauthorized
    const other: any = { fail: 'weird_error', status: 400 };
    const o = await refreshDriveAccessToken('1//refresh', { env: AUTH_ENV, transporter: makeFakeTokenTransport(other) });
    check('token_refresh_other_error distinct', o.code === 'token_refresh_other_error');
    check('no token error collapses to unauthorized', [bad.code, u.code, s.code, p401.code, o.code].every((c) => c !== 'unauthorized'));
  }

  // --- تشخيص رمز التجديد (قراءة فقط، بلا كشف قيمة) ---
  {
    const enc = encryptDriveSecret('1//diag-refresh-token-secret', AUTH_ENV as any);
    // 1) فكّ تشفير صحيح + تجديد ناجح
    const okDiag = await diagnoseDriveRefreshToken({ encrypted: enc, env: AUTH_ENV, transporter: makeFakeTokenTransport({}) });
    check('diagnose stored+decryptable+refresh ok', okDiag.stored === true && okDiag.decryptable === true && okDiag.providerRefresh === 'ok' && okDiag.reason === 'token_refresh_ok');
    check('diagnose no secret leak (ok)', !JSON.stringify(okDiag).includes('diag-refresh-token-secret') && !JSON.stringify(okDiag).includes('ya29.'));
    // 2) مفتاح خاطئ => غير قابل للفك، بلا تجديد
    const wrongKeyDiag = await diagnoseDriveRefreshToken({ encrypted: enc, env: { ...AUTH_ENV, DRIVE_TOKEN_ENCRYPTION_KEY: 'b'.repeat(64) } as any, transporter: makeFakeTokenTransport({}) });
    check('diagnose wrong key undecryptable', wrongKeyDiag.stored === true && wrongKeyDiag.decryptable === false && wrongKeyDiag.providerRefresh === 'not_tested' && wrongKeyDiag.reason === 'refresh_token_undecryptable');
    check('diagnose no secret leak (wrong key)', !JSON.stringify(wrongKeyDiag).includes('diag-refresh-token-secret'));
    // 3) رمز مفقود
    const missingDiag = await diagnoseDriveRefreshToken({ encrypted: null, env: AUTH_ENV });
    check('diagnose missing token', missingDiag.stored === false && missingDiag.reason === 'no_refresh_token' && missingDiag.providerRefresh === 'not_tested');
    // 4) invalid_client من Google
    const badClientDiag = await diagnoseDriveRefreshToken({ encrypted: enc, env: AUTH_ENV, transporter: makeFakeTokenTransport({ fail: 'invalid_client', status: 401 }) });
    check('diagnose invalid_client', badClientDiag.decryptable === true && badClientDiag.providerRefresh === 'failed' && badClientDiag.reason === 'invalid_client');
    // 5) token refresh unauthorized (401 عام)
    const unauthDiag = await diagnoseDriveRefreshToken({ encrypted: enc, env: AUTH_ENV, transporter: makeFakeTokenTransport({ fail: 'unauthorized', status: 401 }) });
    check('diagnose token_refresh_unauthorized', unauthDiag.providerRefresh === 'failed' && unauthDiag.reason === 'token_refresh_unauthorized');
    // 6) اعتماد غير مضبوط => client_missing بلا محاولة شبكة
    const noCfgDiag = await diagnoseDriveRefreshToken({ encrypted: enc, env: { DRIVE_TOKEN_ENCRYPTION_KEY: TEST_KEY } as any });
    check('diagnose client_missing', noCfgDiag.decryptable === true && noCfgDiag.providerRefresh === 'failed' && noCfgDiag.reason === 'client_missing');
    // 6ب) سرّ مفقود فقط => client_secret_missing
    const noSecretDiag = await diagnoseDriveRefreshToken({ encrypted: enc, env: { ...AUTH_ENV, DRIVE_OAUTH_CLIENT_SECRET: '' } as any });
    check('diagnose client_secret_missing', noSecretDiag.reason === 'client_secret_missing');
    // 7) لا سرّ في أي حقل من الحقول التشخيصية
    const allReasons = [okDiag, wrongKeyDiag, missingDiag, badClientDiag, unauthDiag, noCfgDiag, noSecretDiag].map((d) => JSON.stringify(d)).join(' ');
    check('diagnose never leaks token/secret', !allReasons.includes('diag-refresh-token-secret') && !allReasons.includes('GOCSPX') && !allReasons.includes('ya29.'));
  }

  // --- قصّ المسافات/التنصيص + فحص اعتماد العميل (بلا كشف قيمة) ---
  {
    check('trim whitespace', trimmedEnvValue('  abc  ') === 'abc');
    check('trim quotes', trimmedEnvValue('"abc"') === 'abc');
    check('trim newline', trimmedEnvValue('abc\n') === 'abc');
    check('trim non-string passthrough', trimmedEnvValue(undefined as any) === undefined);
    const clean = inspectDriveOAuthClient(AUTH_ENV as any);
    check('oauth client present + no whitespace', clean.clientIdPresent === true && clean.clientSecretPresent === true && clean.clientIdHadWhitespace === false && clean.clientSecretHadWhitespace === false);
    check('oauth client google format', clean.clientIdFormat === 'google_client_id');
    check('oauth client fingerprint safe', /^[0-9a-f]{12}$/.test(clean.clientIdFingerprint || '') && !JSON.stringify(clean).includes('apps.googleusercontent.com'));
    const padded = inspectDriveOAuthClient({ ...AUTH_ENV, DRIVE_OAUTH_CLIENT_ID: AUTH_ENV.DRIVE_OAUTH_CLIENT_ID + ' ', DRIVE_OAUTH_CLIENT_SECRET: ' ' + AUTH_ENV.DRIVE_OAUTH_CLIENT_SECRET } as any);
    check('oauth client whitespace detected', padded.clientIdHadWhitespace === true && padded.clientSecretHadWhitespace === true);
    // العميل يقصّ فعلاً: نفس البصمة مع/بلا مسافة => التطابق مضمون
    check('oauth client trims to same fingerprint', padded.clientIdFingerprint === clean.clientIdFingerprint && padded.clientIdLength === clean.clientIdLength);
    // createDriveOAuthClient يقصّ القيم فعلاً
    const created = await import('../../../tools/dr/drive-auth.mjs');
    const oc = created.createDriveOAuthClient({ env: { ...AUTH_ENV, DRIVE_OAUTH_CLIENT_ID: AUTH_ENV.DRIVE_OAUTH_CLIENT_ID + '\n' } as any });
    check('createDriveOAuthClient ok after trim', oc.ok === true);
    check('createDriveOAuthClient client_missing', created.createDriveOAuthClient({ env: {} as any }).code === 'client_missing');
    check('createDriveOAuthClient secret_missing', created.createDriveOAuthClient({ env: { DRIVE_OAUTH_CLIENT_ID: 'x' } as any }).code === 'client_secret_missing');
  }

  // --- تجاوز قيمة DRIVE غير الصالحة إلى اعتماد Google القائم (منع invalid_client) ---
  {
    const created = await import('../../../tools/dr/drive-auth.mjs');
    const googleId = '999888777666-google.apps.googleusercontent.com';
    const envBadDrive = {
      DRIVE_OAUTH_CLIENT_ID: 'a'.repeat(64), // قيمة بطول 64 (ليست معرّف Google)
      DRIVE_OAUTH_CLIENT_SECRET: 'drive-secret',
      GOOGLE_OAUTH_CLIENT_ID: googleId,
      GOOGLE_OAUTH_CLIENT_SECRET: 'google-secret',
    } as any;
    const res = created.resolveDriveClientCredentials(envBadDrive);
    check('fallback uses google id', res.clientId === googleId && res.clientIdSource === 'google_fallback');
    check('fallback flags ignored drive id', res.driveClientIdIgnored === true);
    const info = created.inspectDriveOAuthClient(envBadDrive);
    check('inspect reports unknown_format for bad drive id', info.clientIdFormat === 'unknown_format' && info.clientIdLength === 64);
    check('inspect effective source google_fallback', info.effectiveClientIdSource === 'google_fallback' && info.effectiveClientIdLooksLikeGoogle === true && info.driveClientIdIgnored === true);
    check('inspect google fallback available', info.googleFallbackAvailable === true);
    const oc = created.createDriveOAuthClient({ env: envBadDrive });
    check('createDriveOAuthClient ok via fallback', oc.ok === true);
    // عندما يكون معرّف DRIVE صالحاً، لا يُستخدم Google
    const resGood = created.resolveDriveClientCredentials({ ...AUTH_ENV, GOOGLE_OAUTH_CLIENT_ID: googleId, GOOGLE_OAUTH_CLIENT_SECRET: 'g' } as any);
    check('drive id wins when valid', resGood.clientIdSource === 'drive' && resGood.clientId === AUTH_ENV.DRIVE_OAUTH_CLIENT_ID);
    // بلا أي معرّف Google صالح: يُبقي قيمة DRIVE (لا كسر)
    const resNoGoogle = created.resolveDriveClientCredentials({ DRIVE_OAUTH_CLIENT_ID: '123456789012', DRIVE_OAUTH_CLIENT_SECRET: 's' } as any);
    check('numeric drive id retained without google', resNoGoogle.clientId === '123456789012' && resNoGoogle.clientIdSource === 'drive');
  }

  // --- مزوّد الرمز ---
  {
    const state: any = {};
    const provider = createRefreshTokenProvider({ env: AUTH_ENV, refreshToken: '1//refresh', transporter: makeFakeTokenTransport(state) });
    const token = await provider();
    check('token provider returns access token', token === 'ya29.fake-access-token');
    const token2 = await provider();
    check('token provider caches', token2 === token);
    const none = createRefreshTokenProvider({ env: {} });
    let threw = false;
    try { await none(); } catch { threw = true; }
    check('token provider without refresh throws', threw === true);
    // فشل التجديد يحمل كوداً دقيقاً + كود المزوّد + رمز HTTP (بلا قيمة سرّية).
    const unauth = createRefreshTokenProvider({ env: AUTH_ENV, refreshToken: '1//refresh', transporter: makeFakeTokenTransport({ fail: 'unauthorized_client', status: 401 }) });
    let err: any = null;
    try { await unauth(); } catch (e) { err = e; }
    check('provider surfaces precise token error', err?.code === 'token_refresh_unauthorized' && err?.providerCode === 'unauthorized_client' && err?.httpStatus === 401);
  }

  // --- رمز تجديد دوّره Google يُبلَّغ للمستدعي بدل إسقاطه ---
  {
    const seen: string[] = [];
    const rotating = createRefreshTokenProvider({ env: AUTH_ENV, refreshToken: '1//old-token', transporter: makeFakeTokenTransport({}), onRotated: (t: string) => { seen.push(t); } });
    await rotating();
    check('rotated refresh token is reported', seen.length === 1 && seen[0] === '1//fake-refresh-token-not-real-abcdefghijklmnop', JSON.stringify(seen));
    const same: string[] = [];
    const noRotation = createRefreshTokenProvider({ env: AUTH_ENV, refreshToken: '1//fake-refresh-token-not-real-abcdefghijklmnop', transporter: makeFakeTokenTransport({}), onRotated: (t: string) => { same.push(t); } });
    await noRotation();
    check('unchanged refresh token is not re-reported', same.length === 0, JSON.stringify(same));
    const failing = createRefreshTokenProvider({ env: AUTH_ENV, refreshToken: '1//x', transporter: makeFakeTokenTransport({}), onRotated: () => { throw new Error('persist down'); } });
    let tokenWhenPersistFails: string | null = null;
    try { tokenWhenPersistFails = await failing(); } catch { /* فشل الحفظ لا يُسقط الدورة */ }
    check('rotation persistence failure does not break the call', tokenWhenPersistFails === 'ya29.fake-access-token');
  }

  // --- تشفير رمز التجديد ---
  {
    const enc = encryptDriveSecret('1//super-secret-refresh', AUTH_ENV as any);
    check('encrypted record has alg', enc.alg === 'aes-256-gcm');
    check('encrypted record no plaintext', !JSON.stringify(enc).includes('super-secret'));
    const dec = decryptDriveSecret(enc, AUTH_ENV as any);
    check('decrypt roundtrip', dec === '1//super-secret-refresh');
    const wrong = decryptDriveSecret(enc, { DRIVE_TOKEN_ENCRYPTION_KEY: 'b'.repeat(64) } as any);
    check('decrypt wrong key fails', wrong === null);
    check('decode key valid hex', decodeTokenEncryptionKey(TEST_KEY)?.length === 32);
    check('decode key rejects short', decodeTokenEncryptionKey('abcd') === null);
    check('inspect key missing', inspectTokenEncryptionKey({}).state === 'missing');
    check('inspect key invalid', inspectTokenEncryptionKey({ DRIVE_TOKEN_ENCRYPTION_KEY: 'short' }).state === 'invalid');
    check('inspect key valid', inspectTokenEncryptionKey({ DRIVE_TOKEN_ENCRYPTION_KEY: TEST_KEY }).state === 'valid');
  }

  // --- البيئة لا تكشف قيماً ---
  {
    const info = inspectDriveAuthEnv(AUTH_ENV as any);
    const json = JSON.stringify(info);
    check('env info flags only', info.clientIdConfigured === true && info.clientSecretConfigured === true);
    check('env info no values', !json.includes('GOCSPX') && !json.includes('googleusercontent') && !json.includes(TEST_KEY));
    check('env info redirect', info.redirectUri === DRIVE_OAUTH_REDIRECT_URI);
    check('env info scope', info.scope === DRIVE_FILE_SCOPE);
  }

  if (failures.length) {
    console.error(`DR AUTH TESTS FAILED (${failures.length}):`);
    for (const f of failures) console.error(`  - ${f}`);
    process.exit(1);
  }
  console.log(`DR AUTH TESTS PASSED: ${passed} checks`);
}

main().catch((err) => {
  console.error('DR AUTH TESTS CRASHED:', err);
  process.exit(1);
});
