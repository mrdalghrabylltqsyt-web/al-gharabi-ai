/**
 * رحلة إطلاق المنتج بالفيديو على خادم Express حقيقي — بمزوّد وهمي محلي.
 *
 * يثبت الطريق الكامل: منتج مسجّل ← اختيار فيديو حقيقي من الجهاز ← رفع واحد إلى
 * استضافة المشروع ← تحقق الخادم من المرجع (توقيع/ملكية/نوع/حجم) ← إعادة حساب
 * جاهزية كل منصة على الخادم ← مسودات لكل منصة مؤهَّلة بالوسيط الصحيح ← اعتماد
 * المالك ← جدولة ← نشر عبر المزوّد (وهمي) بمعرّف حقيقي الشكل.
 *
 * لا شبكة خارجية: Facebook Graph وهمي محلي، ولا يُرسل أي إعلان حقيقي. يوتيوب
 * متصل لكن لا اعتماد له، فلا يُعتمد له أي نشر — دليل على «لا نشر بلا اعتماد».
 */

import { spawn, type ChildProcess } from 'node:child_process';
import { createCipheriv, createHash, createHmac, randomBytes } from 'node:crypto';
import { createServer as createHttpServer, type Server } from 'node:http';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
const PREVIEW_TOKEN = randomBytes(24).toString('hex');
const SESSION_SECRET = 'launch-video-secret-not-real';
const TOKEN_KEY = randomBytes(32).toString('hex');
const stateDir = mkdtempSync(join(tmpdir(), 'gharabi-launch-video-'));
const secretBuffer = createHash('sha256').update(`gharabi-session:${SESSION_SECRET}`).digest();
const NOW_ISO = new Date().toISOString();

const ownerUser = { id: 'owner', name: 'مالك النظام', email: 'owner@example.invalid', role: 'owner', roleTitleArabic: 'مالك النظام', avatar: '', active: true, createdAt: NOW_ISO };
const staffUser = { id: 'staff-1', name: 'موظف اختبار', email: 'staff@example.invalid', role: 'staff', roleTitleArabic: 'الموظف', avatar: '', active: true, createdAt: NOW_ISO };

const product = {
  id: 'p1', name: 'ثلاجة سامسونج 16 قدم', category: 'appliances',
  cashPrice: 1_000_000, installmentMonths: 10, installmentMarkupPercent: 25,
  installmentPrice: 1_250_000, monthlyInstallment: 125_000,
  installmentMarkupSource: 'owner_recorded', priceRecordedAt: NOW_ISO,
  inStock: true, stockQuantity: 5, image: 'https://cdn.example.com/fridge.jpg',
  specs: ['16 قدم', 'إنفرتر'],
};

/** فيديو MP4 حقيقي الشكل: توقيع ftyp عند الإزاحة 4 (نفس فحص الخادم). */
function minimalMp4(extra = 64): Buffer {
  const head = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom', 'latin1')]);
  return Buffer.concat([head, Buffer.alloc(extra)]);
}
function encryptCredForTest(value: unknown): Record<string, string> {
  const key = Buffer.from(TOKEN_KEY, 'hex');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  return { alg: 'aes-256-gcm', iv: iv.toString('base64url'), tag: cipher.getAuthTag().toString('base64url'), data: data.toString('base64url') };
}
/** توقيع رابط المادة كما يبنيه الخادم (مفتاح الجلسة المشتق) — نعرف السر في الاختبار فقط. */
const MEDIA_SIGNING_KEY = createHash('sha256').update(`gharabi-session:${SESSION_SECRET}`).digest();
function signRef(mediaRef: string): string {
  return createHmac('sha256', MEDIA_SIGNING_KEY).update(`media:${mediaRef}`).digest('base64url');
}

