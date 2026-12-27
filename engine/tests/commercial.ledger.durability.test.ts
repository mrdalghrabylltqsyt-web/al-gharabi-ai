/**
 * عقد الحفظ المالي (F-01) وإسقاط الحملات والدينار الصحيح — على خادم Express حقيقي.
 *
 * يثبت بأدلة تنفيذ لا بقراءة شيفرة:
 *   - لا يُعلن أي قيد مالي قبل حفظه: فشل الكتابة => 503 PERSIST_FAILED وبلا تغيير رصيد.
 *   - إعادة التشغيل بعد SIGKILL: كل ما أُعلن موجود، وما فشل غائب.
 *   - التزامن: 20 كتابة متوازية لا يضيع منها شيء (قفل واحد + حفظ قبل الذاكرة).
 *   - الدينار الصحيح فقط، والتكرار/التعارض مرفوضان (requestId + نافذة + lead واحد).
 *   - الإسناد ثلاث حالات: verified بسلسلة دليل، owner_asserted، unattributed.
 *   - تقرير الشهر وبند الربح يتفقان على الإيراد (لا رقمان لنفس الشهر).
 *
 * **يفشل على الكود القديم**: كان `void persistCommercialLeads()` يرد 201 لقيد لم يُحفظ،
 * وكان يقبل 750000.5 في البيع ويستبعده في الربح، ولا يعرف حملة ولا requestId.
 */

import { spawn, type ChildProcess } from 'node:child_process';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { reserveFreePort } from './helpers/freePort';
import { createCommercialLead } from '../commercial/commercialBrain';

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
const SESSION_SECRET = 'ledger-durability-secret-not-real';
const stateDir = mkdtempSync(join(tmpdir(), 'gharabi-ledger-'));
const secretBuffer = createHash('sha256').update(`gharabi-session:${SESSION_SECRET}`).digest();
const NOW_ISO = new Date().toISOString();
const MONTH = NOW_ISO.slice(0, 7);

const ownerUser = { id: 'owner', name: 'مالك النظام', email: 'owner@example.invalid', role: 'owner', roleTitleArabic: 'مالك النظام', avatar: '', active: true, createdAt: NOW_ISO };
const staffUser = { id: 'staff-1', name: 'موظف اختبار', email: 'staff@example.invalid', role: 'staff', roleTitleArabic: 'الموظف', avatar: '', active: true, createdAt: NOW_ISO };

const product = { id: 'p1', name: 'ثلاجة 14 قدم', brand: 'سامسونج', category: 'ثلاجات', cashPrice: 1_000_000, purchaseCost: 700_000, quantity: 3, createdAt: NOW_ISO };
const product2 = { id: 'p2', name: 'غسالة 7 كيلو', brand: 'LG', category: 'غسالات', cashPrice: 600_000, purchaseCost: 300_000, quantity: 2, createdAt: NOW_ISO };
const classification = {
  isBusinessInquiry: true, intent: 'business_inquiry' as const, topic: 'price' as const, isSpam: false,
};

const leadComment = createCommercialLead({
  externalId: 'evt-1', platform: 'facebook', conversationId: 'thread-1', customerName: 'زبون تعليق',
  text: 'كم قسط الثلاجة؟', at: NOW_ISO, fromCustomer: true, kind: 'comment',
  replyTarget: { commentId: 'cm-1' }, classification,
});
const leadMessage = createCommercialLead({
  externalId: 'evt-2', platform: 'facebook', conversationId: 'thread-2', customerName: 'زبون رسالة',
  text: 'أريد غسالة', at: NOW_ISO, fromCustomer: true, kind: 'message',
  replyTarget: { recipientId: 'u-2' }, classification,
});
const leadPlain = createCommercialLead({
  externalId: 'evt-3', platform: 'facebook', conversationId: 'thread-3', customerName: 'زبون ثالث',
  text: 'متوفر؟', at: NOW_ISO, fromCustomer: true, kind: 'message',
  replyTarget: { recipientId: 'u-3' }, classification,
});

