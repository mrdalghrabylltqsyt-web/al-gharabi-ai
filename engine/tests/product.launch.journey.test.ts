/**
 * الرحلة الكاملة على خادم Express حقيقي: منتج ← خطة ← محتوى ← اعتماد ← نشر مجدول
 * ← تفاعل ← عميل ← تسليم للمالك.
 *
 * يثبت بأدلة تنفيذ ما كان مكسوراً فعلاً:
 *  1. حارس ادعاءات النشر كان يبني الحقائق من `null` فيحجب **كل** إعلان يحمل سعراً
 *     مسجّلاً (CONTENT_SAFETY_BLOCKED) — الآن يقرأ حقائق المنتج على المنشور.
 *  2. مسودات الحملة كانت تحمل صورة بلا `mediaType` فتفشل MEDIA_REQUIRED على إنستغرام.
 *  3. `scheduledFor` كان يُحفظ ولا ينفّذه أحد — الآن مُشغّل ينشر في الموعد بموافقة
 *     صريحة لكل منشور، ويعيد المنشور «معتمد» بسببه إن فشل المزود.
 *  4. لا تسليم للمالك عند زبون جاد — الآن تنبيه `serious_buyer` فوري بدليل.
 *
 * الشبكة الخارجية غير متاحة في الاختبار، لذا سجل الوارد مُهيّأ بشكل صف المزوّد نفسه
 * (نفس ما يكتبه webhook حقيقي)، والفشل المتوقع من المزوّد هو فشل اعتماد وليس حجب
 * حارس — وهذا هو الفرق الذي يثبته الاختبار.
 */

import { spawn, type ChildProcess } from 'node:child_process';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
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
const SESSION_SECRET = 'launch-journey-secret-not-real';
const stateDir = mkdtempSync(join(tmpdir(), 'gharabi-launch-'));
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

const classification = { isBusinessInquiry: true, intent: 'business_inquiry' as const, topic: 'price' as const, isSpam: false, isEmojiOnly: false, isQuestion: true };

