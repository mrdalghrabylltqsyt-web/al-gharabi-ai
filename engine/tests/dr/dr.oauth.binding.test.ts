/**
 * اختبار انحدار: **ربط رمز تجديد Drive بعميل OAuth الذي صكّه**.
 *
 * الجذر المُثبت (2026-12-25): رمز التجديد المخزَّن مشفّراً لم يكن يحمل أي أثر للعميل
 * الذي أصدره، فحين رد Google `invalid_grant` كان التشخيص يقول «أعد الربط» بلا تمييز
 * بين سببين مختلفين تماماً:
 *   - تغيّر عميل OAuth بعد التفويض (الرمز يخصّ عميلاً آخر ⇒ رفض حتمي)،
 *   - إبطال الرمز من جهة الحساب أو انتهاء صلاحيته في وضع Testing.
 *
 * يثبت هذا الاختبار (Drive ووهمي بالكامل، بلا شبكة وبلا سرّ حقيقي):
 *  1) التفويض الناجح يحفظ بصمة العميل + تاريخ التفويض + بصمة الرمز (بلا أي سرّ).
 *  2) تطابق البصمة ⇒ status=match، واختلافها ⇒ client_changed كحقيقة لا فرضية.
 *  3) تفويض قديم بلا بصمة ⇒ unrecorded مع فرضيات موسومة صراحةً (لا ادّعاء سبب).
 *  4) رسالة المالك تتغيّر حسب الدليل: توحيد العميل أو إعادة الربط.
 *  5) مركز الاستعادة المستقل يشخّص السبب من نفس صفّ التحكّم ويُنبّه المالك.
 *  6) قناة التنبيه الصادقة: بلا قناة ⇒ لا ادّعاء تسليم، وبرمز بوت ⇒ تسليم مرة واحدة.
 *  7) المشرف: رمز مخزَّن مرفوض = فشل تفويض صريح (لا «مفوّض» كاذب)، والنسخة تُتخطّى.
 *  8) لا قيمة سرّية (رمز/معرّف عميل/سرّ عميل) في أي استجابة أو رسالة تنبيه.
 */

import express from 'express';
import type { Server } from 'node:http';
import { createFakeDriveState, makeFakeTransport } from './helpers/fakeDrive';
import { makeFakeTokenTransport } from './helpers/fakeTokenTransport';
import { registerDriveRoutes } from '../../dr/routes';
import { DriveClient } from '../../../tools/dr/drive-client.mjs';
import { encryptDriveSecret } from '../../../tools/dr/drive-auth.mjs';
import { buildTokenBinding, assessTokenBinding, currentClientFingerprint } from '../../../tools/dr/token-binding.mjs';
import { createOwnerAlerter, alertChannelStatus } from '../../../tools/dr/centerAlerts.mjs';
import { createRecoveryCenterServer, recoveryDiagnosticsVerdict } from '../../../tools/dr/recovery-center.mjs';
import { inspectModule, PATROL_CHECKS } from '../../ops/engineerPatrol';

let passed = 0;
const failures: string[] = [];
function check(name: string, condition: boolean, detail = ''): void {
  if (condition) passed += 1;
  else failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
}

const TOKEN_KEY = 'c4'.repeat(32);
const CLIENT_A = '111111111111-client-a.apps.googleusercontent.com';
const CLIENT_B = '222222222222-client-b.apps.googleusercontent.com';
const CLIENT_SECRET = 'GOCSPX-fake-not-a-real-client-secret';
const REFRESH_TOKEN = '1//fake-not-a-real-refresh-token-abcdefghijklmnop';
const OWNER_TOKEN = 'binding-owner-' + 'k'.repeat(30);

const ENV_A: Record<string, string> = {
  DRIVE_OAUTH_CLIENT_ID: CLIENT_A,
  DRIVE_OAUTH_CLIENT_SECRET: CLIENT_SECRET,
  DRIVE_TOKEN_ENCRYPTION_KEY: TOKEN_KEY,
};
const ENV_B: Record<string, string> = { ...ENV_A, DRIVE_OAUTH_CLIENT_ID: CLIENT_B };