/** صفقة قديمة بمبلغ كسري: يجب أن تُستبعد من التقرير والربح معاً وتُعلن. */
const legacyFractionalSale = {
  id: 'csale-legacy-fraction', sourcePlatform: 'facebook', leadId: null, conversationId: null,
  customerName: null, productId: null, productName: 'بيع قديم', amount: 750_000.5,
  recordedBy: 'owner', recordedAt: NOW_ISO,
};

function seedState(): void {
  writeFileSync(join(stateDir, '.gharabi-state.json'), JSON.stringify({
    schemaVersion: 16, savedAt: NOW_ISO, users: [ownerUser, staffUser], revokedSessions: [], userRevocations: [],
    audit: [], jobs: [], platformConnections: [],
    workspace: {
      showroom: {}, products: [product, product2],
      posts: [{
        id: 'post-1', title: 'حملة الثلاجات', content: 'عرض الثلاجة', status: 'published',
        authorId: 'owner', authorName: 'مالك النظام', authorRole: 'owner', createdAt: NOW_ISO,
        history: [], tags: [], campaignLink: { campaignId: 'camp-1', campaignName: 'حملة الثلاجات', at: NOW_ISO },
      }],
      publishRecords: [{
        platform: 'facebook', postId: 'post-1', scheduledFor: null, executedAt: NOW_ISO, state: 'published',
        providerPostId: 'fb-post-9', error: null, simulated: false,
      }],
      socialComments: [{
        id: 'comment-1', platform: 'facebook', externalId: 'cm-1', postExternalId: 'fb-post-9',
        authorName: 'زبون تعليق', text: 'كم قسط الثلاجة؟', createdAt: NOW_ISO,
        classification, requiresHumanReview: false, replyTarget: { commentId: 'cm-1' },
      }],
      socialReplies: [], socialApprovals: [], webhookEvents: [], youtubeCommentIds: [],
      marketingCampaigns: [{
        id: 'camp-1', name: 'حملة الثلاجات', goal: 'sales', status: 'active', platforms: ['facebook'],
        productIds: ['p1'], createdBy: 'owner', createdAt: NOW_ISO, briefs: [], events: [],
      }],
    },
  }), 'utf8');
  writeFileSync(join(stateDir, 'commercial.json'), JSON.stringify({
    leads: [leadComment, leadMessage, leadPlain],
    sales: [legacyFractionalSale],
  }), 'utf8');
}

function startApp(port: number): { proc: ChildProcess; log: () => string } {
  let log = '';
  const env: Record<string, string> = {
    ...(process.env as Record<string, string>),
    PORT: String(port), NODE_ENV: 'production', APP_URL: `http://127.0.0.1:${port}`, STATE_DIR: stateDir,
    GHARABI_PREVIEW_TOKEN: PREVIEW_TOKEN, SESSION_SECRET,
  };
  delete env.GEMINI_API_KEY; delete env.DATABASE_URL;
  // detached: tsx يعيد تشغيل نفسه في عملية فرعية؛ القتل بمجموعة العملية يمنع خادماً يتيماً.
  const proc = spawn(process.execPath, [tsxCli, serverEntry], { cwd: REPO_ROOT, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
  proc.stdout?.on('data', (d) => (log += String(d)));
  proc.stderr?.on('data', (d) => (log += String(d)));
  return { proc, log: () => log };
}
async function waitForHealth(base: string, timeoutMs = 180_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try { if ((await fetch(`${base}/api/health`)).ok) return true; } catch { /* لم يقلع */ }
    await new Promise((r) => setTimeout(r, 400));
  }
  return false;
}
async function kill(proc: ChildProcess): Promise<void> {
  try {
    if (proc.pid) process.kill(-proc.pid, 'SIGKILL');
  } catch { proc.kill('SIGKILL'); }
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
      method: init.method || 'GET',
      headers: auth,
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  };
}

