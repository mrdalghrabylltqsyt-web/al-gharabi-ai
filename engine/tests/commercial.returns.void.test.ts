/**
 * إلغاء المرتجع بقيد عكسي موثّق — اختبارات محاسبية شاملة على خادم Express حقيقي.
 *
 * الفجوة قبل هذا العمل: المصروف كان له إلغاء بقيد عكسي، والمرتجع لا. وكانت أي محاولة
 * إلغاء مستحيلة، فمرتجع مسجّل خطأً يخصم من الإيراد إلى الأبد بلا تصحيح موثّق.
 *
 * يثبت هذا الاختبار بأدلة تنفيذ:
 *   - المرتجع الملغى **يبقى في السجل** (لا حذف) ويُستبعد من خصم الإيراد والتقرير الشهري ومالية الحملة.
 *   - الإلغاء لا يعلن نجاحاً قبل الحفظ: فشل الكتابة ⇒ 503 PERSIST_FAILED بلا تغيير أرقام.
 *   - الإلغاء المكرر ⇒ 409، وسبب قصير ⇒ 400، ومعرّف مجهول ⇒ 404.
 *   - الإلغاء **يعيد سقف قيمة البيع**: بعد الإلغاء يصح تسجيل مرتجع كامل، وما زاد يُرفض.
 *   - الإلغاء يصمد بعد SIGKILL، وبند الربح والتقرير الشهري يبقيان على رقم واحد.
 *   - التصريح: 401 بلا جلسة، 403 لغير المالك.
 */

import { spawn, type ChildProcess } from 'node:child_process';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { reserveFreePort } from './helpers/freePort';
import { buildProfitStatement, normalizeProfitReturn } from '../commercial/profitAccounting';
import { buildCampaignFinance } from '../commercial/campaignAttribution';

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
const SESSION_SECRET = 'returns-void-secret-not-real';
const stateDir = mkdtempSync(join(tmpdir(), 'gharabi-returns-void-'));
const secretBuffer = createHash('sha256').update(`gharabi-session:${SESSION_SECRET}`).digest();
const NOW_ISO = new Date().toISOString();
const MONTH = NOW_ISO.slice(0, 7);

const SALE_AMOUNT = 1_000_000;
const PRODUCT_COST = 600_000;
const EXPENSE_AMOUNT = 50_000;
const FIRST_RETURN = 200_000;
const SALE_ID = 'csale-1';

const ownerUser = { id: 'owner', name: 'مالك النظام', email: 'owner@example.invalid', role: 'owner', roleTitleArabic: 'مالك النظام', avatar: '', active: true, createdAt: NOW_ISO };
const staffUser = { id: 'staff-1', name: 'موظف اختبار', email: 'staff@example.invalid', role: 'staff', roleTitleArabic: 'الموظف', avatar: '', active: true, createdAt: NOW_ISO };

const sale = {
  id: SALE_ID, sourcePlatform: 'facebook', productId: 'p1', productName: 'ثلاجة',
  amount: SALE_AMOUNT, recordedBy: 'owner', recordedAt: NOW_ISO,
  campaignId: 'camp-1', campaignAttribution: 'verified',
};
const expense = { id: 'pexp-1', month: MONTH, amount: EXPENSE_AMOUNT, note: 'إعلان فيسبوك', campaignId: null, campaignAttribution: 'unattributed', requestId: null, voidedAt: null, recordedBy: 'owner', recordedAt: NOW_ISO };

