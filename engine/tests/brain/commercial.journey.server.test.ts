/**
 * تكامل حقيقي على خادم فعلي: العقل يقرأ المال والمخزون والرحلة من السجلات.
 *
 * يثبت:
 *  - المسارات محصورة بالمالك: 401 بلا جلسة، 403 لموظف، 200 للمالك.
 *  - الإشارات من سجلات فعلية: إيراد وربح متحقق ومصروف، بلا اختراع.
 *  - الرحلة تُعلن المحجوب صراحةً (لا عميل ⇒ لا ادعاء رحلة كاملة).
 *  - استقبال الصورة لا يخترع منتجاً.
 *  - كل المسارات read-only: ملفا الحالة والقيد التجاري لا يتغيّران.
 *
 * بيانات اختبار محلية فقط، بلا شبكة وبلا أسرار حقيقية.
 */
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import crypto from 'node:crypto';
import { signSession } from '../../auth/sessions';
import { reserveFreePort } from '../helpers/freePort';

const REPO_ROOT = process.cwd();
const tsxCli = join(REPO_ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
const serverEntry = join(REPO_ROOT, 'server.ts');
const PORT = await reserveFreePort();
const BASE = `http://127.0.0.1:${PORT}`;
const SESSION_SECRET = 'commercial-journey-integration-secret-local';
const secret = crypto.createHash('sha256').update(`gharabi-session:${SESSION_SECRET}`).digest();
const stateDir = mkdtempSync(join(tmpdir(), 'gharabi-commercial-journey-'));

let checks = 0;
const check = (name: string, cond: boolean, detail = '') => {
  checks += 1;
  assert.ok(cond, `${name}${detail ? ` — ${detail}` : ''}`);
};

const owner = { id: 'owner', name: 'مالك الاختبار', email: 'owner@example.invalid', role: 'owner', roleTitleArabic: 'المالك', avatar: '', active: true, createdAt: new Date().toISOString() };
const staff = { id: 'staff-1', name: 'موظف الاختبار', email: 'staff@example.invalid', role: 'staff', roleTitleArabic: 'الموظف', avatar: '', active: true, createdAt: new Date().toISOString() };

const product = {
  id: 'p-split', name: 'سبلت 1.5 طن', category: 'appliances', cashPrice: 500_000, inStock: true,
  specs: ['تبريد 1.5 طن', 'انفرتر'], purchaseCost: 400_000, image: 'https://cdn/split.jpg',
  installmentMonths: 10, installmentMarkupPercent: 25, installmentMarkupSource: 'owner_recorded',
  installmentPrice: 625_000, monthlyInstallment: 62_500, priceRecordedAt: '2026-12-01T00:00:00.000Z',
};
const productCashOnly = { id: 'p-wash', name: 'غسالة 12 كغم', category: 'appliances', cashPrice: 700_000, inStock: true, specs: ['12 كغم'] };
const post = { id: 'post-split', productId: 'p-split', title: 'عرض سبلت', status: 'approved', campaignLink: { campaignId: 'camp-split', productId: 'p-split' }, history: [{ action: 'approve', byUser: 'owner' }] };
const publishRecord = { id: 'pub-split', postId: 'post-split', productId: 'p-split', platform: 'facebook', state: 'published', providerPostId: 'fb_post_1' };
const comment = { id: 'cm-1', platform: 'facebook', externalId: 'cm_ext_1', postExternalId: 'fb_post_1', ownedByMe: false, text: 'شكد سعرها؟', authorName: 'زبون', createdAt: '2026-12-21T09:00:00.000Z' };
const campaign = { id: 'camp-split', name: 'حملة السبلت', products: [{ id: 'p-split', name: 'سبلت 1.5 طن' }], platforms: ['facebook'], status: 'active' };
const perf = { platform: 'facebook', postExternalId: 'fb_post_1', at: '2026-12-21T18:00:00.000Z', values: { likes: 40, comments: 5, shares: 2, views: 3000 } };

writeFileSync(join(stateDir, '.gharabi-state.json'), JSON.stringify({
  schemaVersion: 16, savedAt: new Date().toISOString(), users: [owner, staff], revokedSessions: [], userRevocations: [], audit: [], jobs: [], platformConnections: [],
  workspace: {
    showroom: { name: 'معرض الاختبار' },
    products: [product, productCashOnly],
    posts: [post],
    socialComments: [comment],
    socialReplies: [], socialApprovals: [],
    publishRecords: [publishRecord],
    performanceRecords: [perf],
    marketingCampaigns: [campaign],
  },
}), 'utf8');

writeFileSync(join(stateDir, 'commercial.json'), JSON.stringify({
  sales: [{
    id: 'sale-1', sourcePlatform: 'facebook', leadId: 'lead-unknown', conversationId: null, customerName: 'زبون',
    productId: 'p-split', productName: 'سبلت 1.5 طن', amount: 500_000, campaignId: 'camp-split',
    campaignAttribution: 'owner_asserted', campaignEvidence: null, requestId: null,
    recordedBy: 'owner', recordedAt: '2026-12-21T10:00:00.000Z',
  }],
  profitExpenses: [{
    id: 'exp-1', month: '2026-12', amount: 25_000, note: 'إعلان السبلت', campaignId: 'camp-split',
    campaignAttribution: 'owner_asserted', requestId: null, voidedAt: null, voidedBy: null, voidReason: null,
    recordedBy: 'owner', recordedAt: '2026-12-21T11:00:00.000Z',
  }],
  profitReturns: [],
  leads: [],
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

async function call(path: string, token?: string, method = 'GET', body?: any) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${BASE}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  let json: any = null;
  try { json = await res.json(); } catch { /* */ }
  return { status: res.status, json };
}

// شهر ثابت مطابق للبيانات المزروعة: كان `new Date()` فيفشل بعد تغيّر الشهر
// (البيانات في 2026-12 والاستعلام في شهر التشغيل) — فحص دائم لا يعتمد التقويم.
const month = '2026-12';
const fileHash = (name: string) => crypto.createHash('sha256').update(readFileSync(join(stateDir, name))).digest('hex');

try {
  start();
  check('الخادم أقلع', await waitHealth(), log.slice(-1200));

  const baselineState = fileHash('.gharabi-state.json');
  const baselineCommercial = fileHash('commercial.json');

  // ── الصلاحيات ────────────────────────────────────────────────────────────
  for (const path of ['/api/agent/brain/commercial-signals', '/api/agent/brain/commercial-journey', '/api/agent/brain/campaign-outcomes', '/api/agent/brain/mandate']) {
    check(`${path}: بلا جلسة 401`, (await call(path)).status === 401);
    check(`${path}: الموظف 403`, (await call(path, staffToken)).status === 403);
  }
  check('استقبال الصورة: بلا جلسة 401', (await call('/api/social/product-photo-intake', undefined, 'POST', { imageRef: 'x.jpg' })).status === 401);
  check('استقبال الصورة: الموظف 403', (await call('/api/social/product-photo-intake', staffToken, 'POST', { imageRef: 'x.jpg' })).status === 403);

  // ── الإشارات التجارية ────────────────────────────────────────────────────
  const signals = await call(`/api/agent/brain/commercial-signals?month=${month}`, ownerToken);
  check('الإشارات 200 للمالك', signals.status === 200 && signals.json?.success === true);
  const sig = (id: string) => (signals.json?.signals || []).find((s: any) => s.id === id);
  check('★ إيراد الشهر من بيعة مسجّلة', sig('sales.revenue.month')?.value === 500_000, JSON.stringify(sig('sales.revenue.month')));
  check('★ صافي الربح متحقق = 500000 − 400000 − 25000', sig('profit.net.month')?.value === 75_000 && sig('profit.net.month')?.verified === true, JSON.stringify(sig('profit.net.month')));
  check('المصروف المسجّل مقروء', sig('expenses.month.recorded')?.value === 25_000);
  check('★ منتج سعر كاش فقط يحتاج اعتماد شروط', (signals.json?.inventory?.priceNeedsApproval || 0) >= 1);
  check('★ توصية اعتماد السعر للأولوية', (signals.json?.hints || []).some((h: any) => h.signalId === 'pricing.needs_approval' && h.actor === 'owner'));

  // ── التفويض: العقل يرى المال ─────────────────────────────────────────────
  const mandate = await call(`/api/agent/brain/mandate?month=${month}`, ownerToken);
  check('التفويض 200', mandate.status === 200);
  const liveCommercial = mandate.json?.mandate?.live?.commercial;
  check('★ التفويض يعلن الإشارات التجارية متاحة', liveCommercial?.available === true && liveCommercial?.signalCount > 0, JSON.stringify(liveCommercial));
  check('★ أولويات العقل تحمل سبباً تجارياً', (mandate.json?.mandate?.priorities || []).some((p: any) => /اعتماد|سعر|ربح/.test(p.title)));
  check('التفويض لا يدّعي تنفيذاً خارجياً', mandate.json?.mandate?.executesExternalActions === false);

  // ── الرحلة: الصدق في المحجوب ─────────────────────────────────────────────
  const journey = await call('/api/agent/brain/commercial-journey?productId=p-split', ownerToken);
  check('الرحلة 200', journey.status === 200);
  const stage = (id: string) => (journey.json?.stages || []).find((s: any) => s.stage === id);
  for (const id of ['product', 'inventory', 'pricing', 'draft', 'approval', 'publishing', 'engagement']) {
    check(`مرحلة ${id} متحققة من السجل`, stage(id)?.verdict === 'ready', JSON.stringify(stage(id)));
  }
  check('★ لا عميل مسجّل ⇒ lead محجوب', stage('lead')?.verdict === 'blocked');
  check('★ لا ادعاء رحلة مكتملة', journey.json?.assessment?.verifiedEndToEnd === false && journey.json?.assessment?.verdict === 'blocked');
  check('★ الإجراء التالي يسمّي المرحلة الحاجزة', /عميل/.test(journey.json?.nextActionAr || ''), journey.json?.nextActionAr);

  // ── نتائج الحملات: ربح مقابل تفاعل ──────────────────────────────────────
  const outcomes = await call(`/api/agent/brain/campaign-outcomes?month=${month}`, ownerToken);
  check('نتائج الحملات 200', outcomes.status === 200);
  const camp = (outcomes.json?.outcomes || []).find((o: any) => o.campaignId === 'camp-split');
  check('★ تفاعل الحملة من قياس حقيقي', camp?.engagement === 47 && camp?.engagementSource === 'performance_records', JSON.stringify(camp));
  check('★ الربح الموثّق لا صفر مزعوم', camp?.grossProfit === 100_000 && camp?.salesCount === 1);
  check('★ المقارنة لا تساوي التفاعل بالربح', outcomes.json?.comparison?.notEquatingEngagementWithProfit === true);

  // ── صورة → منتج ─────────────────────────────────────────────────────────
  const photo = await call('/api/social/product-photo-intake', ownerToken, 'POST', { imageRef: 'split.jpg' });
  check('★ الصورة وحدها لا تُعرّف منتجاً', photo.status === 200 && photo.json?.verdict === 'unidentified' && photo.json?.canGenerateDraft === false);
  const photoResolved = await call('/api/social/product-photo-intake', ownerToken, 'POST', { imageRef: 'split.jpg', productId: 'p-split', modelText: 'سبلت 1.5 طن' });
  check('★ اختيار المالك + موديل مطابق ⇒ resolved', photoResolved.json?.verdict === 'resolved' && photoResolved.json?.canGenerateDraft === true, JSON.stringify(photoResolved.json?.missing));
  check('حقائق المنتج من السجل', photoResolved.json?.facts?.cashPrice === 500_000 && photoResolved.json?.product?.specs?.length === 2);

  // ── لا كتابة ─────────────────────────────────────────────────────────────
  check('★ ملف الحالة لم يتغيّر (read-only)', fileHash('.gharabi-state.json') === baselineState);
  check('★ ملف القيد التجاري لم يتغيّر (read-only)', fileHash('commercial.json') === baselineCommercial);

  console.log(`commercial journey server checks passed (${checks})`);
} finally {
  // إنهاء نظيف ثم قسري: خادم اختبار فقط، ولا نترك عملية يتيمة تحمل منفذاً.
  try { proc?.kill('SIGTERM'); } catch { /* */ }
  for (let i = 0; i < 20 && proc && proc.exitCode === null; i += 1) await new Promise((r) => setTimeout(r, 100));
  if (proc && proc.exitCode === null) { try { proc.kill('SIGKILL'); } catch { /* */ } }
  try { proc?.stdout?.destroy(); proc?.stderr?.destroy(); } catch { /* */ }
  try { rmSync(stateDir, { recursive: true, force: true }); } catch { /* */ }
}