async function run(): Promise<void> {
  if (!existsSync(tsxCli)) { console.error('tsx CLI غير موجود — شغّل npm install أولاً.'); process.exit(1); }
  seedState();

  const port1 = await reserveFreePort();
  const base1 = `http://127.0.0.1:${port1}`;
  let app = startApp(port1);
  try {
    check('الخادم يقلع', await waitForHealth(base1), app.log().slice(0, 500));
    const owner = await login(base1);
    const staff = { 'Content-Type': 'application/json', Authorization: `Bearer ${signSession({ uid: 'staff-1', iat: Date.now(), exp: Date.now() + 3_600_000, sid: randomBytes(8).toString('hex') })}` };
    const ownerApi = client(base1, owner);
    const staffApi = client(base1, staff);

    group('1) التصريح');
    check('expenses بلا جلسة => 401', (await fetch(`${base1}/api/owner/profit/expenses`)).status === 401);
    check('expenses لغير المالك => 403', (await staffApi('/api/owner/profit/expenses', { method: 'POST', body: { month: MONTH, amount: 1000, note: 'x' } })).status === 403);
    check('statement لغير المالك => 403', (await staffApi(`/api/owner/profit/statement?month=${MONTH}`)).status === 403);
    check('void لغير المالك => 403', (await staffApi('/api/owner/profit/expenses/any/void', { method: 'POST', body: { reason: 'سبب' } })).status === 403);

    group('2) الدينار الصحيح فقط');
    const fracExpense = await ownerApi('/api/owner/profit/expenses', { method: 'POST', body: { month: MONTH, amount: 250_000.5, note: 'كسر' } });
    check('مصروف كسري => 400 AMOUNT_NOT_INTEGER', fracExpense.status === 400 && fracExpense.body.code === 'AMOUNT_NOT_INTEGER', JSON.stringify(fracExpense.body));
    const boolExpense = await ownerApi('/api/owner/profit/expenses', { method: 'POST', body: { month: MONTH, amount: true, note: 'منطقي' } });
    check('مصروف منطقي => 400 AMOUNT_NOT_NUMERIC', boolExpense.status === 400 && boolExpense.body.code === 'AMOUNT_NOT_NUMERIC');
    const fracSale = await ownerApi('/api/commercial/sales', { method: 'POST', body: { leadId: leadMessage.id, productName: 'غسالة', amount: 750_000.5 } });
    check('بيع كسري => 400 AMOUNT_NOT_INTEGER', fracSale.status === 400 && fracSale.body.code === 'AMOUNT_NOT_INTEGER', JSON.stringify(fracSale.body));
    const boolSale = await ownerApi('/api/commercial/sales', { method: 'POST', body: { productName: 'غسالة', amount: true } });
    check('بيع منطقي => 400 AMOUNT_NOT_NUMERIC', boolSale.status === 400 && boolSale.body.code === 'AMOUNT_NOT_NUMERIC');

    group('3) إسناد البيع: verified / owner_asserted / unattributed');
    const mismatch = await ownerApi('/api/commercial/sales', { method: 'POST', body: { leadId: leadComment.id, productName: 'ثلاجة', amount: 1_000_000, campaignId: 'camp-1-other' } });
    check('حملة غير محفوظة => 404 CAMPAIGN_NOT_FOUND', mismatch.status === 404 && mismatch.body.code === 'CAMPAIGN_NOT_FOUND', JSON.stringify(mismatch.body));
    const verified = await ownerApi('/api/commercial/sales', { method: 'POST', body: { leadId: leadComment.id, productName: 'ثلاجة', amount: 1_000_000 } });
    check('دليل كامل => verified مع الحملة', verified.status === 201 && verified.body.attribution?.campaignAttribution === 'verified' && verified.body.attribution?.campaignId === 'camp-1', JSON.stringify(verified.body));
    check('الدليل محفوظ على السجل', verified.body.sale?.campaignEvidence?.postId === 'post-1');
    const asserted = await ownerApi('/api/commercial/sales', { method: 'POST', body: { leadId: leadMessage.id, productName: 'غسالة', amount: 500_000, campaignId: 'camp-1' } });
    check('اختيار المالك => owner_asserted', asserted.status === 201 && asserted.body.attribution?.campaignAttribution === 'owner_asserted');
    const dupSale = await ownerApi('/api/commercial/sales', { method: 'POST', body: { leadId: leadMessage.id, productName: 'غسالة', amount: 500_000 } });
    check('بيع ثانٍ لنفس الزبون => 409 SALE_ALREADY_RECORDED', dupSale.status === 409 && dupSale.body.code === 'SALE_ALREADY_RECORDED');
    const repeatSale = await ownerApi('/api/commercial/sales', { method: 'POST', body: { leadId: leadMessage.id, productName: 'غسالة', amount: 250_000, confirmRepeatSale: true } });
    check('تأكيد صريح => 201 (صفقة جديدة)', repeatSale.status === 201);
    const unattributed = await ownerApi('/api/commercial/sales', { method: 'POST', body: { leadId: leadPlain.id, productName: 'ثلاجة', amount: 300_000 } });
    check('بلا حملة ولا دليل => unattributed', unattributed.status === 201 && unattributed.body.attribution?.campaignAttribution === 'unattributed');
    const typoPlatform = await ownerApi('/api/commercial/sales', { method: 'POST', body: { platform: 'Facbook', productName: 'غسالة', amount: 200_000 } });
    check('منصة مجهولة => unknown + تحذير', typoPlatform.status === 201 && typoPlatform.body.sale?.sourcePlatform === 'unknown' && (typoPlatform.body.warnings || []).length === 1, JSON.stringify(typoPlatform.body));
    const missingLead = await ownerApi('/api/commercial/sales', { method: 'POST', body: { leadId: 'lead-does-not-exist', productName: 'غسالة', amount: 100_000 } });
    check('lead غير موجود => 400 LEAD_NOT_FOUND', missingLead.status === 400 && missingLead.body.code === 'LEAD_NOT_FOUND');

    group('3ب) البيع يُنتج درساً محفوظاً يراه العقل (LESSON→MEMORY)');
    const loop = await ownerApi('/api/agent/brain/cognition/learning-loop');
    const stages = loop.body.learningLoop?.stages || [];
    const memoryStage = stages.find((s: any) => s.stage === 'MEMORY');
    const lessonKeys = ((loop.body.learningLoop?.memory?.recent || []) as any[]).map((r) => String(r.key));
    check('حلقة التعلّم متاحة للمالك', loop.status === 200 && Boolean(loop.body.learningLoop));
    check('درس الصفقة محفوظ بمرجعها', lessonKeys.includes(`lesson:sale-outcome:${verified.body.sale.id}`), lessonKeys.join('|'));
    check('عدّاد الذاكرة لم يبق صفراً', Number(memoryStage?.count || 0) >= 1, String(memoryStage?.count));

    group('4) المصروف: منع التكرار وidempotency');
    const firstExpense = await ownerApi('/api/owner/profit/expenses', { method: 'POST', body: { month: MONTH, amount: 200_000, note: 'إعلان فيسبوك', campaignId: 'camp-1', requestId: 'req-1' } });
    check('مصروف صحيح => 201', firstExpense.status === 201 && firstExpense.body.expense?.amount === 200_000, JSON.stringify(firstExpense.body));
    check('إسناد المصروف إقرار مالك', firstExpense.body.attribution?.campaignAttribution === 'owner_asserted');
    const replay = await ownerApi('/api/owner/profit/expenses', { method: 'POST', body: { month: MONTH, amount: 200_000, note: 'إعلان فيسبوك', campaignId: 'camp-1', requestId: 'req-1' } });
    check('نفس requestId => 200 replayed بلا تكرار', replay.status === 200 && replay.body.replayed === true && replay.body.expense?.id === firstExpense.body.expense?.id);
    const duplicate = await ownerApi('/api/owner/profit/expenses', { method: 'POST', body: { month: MONTH, amount: 200_000, note: 'إعلان فيسبوك', campaignId: 'camp-1' } });
    check('مصروف مطابق بلا requestId => 409 DUPLICATE_EXPENSE', duplicate.status === 409 && duplicate.body.code === 'DUPLICATE_EXPENSE');
    const badCampaign = await ownerApi('/api/owner/profit/expenses', { method: 'POST', body: { month: MONTH, amount: 5_000, note: 'حملة وهمية', campaignId: 'camp-x' } });
    check('حملة مصروف غير محفوظة => 400 CAMPAIGN_NOT_FOUND', badCampaign.status === 400 && badCampaign.body.code === 'CAMPAIGN_NOT_FOUND');

    group('5) التزامن: 20 كتابة متوازية بلا فقدان');
    const concurrent = await Promise.all(Array.from({ length: 20 }, (_, i) => ownerApi('/api/owner/profit/expenses', {
      method: 'POST', body: { month: MONTH, amount: (i + 1) * 1_000, note: `إعلان متوازٍ ${i + 1}` },
    })));
    check('كل الطلبات المتوازية => 201', concurrent.every((r) => r.status === 201), concurrent.map((r) => r.status).join(','));
    const listAfterConcurrent = await ownerApi(`/api/owner/profit/expenses?month=${MONTH}`);
    check('كل الـ20 محفوظة في القائمة', listAfterConcurrent.body.count === 21, String(listAfterConcurrent.body.count));

    // كتابة مالية متوازية مع دورة العقل (التي تحفظ المفتاح نفسه): القفل يمنع طمس قيد محفوظ.
    const mixed = await Promise.all([
      ...Array.from({ length: 6 }, (_, i) => ownerApi('/api/owner/profit/expenses', {
        method: 'POST', body: { month: MONTH, amount: i + 1, note: `مختلط ${i + 1}` },
      })),
      ...Array.from({ length: 3 }, () => ownerApi('/api/agent/commercial/run', { method: 'POST', body: {} })),
    ]);
    check('6 قيود + 3 دورات عقل متوازية => كل القيود 201', mixed.slice(0, 6).every((r) => r.status === 201), mixed.map((r) => r.status).join(','));
    const afterMixed = await ownerApi(`/api/owner/profit/expenses?month=${MONTH}`);
    check('لا قيد ضاع في الكتابة المختلطة', afterMixed.body.count === 27, String(afterMixed.body.count));

    group('6) المرتجعات: سقف قيمة البيع');
    const saleId = verified.body.sale.id as string;
    const firstReturn = await ownerApi('/api/owner/profit/returns', { method: 'POST', body: { saleId, amount: 200_000, reason: 'استبدال' } });
    check('مرتجع صحيح => 201', firstReturn.status === 201);
    const overReturn = await ownerApi('/api/owner/profit/returns', { method: 'POST', body: { saleId, amount: 900_000, reason: 'زيادة' } });
    check('مرتجع يتجاوز البيع => 409 RETURN_EXCEEDS_SALE', overReturn.status === 409 && overReturn.body.code === 'RETURN_EXCEEDS_SALE');
    const unknownSale = await ownerApi('/api/owner/profit/returns', { method: 'POST', body: { saleId: 'sale-x', amount: 1000 } });
    check('مرتجع لبيعة غير موجودة => 404', unknownSale.status === 404 && unknownSale.body.code === 'SALE_NOT_FOUND');

    group('7) الإلغاء بقيد عكسي (لا حذف)');
    const listBeforeVoid = await ownerApi(`/api/owner/profit/expenses?month=${MONTH}`);
    const thousand = (listBeforeVoid.body.expenses || []).find((e: any) => e.amount === 1_000 && !e.voidedAt);
    check('قيد 1000 موجود قبل الإلغاء', Boolean(thousand));
    const badVoid = await ownerApi(`/api/owner/profit/expenses/${thousand.id}/void`, { method: 'POST', body: { reason: 'x' } });
    check('إلغاء بلا سبب كافٍ => 400', badVoid.status === 400 && badVoid.body.code === 'VOID_REASON_REQUIRED');
    const okVoid = await ownerApi(`/api/owner/profit/expenses/${thousand.id}/void`, { method: 'POST', body: { reason: 'خطأ إدخال مكرر' } });
    check('إلغاء موثّق => 200', okVoid.status === 200 && Boolean(okVoid.body.expense?.voidedAt));
    const voidAgain = await ownerApi(`/api/owner/profit/expenses/${thousand.id}/void`, { method: 'POST', body: { reason: 'مرة أخرى' } });
    check('إلغاء مكرر => 409', voidAgain.status === 409 && voidAgain.body.code === 'EXPENSE_ALREADY_VOIDED');

    group('8) اتفاق التقرير الشهري وبند الربح (لا رقمان لنفس الشهر)');
    const statement = await ownerApi(`/api/owner/profit/statement?month=${MONTH}`);
    const report = await ownerApi(`/api/commercial/monthly-report?month=${MONTH}`);
    const st = statement.body.statement;
    check('statement يعمل', statement.status === 200 && Boolean(st), JSON.stringify(statement.body).slice(0, 300));
    check('الإيراد = 2,250,000 في قائمة الربح', st.totals.contractedSales === 2_250_000, String(st.totals.contractedSales));
    check('نفس الإيراد في تقرير الشهر', report.body.totals?.salesValue === st.totals.contractedSales, `${report.body.totals?.salesValue} vs ${st.totals.contractedSales}`);
    check('نفس عدد الصفقات', report.body.totals?.sales === st.totals.salesCount, `${report.body.totals?.sales} vs ${st.totals.salesCount}`);
    check('الصفقة الكسرية القديمة مستبعدة ومُعلنة', report.body.excluded?.invalidAmountSales === 1 && (st.missingInputs || []).some((m: any) => m.code === 'invalid_sale'));
    check('المرتجع خُصم في قائمة الربح', st.totals.returns === 200_000 && st.totals.netRevenue === 2_050_000, JSON.stringify(st.totals));
    check('المصروفات بعد الإلغاء = 409,021', st.totals.expenses === 409_021, String(st.totals.expenses));
    check('المصروف الملغى معدود لا محسوب', st.totals.voidedExpenses === 1);
    check('تسميات المدخلات صريحة النطاق', statement.body.inputs.expensesInMonth === 26
      && statement.body.inputs.voidedExpensesInMonth === 1
      && typeof statement.body.inputs.returnsInMonth === 'number'
      && typeof statement.body.inputs.returnsAllTime === 'number'
      && statement.body.inputs.returnsAllTime === 1);
    check('السقوف معلنة في القائمة', statement.body.limits?.expenses?.max === 2000 && statement.body.limits?.sales?.max === 5000 && Boolean(statement.body.limits?.noteAr));
    // المتحقق 1، إقرار المالك 1، وغير المنسوب 3 (الصفقة الثانية لصاحبها بلا حملة + زبون ثالث + منصة مجهولة).
    check('فصل الإسناد في التقرير', report.body.attribution?.verified?.sales === 1 && report.body.attribution?.verified?.value === 1_000_000
      && report.body.attribution?.ownerAsserted?.sales === 1 && report.body.attribution?.ownerAsserted?.value === 500_000
      && report.body.attribution?.unattributed?.sales === 3 && report.body.attribution?.unattributed?.value === 750_000, JSON.stringify(report.body.attribution));
    // الـcohort يحسب بالـleadId: 3 عملاء هذا الشهر، 3 تحولوا، 4 صفقات مرتبطة بهم — لا يساوي قسمة مبيعات/استفسارات.
    const facebookCohort = (report.body.cohort || []).find((c: any) => c.platform === 'facebook');
    check('الـcohort من leadId لا من قسمة الشهر', facebookCohort?.leads === 3 && facebookCohort?.convertedLeads === 3 && facebookCohort?.attributedSales === 4 && facebookCohort?.attributedSalesValue === 2_050_000, JSON.stringify(facebookCohort));
    check('لا صف منصة وهمي «facbook»', !(report.body.rows || []).some((r: any) => String(r.platform).toLowerCase() === 'facbook'));

    group('9) فشل الكتابة: 503 بلا ادعاء تسجيل ولا تغيير رصيد');
    const beforeFailure = statement.body.statement.totals.expenses;
    chmodSync(stateDir, 0o555);
    const failed = await ownerApi('/api/owner/profit/expenses', { method: 'POST', body: { month: MONTH, amount: 33_000, note: 'لن يُحفظ' } });
    check('فشل الحفظ => 503 PERSIST_FAILED', failed.status === 503 && failed.body.code === 'PERSIST_FAILED', JSON.stringify(failed.body));
    check('الرد لا يدّعي النجاح', failed.body.success === false && failed.body.expense === undefined);
    const afterFailure = await ownerApi(`/api/owner/profit/statement?month=${MONTH}`);
    check('الرصيد لم يتغيّر بعد الفشل', afterFailure.body.statement.totals.expenses === beforeFailure, `${afterFailure.body.statement.totals.expenses} vs ${beforeFailure}`);
    check('صحة الخادم تعلن فشل التخزين 503', (await fetch(`${base1}/api/health`)).status === 503);
    chmodSync(stateDir, 0o755);

    group('10) إعادة التشغيل بعد SIGKILL: كل ما أُعلن محفوظ وما فشل غائب');
    await kill(app.proc);
    const port2 = await reserveFreePort();
    const base2 = `http://127.0.0.1:${port2}`;
    app = startApp(port2);
    check('الخادم يقلع بعد إعادة التشغيل', await waitForHealth(base2), app.log().slice(0, 500));
    const owner2 = await login(base2);
    const ownerApi2 = client(base2, owner2);
    const expenses2 = await ownerApi2(`/api/owner/profit/expenses?month=${MONTH}`);
    check('القيود المتوازية صمدت بعد SIGKILL', expenses2.body.count === 27, String(expenses2.body.count));
    check('القيد الذي فشل حفظه غائب', !(expenses2.body.expenses || []).some((e: any) => e.note === 'لن يُحفظ'));
    check('الإلغاء صمد بعد إعادة التشغيل', (expenses2.body.expenses || []).filter((e: any) => e.voidedAt).length === 1);
    const statement2 = await ownerApi2(`/api/owner/profit/statement?month=${MONTH}`);
    check('الإيراد صمد بعد إعادة التشغيل', statement2.body.statement.totals.contractedSales === 2_250_000);
    check('المصروفات صمدت بعد إعادة التشغيل', statement2.body.statement.totals.expenses === 409_021, String(statement2.body.statement.totals.expenses));
    const sales2 = await ownerApi2('/api/commercial/sales');
    check('الإسناد المحفوظ صمد (verified)', (sales2.body.sales || []).some((s: any) => s.campaignAttribution === 'verified' && s.campaignEvidence?.postId === 'post-1'));
    const writeAfterRecovery = await ownerApi2('/api/owner/profit/expenses', { method: 'POST', body: { month: MONTH, amount: 44_000, note: 'بعد التعافي' } });
    check('الكتابة تعود بعد التعافي => 201', writeAfterRecovery.status === 201, JSON.stringify(writeAfterRecovery.body));
    check('اختبار الحملة: لا مالية بلا سجلات', (await ownerApi2('/api/ai/marketing-campaigns/camp-1/finance')).body.finance?.verified?.sales === 1);
    // مسودة غير محفوظة: لا تُعلن قابلة للإسناد (فضاء حملة واحد للحملات المحفوظة).
    const draft = await ownerApi2('/api/campaigns/draft', { method: 'POST', body: { title: 'مسودة عابرة', productName: 'ثلاجة', platforms: ['facebook'] } });
    check('مسودة الحملة غير محفوظة وغير قابلة للإسناد', draft.status === 201 && draft.body.persisted === false && draft.body.attributable === false, JSON.stringify(draft.body).slice(0, 200));
  } finally {
    await kill(app.proc).catch(() => undefined);
  }

  if (failures.length) {
    console.error(`\nLEDGER DURABILITY FAILED: ${failures.length}`);
    for (const f of failures) console.error(`  - ${f}`);
    process.exit(1);
  }
  console.log(`\nLEDGER DURABILITY PASSED: ${passed} checks`);
}

await run();