/** جدار زمني بغدادي نصي بعد `minutes` دقيقة من الآن (نفس صيغة الواجهة). */
function wallClockAfter(minutes: number): string {
  const d = new Date(Date.now() + minutes * 60_000);
  const local = new Date(d.getTime() + 180 * 60_000);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${local.getUTCFullYear()}-${p(local.getUTCMonth() + 1)}-${p(local.getUTCDate())}T${p(local.getUTCHours())}:${p(local.getUTCMinutes())}`;
}

function seedState(): void {
  const dueWall = wallClockAfter(-30);
  writeFileSync(join(stateDir, '.gharabi-state.json'), JSON.stringify({
    schemaVersion: 16, savedAt: NOW_ISO, users: [ownerUser, staffUser], revokedSessions: [], userRevocations: [],
    audit: [], jobs: [],
    platformConnections: [
      { platform: 'facebook', status: 'connected', accountId: 'PAGE-1', accountName: 'معرض الغرابي', connectedAt: NOW_ISO, providerVerified: true },
      { platform: 'instagram', status: 'connected', accountId: 'IG-1', accountName: 'algharabi_store', connectedAt: NOW_ISO, providerVerified: true },
      { platform: 'tiktok', status: 'connected', accountId: 'TT-1', accountName: 'algharabi', connectedAt: NOW_ISO, providerVerified: true },
    ],
    workspace: {
      showroom: { name: 'معرض الغرابي', phoneUnified: '07700000000', city: 'بغداد' },
      products: [product],
      posts: [
        {
          id: 'post-seed-published', title: 'عرض الثلاجة', content: 'عرض تقسيط الثلاجة من معرض الغرابي',
          status: 'published', targetPlatforms: ['facebook'], productId: 'p1',
          authorId: 'owner', authorName: 'مالك النظام', authorRole: 'owner', createdAt: NOW_ISO, history: [], tags: [],
          campaignLink: { campaignId: 'camp-seed', campaignName: 'حملة سابقة', productId: 'p1', at: NOW_ISO },
        },
        {
          // مجدول بلا وسم موافقة صريح ⇒ يجب ألا ينشره المُشغّل أبداً.
          id: 'post-no-consent', title: 'مجدول قديم', content: 'نص منشور قديم مجدول',
          status: 'scheduled', targetPlatforms: ['facebook'], scheduledFor: dueWall,
          authorId: 'owner', authorName: 'مالك النظام', authorRole: 'owner', createdAt: NOW_ISO, history: [], tags: [],
        },
        {
          // موافقة صريحة لكن المنصة غير متصلة ⇒ يبقى مجدولاً بلا نداء مزود.
          id: 'post-unconnected', title: 'مجدول على يوتيوب', content: 'نص منشور مجدول',
          status: 'scheduled', targetPlatforms: ['youtube'], scheduledFor: dueWall, scheduledPublishApproved: true,
          authorId: 'owner', authorName: 'مالك النظام', authorRole: 'owner', createdAt: NOW_ISO, history: [], tags: [],
        },
      ],
      publishRecords: [{
        platform: 'facebook', postId: 'post-seed-published', providerPostId: 'fb-post-9', productId: 'p1',
        state: 'published', executedAt: NOW_ISO, error: null, simulated: false,
      }],
      socialComments: [{
        id: 'comment-1', platform: 'facebook', externalId: 'fb-cm-1', postExternalId: 'fb-post-9',
        authorName: 'زبون جاد', authorId: 'cust-100', text: 'أريد خصم 10% على الثلاجة وأريد أحجز اليوم',
        createdAt: NOW_ISO, classification, requiresHumanReview: false,
        replyTarget: { commentId: 'fb-cm-1' },
      }],
      socialReplies: [], socialApprovals: [], webhookEvents: [], youtubeCommentIds: [],
      marketingCampaigns: [], marketingBriefs: [],
    },
  }), 'utf8');
}

function startApp(port: number): { proc: ChildProcess; log: () => string } {
  let log = '';
  const env: Record<string, string> = {
    ...(process.env as Record<string, string>),
    PORT: String(port), NODE_ENV: 'production', APP_URL: `http://127.0.0.1:${port}`, STATE_DIR: stateDir,
    GHARABI_PREVIEW_TOKEN: PREVIEW_TOKEN, SESSION_SECRET,
    // تسريع دورة النشر المجدول للاختبار فقط (الافتراضي 60 ثانية).
    GHARABI_SCHEDULED_PUBLISH_INTERVAL_MS: '3000',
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
  await new Promise((r) => setTimeout(r, 900));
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
  const app = startApp(port);
  try {
    check('الخادم يقلع', await waitForHealth(base), app.log().slice(0, 600));
    const owner = await login(base);
    const staff = { 'Content-Type': 'application/json', Authorization: `Bearer ${signSession({ uid: 'staff-1', iat: Date.now(), exp: Date.now() + 3_600_000, sid: randomBytes(8).toString('hex') })}` };
    const ownerApi = client(base, owner);
    const staffApi = client(base, staff);

    group('1) حماية المسارات');
    check('launch-plan بلا جلسة => 401', (await fetch(`${base}/api/owner/products/p1/launch-plan`)).status === 401);
    check('launch-plan لغير المالك => 403', (await staffApi('/api/owner/products/p1/launch-plan')).status === 403);
    check('launch لغير المالك => 403', (await staffApi('/api/owner/products/p1/launch', { method: 'POST', body: {} })).status === 403);
    check('launch لمنتج غير موجود => 404', (await ownerApi('/api/owner/products/nope/launch', { method: 'POST', body: {} })).status === 404);

    group('2) خطة الإطلاق من الأدلة');
    const planRes = await ownerApi('/api/owner/products/p1/launch-plan');
    const plan = planRes.body.plan;
    check('الخطة تُبنى (200)', planRes.status === 200 && plan?.status === 'ready', JSON.stringify(planRes.body).slice(0, 200));
    check('المنصات المختارة من الاتصال الموثّق فقط', ['facebook', 'instagram'].every((p) => plan.selectedPlatforms.includes(p)), JSON.stringify(plan.selectedPlatforms));
    check('يوتيوب غير المربوط مستبعد', !plan.selectedPlatforms.includes('youtube'));
    // تيك توك يعلن «رفع كمسودة» فقط ⇒ لا يُقدَّم على منصات النشر العام ويُعلن ذلك للمالك.
    check('منصة الرفع كمسودة تُرتَّب بعد منصات النشر العام', plan.selectedPlatforms.indexOf('tiktok') === plan.selectedPlatforms.length - 1, JSON.stringify(plan.selectedPlatforms));
    check('سبب استبعاد تيك توك معلن (مسودة داخل التطبيق)', String(plan.platforms.find((p: any) => p.platform === 'tiktok')?.reasonAr || '').includes('مسودة'));
    check('توقيت افتراضي معلن بلا عيّنة', plan.platforms.filter((p: any) => p.selected).every((p: any) => p.timing.basis === 'default_unverified'));
    check('النطاق الجغرافي غير قابل للاستهداف', plan.geo.targetable === false);
    check('لا ادعاء جمهور بلا عيّنة', plan.audience.status === 'insufficient_sample');

    group('3) الإطلاق يُنشئ مسودات مراجعة بوسائط صحيحة');
    const launchRes = await ownerApi('/api/owner/products/p1/launch', { method: 'POST', body: {} });
    check('الإطلاق 201', launchRes.status === 201 && launchRes.body.success === true, JSON.stringify(launchRes.body).slice(0, 300));
    const campaignId = launchRes.body.campaign?.id;
    const tasks = launchRes.body.campaign?.tasks || [];
    check('مسودة لكل منصة مختارة', tasks.length === plan.selectedPlatforms.length, `${tasks.length} != ${plan.selectedPlatforms.length}`);
    check('كل المسودات في «مراجعة»', tasks.every((t: any) => t.status === 'review'));

    const postsAfterLaunch = (await ownerApi('/api/workspace/content')).body.posts || [];
    const launchedPosts = postsAfterLaunch.filter((p: any) => p.campaignLink?.campaignId === campaignId);
    check('المنشورات تحمل معرّف المنتج', launchedPosts.every((p: any) => p.productId === 'p1'));
    check('المنشورات تحمل نوع الوسيط image (إصلاح MEDIA_REQUIRED)', launchedPosts.every((p: any) => p.mediaType === 'image' && /^https:\/\//.test(String(p.mediaUrl || ''))), JSON.stringify(launchedPosts.map((p: any) => [p.mediaType, p.mediaUrl])));
    check('المنشورات تحمل موعد نشر مخططاً', launchedPosts.every((p: any) => typeof p.plannedPublishAt === 'string' && p.plannedPublishAt.length === 16));

    // نقرتان متتاليتان تُنشئان منشورين متنافسين لنفس المنتج ⇒ يحجبها الحارس.
    const dupLaunch = await ownerApi('/api/owner/products/p1/launch', { method: 'POST', body: {} });
    check('إطلاق ثانٍ لنفس المنتج محجوب 409', dupLaunch.status === 409 && dupLaunch.body.code === 'LAUNCH_ALREADY_OPEN', JSON.stringify(dupLaunch.body).slice(0, 200));
    check('الحجب يذكر الحملة المفتوحة', String(dupLaunch.body.campaignId || '') === String(campaignId));
    const postsAfterDup = (await ownerApi('/api/workspace/content')).body.posts || [];
    check('الحجب لم يُنشئ منشورات مكررة', postsAfterDup.length === postsAfterLaunch.length);

    group('4) الاعتماد يُجدول تلقائياً');
    const approve = await ownerApi(`/api/ai/marketing-campaigns/${campaignId}/drafts/bulk`, { method: 'POST', body: { taskIds: tasks.map((t: any) => t.id), action: 'approve' } });
    check('اعتماد جماعي ناجح', approve.status === 200 && approve.body.appliedCount === tasks.length, JSON.stringify(approve.body).slice(0, 200));
    const scheduledPosts = ((await ownerApi('/api/workspace/content')).body.posts || []).filter((p: any) => p.campaignLink?.campaignId === campaignId);
    check('الاعتماد حوّل المسودات إلى مجدولة', scheduledPosts.every((p: any) => p.status === 'scheduled'), JSON.stringify(scheduledPosts.map((p: any) => p.status)));
    check('وسم الموافقة على النشر صريح', scheduledPosts.every((p: any) => p.scheduledPublishApproved === true));
    check('الموعد المجدول = الموعد المخطط', scheduledPosts.every((p: any) => p.scheduledFor === p.plannedPublishAt));

    group('5) المُشغّل ينشر في الموعد عبر بوابات النشر نفسها');
    const fbPost = scheduledPosts.find((p: any) => (p.targetPlatforms || []).includes('facebook'));
    check('يوجد منشور فيسبوك مجدول', Boolean(fbPost));
    const reschedule = await ownerApi(`/api/workspace/content/${fbPost.id}/schedule`, { method: 'POST', body: { scheduledFor: wallClockAfter(1) } });
    check('إعادة الجدولة مقبولة لمنشور مجدول', reschedule.status === 200 && reschedule.body.post?.status === 'scheduled', JSON.stringify(reschedule.body).slice(0, 200));

    const deadline = Date.now() + 150_000;
    let attempted: any = null;
    while (Date.now() < deadline) {
      const rows = (await ownerApi('/api/workspace/content')).body.posts || [];
      const row = rows.find((p: any) => p.id === fbPost.id);
      if (row && row.scheduledPublishLastAttemptAt) { attempted = row; break; }
      await sleep(3000);
    }
    check('المُشغّل حاول النشر فعلاً في الموعد', Boolean(attempted), 'لم تظهر محاولة نشر خلال 150 ثانية');
    if (attempted) {
      check('نتيجة المزود مسجّلة على المنشور', Boolean(attempted.platformPublishResults?.facebook), JSON.stringify(attempted.platformPublishResults));
      const code = String(attempted.scheduledPublishLastError || attempted.platformPublishResults?.facebook?.code || '');
      check('لم يُحجب حارس الادعاءات على سعر مسجّل', code !== 'CONTENT_SAFETY_BLOCKED', code);
      check('لم تفشل المنصة بسبب وسيط مفقود', code !== 'MEDIA_REQUIRED', code);
      check('الفشل فشل مزوّد/اعتماد معلن (بيئة بلا رموز حقيقية)', /CONNECTOR|AUTH|TOKEN|PERMISSION|PAGE|PROVIDER|NOT_READY|UNAVAILABLE/i.test(code) || attempted.status === 'published', code);
      check('المنشور لم يُعلن منشوراً بلا معرّف مزوّد', attempted.status !== 'published' || Boolean(attempted.platformPublishResults?.facebook?.providerPostId));
      check('الفشل الكامل يعيد المنشور «معتمد» بلا نشر وهمي', attempted.status === 'approved' || attempted.status === 'published');
    }

    group('6) لا نشر بلا موافقة صريحة ولا بلا اتصال');
    const allPosts = (await ownerApi('/api/workspace/content')).body.posts || [];
    const noConsent = allPosts.find((p: any) => p.id === 'post-no-consent');
    check('منشور مجدول بلا وسم موافقة بقي كما هو', noConsent?.status === 'scheduled' && !noConsent?.scheduledPublishLastAttemptAt);
    const unconnected = allPosts.find((p: any) => p.id === 'post-unconnected');
    check('منشور بموافقة على منصة غير متصلة لم يُنشر', unconnected?.status === 'scheduled' && !unconnected?.platformPublishResults);

    group('7) تفاعل حقيقي ⇒ عميل ⇒ تسجيل الدليل');
    const enabled = await ownerApi('/api/agent/commercial/kill-switch', { method: 'POST', body: { enabled: true, reason: 'اختبار الرحلة' } });
    check('تفعيل العقل التجاري للمالك', enabled.status === 200 && enabled.body.killSwitch?.enabled === true);
    const cycle = await ownerApi('/api/agent/commercial/run', { method: 'POST', body: {} });
    check('دورة العقل التجاري تنفّذت', cycle.status === 200 && cycle.body.ok === true, JSON.stringify(cycle.body).slice(0, 300));
    const leads = (await ownerApi('/api/commercial/leads')).body.leads || [];
    const lead = leads.find((l: any) => l.platform === 'facebook'
      && (String(l.interestedProductId || '') === 'p1' || String(l.interestedProductName || '').includes('ثلاجة')));
    check('عميل محتمل أُنشئ من التعليق الحقيقي', Boolean(lead), JSON.stringify(leads).slice(0, 300));
    if (lead) {
      check('المرحلة تعكس طلب التفاوض/الشراء', ['NEGOTIATING', 'QUALIFIED', 'PROPOSAL_PENDING'].includes(String(lead.stage)), String(lead.stage));
      check('نص العميل محفوظ كدليل', String(lead.lastCustomerText || '').includes('خصم'));
    }

    group('8) تسليم المالك: تنبيه «زبون جاد» بدليل');
    const alertsRun = await ownerApi('/api/agent/owner-alerts/run', { method: 'POST', body: {} });
    const byKind = alertsRun.body.alerts?.pendingByKind || {};
    check('تنبيه زبون جاد في طابور المالك', Number(byKind.serious_buyer || 0) >= 1, JSON.stringify(byKind));
    // الدليل النصي يُقرأ من حالة التحكّم المحفوظة على القرص (المصدر نفسه الذي يُرسل للمالك).
    const controlRaw = existsSync(join(stateDir, '.gharabi-control.json'))
      ? JSON.parse(readFileSync(join(stateDir, '.gharabi-control.json'), 'utf8'))
      : null;
    const queued = (controlRaw?.ownerAlerts?.pending || []).filter((a: any) => a?.kind === 'serious_buyer');
    check('التنبيه محفوظ على القرص مع المنصة', queued.length >= 1 && queued[0].platform === 'facebook', JSON.stringify(controlRaw?.ownerAlerts || {}).slice(0, 300));
    check('التنبيه يحمل إجراء المالك (مكالمة)', String(queued[0]?.snippet || '').includes('اتصل'), String(queued[0]?.snippet || ''));
    check('لا تكرار لنفس البصمة', queued.length <= 1, String(queued.length));
  } finally {
    await kill(app.proc);
  }

  console.log(`\n${failures.length ? '❌' : '✅'} رحلة الإطلاق: ${passed} فحصاً ناجحاً، ${failures.length} فاشلاً.`);
  if (failures.length) {
    for (const f of failures) console.log(`  - ${f}`);
    process.exit(1);
  }
}

void run();
