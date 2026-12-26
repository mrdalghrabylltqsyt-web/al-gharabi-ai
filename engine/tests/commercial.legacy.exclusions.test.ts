/**
 * جرد السجلات المالية المستبعدة (للمالك) — قراءة فقط، على خادم Express حقيقي.
 *
 * يثبت بأدلة تنفيذ لا بقراءة شيفرة:
 *   - الصفوف التي تُسقِطها قواعد التطبيع تُكشف بمعرّفها وسببها (مصروف/مرتجع/بيع).
 *   - البيع المحمَّل بمبلغ غير صحيح (يبقى في الذاكرة ويُستبعد من التقارير) يُعلن منفصلاً.
 *   - الصفوف الصحيحة لا تُدرَج (لا اتهام بلا سبب).
 *   - **لا حذف ولا تعديل**: بصمة ملف `commercial.json` لا تتغيّر قبل/بعد النداء.
 *   - التحقق من السبب متوافق مع الدوال المطبِّعة نفسها (لا ازدواج قواعد).
 *   - التصريح: 401 بلا جلسة، 403 لغير المالك.
 *   - الجرد مقروء من اللقطة الخام: النتيجة نفسها بعد إعادة تشغيل حقيقية (SIGKILL).
 */

import { spawn, type ChildProcess } from 'node:child_process';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { reserveFreePort } from './helpers/freePort';
import { auditLegacyFinanceSnapshot } from '../commercial/legacyExclusions';
import { normalizeProfitExpense, normalizeProfitReturn } from '../commercial/profitAccounting';
import { normalizeCommercialSaleRecord } from '../commercial/commercialSales';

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
const SESSION_SECRET = 'legacy-exclusions-secret-not-real';
const stateDir = mkdtempSync(join(tmpdir(), 'gharabi-legacy-audit-'));
const secretBuffer = createHash('sha256').update(`gharabi-session:${SESSION_SECRET}`).digest();
const NOW_ISO = new Date().toISOString();
const MONTH = NOW_ISO.slice(0, 7);
const commercialFile = join(stateDir, 'commercial.json');

const ownerUser = { id: 'owner', name: 'مالك النظام', email: 'owner@example.invalid', role: 'owner', roleTitleArabic: 'مالك النظام', avatar: '', active: true, createdAt: NOW_ISO };
const staffUser = { id: 'staff-1', name: 'موظف اختبار', email: 'staff@example.invalid', role: 'staff', roleTitleArabic: 'الموظف', avatar: '', active: true, createdAt: NOW_ISO };

/** صفوف تاريخية بصيغ لا تمرّ من التحقق الحالي — كما قد تكون في لقطة قديمة. */
const legacyExpenseFraction = { id: 'pexp-legacy-fraction', month: MONTH, amount: 250_000.5, note: 'إعلان قديم', recordedBy: 'owner', recordedAt: NOW_ISO };
const legacyExpenseBadMonth = { id: 'pexp-legacy-month', month: '2026-13', amount: 50_000, note: 'شهر خاطئ', recordedBy: 'owner', recordedAt: NOW_ISO };
const legacyExpenseNoNote = { id: 'pexp-legacy-nonote', month: MONTH, amount: 10_000, note: '   ', recordedBy: 'owner', recordedAt: NOW_ISO };
const validExpense = { id: 'pexp-valid', month: MONTH, amount: 5_000, note: 'إعلان سليم', campaignId: null, campaignAttribution: 'unattributed', requestId: null, voidedAt: null, voidedBy: null, voidReason: null, recordedBy: 'owner', recordedAt: NOW_ISO };

const legacyReturnNoSale = { id: 'pret-legacy-nosale', amount: 1_000, reason: 'بلا بيعة', recordedBy: 'owner', recordedAt: NOW_ISO };
const legacyReturnFraction = { id: 'pret-legacy-fraction', saleId: 'csale-legacy-fraction', amount: 100.5, reason: 'كسر', recordedBy: 'owner', recordedAt: NOW_ISO };
const validReturn = { id: 'pret-valid', saleId: 'csale-valid', amount: 100_000, reason: 'استبدال', requestId: null, voidedAt: null, recordedBy: 'owner', recordedAt: NOW_ISO };

const legacySaleZero = { id: 'csale-legacy-zero', sourcePlatform: 'facebook', productName: 'بيع صفري', amount: 0, recordedBy: 'owner', recordedAt: NOW_ISO };
const legacySaleNoId = { sourcePlatform: 'facebook', productName: 'بلا معرّف', amount: 100_000, recordedBy: 'owner', recordedAt: NOW_ISO };
const legacySaleFraction = { id: 'csale-legacy-fraction', sourcePlatform: 'facebook', productName: 'بيع قديم', amount: 750_000.5, recordedBy: 'owner', recordedAt: NOW_ISO };
const validSale = { id: 'csale-valid', sourcePlatform: 'facebook', productName: 'ثلاجة', amount: 1_000_000, recordedBy: 'owner', recordedAt: NOW_ISO };