function noSecret(text: string): boolean {
  return !text.includes(CLIENT_A) && !text.includes(CLIENT_B) && !text.includes(CLIENT_SECRET) && !text.includes(REFRESH_TOKEN) && !text.includes(TOKEN_KEY);
}

async function listen(app: express.Express): Promise<{ base: string; close: () => Promise<void> }> {
  const server: Server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const port = (server.address() as any).port;
  return { base: `http://127.0.0.1:${port}`, close: () => new Promise<void>((r) => server.close(() => r())) };
}

async function main() {
  // ---------- 1) بناء الربط: بصمات مقصوصة فقط، بلا سرّ ----------
  {
    const binding = buildTokenBinding({ env: ENV_A, plainToken: REFRESH_TOKEN, at: '2026-12-25T00:00:00.000Z' });
    check('binding: client fingerprint is 12 hex', /^[0-9a-f]{12}$/.test(String(binding.clientFingerprint)), String(binding.clientFingerprint));
    check('binding: token fingerprint is 12 hex', /^[0-9a-f]{12}$/.test(String(binding.tokenFingerprint)), String(binding.tokenFingerprint));
    check('binding: authorizedAt recorded', binding.authorizedAt === '2026-12-25T00:00:00.000Z');
    check('binding: no secret in record', noSecret(JSON.stringify(binding)), JSON.stringify(binding));
    check('binding: client id source recorded', binding.clientIdSource === 'drive', String(binding.clientIdSource));
    const other = buildTokenBinding({ env: ENV_A, plainToken: REFRESH_TOKEN + '-2' });
    check('binding: different token => different fingerprint', other.tokenFingerprint !== binding.tokenFingerprint);
    check('binding: same client => same fingerprint', currentClientFingerprint(ENV_A).fingerprint === binding.clientFingerprint);
    check('binding: other client => other fingerprint', currentClientFingerprint(ENV_B).fingerprint !== binding.clientFingerprint);
  }

  // ---------- 2) الحكم: تطابق / اختلاف (حقيقة) / غير مسجَّل (فرضيات) ----------
  {
    const binding = buildTokenBinding({ env: ENV_A, plainToken: REFRESH_TOKEN, at: new Date(Date.now() - 2 * 86400000).toISOString() });
    const match = assessTokenBinding({ controlValue: binding, env: ENV_A, providerCode: 'invalid_grant' });
    check('assess: same client => match', match.status === 'match', match.status);
    check('assess: match with rejection says cause is not client', match.hypotheses.every((h) => h.confidence === 'hypothesis') && match.facts.some((f) => /ليس اختلاف عميل/.test(f)), JSON.stringify(match.facts));
    check('assess: match keeps reauthorize action', match.nextAction === 'reauthorize_drive', match.nextAction);

    const changed = assessTokenBinding({ controlValue: binding, env: ENV_B, providerCode: 'invalid_grant' });
    check('assess: changed client => client_changed', changed.status === 'client_changed', changed.status);
    check('assess: changed client is a fact not a hypothesis', changed.hypotheses.length === 0 && changed.facts.some((f) => /مثبت/.test(f)), JSON.stringify(changed.facts));
    check('assess: changed client action = align', changed.nextAction === 'align_oauth_client', changed.nextAction);
    check('assess: changed client exposes both fingerprints', /^[0-9a-f]{12}$/.test(String(changed.storedClientFingerprint)) && /^[0-9a-f]{12}$/.test(String(changed.currentClientFingerprint)));
    check('assess: no secret leaked', noSecret(JSON.stringify(changed)));

    const unrecorded = assessTokenBinding({ controlValue: { driveRefreshToken: { alg: 'aes-256-gcm' } }, env: ENV_A, providerCode: 'invalid_grant' });
    check('assess: legacy token => unrecorded', unrecorded.status === 'unrecorded', unrecorded.status);
    check('assess: unrecorded lists labelled hypotheses only', unrecorded.hypotheses.length === 3 && unrecorded.hypotheses.every((h) => h.confidence === 'hypothesis'), JSON.stringify(unrecorded.hypotheses.map((h) => h.code)));
    check('assess: unrecorded admits it cannot decide', unrecorded.facts.some((f) => /لا يمكن الجزم/.test(f)), JSON.stringify(unrecorded.facts));
    check('assess: unrecorded still asks reauth on rejection', unrecorded.nextAction === 'reauthorize_drive');

    const noToken = assessTokenBinding({ controlValue: {}, env: ENV_A, providerCode: null });
    check('assess: no token => no reauth demanded', noToken.nextAction === 'record_on_next_authorization', noToken.nextAction);
  }

  // ---------- 3) التطبيق الرئيسي: callback يحفظ الربط، والتفاصيل تعرضه ----------
  {
    const app = express();
    app.use(express.json());
    const drControl: any = { driveOAuthStates: [], driveRefreshToken: null, driveLastError: null };
    const fakeState = createFakeDriveState();
    const authenticateToken: any = (req: any, res: any, next: any) => {
      if (!req.headers['x-owner']) return res.status(401).json({ success: false, error: 'no session' });
      req.user = { id: 'owner-1', role: 'owner' };
      return next();
    };
    registerDriveRoutes(app, {
      authenticateToken,
      requireOwner: (_req: any, _res: any, next: any) => next(),
      env: ENV_A,
      loadControl: () => drControl,
      persistControl: (partial) => { Object.assign(drControl, partial); },
      clientFactory: () => new DriveClient({ transport: makeFakeTransport(fakeState), tokenProvider: () => 'tok' }),
      oauthTransport: makeFakeTokenTransport(),
      now: () => '2026-12-25T00:00:00.000Z',
    } as any);
    const { base, close } = await listen(app);
    try {
      const authBody = await (await fetch(`${base}/api/dr/drive/auth-url`, { headers: { 'x-owner': '1' } })).json();
      const state = /[?&]state=([0-9a-f]+)/.exec(authBody.url)![1];
      const res = await fetch(`${base}/api/dr/drive/callback?code=valid-code&state=${state}`, { headers: { Accept: 'application/json' } });
      const body = await res.json();
      check('main: callback authorized', res.status === 200 && body.success === true, `status=${res.status}`);
      check('main: client fingerprint persisted', /^[0-9a-f]{12}$/.test(String(drControl.driveTokenClientFingerprint)), String(drControl.driveTokenClientFingerprint));
      check('main: token fingerprint persisted', /^[0-9a-f]{12}$/.test(String(drControl.driveTokenFingerprint)), String(drControl.driveTokenFingerprint));
      check('main: authorizedAt persisted', drControl.driveAuthorizedAt === '2026-12-25T00:00:00.000Z', String(drControl.driveAuthorizedAt));
      check('main: persisted binding holds no secret', noSecret(JSON.stringify(drControl)));

      const det = await (await fetch(`${base}/api/dr/health/detail`, { headers: { 'x-owner': '1' } })).json();
      check('main: detail exposes binding match', det.dr.tokenBinding?.status === 'match', JSON.stringify(det.dr.tokenBinding?.status));
      check('main: detail binding has no secret', noSecret(JSON.stringify(det)));

      // العميل تغيّر بعد التفويض: الصحة العامة تُعلن الحالة بلا بصمات.
      const health = await (await fetch(`${base}/api/dr/health`)).json();
      check('main: public health exposes binding status only', health.dr.tokenBinding?.status === 'match' && !JSON.stringify(health.dr.tokenBinding).includes(String(drControl.driveTokenClientFingerprint)), JSON.stringify(health.dr.tokenBinding));
      check('main: public health keeps no fingerprint', !JSON.stringify(health).includes(String(drControl.driveTokenClientFingerprint)));
    } finally {
      await close();
    }
  }

  // ---------- 4) مركز الاستعادة المستقل: تشخيص السبب + تنبيه صادق ----------
  {
    const encrypted = encryptDriveSecret(REFRESH_TOKEN, ENV_A);
    const bindingA = buildTokenBinding({ env: ENV_A, plainToken: REFRESH_TOKEN, at: '2026-12-01T00:00:00.000Z' });
    const controlValue = {
      driveRefreshToken: encrypted,
      driveTokenClientFingerprint: bindingA.clientFingerprint,
      driveTokenFingerprint: bindingA.tokenFingerprint,
      driveAuthorizedAt: bindingA.authorizedAt,
    };
    const env: any = {
      ...ENV_B, // المركز يستخدم عميلاً آخر (الحالة الحقيقية: رمز صادر عن عميل مختلف)
      RECOVERY_CENTER_OWNER_TOKEN: OWNER_TOKEN,
      DR_STATE_DATABASE_URL: '',
    };
    const alerts: any[] = [];
    // Drive يرفض كل طلب بـ401: نفس مسار الفشل الحقيقي (رمز مرفوض) بلا أي شبكة.
    const rejectingDrive = createFakeDriveState();
    rejectingDrive.forcedStatus = 401;
    const server = createRecoveryCenterServer({
      env,
      tokenOptions: { controlValue },
      clientFactory: () => new DriveClient({ transport: makeFakeTransport(rejectingDrive), tokenProvider: () => 'tok' }),
      alerter: { status: () => ({ channel: 'none', configured: false, reason: 'test' }), notify: async (payload: any) => { alerts.push(payload); return { delivered: false, channel: 'none', error: 'alert_channel_not_configured', deduped: false }; } },
    });
    const { base, close } = await listen(server as any);
    try {
      const headers = { authorization: `Bearer ${OWNER_TOKEN}` };
      const diag = await (await fetch(`${base}/api/drive/diagnostics`, { headers })).json();
      check('center: diagnostics sees client change', diag.tokenBinding?.status === 'client_changed', JSON.stringify(diag.tokenBinding?.status));
      check('center: verdict says align client', diag.diagnostics?.nextAction === 'align_oauth_client', JSON.stringify(diag.diagnostics));
      const fpStored = String(diag.tokenBinding?.storedClientFingerprint || '');
      const fpCurrent = String(diag.tokenBinding?.currentClientFingerprint || '');
      check('center: diagnostics explains both fingerprints', fpStored.length === 12 && fpCurrent.length === 12 && diag.diagnostics?.message?.includes(fpStored) && diag.diagnostics?.message?.includes(fpCurrent), String(diag.diagnostics?.message));
      check('center: alert attempted with honest result', diag.ownerAlert?.delivered === false && diag.ownerAlert?.error === 'alert_channel_not_configured', JSON.stringify(diag.ownerAlert));
      check('center: alert payload carries no secret', alerts.length === 1 && noSecret(JSON.stringify(alerts)));
      check('center: diagnostics no secret', noSecret(JSON.stringify(diag)));

      const health = await (await fetch(`${base}/api/health`)).json();
      check('center: health declares client change without Google call', health.drive?.authStatus === 'client_changed', JSON.stringify(health.drive));
      check('center: health declares alert channel honestly', health.ownerAlert?.configured === false, JSON.stringify(health.ownerAlert));
      // الصحة العامة: حالة فقط — لا تاريخ تفويض ولا أي بصمة (التفاصيل بيد المالك في /api/drive/diagnostics).
      check('center: public health carries no timestamp or fingerprint',
        !('tokenAuthorizedAt' in (health.drive || {}))
        && fpStored.length === 12 && !JSON.stringify(health).includes(fpStored)
        && !JSON.stringify(health).includes(fpCurrent)
        && !JSON.stringify(health).includes('authorizedAt'));
      check('center: health no secret', noSecret(JSON.stringify(health)));

      const verdictDefault = recoveryDiagnosticsVerdict({ code: 'drive_reauth_required' });
      check('center: verdict default unchanged without binding', verdictDefault.nextAction === 'reauthorize_drive' && verdictDefault.verdict === 'authorization_expired', JSON.stringify(verdictDefault));
    } finally {
      await close();
    }
  }

  // ---------- 4ب) بصمة مطابقة ⇒ المركز يعلن «verified» لا «unverified» ----------
  {
    const encrypted = encryptDriveSecret(REFRESH_TOKEN, ENV_A);
    const bindingA = buildTokenBinding({ env: ENV_A, plainToken: REFRESH_TOKEN, at: '2026-12-01T00:00:00.000Z' });
    const controlValue = {
      driveRefreshToken: encrypted,
      driveTokenClientFingerprint: bindingA.clientFingerprint,
      driveTokenFingerprint: bindingA.tokenFingerprint,
      driveAuthorizedAt: bindingA.authorizedAt,
    };
    const env: any = { ...ENV_A, RECOVERY_CENTER_OWNER_TOKEN: OWNER_TOKEN, DR_STATE_DATABASE_URL: '' };
    const server = createRecoveryCenterServer({
      env,
      tokenOptions: { controlValue },
      clientFactory: () => new DriveClient({ transport: makeFakeTransport(createFakeDriveState()), tokenProvider: () => 'tok' }),
      alerter: { status: () => ({ channel: 'none', configured: false, reason: 'test' }), notify: async () => ({ delivered: false, channel: 'none', error: 'alert_channel_not_configured', deduped: false }) },
    });
    const { base, close } = await listen(server as any);
    try {
      const health = await (await fetch(`${base}/api/health`)).json();
      // كان `match` يُقرأ «unverified» فيبقى تحذير إعادة الربط قائماً بعد ربط صحيح.
      check('center: matched binding => verified (not unverified)', health.drive?.authStatus === 'verified', JSON.stringify(health.drive));
      check('center: raw binding status exposed (match) without fingerprint', health.drive?.tokenBindingStatus === 'match', String(health.drive?.tokenBindingStatus));
      check('center: verified health carries no secret', noSecret(JSON.stringify(health)));
    } finally { await close(); }
  }

  // ---------- 5) قناة التنبيه: لا ادّعاء بلا قناة، وتسليم واحد مع قناة ----------
  {
    check('alert: no channel => configured false', alertChannelStatus({}).configured === false && alertChannelStatus({}).channel === 'none');
    const none = createOwnerAlerter({ env: {} });
    const r1 = await none.notify({ key: 'k', text: 'x' });
    check('alert: no channel => not delivered', r1.delivered === false && r1.error === 'alert_channel_not_configured');

    const calls: any[] = [];
    const env = { TELEGRAM_BOT_TOKEN: 'bot-token-canary', OWNER_TELEGRAM_CHAT_ID: '12345' };
    let nowMs = 1_000_000;
    const alerter = createOwnerAlerter({
      env,
      now: () => nowMs,
      fetchImpl: async (url: string, init: any) => { calls.push({ url, body: init.body }); return { ok: true, status: 200 } as any; },
    });
    check('alert: channel configured', alertChannelStatus(env).channel === 'telegram');
    const a1 = await alerter.notify({ key: 'drive', text: 'مركز الاستعادة: رفض التفويض' });
    const a2 = await alerter.notify({ key: 'drive', text: 'مركز الاستعادة: رفض التفويض' });
    check('alert: first delivered', a1.delivered === true && a1.channel === 'telegram', JSON.stringify(a1));
    check('alert: second deduped', a2.delivered === false && a2.deduped === true, JSON.stringify(a2));
    check('alert: single network call', calls.length === 1, `calls=${calls.length}`);
    nowMs += 6 * 60 * 60 * 1000 + 1;
    const a3 = await alerter.notify({ key: 'drive', text: 'مركز الاستعادة: رفض التفويض' });
    check('alert: allowed again after window', a3.delivered === true && calls.length === 2, `calls=${calls.length}`);
    check('alert: bot token never in status', !JSON.stringify(alerter.status()).includes('bot-token-canary'), JSON.stringify(alerter.status()));

    const failing = createOwnerAlerter({
      env,
      fetchImpl: async () => { throw Object.assign(new Error('boom bot-token-canary'), { code: 'ECONNRESET' }); },
    });
    const a4 = await failing.notify({ key: 'drive', text: 'x' });
    check('alert: failure is reported not hidden', a4.delivered === false && a4.error === 'ECONNRESET', JSON.stringify(a4));
  }

  // ---------- 6) المشرف: رمز مخزَّن مرفوض ليس «مفوّض» ----------
  {
    const facts = (over: any = {}) => ({
      nowMs: Date.now(), uptimeSec: 9000, cycleHealthy: true, staleCycleNames: [], legacyErpEnabled: false,
      unhandledRejections: 0, unhandledRejectionsDelta: 0, liveEventsBuffered: 10, defectsOpen: 0, defectsCritical: 0,
      defectsTopTitle: null, probeTotal: 0, probeFailed: 0, probeSlow: 0, probeAgeMin: null, probeFailedLabels: [],
      forecastsCritical: 0, forecastsWarning: 0, forecastTop: null, pendingDrafts: 0, oldestPendingDraftAt: null,
      unreadCritical: 0, oldestUnreadCriticalAt: null, ownerEmailReady: true, ownerTelegramReady: true, ownerAlertsEnabled: true,
      ownerAccounts: 1, activeOwnerAccounts: 1, sessionSecretSource: 'SESSION_SECRET', revokedSessions: 0, loginEmailReady: true,
      brainEnabled: true, brainLastStatus: 'SUCCESS', brainLastError: null, brainLastSuccessAt: new Date().toISOString(),
      brainLastCompletedAt: new Date().toISOString(), brainCadenceMs: 900000, brainMemoryRecords: 1, brainMemoryCap: null,
      platforms: [], reauthUnread: 0, publishFailed24h: 0, publishOk24h: 0, sendModeAuto: false, commercialEnabled: true,
      expiredPendingDrafts: 0, schedulers: [], jobsOverdue: 0, jobsFailed24h: 0,
      driveAuthorized: true, driveReauthNeeded: false, driveAuthReason: null,
      backupLevel: 'ok', backupConsecutiveFailures: 0, backupLastError: null,
      memoryMb: 200, limitMb: 512, memorySlopeMbPerHour: 0, loopLagMs: 2, loopLagMaxMs: 20, usageLevel: 'normal',
      storageReady: true, storageBackend: 'postgres', tls: 'verified', persistFailStreak: 0, writesRequested: 1, writesDone: 1,
      metricsLastRunAt: new Date().toISOString(), metricsIntervalMs: 21600000, measured: [], geminiConfigured: true,
      geminiVerified: 'ok', geminiUsed: 0, geminiLimit: 40, youtubeQuotaPercent: 0, youtubeQuotaExhausted: false,
      products: 1, productsBadPrice: 0, productsNoName: 0, installmentPlans: 0, showroomName: true, lastInboundAt: {},
      escalationsOpen: 0, oldestOpenEscalationAt: null, tokenKeyState: 'valid', draftsExpiringSoon: 0, unreadNotifications: 0,
      brainPersistFailures: 0, brainStaleLockRecoveries: 0, heapMb: 90, watcherErrors: { youtube: 0, meta: 0 },
      lastWebhookAt: {}, staleOpenLeads: 0, openLeads: 0, productsNoImage: 0, productsStockMismatch: 0,
      telegramBotReady: true, emailProviderReady: true, audienceKnown: {}, performanceRecords: 0, collections: [],
      ...over,
    });
    const ok = inspectModule('backup', facts() as any).checks.find((c) => c.id === 'backup.auth')!;
    check('patrol: authorized and usable => ok', ok.status === 'ok', `${ok.status} ${ok.detail}`);
    const rejected = inspectModule('backup', facts({ driveReauthNeeded: true, driveAuthReason: 'invalid_grant' }) as any).checks;
    const auth = rejected.find((c) => c.id === 'backup.auth')!;
    const fresh = rejected.find((c) => c.id === 'backup.fresh')!;
    check('patrol: stored-but-rejected token => fail (no false "authorized")', auth.status === 'fail', `${auth.status} ${auth.detail}`);
    check('patrol: rejection detail names the real reason', /invalid_grant/.test(auth.detail), auth.detail);
    check('patrol: rejection advice is owner reauth, not retry', /إعادة الربط/.test(String(auth.advice)) && !/يشغّل دورة النسخ/.test(String(auth.advice)), String(auth.advice));
    check('patrol: freshness skipped instead of blaming staleness', fresh.status === 'skip', `${fresh.status} ${fresh.detail}`);
    check('patrol: backup module has no fake station ids', Object.keys(PATROL_CHECKS).includes('backup'));
  }

  console.log(`\noauth token binding: ${passed} passed, ${failures.length} failed`);
  if (failures.length) {
    for (const f of failures) console.log(`  ✗ ${f}`);
    process.exitCode = 1;
  }
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