function seedState(): void {
  writeFileSync(join(stateDir, '.gharabi-state.json'), JSON.stringify({
    schemaVersion: 16, savedAt: NOW_ISO, users: [ownerUser, staffUser], revokedSessions: [], userRevocations: [],
    audit: [], jobs: [],
    platformConnections: [
      { platform: 'facebook', status: 'connected', accountId: 'PAGE-1', accountName: 'معرض الغرابي', connectedAt: NOW_ISO, providerVerified: true },
      { platform: 'instagram', status: 'connected', accountId: 'IG-1', accountName: 'algharabi_store', connectedAt: NOW_ISO, providerVerified: true },
      { platform: 'tiktok', status: 'connected', accountId: 'TT-1', accountName: 'algharabi', connectedAt: NOW_ISO, providerVerified: true },
      { platform: 'youtube', status: 'connected', accountId: 'YT-1', accountName: 'قناة المعرض', connectedAt: NOW_ISO, providerVerified: true },
      { platform: 'threads', status: 'connected', accountId: 'TH-1', accountName: 'algharabi_threads', connectedAt: NOW_ISO, providerVerified: true },
      { platform: 'telegram', status: 'connected', accountId: 'TG-1', accountName: 'قناة المعرض', connectedAt: NOW_ISO, providerVerified: true },
      // متصلة لكن غير موثّقة من المزوّد ⇒ permission_needed، ولا تُختار.
      { platform: 'google_business', status: 'connected', accountId: 'GBP-1', accountName: 'معرض الغرابي', connectedAt: NOW_ISO, providerVerified: false },
    ],
    workspace: {
      showroom: { name: 'معرض الغرابي', phoneUnified: '07700000000', city: 'بغداد' },
      providerTokens: {
        facebook: encryptCredForTest({ pageId: 'PAGE-1', pageAccessToken: 'stub-page-token', connectedAt: NOW_ISO }),
      },
      products: [product],
      posts: [], publishRecords: [], socialComments: [], socialReplies: [], socialApprovals: [],
      webhookEvents: [], youtubeCommentIds: [], marketingCampaigns: [], marketingBriefs: [],
    },
  }), 'utf8');
}

function startStubProvider(): { base: string; calls: string[]; close: () => void } {
  const calls: string[] = [];
  let seq = 0;
  const server: Server = createHttpServer((req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    calls.push(`${req.method} ${url.pathname}`);
    res.setHeader('Content-Type', 'application/json');
    if (req.method === 'POST' && /\/(feed|photos|videos)$/.test(url.pathname)) {
      seq += 1;
      res.statusCode = 200;
      res.end(JSON.stringify({ id: `stub_${Date.now()}_${seq}` }));
      return;
    }
    res.statusCode = 200;
    res.end(JSON.stringify({ id: url.pathname.split('/').filter(Boolean)[0] || 'stub', name: 'Stub Page' }));
  });
  server.listen(0, '127.0.0.1');
  server.unref();
  return {
    get base() { return `http://127.0.0.1:${(server.address() as any)?.port}`; },
    calls,
    close: () => { try { server.close(); } catch { /* مغلق */ } },
  };
}
const stubProvider = startStubProvider();

