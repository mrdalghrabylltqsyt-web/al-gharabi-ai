/**
 * رحلة الزبون من التعليق/الرسالة إلى الفرصة: اختبار طرفي معزول.
 *
 * يثبت على خادم حقيقي وحالة مؤقتة:
 *  - سؤال حقيقي واحد/متكرر من نفس الزبون => Lead واحد (لا تكرار) بمسودات رد.
 *  - تعليق/رسالة صادرة من المعرض (selfAuthored، أو معرّف/اسم حساب متصل، أو نص
 *    مطابق لرد أرسلناه) => **لا Lead ولا مسودة ولا تنبيه**.
 *  - الثبات بعد restart، وعدم تسريب نصوص العملاء في النقاط العامة.
 *
 * لا مزوّد حقيقي، لا إرسال خارجي (sendMode=approval)، ولا سرّ واقعي.
 */

import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, existsSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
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
const APP_PORT = await reserveFreePort();
const BASE = `http://127.0.0.1:${APP_PORT}`;
const PREVIEW_TOKEN = randomBytes(24).toString('hex');
const SESSION_SECRET = 'customer-journey-test-secret-not-real';
const stateDir = mkdtempSync(join(tmpdir(), 'gharabi-customer-journey-'));
const OWN_REPLY = 'أهلاً وسهلاً، السعر مليون دينار والقسط مئة ألف دينار.';

const ownerUser = { id: 'owner', name: 'مالك النظام', email: 'owner@example.invalid', role: 'owner', roleTitleArabic: 'مالك النظام', avatar: '', active: true, createdAt: new Date().toISOString() };

let proc: ChildProcess | null = null;
let log = '';