function seedState(): void {
  writeFileSync(join(stateDir, '.gharabi-state.json'), JSON.stringify({
    schemaVersion: 16, savedAt: NOW_ISO, users: [ownerUser, staffUser], revokedSessions: [], userRevocations: [],
    audit: [], jobs: [], platformConnections: [],
    workspace: { showroom: {}, products: [], posts: [], publishRecords: [], socialComments: [], socialReplies: [], socialApprovals: [], webhookEvents: [], youtubeCommentIds: [], marketingCampaigns: [] },
  }), 'utf8');
  writeFileSync(commercialFile, JSON.stringify({
    leads: [],
    sales: [legacySaleZero, legacySaleNoId, legacySaleFraction, validSale],
    profitExpenses: [legacyExpenseFraction, legacyExpenseBadMonth, legacyExpenseNoNote, validExpense],
    profitReturns: [legacyReturnNoSale, legacyReturnFraction, validReturn],
  }), 'utf8');
}

const commercialHash = (): string => createHash('sha256').update(readFileSync(commercialFile)).digest('hex');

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
const idsOf = (rows: any[]): string[] => rows.map((r) => String(r.id));

async function run(): Promise<void> {
  if (!existsSync(tsxCli)) { console.error('tsx CLI غير موجود — شغّل npm install أولاً.'); process.exit(1); }

  group('0) الوحدة المجرّدة: توافق السبب مع المطبِّع، وحدود الصدق');
  check('لقطة غير موجودة => null (لا جرد مُختلق)', auditLegacyFinanceSnapshot(null) === null);
  check('لقطة مصفوفة => null', auditLegacyFinanceSnapshot([]) === null);
  const emptyAudit = auditLegacyFinanceSnapshot({});
  check('لقطة فارغة => totals صفرية بلا ادعاء سلامة',
    Boolean(emptyAudit) && emptyAudit!.totals.expensesDropped === 0 && emptyAudit!.assurance.matchedWithShowroomBooks === false);
  for (const row of [legacyExpenseFraction, legacyExpenseBadMonth, legacyExpenseNoNote]) {
    check(`مصروف ${row.id}: المطبِّع يُسقطه`, normalizeProfitExpense(row) === null);
  }
  check('مصروف سليم: المطبِّع يقبله', normalizeProfitExpense(validExpense) !== null);
  for (const row of [legacyReturnNoSale, legacyReturnFraction]) {
    check(`مرتجع ${row.id}: المطبِّع يُسقطه`, normalizeProfitReturn(row) === null);
  }
  check('مرتجع سليم: المطبِّع يقبله', normalizeProfitReturn(validReturn) !== null);
  check('بيع صفري: المطبِّع يُسقطه', normalizeCommercialSaleRecord(legacySaleZero) === null);
  check('بيع بلا معرّف: المطبِّع يُسقطه', normalizeCommercialSaleRecord(legacySaleNoId) === null);
  check('بيع كسري: المطبِّع يقبله (ويبقى مستبعداً من الحساب)', normalizeCommercialSaleRecord(legacySaleFraction) !== null);

  seedState();
  const hashBefore = commercialHash();
  const port1 = await reserveFreePort();
  const base1 = `http://127.0.0.1:${port1}`;
  let app = startApp(port1);
  try {
    check('الخادم يقلع', await waitForHealth(base1), app.log().slice(0, 500));
    const owner = await login(base1);
    const staff = { 'Content-Type': 'application/json', Authorization: `Bearer ${signSession({ uid: 'staff-1', iat: Date.now(), exp: Date.now() + 3_600_000, sid: randomBytes(8).toString('hex') })}` };

    group('1) التصريح: للمالك فقط');
    check('بلا جلسة => 401', (await fetch(`${base1}/api/owner/profit/legacy-exclusions`)).status === 401);
    const staffRes = await fetch(`${base1}/api/owner/profit/legacy-exclusions`, { headers: staff });
    check('موظف => 403', staffRes.status === 403);

    group('2) الجرد: الصفوف المستبعدة بمعرّفها وسببها');
    const res = await fetch(`${base1}/api/owner/profit/legacy-exclusions`, { headers: owner });
    const body = await res.json();
    check('المالك => 200', res.status === 200, JSON.stringify(body).slice(0, 300));
    check('معلن قراءةً فقط', body.readOnly === true && body.available === true);
    check('مصروفات مسقطة = 3', body.totals?.expensesDropped === 3 && body.droppedExpenses?.length === 3, JSON.stringify(body.totals));
    check('سبب الكسر: amount_invalid', body.droppedExpenses?.some((r: any) => r.id === 'pexp-legacy-fraction' && r.reason === 'amount_invalid'));
    check('سبب الشهر: month_invalid', body.droppedExpenses?.some((r: any) => r.id === 'pexp-legacy-month' && r.reason === 'month_invalid'));
    check('سبب البيان: note_missing', body.droppedExpenses?.some((r: any) => r.id === 'pexp-legacy-nonote' && r.reason === 'note_missing'));
    check('مرتجعات مسقطة = 2', body.totals?.returnsDropped === 2);
    check('مرتجع بلا بيعة: sale_id_missing', body.droppedReturns?.some((r: any) => r.id === 'pret-legacy-nosale' && r.reason === 'sale_id_missing'));
    check('مرتجع كسري: amount_invalid', body.droppedReturns?.some((r: any) => r.id === 'pret-legacy-fraction' && r.reason === 'amount_invalid'));
    check('مبيعات مسقطة = 2', body.totals?.salesDropped === 2);
    check('بيع صفري: amount_invalid', body.droppedSales?.some((r: any) => r.id === 'csale-legacy-zero' && r.reason === 'amount_invalid'));
    check('بيع بلا معرّف: id_missing', body.droppedSales?.some((r: any) => r.id === null && r.reason === 'id_missing'));
    check('بيع كسري محمَّل لكن مستبعد من الحساب', body.totals?.salesExcludedFromAccounting === 1
      && body.salesExcludedFromAccounting?.[0]?.id === 'csale-legacy-fraction' && body.salesExcludedFromAccounting?.[0]?.droppedAtLoad === false);

    group('3) لا اتهام بلا سبب: الصفوف الصحيحة غير مُدرجة');
    const allIds = [...idsOf(body.droppedExpenses || []), ...idsOf(body.droppedReturns || []), ...idsOf(body.droppedSales || []), ...idsOf(body.salesExcludedFromAccounting || [])];
    check('المصروف السليم غير مُدرج', !allIds.includes('pexp-valid'));
    check('المرتجع السليم غير مُدرج', !allIds.includes('pret-valid'));
    check('البيع السليم غير مُدرج', !allIds.includes('csale-valid'));
    check('لا نص بيان خاص يُسرَّب', (body.droppedExpenses || []).every((r: any) => !('note' in r)));

    group('4) حدود الصدق مُعلنة في الاستجابة');
    check('assurance = listing-only', body.assurance?.level === 'listing-only');
    check('لا يدّعي مطابقة سجلات المعرض', body.assurance?.matchedWithShowroomBooks === false);
    check('ينص أن المطابقة تحتاج جلسة المالك', (body.assurance?.notesAr || []).join(' ').includes('جلسة المالك'));

    group('5) لا حذف ولا تعديل: بصمة اللقطة ثابتة');
    const hashAfterFirst = commercialHash();
    check('بصمة commercial.json لم تتغيّر بعد النداء', hashAfterFirst === hashBefore, `${hashBefore} => ${hashAfterFirst}`);
    const again = await (await fetch(`${base1}/api/owner/profit/legacy-exclusions`, { headers: owner })).json();
    check('النداء الثاني مطابق (قراءة مستقرة)', again.totals?.expensesDropped === 3 && again.totals?.salesExcludedFromAccounting === 1);
    check('البصمة ثابتة بعد نداءين', commercialHash() === hashBefore);

    group('6) من اللقطة الخام لا من الذاكرة: النتيجة تصمد بعد SIGKILL');
    await kill(app.proc);
    const port2 = await reserveFreePort();
    const base2 = `http://127.0.0.1:${port2}`;
    app = startApp(port2);
    check('الخادم يقلع بعد إعادة التشغيل', await waitForHealth(base2), app.log().slice(0, 500));
    const owner2 = await login(base2);
    const afterRestart = await (await fetch(`${base2}/api/owner/profit/legacy-exclusions`, { headers: owner2 })).json();
    check('نفس عدد المصروفات المستبعدة بعد إعادة التشغيل', afterRestart.totals?.expensesDropped === 3);
    check('نفس عدد المرتجعات المستبعدة بعد إعادة التشغيل', afterRestart.totals?.returnsDropped === 2);
    check('نفس البيع المستبعد بعد إعادة التشغيل', afterRestart.totals?.salesExcludedFromAccounting === 1);
    check('اللقطة لم تُعدَّل بعد إعادة التشغيل', commercialHash() === hashBefore);
  } finally {
    await kill(app.proc).catch(() => undefined);
  }

  if (failures.length) {
    console.error(`\nLEGACY EXCLUSIONS AUDIT FAILED: ${failures.length}`);
    for (const f of failures) console.error(`  - ${f}`);
    process.exit(1);
  }
  console.log(`\nLEGACY EXCLUSIONS AUDIT PASSED: ${passed} checks`);
}

await run();