function startApp(port: number): { proc: ChildProcess; log: () => string } {
  let log = '';
  const env: Record<string, string> = {
    ...(process.env as Record<string, string>),
    PORT: String(port), NODE_ENV: 'production', APP_URL: `http://127.0.0.1:${port}`, STATE_DIR: stateDir,
    GHARABI_PREVIEW_TOKEN: PREVIEW_TOKEN, SESSION_SECRET,
    GHARABI_SCHEDULED_PUBLISH_INTERVAL_MS: '5000',
    FACEBOOK_GRAPH_API_BASE: stubProvider.base,
    PLATFORM_TOKEN_ENCRYPTION_KEY: TOKEN_KEY,
    TELEGRAM_BOT_TOKEN: '7654321:test-bot-token-not-real',
  };
  delete env.GEMINI_API_KEY; delete env.DATABASE_URL; delete env.RESEND_API_KEY;
  const proc = spawn(process.execPath, [tsxCli, serverEntry], { cwd: REPO_ROOT, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
  proc.stdout?.on('data', (d) => (log += String(d)));
  proc.stderr?.on('data', (d) => (log += String(d)));
  return { proc, log: () => log };
}
async function waitForHealth(base: string, timeoutMs = 180_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try { if ((await fetch(`${base}/api/health`)).ok) return true; } catch { /* لم يقلع بعد */ }
    await new Promise((r) => setTimeout(r, 400));
  }
  return false;
}
async function kill(proc: ChildProcess): Promise<void> {
  try { if (proc.pid) process.kill(-proc.pid, 'SIGKILL'); } catch { proc.kill('SIGKILL'); }
  await new Promise((r) => setTimeout(r, 1200));
}
async function login(base: string): Promise<Record<string, string>> {
  const res = await fetch(`${base}/api/auth/preview-login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: PREVIEW_TOKEN }) });
  const body = await res.json();
  return { 'Content-Type': 'application/json', Authorization: `Bearer ${body.token}` };
}
function signSession(payload: Record<string, unknown>): string {
  const b64 = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${b64}.${createHmac('sha256', secretBuffer).update(b64).digest('base64url')}`;
}
function client(base: string, auth: Record<string, string>) {
  return async (path: string, init: { method?: string; body?: unknown } = {}) => {
    const res = await fetch(`${base}${path}`, {
      method: init.method || 'GET', headers: auth,
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  };
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function run(): Promise<void> {
  if (!existsSync(tsxCli)) { console.error('tsx CLI غير موجود — شغّل npm install أولاً.'); process.exit(1); }
  seedState();
  const port = await reserveFreePort();
  const base = `http://127.0.0.1:${port}`;
  let app = startApp(port);
  try {
    check('الخادم يقلع', await waitForHealth(base), app.log().slice(0, 800));
    const owner = await login(base);
    const staff = { 'Content-Type': 'application/json', Authorization: `Bearer ${signSession({ uid: 'staff-1', iat: Date.now(), exp: Date.now() + 3_600_000, sid: randomBytes(8).toString('hex') })}` };
    const ownerApi = client(base, owner);
    const staffApi = client(base, staff);

    group('1) الصلاحيات: لا خطة ولا رفع ولا إطلاق لغير المالك');
    check('launch-plan بلا جلسة => 401', (await fetch(`${base}/api/owner/products/p1/launch-plan`)).status === 401);
    check('launch-plan لغير المالك => 403', (await staffApi('/api/owner/products/p1/launch-plan')).status === 403);
    check('launch لغير المالك => 403', (await staffApi('/api/owner/products/p1/launch', { method: 'POST', body: { videoUrl: 'x' } })).status === 403);
    const anonUpload = await fetch(`${base}/api/workspace/content/video/host`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ videoBase64: minimalMp4().toString('base64'), mimeType: 'video/mp4' }) });
    check('رفع الفيديو بلا جلسة => 401', anonUpload.status === 401);

    group('2) رفض الملفات غير الصالحة (لا مادة وهمية)');
    const invalidMime = await ownerApi('/api/workspace/content/video/host', { method: 'POST', body: { videoBase64: minimalMp4().toString('base64'), mimeType: 'text/plain', filename: 'note.txt' } });
    check('نوع غير فيديو => 422 MEDIA_INVALID', invalidMime.status === 422 && invalidMime.body.code === 'MEDIA_INVALID', JSON.stringify(invalidMime.body).slice(0, 160));
    const emptyFile = await ownerApi('/api/workspace/content/video/host', { method: 'POST', body: { videoBase64: Buffer.from([0, 0, 0, 0]).toString('base64'), mimeType: 'video/mp4' } });
    check('ملف فارغ/تالف => 422', emptyFile.status === 422, JSON.stringify(emptyFile.body).slice(0, 160));
    const fakeBytes = await ownerApi('/api/workspace/content/video/host', { method: 'POST', body: { videoBase64: Buffer.from('this is not a real video file at all').toString('base64'), mimeType: 'video/mp4' } });
    check('محتوى ليس فيديو => 422 MEDIA_INVALID', fakeBytes.status === 422 && fakeBytes.body.code === 'MEDIA_INVALID');
    const huge = Buffer.concat([minimalMp4(0), Buffer.alloc(12 * 1024 * 1024 + 1024)]);
    const oversized = await ownerApi('/api/workspace/content/video/host', { method: 'POST', body: { videoBase64: huge.toString('base64'), mimeType: 'video/mp4', filename: 'big.mp4' } });
    check('فيديو أكبر من 12MB => 422 MEDIA_TOO_LARGE', oversized.status === 422 && oversized.body.code === 'MEDIA_TOO_LARGE', JSON.stringify(oversized.body).slice(0, 160));

    group('3) رفع واحد حقيقي ثم إعادة المحاولة بنجاح');
    const upload = await ownerApi('/api/workspace/content/video/host', { method: 'POST', body: { videoBase64: minimalMp4(2048).toString('base64'), mimeType: 'video/mp4', filename: 'fridge.mp4' } });
    check('رفع MP4 صالح => 200 ورابط عام', upload.status === 200 && /^https?:\/\//.test(String(upload.body.url || '')), JSON.stringify(upload.body).slice(0, 200));
    const videoUrl = String(upload.body.url || '');
    check('الرابط من خدمة الوسائط الموقّعة في الخادم', videoUrl.includes('/api/public/video/m-') && videoUrl.includes('sig='));

    group('4) معاينة الخطة بلا فيديو: يوتيوب مستبعد بسببه');
    const planNoVideo = await ownerApi('/api/owner/products/p1/launch-plan');
    check('الخطة تُبنى بلا فيديو', planNoVideo.status === 200 && planNoVideo.body.plan?.status === 'ready', JSON.stringify(planNoVideo.body).slice(0, 200));
    check('يوتيوب missing_media بلا فيديو', planNoVideo.body.plan?.platforms.find((p: any) => p.platform === 'youtube')?.readiness === 'missing_media');
    check('يوتيوب غير مختار بلا فيديو', !planNoVideo.body.plan?.selectedPlatforms.includes('youtube'));
    check('كل المنصات العشر تظهر', planNoVideo.body.plan?.platforms.length === 10, String(planNoVideo.body.plan?.platforms.length));
    check('منصة متصلة غير موثّقة => permission_needed', planNoVideo.body.plan?.platforms.find((p: any) => p.platform === 'google_business')?.readiness === 'permission_needed');
    check('منصة بلا قدرة نشر => publish_unsupported', planNoVideo.body.plan?.platforms.find((p: any) => p.platform === 'whatsapp')?.readiness === 'publish_unsupported');
    check('تيك توك رفع كمسودة فقط', planNoVideo.body.plan?.platforms.find((p: any) => p.platform === 'tiktok')?.readiness === 'ready_draft_only');

    group('5) رفض مراجع الفيديو غير الموثوقة على الخادم');
    const external = await ownerApi(`/api/owner/products/p1/launch-plan?videoUrl=${encodeURIComponent('https://evil.example.com/v.mp4')}`);
    check('رابط خارجي => 422 VIDEO_NOT_SERVER_HOSTED', external.status === 422 && external.body.code === 'VIDEO_NOT_SERVER_HOSTED', JSON.stringify(external.body).slice(0, 160));
    const tampered = await ownerApi(`/api/owner/products/p1/launch-plan?videoUrl=${encodeURIComponent(videoUrl.replace(/sig=.*/, 'sig=forged'))}`);
    check('توقيع مزيّف => 422 VIDEO_SIGNATURE_INVALID', tampered.status === 422 && tampered.body.code === 'VIDEO_SIGNATURE_INVALID');
    const expiredRef = 'm-deadbeefdeadbeef';
    const expiredUrl = `${base}/api/public/video/${expiredRef}?sig=${signRef(expiredRef)}`;
    const expired = await ownerApi(`/api/owner/products/p1/launch-plan?videoUrl=${encodeURIComponent(expiredUrl)}`);
    check('مادة منتهية/غير موجودة => 422 VIDEO_ASSET_UNAVAILABLE', expired.status === 422 && expired.body.code === 'VIDEO_ASSET_UNAVAILABLE');
    const badLaunch = await ownerApi('/api/owner/products/p1/launch', { method: 'POST', body: { videoUrl: 'https://evil.example.com/v.mp4', requestId: 'badreq_0001' } });
    check('إطلاق برابط خارجي => 422 ولا مسودات', badLaunch.status === 422 && badLaunch.body.code === 'VIDEO_NOT_SERVER_HOSTED');
    check('الرفض لم يُنشئ حملة', ((await ownerApi('/api/ai/marketing-campaigns')).body.campaigns || []).length === 0);

    group('6) معاينة بالفيديو: إعادة حساب الجاهزية على الخادم');
    const planVideo = await ownerApi(`/api/owner/products/p1/launch-plan?videoUrl=${encodeURIComponent(videoUrl)}`);
    const plan = planVideo.body.plan;
    check('المعاينة بالفيديو => 200', planVideo.status === 200 && Boolean(plan), JSON.stringify(planVideo.body).slice(0, 200));
    check('الخطة تعلن الفيديو المرفوع', plan?.media?.video?.attached === true && plan?.media?.video?.bytes > 0);
    check('يوتيوب صار جاهزاً ومختاراً', plan?.platforms.find((p: any) => p.platform === 'youtube')?.readiness === 'ready_public' && plan?.selectedPlatforms.includes('youtube'));
    check('إنستغرام تستخدم الفيديو', plan?.platforms.find((p: any) => p.platform === 'instagram')?.media?.type === 'video');
    check('فيسبوك يستخدم الفيديو', plan?.platforms.find((p: any) => p.platform === 'facebook')?.media?.type === 'video');
    check('تيك توك مسودة فقط وليس وصولاً عاماً', plan?.platforms.find((p: any) => p.platform === 'tiktok')?.readiness === 'ready_draft_only');
    check('تيليغرام لا يُدّعى لها فيديو', plan?.platforms.find((p: any) => p.platform === 'telegram')?.media?.type !== 'video');
    check('كل الوسائط الفيديو بنفس مرجع المادة (رفع واحد)', plan?.platforms.filter((p: any) => p.media?.type === 'video').every((p: any) => p.media.mediaRef === plan.media.video.mediaRef));
    check('ست منصات مختارة من ست متصلة مؤهَّلة', plan?.platformSummary.selected === 6, JSON.stringify(plan?.platformSummary));
    check('كل منصة غير مختارة تحمل سبباً وإجراءً', plan?.platforms.filter((p: any) => !p.selected).every((p: any) => String(p.reasonAr || '').length > 10 && String(p.setupActionAr || '').length > 5));

    group('7) الصمود بعد إعادة التشغيل: المادة والرابط يبقيان صالحين');
    await kill(app.proc);
    app = startApp(port);
    check('الخادم عاد بعد إعادة التشغيل', await waitForHealth(base), app.log().slice(0, 600));
    const owner2 = await login(base);
    const ownerApi2 = client(base, owner2);
    const planAfterRestart = await ownerApi2(`/api/owner/products/p1/launch-plan?videoUrl=${encodeURIComponent(videoUrl)}`);
    check('الفيديو يبقى متحقَّقاً بعد إعادة التشغيل', planAfterRestart.status === 200 && planAfterRestart.body.plan?.media?.video?.attached === true);

    group('8) الإطلاق: مسودات «مراجعة» بوسيط كل منصة ومعرّف المنتج');
    const launch = await ownerApi2('/api/owner/products/p1/launch', { method: 'POST', body: { videoUrl, requestId: 'launch_req_0001' } });
    check('الإطلاق 201', launch.status === 201 && launch.body.success === true, JSON.stringify(launch.body).slice(0, 300));
    const campaignId = launch.body.campaign?.id;
    const tasks = launch.body.campaign?.tasks || [];
    check('مسودة لكل منصة مختارة', tasks.length === plan.selectedPlatforms.length, `${tasks.length} != ${plan.selectedPlatforms.length}`);
    check('كل المسودات في «مراجعة» — لا نشر', tasks.every((t: any) => t.status === 'review'));
    check('الحملة تحفظ مرجع الفيديو', launch.body.plan?.media?.video?.mediaRef === plan.media.video.mediaRef);

    const posts = (await ownerApi2('/api/workspace/content')).body.posts || [];
    const launched = posts.filter((p: any) => p.campaignLink?.campaignId === campaignId);
    check('كل المنشورات تحمل معرّف المنتج الصحيح', launched.length > 0 && launched.every((p: any) => p.productId === 'p1'));
    const ytPost = launched.find((p: any) => (p.targetPlatforms || []).includes('youtube'));
    check('مسودة يوتيوب تحمل فيديو حقيقياً ومرجع مادة', ytPost?.mediaType === 'video' && ytPost?.mediaRef === plan.media.video.mediaRef && /\/api\/public\/video\//.test(String(ytPost?.mediaUrl)));
    const igPost = launched.find((p: any) => (p.targetPlatforms || []).includes('instagram'));
    check('مسودة إنستغرام فيديو', igPost?.mediaType === 'video');
    const fbPost = launched.find((p: any) => (p.targetPlatforms || []).includes('facebook'));
    check('مسودة فيسبوك فيديو', fbPost?.mediaType === 'video');
    const tgPost = launched.find((p: any) => (p.targetPlatforms || []).includes('telegram'));
    check('مسودة تيليغرام لا تدّعي فيديو', tgPost?.mediaType !== 'video');
    check('المنشورات تحمل مواعيد نشر مخططة', launched.every((p: any) => typeof p.plannedPublishAt === 'string' && p.plannedPublishAt.length === 16));
    check('الخطة تحفظ السعر المسجّل لا مخترعاً', launch.body.plan?.product?.cashPrice === 1_000_000);
    check('الخطة تحفظ المواصفات المسجّلة', JSON.stringify(launch.body.plan?.product?.specs) === JSON.stringify(['16 قدم', 'إنفرتر']));

    group('9) منع تكرار الإطلاق: نفس الطلب يعيد نفس الحملة');
    const replay = await ownerApi2('/api/owner/products/p1/launch', { method: 'POST', body: { videoUrl, requestId: 'launch_req_0001' } });
    check('نفس requestId => 200 replayed', replay.status === 200 && replay.body.replayed === true, JSON.stringify(replay.body).slice(0, 200));
    check('نفس الحملة بلا مسودات جديدة', replay.body.campaign?.id === campaignId);
    const postsAfterReplay = (await ownerApi2('/api/workspace/content')).body.posts || [];
    check('لا منشورات مكررة بعد إعادة الطلب', postsAfterReplay.length === posts.length);
    const dup = await ownerApi2('/api/owner/products/p1/launch', { method: 'POST', body: { videoUrl, requestId: 'launch_req_0002' } });
    check('إطلاق ثانٍ بمعرّف جديد => 409 LAUNCH_ALREADY_OPEN', dup.status === 409 && dup.body.code === 'LAUNCH_ALREADY_OPEN');

    group('10) إزالة الفيديو تعيد يوتيوب إلى missing_media (بلا ادعاء)');
    const afterRemoval = await ownerApi2('/api/owner/products/p1/launch-plan');
    check('بعد الإزالة يوتيوب missing_media', afterRemoval.body.plan?.platforms.find((p: any) => p.platform === 'youtube')?.readiness === 'missing_media');
    check('لا فيديو معلن', afterRemoval.body.plan?.media?.video?.attached === false);

    group('11) الاعتماد ثم النشر عبر المزوّد بمعرّف حقيقي الشكل');
    const fbTask = tasks.find((t: any) => t.platform === 'facebook');
    const approveFb = await ownerApi2(`/api/ai/marketing-campaigns/${campaignId}/drafts/bulk`, { method: 'POST', body: { taskIds: [fbTask.id], action: 'approve' } });
    check('اعتماد مسودة فيسبوك', approveFb.status === 200 && approveFb.body.appliedCount === 1, JSON.stringify(approveFb.body).slice(0, 200));
    const fbScheduled = ((await ownerApi2('/api/workspace/content')).body.posts || []).find((p: any) => p.id === fbPost.id);
    check('المسودة صارت مجدولة بموافقة صريحة', fbScheduled?.status === 'scheduled' && fbScheduled?.scheduledPublishApproved === true);
    // الموعد المخطط قد يكون لاحقاً اليوم؛ نُقدّمه لدقيقتين مضت لنثبت أن النشر
    // الفعلي يقع عبر المُشغّل نفسه، لا أن الجدولة تبقى نظرية.
    const dueWall = new Date(Date.now() - 5 * 60_000).toISOString().slice(0, 16);
    const patchDue = await ownerApi2(`/api/workspace/content/${fbPost.id}`, { method: 'PATCH', body: { scheduledFor: dueWall } });
    check('تقديم الموعد لأجل الاختبار', patchDue.status === 200, JSON.stringify(patchDue.body).slice(0, 200));

    let published: any = null;
    const deadline = Date.now() + 150_000;
    while (Date.now() < deadline) {
      const rows = (await ownerApi2('/api/workspace/content')).body.posts || [];
      const row = rows.find((p: any) => p.id === fbPost.id);
      if (row?.status === 'published' && row?.platformPublishResults?.facebook) { published = row; break; }
      await sleep(3000);
    }
    check('نُشر فيسبوك فعلياً في موعده', Boolean(published), 'لم يظهر نشر خلال 150 ثانية');
    if (published) {
      check('معرّف مزوّد حقيقي الشكل مسجّل', /^stub_/.test(String(published.platformPublishResults?.facebook?.providerPostId || '')), JSON.stringify(published.platformPublishResults));
      check('المزوّد استقبل نداء نشر الفيديو', stubProvider.calls.some((c) => /^POST .*\/videos$/.test(c)), JSON.stringify(stubProvider.calls.slice(-5)));
      check('لا حجب بسبب وسيط مفقود', String(published.scheduledPublishLastError || '') !== 'MEDIA_REQUIRED');
    }
    const ytAfter = ((await ownerApi2('/api/workspace/content')).body.posts || []).find((p: any) => p.id === ytPost.id);
    check('يوتيوب لم يُنشر بلا اعتماد المالك', ytAfter?.status === 'review' && !ytAfter?.platformPublishResults);
    check('لا نشر لأي منصة لم تُعتمد', ((await ownerApi2('/api/workspace/content')).body.posts || []).filter((p: any) => p.campaignLink?.campaignId === campaignId && p.id !== fbPost.id).every((p: any) => !p.platformPublishResults));

    group('12) المنتج الصحيح والتكلفة الصحيحة في المسودات');
    const brief = (launch.body.campaign?.tasks || []).find((t: any) => t.platform === 'facebook');
    check('المهمة تحمل معرّف المنتج', brief?.productId === 'p1');
    check('المحتوى يحمل سعر الكاش المسجّل', String(brief?.content || '').includes('1,000,000') || String(brief?.content || '').includes('1000000'), String(brief?.content || '').slice(0, 200));
  } finally {
    await kill(app.proc);
    stubProvider.close();
  }

  console.log(`\n${failures.length ? '❌' : '✅'} إطلاق المنتج بالفيديو (خادم حقيقي): ${passed} فحصاً ناجحاً، ${failures.length} فاشلاً.`);
  if (failures.length) { for (const f of failures) console.error(`  - ${f}`); process.exit(1); }
}

run().catch((e) => { console.error(e); process.exit(1); });