function seedState(): void {
  writeFileSync(join(stateDir, '.gharabi-state.json'), JSON.stringify({
    schemaVersion: 16, savedAt: NOW_ISO, users: [ownerUser, staffUser], revokedSessions: [], userRevocations: [],
    audit: [], jobs: [], platformConnections: [],
    workspace: {
      showroom: {},
      products: [{ id: 'p1', name: 'ثلاجة', price: 1_200_000, purchaseCost: PRODUCT_COST }],
      posts: [], publishRecords: [], socialComments: [], socialReplies: [], socialApprovals: [], webhookEvents: [], youtubeCommentIds: [],
      marketingCampaigns: [{ id: 'camp-1', name: 'حملة الثلاجات', goal: 'sales', status: 'active', platforms: ['facebook'], productIds: ['p1'], createdBy: 'owner', createdAt: NOW_ISO, briefs: [], events: [] }],
    },
  }), 'utf8');
  writeFileSync(join(stateDir, 'commercial.json'), JSON.stringify({
    leads: [], sales: [sale], profitExpenses: [expense], profitReturns: [],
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

  group('0) الوحدة: المرتجع الملغى لا يُخصم في بند الربح ولا في مالية الحملة');
  const legacyReturn = normalizeProfitReturn({ id: 'r0', saleId: SALE_ID, amount: 1000, recordedAt: NOW_ISO });
  check('حقل الإلغاء يُحفظ لا يُفقد', normalizeProfitReturn({ id: 'r1', saleId: SALE_ID, amount: 1000, voidedAt: NOW_ISO, voidedBy: 'owner', voidReason: 'خطأ إدخال', recordedAt: NOW_ISO })?.voidedAt === NOW_ISO);
  check('مرتجع قديم بلا حقول إلغاء => nulls (توافق خلفي)', Boolean(legacyReturn) && legacyReturn!.voidedAt === null);
  const pureStatement = buildProfitStatement({
    monthKey: MONTH,
    sales: [sale as any],
    products: [{ id: 'p1', purchaseCost: PRODUCT_COST }],
    expenses: [expense as any],
    returns: [
      { id: 'r-void', saleId: SALE_ID, amount: FIRST_RETURN, reason: null, voidedAt: NOW_ISO, recordedBy: 'owner', recordedAt: NOW_ISO },
    ] as any,
  });
  check('الملغى لا يخصم: netRevenue = قيمة البيع', pureStatement.totals.netRevenue === SALE_AMOUNT, String(pureStatement.totals.netRevenue));
  check('الملغى يُعدّ في voidedReturns', pureStatement.totals.voidedReturns === 1, String(pureStatement.totals.voidedReturns));
  check('صافي الربح لا يتأثر بالملغى', pureStatement.totals.netProfit === SALE_AMOUNT - PRODUCT_COST - EXPENSE_AMOUNT, String(pureStatement.totals.netProfit));
  const campaign = buildCampaignFinance({
    campaigns: [{ id: 'camp-1', name: 'حملة الثلاجات' } as any],
    sales: [sale as any],
    expenses: [],
    returns: [{ saleId: SALE_ID, amount: FIRST_RETURN, voidedAt: NOW_ISO }],
    products: [{ id: 'p1', purchaseCost: PRODUCT_COST }],
  })[0];
  check('مالية الحملة تستبعد المرتجع الملغى', campaign.netRevenue === SALE_AMOUNT, String(campaign.netRevenue));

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
    check('قائمة المرتجعات بلا جلسة => 401', (await fetch(`${base1}/api/owner/profit/returns`)).status === 401);
    check('إلغاء مرتجع بلا جلسة => 401', (await fetch(`${base1}/api/owner/profit/returns/x/void`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason: 'سبب' }) })).status === 401);
    check('قائمة المرتجعات لغير المالك => 403', (await staffApi('/api/owner/profit/returns')).status === 403);
    check('إلغاء المرتجع لغير المالك => 403', (await staffApi('/api/owner/profit/returns/x/void', { method: 'POST', body: { reason: 'سبب واضح' } })).status === 403);

    group('2) الأساس: بيع 1,000,000 وتكلفة 600,000 ومصروف 50,000');
    const baseline = await ownerApi(`/api/owner/profit/statement?month=${MONTH}`);
    check('البند verified بكل المدخلات', baseline.body.statement?.status === 'verified', JSON.stringify(baseline.body.statement?.missingInputs));
    check('netRevenue = 1,000,000', baseline.body.statement?.totals?.netRevenue === SALE_AMOUNT);
    check('netProfit = 350,000', baseline.body.statement?.totals?.netProfit === 350_000, String(baseline.body.statement?.totals?.netProfit));
    check('لا مرتجعات بعد', baseline.body.statement?.totals?.returns === 0 && baseline.body.statement?.totals?.voidedReturns === 0);

    group('3) تسجيل مرتجع 200,000 يخصم من الإيراد');
    const first = await ownerApi('/api/owner/profit/returns', { method: 'POST', body: { saleId: SALE_ID, amount: FIRST_RETURN, reason: 'استبدال' } });
    check('مرتجع صحيح => 201', first.status === 201, JSON.stringify(first.body));
    const firstId = first.body.return?.id as string;
    const afterReturn = await ownerApi(`/api/owner/profit/statement?month=${MONTH}`);
    check('returns = 200,000', afterReturn.body.statement?.totals?.returns === FIRST_RETURN);
    check('netRevenue = 800,000', afterReturn.body.statement?.totals?.netRevenue === SALE_AMOUNT - FIRST_RETURN);
    check('netProfit = 150,000', afterReturn.body.statement?.totals?.netProfit === 150_000, String(afterReturn.body.statement?.totals?.netProfit));
    check('voidedReturns = 0', afterReturn.body.statement?.totals?.voidedReturns === 0);
    check('inputs.returnsInMonth = 1', afterReturn.body.inputs?.returnsInMonth === 1);
    const listBefore = await ownerApi(`/api/owner/profit/returns?month=${MONTH}`);
    check('القائمة تعرض المرتجع الفعّال', listBefore.body.count === 1 && listBefore.body.totals?.activeAmount === FIRST_RETURN && listBefore.body.totals?.voidedCount === 0);

    group('4) تحقق الإلغاء: سبب قصير 400، معرّف مجهول 404');
    const shortReason = await ownerApi(`/api/owner/profit/returns/${firstId}/void`, { method: 'POST', body: { reason: 'خ' } });
    check('سبب قصير => 400 RETURN_VOID_REASON_REQUIRED', shortReason.status === 400 && shortReason.body.code === 'RETURN_VOID_REASON_REQUIRED', JSON.stringify(shortReason.body));
    const unknown = await ownerApi('/api/owner/profit/returns/pret-does-not-exist/void', { method: 'POST', body: { reason: 'سبب واضح' } });
    check('معرّف مجهول => 404 RETURN_NOT_FOUND', unknown.status === 404 && unknown.body.code === 'RETURN_NOT_FOUND');

    group('5) الإلغاء بقيد عكسي: لا حذف ويُستبعد من الخصم');
    const voided = await ownerApi(`/api/owner/profit/returns/${firstId}/void`, { method: 'POST', body: { reason: 'أُدخل بالخطأ' } });
    check('إلغاء صحيح => 200', voided.status === 200, JSON.stringify(voided.body));
    check('voidedAt محفوظ على السجل', Boolean(voided.body.return?.voidedAt) && voided.body.return?.voidReason === 'أُدخل بالخطأ');
    const afterVoid = await ownerApi(`/api/owner/profit/statement?month=${MONTH}`);
    check('returns = 0 بعد الإلغاء', afterVoid.body.statement?.totals?.returns === 0);
    check('netRevenue عاد 1,000,000', afterVoid.body.statement?.totals?.netRevenue === SALE_AMOUNT, String(afterVoid.body.statement?.totals?.netRevenue));
    check('netProfit عاد 350,000', afterVoid.body.statement?.totals?.netProfit === 350_000, String(afterVoid.body.statement?.totals?.netProfit));
    check('voidedReturns = 1', afterVoid.body.statement?.totals?.voidedReturns === 1);
    check('السجل لم يُحذف: returnsAllTime = 1', afterVoid.body.inputs?.returnsAllTime === 1);
    check('voidedReturnsAllTime = 1 و returnsInMonth = 0', afterVoid.body.inputs?.voidedReturnsAllTime === 1 && afterVoid.body.inputs?.returnsInMonth === 0);
    const listAfter = await ownerApi(`/api/owner/profit/returns?month=${MONTH}`);
    check('القائمة تُظهر الملغى بوسمه', listAfter.body.count === 1 && listAfter.body.returns?.[0]?.voidedAt && listAfter.body.totals?.activeAmount === 0 && listAfter.body.totals?.voidedCount === 1);

    group('6) الإلغاء المكرر مرفوض ولا يغيّر حساباً');
    const again = await ownerApi(`/api/owner/profit/returns/${firstId}/void`, { method: 'POST', body: { reason: 'إلغاء ثانٍ' } });
    check('إلغاء مكرر => 409 RETURN_ALREADY_VOIDED', again.status === 409 && again.body.code === 'RETURN_ALREADY_VOIDED');
    const still = await ownerApi(`/api/owner/profit/statement?month=${MONTH}`);
    check('الأرقام لم تتغيّر بعد المحاولة المكررة', still.body.statement?.totals?.netRevenue === SALE_AMOUNT && still.body.statement?.totals?.voidedReturns === 1);

    group('7) التقرير الشهري وبند الربح على رقم واحد');
    const report = await ownerApi(`/api/commercial/monthly-report?month=${MONTH}`);
    check('التقرير يطابق البند في netRevenue', report.body.profit?.totals?.netRevenue === still.body.statement?.totals?.netRevenue);
    check('التقرير يطابق البند في returns', report.body.profit?.totals?.returns === 0);
    check('التقرير يطابق البند في voidedReturns', report.body.profit?.totals?.voidedReturns === 1);

    group('8) الإلغاء يعيد سقف قيمة البيع');
    const fullReturn = await ownerApi('/api/owner/profit/returns', { method: 'POST', body: { saleId: SALE_ID, amount: SALE_AMOUNT, reason: 'إرجاع كامل' } });
    check('بعد الإلغاء يُقبل مرتجع بكامل قيمة البيع => 201', fullReturn.status === 201, JSON.stringify(fullReturn.body));
    const fullReturnId = fullReturn.body.return?.id as string;
    const overReturn = await ownerApi('/api/owner/profit/returns', { method: 'POST', body: { saleId: SALE_ID, amount: 1, reason: 'زيادة' } });
    check('تجاوز قيمة البيع => 409 RETURN_EXCEEDS_SALE', overReturn.status === 409 && overReturn.body.code === 'RETURN_EXCEEDS_SALE');
    const withFull = await ownerApi(`/api/owner/profit/statement?month=${MONTH}`);
    check('netRevenue = 0 بعد المرتجع الكامل', withFull.body.statement?.totals?.netRevenue === 0);

    group('9) فشل الحفظ: 503 بلا ادعاء ولا تغيير أرقام');
    chmodSync(stateDir, 0o555);
    const failedVoid = await ownerApi(`/api/owner/profit/returns/${fullReturnId}/void`, { method: 'POST', body: { reason: 'لن يُحفظ' } });
    check('فشل الحفظ => 503 PERSIST_FAILED', failedVoid.status === 503 && failedVoid.body.code === 'PERSIST_FAILED', JSON.stringify(failedVoid.body));
    check('الرد لا يدّعي الإلغاء', failedVoid.body.success === false && failedVoid.body.return === undefined);
    const afterFailure = await ownerApi(`/api/owner/profit/statement?month=${MONTH}`);
    check('المرتجع ما زال فعّالاً بعد الفشل', afterFailure.body.statement?.totals?.returns === SALE_AMOUNT && afterFailure.body.statement?.totals?.voidedReturns === 1);
    check('صحة الخادم تعلن فشل التخزين 503', (await fetch(`${base1}/api/health`)).status === 503);
    chmodSync(stateDir, 0o755);

    group('10) الإلغاء بعد عودة الكتابة، ثم الصمود بعد SIGKILL');
    const successVoid = await ownerApi(`/api/owner/profit/returns/${fullReturnId}/void`, { method: 'POST', body: { reason: 'إرجاع مسجّل خطأً' } });
    check('الإلغاء ينجح بعد عودة الكتابة => 200', successVoid.status === 200, JSON.stringify(successVoid.body));
    const restored = await ownerApi(`/api/owner/profit/statement?month=${MONTH}`);
    check('netRevenue عاد 1,000,000', restored.body.statement?.totals?.netRevenue === SALE_AMOUNT);
    check('voidedReturns = 2', restored.body.statement?.totals?.voidedReturns === 2);

    await kill(app.proc);
    const port2 = await reserveFreePort();
    const base2 = `http://127.0.0.1:${port2}`;
    app = startApp(port2);
    check('الخادم يقلع بعد إعادة التشغيل', await waitForHealth(base2), app.log().slice(0, 500));
    const owner2 = await login(base2);
    const afterRestart = await client(base2, owner2);
    const restarted = await afterRestart(`/api/owner/profit/statement?month=${MONTH}`);
    check('الإلغاء صمد: netRevenue = 1,000,000', restarted.body.statement?.totals?.netRevenue === SALE_AMOUNT);
    check('الإلغاء صمد: voidedReturns = 2', restarted.body.statement?.totals?.voidedReturns === 2);
    check('السجلات محفوظة: returnsAllTime = 2', restarted.body.inputs?.returnsAllTime === 2);
    const restartList = await afterRestart(`/api/owner/profit/returns?month=${MONTH}`);
    check('لا حذف: السجلان موجودان وملغيان', restartList.body.count === 2 && (restartList.body.returns || []).every((r: any) => Boolean(r.voidedAt)));
  } finally {
    await kill(app.proc).catch(() => undefined);
  }

  if (failures.length) {
    console.error(`\nRETURNS VOID PASSED/FAILED: ${failures.length} failed`);
    for (const f of failures) console.error(`  - ${f}`);
    process.exit(1);
  }
  console.log(`\nRETURNS VOID PASSED: ${passed} checks`);
}

await run();
