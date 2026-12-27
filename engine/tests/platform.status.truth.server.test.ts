/**
 * تكامل حقيقي: «حقيقة حالة المنصة» على خادم فعلي.
 *
 * يثبت:
 *  - المسار محصور بالمالك: 401 بلا جلسة، 403 لموظف، 200 للمالك.
 *  - لا صف يُعلن connection.state='connected' بلا providerVerified.
 *  - فشل نشر YouTube قبل الربط الحالي يظهر failed_stale لا فشلاً راهناً.
 *  - Telegram غير متصل: sendReady=false في /api/health، مع دليل استقبال فعلي
 *    يُعلن active ولا يتحول إلى اتصال.
 *  - أعداد /api/health projectTruth تحمل نطاقاً صريحاً وتطابق السجلات.
 *  - قائمة النشر لا تُعلن «جاهزة إنتاجياً» لمنصة بلا موصل (X).
 *  - المسارات read-only: بصمة ملف الحالة لا تتغيّر.
 *
 * بيانات محلية فقط، بلا شبكة وبلا أسرار حقيقية.
 */
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import crypto from 'node:crypto';
import { signSession } from '../auth/sessions';
import { reserveFreePort } from './helpers/freePort';

const REPO_ROOT = process.cwd();
const tsxCli = join(REPO_ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
const serverEntry = join(REPO_ROOT, 'server.ts');
const PORT = await reserveFreePort();
const BASE = `http://127.0.0.1:${PORT}`;
const SESSION_SECRET = 'platform-truth-integration-secret-local';
const secret = crypto.createHash('sha256').update(`gharabi-session:${SESSION_SECRET}`).digest();
const stateDir = mkdtempSync(join(tmpdir(), 'gharabi-platform-truth-'));

let checks = 0;
const check = (name: string, cond: boolean, detail = '') => {
  checks += 1;
  assert.ok(cond, `${name}${detail ? ` — ${detail}` : ''}`);
};

const owner = { id: 'owner', name: 'مالك الاختبار', email: 'owner@example.invalid', role: 'owner', roleTitleArabic: 'المالك', avatar: '', active: true, createdAt: new Date().toISOString() };
const staff = { id: 'staff-1', name: 'موظف الاختبار', email: 'staff@example.invalid', role: 'staff', roleTitleArabic: 'الموظف', avatar: '', active: true, createdAt: new Date().toISOString() };

const after = '2026-12-26T00:00:00.000Z';
const before = '2026-12-20T00:00:00.000Z';
// منشور «منشور» مع إيصال مزوّد حقيقي: يجب أن يصمد بعد إعادة الإقلاع.
const postPublished = { id: 'post-1', platform: 'facebook', content: 'منشور منشور', status: 'published', publishAt: after, publishedAt: after, platformPublishResults: { facebook: { state: 'published', providerPostId: 'fb_post_1' } } };
const postApproved = { id: 'post-2', platform: 'youtube', content: 'معتمد', status: 'approved' };
const postDraft = { id: 'post-3', platform: 'facebook', content: 'مسودة', status: 'draft' };
// ادعاء «منشور» بلا أي إيصال مزوّد: يجب أن يُخفَّض إلى معتمد (حارس حقيقي).
const postLegacyClaim = { id: 'post-4', platform: 'facebook', content: 'ادعاء قديم', status: 'published', publishedAt: before };
const publishYtFailedBefore = { id: 'pub-yt-1', platform: 'youtube', postId: 'post-2', state: 'failed', code: 'NOT_CONNECTED', providerPostId: null, simulated: false, executedAt: before };
const publishFbOk = { id: 'pub-fb-1', platform: 'facebook', postId: 'post-1', state: 'published', providerPostId: 'fb_post_1', simulated: false, executedAt: after };
const telegramInbound = { id: 'cm-tg-1', platform: 'telegram', externalId: 'tg_msg_1', text: 'استفسار', authorName: 'زبون', createdAt: after, ownedByMe: false };

writeFileSync(join(stateDir, '.gharabi-state.json'), JSON.stringify({
  schemaVersion: 16,
  savedAt: new Date().toISOString(),
  users: [owner, staff],
  revokedSessions: [], userRevocations: [], audit: [], jobs: [],
  platformConnections: [
    { platform: 'youtube', status: 'connected', providerVerified: true, accountId: 'UC_TEST', accountName: 'قناة الاختبار', connectedAt: after, lastSyncAt: after },
    { platform: 'facebook', status: 'connected', providerVerified: true, accountId: 'fb_page_1', accountName: 'صفحة الاختبار', connectedAt: after },
    { platform: 'telegram', status: 'disconnected', providerVerified: false, accountId: null, accountName: null, connectedAt: null },
  ],
  workspace: {
    showroom: { name: 'معرض الاختبار' },
    products: [], posts: [postPublished, postApproved, postDraft, postLegacyClaim],
    socialComments: [telegramInbound], socialReplies: [], socialApprovals: [],
    publishRecords: [publishYtFailedBefore, publishFbOk],
    performanceRecords: [], marketingCampaigns: [],
  },
}), 'utf8');

const mint = (uid: string) => signSession({ uid, iat: Date.now(), exp: Date.now() + 3600000, sid: crypto.randomUUID() }, secret);
const ownerToken = mint('owner');
const staffToken = mint('staff-1');
let proc: ChildProcess | null = null;
let log = '';

function start(): void {
  const env: Record<string, string> = {
    ...(process.env as Record<string, string>),
    PORT: String(PORT), NODE_ENV: 'production', APP_URL: BASE, STATE_DIR: stateDir, SESSION_SECRET,
    GHARABI_ACTIVE_WINDOW_ENABLED: 'false',
    // اعتماد Telegram للاختبار: إرسال (رمز بوت + مفتاح تشفير) واستقبال (سرّ webhook) منفصلان.
    TELEGRAM_BOT_TOKEN: '123456:local-test-token',
    TELEGRAM_WEBHOOK_SECRET: 'local-test-webhook-secret-123456',
    PLATFORM_TOKEN_ENCRYPTION_KEY: crypto.randomBytes(32).toString('base64'),
  };
  delete env.DATABASE_URL;
  delete env.GEMINI_API_KEY;
  delete env.GHARABI_PREVIEW_TOKEN;
  proc = spawn(process.execPath, [tsxCli, serverEntry], { cwd: REPO_ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  proc.stdout?.on('data', (d) => (log += String(d)));
  proc.stderr?.on('data', (d) => (log += String(d)));
}

async function waitHealth(timeoutMs = 180000): Promise<boolean> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try { if ((await fetch(`${BASE}/api/health`)).ok) return true; } catch { /* boot */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

async function call(path: string, token?: string) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${BASE}${path}`, { headers });
  let json: any = null;
  try { json = await res.json(); } catch { /* */ }
  return { status: res.status, json };
}

const fileHash = (name: string) => crypto.createHash('sha256').update(readFileSync(join(stateDir, name))).digest('hex');

try {
  start();
  check('الخادم أقلع', await waitHealth(), log.slice(-1200));
  const baseline = fileHash('.gharabi-state.json');

  // ── الصلاحيات ────────────────────────────────────────────────────────────
  check('status-truth: بلا جلسة 401', (await call('/api/platforms/status-truth')).status === 401);
  check('status-truth: الموظف 403', (await call('/api/platforms/status-truth', staffToken)).status === 403);

  const truth = await call('/api/platforms/status-truth', ownerToken);
  check('status-truth: المالك 200', truth.status === 200 && truth.json?.success === true, JSON.stringify(truth.json).slice(0, 200));
  const rows: any[] = truth.json?.platforms || [];
  const row = (id: string) => rows.find((r) => r.platform === id);
  check('الصفوف تغطي كل المنصات المدعومة', rows.length >= 10, String(rows.length));

  // ── لا اتصال بلا تحقق ───────────────────────────────────────────────────
  check('★ لا صف «متصل» بلا providerVerified', rows.every((r) => !(r.connection?.state === 'connected' && r.connection?.providerVerified !== true)));
  check('YouTube: اتصال موثّق', row('youtube')?.connection?.state === 'connected' && row('youtube')?.connection?.providerVerified === true);
  check('Telegram: غير متصل في التقرير', row('telegram')?.connection?.state === 'disconnected');

  // ── YouTube: فشل نشر قديم لا عطل راهن ──────────────────────────────────
  const yt = row('youtube');
  check('★ YouTube: آخر فشل نشر قبل الربط = failed_stale', yt?.publish?.state === 'failed_stale', JSON.stringify(yt?.publish));
  check('★ YouTube: معلَّم سابقاً للربط الحالي', yt?.publish?.staleForCurrentConnection === true);
  check('★ YouTube: الحالة الجامعة ليست عطلاً بسبب التاريخ', yt?.overall !== 'degraded', yt?.overall);
  check('★ YouTube: التفسير يسمّي NOT_CONNECTED تاريخاً', /قبل الربط/.test(yt?.explainAr || ''), yt?.explainAr);

  // ── Facebook: نشر متحقق بمعرّف مزوّد ────────────────────────────────────
  const fb = row('facebook');
  check('★ Facebook: نشر متحقق بمعرّف مزوّد', fb?.publish?.state === 'verified' && fb?.publish?.providerPostId === 'fb_post_1', JSON.stringify(fb?.publish));

  // ── Telegram: دورة المعالجة ليست اتصالاً ────────────────────────────────
  const tg = row('telegram');
  check('★ Telegram: دليل استقبال فعلي = active', tg?.receive?.state === 'active', JSON.stringify(tg?.receive));
  check('★ Telegram: لا يُرقّى إلى متصل بسبب الدليل', tg?.overall === 'not_connected' || tg?.overall === 'not_configured', tg?.overall);
  check('★ Telegram: الاتصال يبقى disconnected', tg?.connection?.state === 'disconnected');
  check('★ Telegram: التفسير يسمّي العائق الأساسي (إعداد/اتصال) ولا يدّعي اتصالاً', /بيانات الاعتماد|دليل قراءة\/استقبال|الاتصال/.test(tg?.explainAr || ''), tg?.explainAr);

  // ── منصة بلا موصل ───────────────────────────────────────────────────────
  check('★ X: لا موصل ⇒ unavailable', row('x')?.overall === 'unavailable', row('x')?.overall);
  check('★ X: ليست «غير متصلة»', row('x')?.overall !== 'not_connected');

  // ── الملخص ──────────────────────────────────────────────────────────────
  check('الملخص يعلن عدد العوائق', typeof truth.json?.summary?.ownerBlockers === 'number');
  check('الملخص يعلن فشل النشر التاريخي', truth.json?.summary?.stalePublishFailures === 1, JSON.stringify(truth.json?.summary));

  // ── نطاق الأعداد في /api/health ─────────────────────────────────────────
  const health = await call('/api/health');
  check('/api/health 200', health.status === 200);
  const counts = truth.json?.counts;
  check('★ counts معلنة في تقرير الحقيقة', Boolean(counts));
  check('★ posts.total يطابق السجلات', counts?.posts?.total === 4, JSON.stringify(counts?.posts));
  check('★ posts.published = 1 فقط (إيصال مزوّد)', counts?.posts?.published === 1, JSON.stringify(counts?.posts));
  check('★ ادعاء «منشور» بلا إيصال خُفِّض إلى معتمد', counts?.posts?.review === 2, JSON.stringify(counts?.posts));
  check('★ publishRecords.total يستثني المحاكاة', counts?.publishRecords?.total === 2, JSON.stringify(counts?.publishRecords));
  check('★ publishRecords.verified بمعرّف مزوّد فقط', counts?.publishRecords?.verified === 1, JSON.stringify(counts?.publishRecords));
  check('★ نطاق الأعداد معلن نصاً', /النطاق مختلف|نطاق/.test(counts?.explanationAr || ''), counts?.explanationAr);
  check('★ طابور المحتوى يعلن أنه ليس منشورات', /ليست منشورات|ليس عدد منشورات/.test(counts?.contentQueue?.scopeAr || ''), counts?.contentQueue?.scopeAr);

  // ── Telegram في الصحة: فاصل الاتصال عن الدورة ──────────────────────────
  const tgp = health.json?.telegramPolling;
  check('★ telegramPolling يعلن platformConnection', tgp?.platformConnection === 'disconnected', JSON.stringify(tgp));
  check('★ telegramPolling.sendReady=false مع غير متصل', tgp?.sendReady === false);
  check('★ telegramPolling.lastInboundAt دليل حقيقي', tgp?.lastInboundAt === after, JSON.stringify(tgp));
  check('★ telegramPolling يفصل سرّ الاستقبال عن الإرسال', tgp?.webhookSecretConfigured === true && tgp?.receiveReady === false, JSON.stringify(tgp));
  check('★ telegramPolling لا يدّعي healthy بلا اتصال', tgp?.status !== 'healthy' || /غير متصل/.test(tgp?.note || ''), `${tgp?.status} — ${tgp?.note}`);

  // ── الاستقبال: Threads قناة معروفة لا «مصدر غير متوقع» ─────────────────
  const ing = health.json?.ingestionEngine;
  check('★ Threads: قناة استقبال polling معلنة', ing?.channels?.threads === 'polling', JSON.stringify(ing?.channels));
  check('★ لا مصادر غير متوقعة حديثة', (ing?.unexpectedSourcesRecent || []).length === 0, JSON.stringify(ing?.unexpectedSourcesRecent));
  check('★ آخر استقبال Telegram مرئي في الصحة', ing?.lastIngestionPerPlatform?.telegram === after, JSON.stringify(ing?.lastIngestionPerPlatform));

  // ── قائمة النشر: الجاهزية الإنتاجية تعني موصلاً حقيقياً ────────────────
  const checklist = await call('/api/system/deployment-checklist', ownerToken);
  check('deployment-checklist 200', checklist.status === 200);
  const prows: any[] = checklist.json?.platforms || checklist.json?.platformRows || [];
  const prow = (id: string) => prows.find((r) => r.platform === id);
  if (prows.length) {
    check('★ YouTube جاهز إنتاجياً (موصل حقيقي + متحقق)', prow('youtube')?.productionReady === true, JSON.stringify(prow('youtube')));
    check('★ X ليس جاهزاً إنتاجياً', prow('x')?.productionReady === false);
    check('★ productionReady لا يُعلن بلا اتصال موثق', prows.every((r) => r.productionReady !== true || r.providerVerified === true));
  }

  // ── read-only ───────────────────────────────────────────────────────────
  check('★ بصمة الحالة لم تتغيّر (قراءة فقط)', fileHash('.gharabi-state.json') === baseline);

  console.log(`✅ platform.status.truth.server — ${checks} فحصاً ناجحاً`);
} finally {
  if (proc && !proc.killed) {
    proc.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 800));
    if (!proc.killed) proc.kill('SIGKILL');
  }
  rmSync(stateDir, { recursive: true, force: true });
}