function startApp(): void {
  log = '';
  const env: Record<string, string> = {
    ...(process.env as Record<string, string>),
    PORT: String(APP_PORT), NODE_ENV: 'production', APP_URL: BASE, STATE_DIR: stateDir,
    GHARABI_PREVIEW_TOKEN: PREVIEW_TOKEN, SESSION_SECRET,
  };
  delete env.GEMINI_API_KEY;
  delete env.DATABASE_URL;
  delete env.RESEND_API_KEY;
  proc = spawn(process.execPath, [tsxCli, serverEntry], { cwd: REPO_ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  proc.stdout?.on('data', (d) => (log += String(d)));
  proc.stderr?.on('data', (d) => (log += String(d)));
}

async function waitForHealth(timeoutMs = 180_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try { if ((await fetch(`${BASE}/api/health`)).ok) return true; } catch { /* لم يقلع بعد */ }
    await new Promise((r) => setTimeout(r, 400));
  }
  return false;
}

async function login(): Promise<Record<string, string>> {
  const res = await fetch(`${BASE}/api/auth/preview-login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: PREVIEW_TOKEN }) });
  const body = await res.json();
  return { 'Content-Type': 'application/json', Authorization: `Bearer ${body.token}` };
}

function seedState(): void {
  const now = new Date().toISOString();
  const connectedAt = new Date(Date.now() - 3_600_000).toISOString();
  writeFileSync(join(stateDir, '.gharabi-state.json'), JSON.stringify({
    schemaVersion: 16, savedAt: now, users: [ownerUser],
    revokedSessions: [], userRevocations: [], audit: [], jobs: [],
    platformConnections: [
      { platform: 'facebook', status: 'connected', accountId: 'PAGE_E2E', accountName: 'معرض الغرابي', connectedAt, providerVerified: true },
      { platform: 'instagram', status: 'connected', accountId: 'IG_E2E', accountName: 'algharabi_store', connectedAt, providerVerified: true },
    ],
    workspace: {
      showroom: { name: 'معرض الغرابي' },
      products: [{ id: 'P_E2E', name: 'ثلاجة سامسونج', cashPrice: 1_000_000, installmentMonths: 10, installmentPrice: 1_250_000, monthlyInstallment: 125_000, installmentMarkupPercent: 25, installmentMarkupSource: 'owner_recorded', category: 'ثلاجات', durationMonths: 10, inStock: true }],
      posts: [], socialApprovals: [],
      publishRecords: [{ id: 'pr_e2e', platform: 'facebook', externalVideoId: 'POST_E2E', productId: 'P_E2E' }],
      socialReplies: [{ id: 'reply_e2e', platform: 'facebook', externalId: 'C_REAL', text: OWN_REPLY, simulated: false, repliedAt: now }],
      socialComments: [
        // زبون حقيقي: تعليقان على منشورين مختلفين بنفس معرّف الكاتب => Lead واحد.
        { id: 'c_real_1', platform: 'facebook', externalId: 'C_REAL', kind: 'comment', postExternalId: 'POST_E2E', authorId: 'CUST_E2E_1', authorName: 'زبون حقيقي', text: 'كم سعر الثلاجة؟', createdAt: now, replyTarget: { commentId: 'C_REAL' } },
        { id: 'c_real_2', platform: 'facebook', externalId: 'C_REAL_2', kind: 'comment', postExternalId: 'POST_E2E', authorId: 'CUST_E2E_1', authorName: 'زبون حقيقي', text: 'ممكن تفاصيل التقسيط؟', createdAt: now, replyTarget: { commentId: 'C_REAL_2' } },
        // صوت المعرض: معرّف صفحة متصلة بلا اسم (كان يُنشئ Lead وهمياً).
        { id: 'c_own_fb', platform: 'facebook', externalId: 'C_OWN_FB', kind: 'comment', postExternalId: 'POST_E2E', authorId: 'PAGE_E2E', authorName: null, text: OWN_REPLY, createdAt: now, selfAuthored: true, replyTarget: { commentId: 'C_OWN_FB' } },
        // صوت المعرض على إنستغرام: اسم المستخدم يختلف عن اسم المعرض (الثغرة).
        { id: 'c_own_ig', platform: 'instagram', externalId: 'C_OWN_IG', kind: 'comment', postExternalId: 'POST_E2E', authorId: 'IG_E2E', authorName: 'algharabi_store', text: OWN_REPLY, createdAt: now, replyTarget: { commentId: 'C_OWN_IG' } },
        // صوت المعرض بنص مطابق لرد أرسلناه فعلاً (بلا وسم ولا اسم مطابق).
        { id: 'c_own_text', platform: 'facebook', externalId: 'C_OWN_TEXT', kind: 'comment', postExternalId: 'POST_E2E', authorId: 'SOME_USER', authorName: 'شخص', text: OWN_REPLY, createdAt: now, replyTarget: { commentId: 'C_OWN_TEXT' } },
      ],
    },
  }), 'utf8');
  const hAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
  const dmLead = (id: string, customerAt: string, replyAt: string) => ({
    id, key: `facebook::dm:${id}`, platform: 'facebook', conversationId: `dm:${id}`, kind: 'message',
    replyTarget: { recipientId: id }, lastExternalId: `msg_${id}`, initiatedByCustomer: true,
    sourceEventIds: [`msg_${id}`], customerName: `زبون ${id}`, interestedProductId: null, interestedProductName: null,
    stage: 'ENGAGED', touches: 1, lastCustomerText: 'كم القسط؟',
    lastInteractionAt: customerAt, createdAt: customerAt, updatedAt: replyAt,
    lastCustomerInteractionAt: customerAt, lastBusinessReplyAt: replyAt,
    followUpState: 'SCHEDULED', followUpsSent: 0, nextFollowUpAt: null,
    pendingProposal: null, escalationReason: null, notes: [],
  });
  writeFileSync(join(stateDir, 'commercial.json'), JSON.stringify({
    leads: [
      // رسالة قديمة: مستحقة زمنياً (ردّنا قبل 49س) لكن خارج نافذة Meta 24 ساعة.
      dmLead('DM_OLD', hAgo(50), hAgo(49)),
      // رسالة حديثة داخل النافذة: مؤهّلة، لكن موعد المتابعة (48س) لم يحن بعد.
      dmLead('DM_RECENT', hAgo(2), hAgo(1)),
    ],
    killSwitch: { enabled: false, killAt: null, killBy: null, killReason: null },
    sendMode: 'approval', drafts: [], ownerDecisions: [], lease: null,
  }), 'utf8');
}

async function main(): Promise<void> {
  if (!existsSync(tsxCli)) { console.error('tsx CLI غير موجود — شغّل npm install أولاً.'); process.exit(1); }
  seedState();
  startApp();
  const auth: Record<string, string> = { 'Content-Type': 'application/json' };
  try {
    check('الخادم يقلع', await waitForHealth(), log.slice(0, 600));
    Object.assign(auth, await login());

    group('1) التصريح');
    check('/api/commercial/inbox بلا جلسة => 401', (await fetch(`${BASE}/api/commercial/inbox`)).status === 401);

    group('2) تفعيل العقل التجاري ثم دورة واحدة');
    const enable = await fetch(`${BASE}/api/agent/commercial/kill-switch`, { method: 'POST', headers: auth, body: JSON.stringify({ enabled: true, reason: 'customer_journey_e2e' }) });
    check('تفعيل المفتاح نجح', enable.ok, String(enable.status));
    const run = await (await fetch(`${BASE}/api/agent/commercial/run`, { method: 'POST', headers: auth, body: '{}' })).json();
    check('الدورة نجحت', run.success === true, JSON.stringify(run).slice(0, 300));

    group('3) زبون حقيقي واحد فقط، ولا Lead لصوت المعرض');
    const inbox = await (await fetch(`${BASE}/api/commercial/inbox`, { headers: auth })).json();
    const leads = inbox.leads || [];
    const real = leads.find((l: any) => l.key === 'facebook::author:CUST_E2E_1');
    check('Lead الزبون الحقيقي موجود', Boolean(real), JSON.stringify(leads.map((l: any) => l.key)));
    check('تفاعلان من نفس الزبون = Lead واحد', real?.touches === 2, JSON.stringify({ touches: real?.touches }));
    check('إجمالي العملاء = 3 (زبون حقيقي + رسالتان مزروعتان، بلا وهميين)', leads.length === 3, JSON.stringify(leads.map((l: any) => l.key)));
    for (const ownId of ['C_OWN_FB', 'C_OWN_IG', 'C_OWN_TEXT']) {
      check(`لا Lead من الحدث الصادر ${ownId}`, !leads.some((l: any) => (l.sourceEventIds || []).includes(ownId)));
    }
    check('لا Lead بمعرّف/اسم حساب المعرض', !leads.some((l: any) => /PAGE_E2E|IG_E2E|algharabi_store|SOME_USER/.test(String(l.key))), JSON.stringify(leads.map((l: any) => l.key)));

    group('4) المسودات والتنبيهات للزبون الحقيقي فقط');
    const persistedDrafts = JSON.parse(readFileSync(join(stateDir, 'commercial.json'), 'utf8')).drafts || [];
    check('توجد مسودة رد للزبون الحقيقي', persistedDrafts.some((d: any) => d.externalId === 'C_REAL' && d.status === 'pending'), JSON.stringify(persistedDrafts.map((d: any) => ({ id: d.externalId, s: d.status }))));
    check('لا مسودة لأي حدث صادر', !persistedDrafts.some((d: any) => ['C_OWN_FB', 'C_OWN_IG', 'C_OWN_TEXT'].includes(String(d.externalId))), JSON.stringify(persistedDrafts.map((d: any) => d.externalId)));
    const alerts = await (await fetch(`${BASE}/api/agent/owner-alerts`, { headers: auth })).json();
    const alertCount = Number(alerts?.alerts?.pendingByKind?.commercial_draft || 0);
    check('تنبيهات المالك لمسودات الزبون الحقيقي فقط', alertCount === persistedDrafts.filter((d: any) => d.purpose === 'reply' && d.status === 'pending').length, JSON.stringify(alerts?.alerts?.pendingByKind));

    group('4ب) فصل «مستحقة» عن «قابلة للإرسال» (نافذة Meta 24 ساعة)');
    const oldDm = leads.find((l: any) => l.key === 'facebook::dm:DM_OLD');
    const recentDm = leads.find((l: any) => l.key === 'facebook::dm:DM_RECENT');
    check('الرسالة القديمة خارج نافذة Meta بسبب صريح', oldDm?.followUp?.code === 'OUTSIDE_META_WINDOW', JSON.stringify(oldDm?.followUp));
    check('الرسالة الحديثة مؤهّلة داخل النافذة', recentDm?.followUp?.code === 'ELIGIBLE', JSON.stringify(recentDm?.followUp));
    check('لا مسودة متابعة منتهية أو خارج النافذة', !persistedDrafts.some((d: any) => d.purpose === 'follow_up'), JSON.stringify(persistedDrafts.map((d: any) => d.purpose)));
    check('الملخص يفصل المحجوب بالنافذة عن المستحق القابل للتنفيذ', Number(inbox.summary?.followUpsBlockedWindow || 0) >= 1, JSON.stringify(inbox.summary));

    group('5) الحفظ الفعلي على القرص');
    const persisted = JSON.parse(readFileSync(join(stateDir, 'commercial.json'), 'utf8'));
    check('commercial.json يحمل 3 عملاء بلا تكرار', (persisted.leads || []).length === 3, JSON.stringify((persisted.leads || []).map((l: any) => l.key)));
    check('المحفوظ يتضمن الزبون الحقيقي', (persisted.leads || []).some((l: any) => l.key === 'facebook::author:CUST_E2E_1'));
    const realPersisted = (persisted.leads || []).find((l: any) => l.key === 'facebook::author:CUST_E2E_1');
    check('الحدثان محفوظان في sourceEventIds', Array.isArray(realPersisted?.sourceEventIds) && realPersisted.sourceEventIds.includes('C_REAL') && realPersisted.sourceEventIds.includes('C_REAL_2'), JSON.stringify(realPersisted?.sourceEventIds));

    group('6) النقاط العامة لا تسرّب نصوص العملاء');
    for (const ep of ['/api/health', '/api/readiness']) {
      const s = JSON.stringify(await (await fetch(`${BASE}${ep}`)).json());
      check(`${ep} لا يحمل نص/اسم الزبون`, !s.includes('كم سعر الثلاجة') && !s.includes('زبون حقيقي') && !s.includes(OWN_REPLY));
    }

    group('7) الثبات بعد restart ولا تكرار عند إعادة الدورة');
    proc!.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 1500));
    startApp();
    check('الخادم يقلع بعد restart', await waitForHealth(), log.slice(0, 400));
    Object.assign(auth, await login());
    const run2 = await (await fetch(`${BASE}/api/agent/commercial/run`, { method: 'POST', headers: auth, body: '{}' })).json();
    check('الدورة الثانية نجحت', run2.success === true, JSON.stringify(run2).slice(0, 300));
    const inbox2 = await (await fetch(`${BASE}/api/commercial/inbox`, { headers: auth })).json();
    check('بعد restart + دورة: 3 عملاء بلا تكرار', (inbox2.leads || []).length === 3, JSON.stringify((inbox2.leads || []).map((l: any) => l.key)));
    check('لا Lead لصوت المعرض بعد restart', !(inbox2.leads || []).some((l: any) => ['C_OWN_FB', 'C_OWN_IG', 'C_OWN_TEXT'].some((id) => (l.sourceEventIds || []).includes(id))));

    console.log(`\nCustomer journey E2E: ${passed} passed, ${failures.length} failed`);
    if (failures.length) { for (const f of failures) console.log(`  ✗ ${f}`); console.log(log.slice(-3000)); process.exit(1); }
  } catch (err: any) {
    failures.push(`EXCEPTION: ${String(err?.message || err)}`);
    console.log(log.slice(-3000));
    process.exit(1);
  } finally {
    try { if (proc) { proc.kill('SIGTERM'); await new Promise((r) => setTimeout(r, 1200)); if (!proc.killed) proc.kill('SIGKILL'); } } catch { /* تجاهل */ }
  }
}

void main();
