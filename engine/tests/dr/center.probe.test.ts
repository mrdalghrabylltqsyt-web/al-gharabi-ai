/**
 * اختبار انحدار: **رصد مركز الاستعادة المستقل من التطبيق الرئيسي**.
 *
 * الفجوة المُثبتة (Issue #206): عطل تفويض Drive في المركز (`invalid_grant`) بقي
 * بلا رصد — المشرف يراقب هذا الخادم وحده، وعطل خدمة منفصلة لا يظهر في سجلاته.
 *
 * يثبت هذا الاختبار (بلا شبكة خارجية ولا سرّ حقيقي):
 *  1) الحكم لا يعلن «سليم» إلا بـ`ok:true` و`service` الصحيح — لا يكفي HTTP 200.
 *  2) كل سبب عطل له حكم واحد وإجراء واحد (تغيّر عميل، بلا رمز، بلا اعتماد، بلا قناة، غير مُثبت، معطّل).
 *  3) حجب Cloudflare تحذير لا عطل مركز (الرصد تعطّل، والمركز ينبّه بنفسه).
 *  4) محاولة ثانية بعد مهلة قصيرة (نوم Render المجاني) قبل إعلان التعطّل.
 *  5) سطر السجل يصير عطلاً حقيقياً في سجل الأعطال بخطة تحقق (`verify_center`)، وبيد المالك حين يلزم.
 *  6) الدورية لا تخالف قاعدة الحصص: ≥15 دقيقة، ومشروطة بزوار حقيقيين.
 *  7) لا سرّ في أي حكم أو سطر سجل.
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {
  CENTER_PROBE_POLICY, centerProbeUrl, judgeCenterProbe, centerProbeFailureLine, centerVerdictPlan,
  probeCenterHealth, type CenterHttpResult,
} from '../../ops/centerProbe';
import { classifyFailure, repairPlanFor } from '../../ops/defectLedger';
import { actionForPlan } from '../../ops/repairCycle';

let passed = 0;
const failures: string[] = [];
function check(name: string, condition: boolean, detail = ''): void {
  if (condition) passed += 1;
  else failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
}
function group(name: string): void { console.log(`\n▸ ${name}`); }

const REPO_ROOT = process.cwd();
const URL_OK = 'https://gharabi-recovery-center.onrender.com';
const NOW = Date.parse('2026-12-25T10:00:00.000Z');

function healthyPayload(over: Record<string, any> = {}): any {
  return {
    ok: true, service: 'gharabi-recovery-center', standalone: true, build: 'points-structure-2',
    driveConfigured: true,
    drive: { configured: true, refreshTokenAvailable: true, refreshTokenSource: 'state_database', refreshTokenCode: null, stateDatabaseConfigured: true, authStatus: 'match', tokenBindingRecorded: true },
    ownerAlert: { channel: 'telegram', configured: true, reason: null, lastAttemptAt: null, lastDelivered: null, lastError: null },
    ...over,
  };
}
function httpRes(over: Partial<CenterHttpResult> = {}): CenterHttpResult {
  return { status: 200, ms: 320, headers: {}, text: '', payload: healthyPayload(), error: null, ...over };
}
function judge(http: CenterHttpResult) { return judgeCenterProbe({ url: URL_OK, http, nowMs: NOW }); }

async function main(): Promise<void> {
  group('1) العنوان والإعداد: متغيّر بيئة صريح، افتراضي معروف، وإيقاف صادق');
  check('العنوان الافتراضي هو نشر المركز المعروف', centerProbeUrl({}) === URL_OK, String(centerProbeUrl({})));
  check('DR_CENTER_URL يتجاوز الافتراضي', centerProbeUrl({ DR_CENTER_URL: 'https://center.example.com/' }) === 'https://center.example.com');
  check('DR_CENTER_PROBE=off يوقف الرصد (null) بدل ادّعاء فحص', centerProbeUrl({ DR_CENTER_PROBE: 'off' }) === null);
  check('عنوان غير https يُرفض (لا فحص لغير المشفّر)', centerProbeUrl({ DR_CENTER_URL: 'http://center.example.com' }) === null);
  check('عنوان تالف يُرفض', centerProbeUrl({ DR_CENTER_URL: 'not a url' }) === null);
  check('الدورية لا تخالف قاعدة الحصص (≥15 دقيقة)', CENTER_PROBE_POLICY.intervalMs >= 15 * 60000, String(CENTER_PROBE_POLICY.intervalMs));
  check('الفحص الدوري مشروط بزوار حقيقيين (≤15 دقيقة خمول)', CENTER_PROBE_POLICY.selfWakeGuardMs <= 15 * 60000);

  group('2) حكم واحد لكل حالة — لا «سليم» بلا ok:true');
  const ok = judge(httpRes());
  check('مركز سليم ⇒ ok', ok.verdict === 'ok' && ok.action === 'none', ok.verdict);
  check('الخدمة تُعلن من الحمولة لا تُفترض', ok.service === 'gharabi-recovery-center' && ok.build === 'points-structure-2');
  check('حالة التفويض تُنقل كما هي', ok.driveAuthStatus === 'match' && ok.alertChannelConfigured === true);

  const down = judge(httpRes({ status: 0, ms: 30000, payload: undefined, error: 'timeout' }));
  check('لا رد ⇒ down', down.verdict === 'down', down.verdict);
  const five = judge(httpRes({ status: 502, payload: undefined }));
  check('502 ⇒ down', five.verdict === 'down', five.verdict);
  const wrong = judge(httpRes({ payload: { ok: true, service: 'another-service' } }));
  check('خدمة أخرى على العنوان ⇒ wrong_service', wrong.verdict === 'wrong_service', wrong.verdict);
  const notJson = judge(httpRes({ payload: undefined, text: '<html>proxy</html>' }));
  check('رد ليس JSON صحة ⇒ wrong_service (لا نجاح صامت)', notJson.verdict === 'wrong_service', notJson.verdict);
  const unhealthy = judge(httpRes({ payload: healthyPayload({ ok: false }) }));
  check('ok=false ⇒ unhealthy رغم HTTP 200', unhealthy.verdict === 'unhealthy', unhealthy.verdict);

  group('3) أسباب Drive والقناة: حكم لكل سبب وإجراء دقيق');
  const changed = judge(httpRes({ payload: healthyPayload({ drive: { configured: true, authStatus: 'client_changed' } }) }));
  check('عميل مختلف ⇒ drive_client_changed', changed.verdict === 'drive_client_changed', changed.verdict);
  check('إجراؤه توحيد العميل لا إعادة الربط الأعمى', /وحّد DRIVE_OAUTH_CLIENT_ID/.test(changed.action), changed.action);
  const noToken = judge(httpRes({ payload: healthyPayload({ drive: { configured: true, authStatus: 'no_token' } }) }));
  check('بلا رمز ⇒ drive_auth_missing', noToken.verdict === 'drive_auth_missing', noToken.verdict);
  const notConfigured = judge(httpRes({ payload: healthyPayload({ driveConfigured: false, drive: { configured: false } }) }));
  check('بلا اعتماد Drive ⇒ drive_not_configured', notConfigured.verdict === 'drive_not_configured', notConfigured.verdict);
  const noAlert = judge(httpRes({ payload: healthyPayload({ ownerAlert: { configured: false, channel: 'none' } }) }));
  check('بلا قناة تنبيه ⇒ alert_channel_missing', noAlert.verdict === 'alert_channel_missing', noAlert.verdict);
  const unverified = judge(httpRes({ payload: healthyPayload({ drive: { configured: true, authStatus: 'unverified', tokenBindingRecorded: false } }) }));
  check('تفويض غير مُثبت ⇒ unverified (لا ادّعاء صلاحية)', unverified.verdict === 'unverified', unverified.verdict);
  check('إجراء unverified: إعادة ربط واحدة لتُسجَّل البصمة', /أعد الربط/.test(unverified.action), unverified.action);

  group('4) Cloudflare: تحذير لا عطل مركز (لا إنذار كاذب)');
  const cf = judge(httpRes({ status: 429, payload: undefined, headers: { 'cf-ray': '8a1b2c3d4e5f', server: 'cloudflare' }, text: 'Too Many Requests' }));
  check('429 مع cf-ray ⇒ challenge_blocked', cf.verdict === 'challenge_blocked', cf.verdict);
  const cf403 = judge(httpRes({ status: 403, payload: undefined, headers: { server: 'cloudflare' }, text: 'Just a moment...' }));
  check('403 صفحة تحدٍّ ⇒ challenge_blocked', cf403.verdict === 'challenge_blocked', cf403.verdict);
  const plain429 = judge(httpRes({ status: 429, payload: undefined, headers: {} }));
  check('429 بلا أثر Cloudflare ⇒ down (عطل حقيقي)', plain429.verdict === 'down', plain429.verdict);
  // 2026-12-26: `cf-ray` يضعها Cloudflare على **كل** استجابة تمرّ بها — ومنها 503 من Render نفسه.
  // فنقرأ 503 من الأصل (رأس Render) عطلاً حقيقياً، ولا نُخفيه بوصفه «حجب Cloudflare».
  const origin503 = judge(httpRes({ status: 503, payload: undefined, headers: { 'cf-ray': '8a1b2c3d4e5f', server: 'cloudflare', 'x-render-origin-server': 'Render' }, text: '<html>Service Unavailable</html>' }));
  check('503 من Render (cf-ray بلا صفحة تحدٍّ) ⇒ down لا challenge_blocked', origin503.verdict === 'down', origin503.verdict);
  const mitigated = judge(httpRes({ status: 403, payload: undefined, headers: { 'cf-mitigated': 'challenge' }, text: '<html>blocked</html>' }));
  check('cf-mitigated: challenge ⇒ challenge_blocked', mitigated.verdict === 'challenge_blocked', mitigated.verdict);
  const limited = judge(httpRes({ status: 429, payload: undefined, headers: { 'cf-ray': '8a1b2c3d4e5f', 'retry-after': '120' }, text: 'error code: 1015' }));
  check('تحديد معدّل Cloudflare (1015) ⇒ challenge_blocked', limited.verdict === 'challenge_blocked', limited.verdict);
  check('retry-after يظهر في التفصيل (سبب قابل للتشخيص)', /retry-after=120/.test(limited.detail), limited.detail);

  group('3ب) قناة التنبيه: لا تُعلن فجوة إن كان التطبيق الرئيسي يُنبّه فعلاً');
  const noAlertWithApp = judgeCenterProbe({ url: URL_OK, http: httpRes({ payload: healthyPayload({ ownerAlert: { configured: false, channel: 'none' } }) }), nowMs: NOW, ownerChannelReachable: true });
  check('قناة المركز غير مضبوطة + التطبيق يُنبّه ⇒ ok', noAlertWithApp.verdict === 'ok', noAlertWithApp.verdict);
  check('لكن التفصيل يعلن غياب قناة المركز صراحةً', /قناة المركز المستقلة غير مضبوطة/.test(noAlertWithApp.detail), noAlertWithApp.detail);
  check('ولا تبقى حالة قناة غير مضبوطة عطلاً مفتوحاً', centerProbeFailureLine(noAlertWithApp) === null);
  const noAlertNoApp = judgeCenterProbe({ url: URL_OK, http: httpRes({ payload: healthyPayload({ ownerAlert: { configured: false, channel: 'none' } }) }), nowMs: NOW, ownerChannelReachable: false });
  check('لا قناة في المركز ولا في التطبيق ⇒ alert_channel_missing', noAlertNoApp.verdict === 'alert_channel_missing', noAlertNoApp.verdict);

  group('5) خطة العطل: من يصلحه وما مستواه');
  check('drive_client_changed: حرج وبيد المالك', (() => { const p = centerVerdictPlan('drive_client_changed'); return p.severity === 'critical' && p.owner === 'owner'; })());
  check('down: حرج وبيد المهندس (يعيد الفحص)', (() => { const p = centerVerdictPlan('down'); return p.severity === 'critical' && p.owner === 'engineer'; })());
  check('unverified: تحذير (لا إنذار حرج على حالة غير مثبتة)', centerVerdictPlan('unverified').severity === 'warning');
  check('challenge_blocked: تحذير', centerVerdictPlan('challenge_blocked').severity === 'warning');
  check('ok لا يُنتج سطر عطل', centerProbeFailureLine(ok) === null);
  const line = centerProbeFailureLine(changed) || '';
  check('سطر العطل مُهيكل وقابل للتصنيف', /^\[center-probe\] outcome=failed verdict=drive_client_changed host=gharabi-recovery-center\.onrender\.com detail="/.test(line), line);

  group('6) سجل الأعطال: العطل يصير حادثة بخطة تحقق لا إحالة صامتة');
  const cls = classifyFailure({ kind: 'log', text: line, method: null, path: null, status: null } as any);
  check('يُصنَّف عطلاً', cls !== null && cls !== undefined, JSON.stringify(cls));
  const c: any = cls;
  check('نوعه إعداد ومالكه المالك', c?.kind === 'config' && c?.owner === 'owner', `${c?.kind}/${c?.owner}`);
  check('مفتاحه يسمّي السبب', c?.rule === 'center:drive_client_changed' || c?.key === 'center:drive_client_changed', `${c?.rule}|${c?.key}`);
  check('علاجه يذكر المتغيّرين بلا قيمة سرّية', /DRIVE_OAUTH_CLIENT_ID/.test(String(c?.fix || '')) && !/GOCSPX-/.test(String(c?.fix || '')));
  const planOwner: any = repairPlanFor({ kind: c.kind, owner: c.owner, rule: c.rule || 'center:drive_client_changed', fix: c.fix, lastMethod: null, lastPath: null });
  check('خطة المالك: إجراء بيده لا محاولة عمياء', planOwner.action === 'owner', JSON.stringify(planOwner));
  const downCls: any = classifyFailure({ kind: 'log', text: centerProbeFailureLine(down) || '', method: null, path: null, status: null } as any);
  check('عطل الخدمة مالكه المهندس', downCls?.owner === 'engineer', String(downCls?.owner));
  const planEngineer: any = repairPlanFor({ kind: downCls.kind, owner: downCls.owner, rule: downCls.rule || 'center:down', fix: downCls.fix, lastMethod: null, lastPath: null });
  check('خطة المهندس: إعادة فحص المركز', planEngineer.action === 'verify_center' && planEngineer.target === 'down', JSON.stringify(planEngineer));
  check('نوع الإجراء آمن (verify) لا كتابة', actionForPlan({ action: 'verify_center', target: 'down' }).action === 'verify');

  group('7) فحص حقيقي على خادم محلي: نجاح، فشل، ومحاولة ثانية بعد نوم');
  let mode: 'ok' | 'fail-once' | 'always-fail' = 'ok';
  let hits = 0;
  const server = http.createServer((req, res) => {
    hits += 1;
    if (req.url !== '/api/health') { res.writeHead(404); res.end('nope'); return; }
    if (mode === 'always-fail' || (mode === 'fail-once' && hits === 1)) { res.writeHead(503, { 'content-type': 'text/plain' }); res.end('upstream error'); return; }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(healthyPayload({ drive: { configured: true, authStatus: 'client_changed' } })));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const port = (server.address() as any).port;
  const base = `http://127.0.0.1:${port}`;
  // الخادم المحلي http لا https: نختبر probeCenterHealth مباشرةً بالعنوان (التحقق من الصيغة في centerProbeUrl منفصل).
  const first = await probeCenterHealth({ url: base, retryDelayMs: 10 });
  check('حمولة حقيقية ⇒ الحكم من المحتوى لا من الحالة', first.verdict === 'drive_client_changed' && first.status === 200, first.verdict);
  check('البناء والحالة يُقرآن من الرد', first.build === 'points-structure-2' && first.driveAuthStatus === 'client_changed');
  mode = 'fail-once'; hits = 0;
  const retried = await probeCenterHealth({ url: base, retryDelayMs: 10 });
  check('503 مرة واحدة ⇒ محاولة ثانية ثم حكم', hits === 2 && retried.status === 200, `hits=${hits} verdict=${retried.verdict}`);
  mode = 'always-fail'; hits = 0;
  const dead = await probeCenterHealth({ url: base, retryDelayMs: 10 });
  check('فشل دائم ⇒ down بعد محاولتين', dead.verdict === 'down' && hits === 2, `hits=${hits} verdict=${dead.verdict}`);
  mode = 'ok'; hits = 0;
  const unreachable = await probeCenterHealth({ url: 'http://127.0.0.1:1', retryDelayMs: 10, timeoutMs: 2000 });
  check('عنوان مغلق ⇒ down بلا رمي', unreachable.verdict === 'down', unreachable.verdict);
  await new Promise<void>((r) => server.close(() => r()));

  group('7ب) النوم/الإقلاع البارد لا يُعلن انقطاعاً — والدليل من التطبيق الرئيسي يُثبت التفويض');
  const sleeping = judgeCenterProbe({ url: URL_OK, http: { status: 0, ms: 30000, error: 'timeout' }, nowMs: NOW, allTimedOut: true, attempts: 2 });
  check('كل المحاولات مهلة ⇒ sleeping لا down', sleeping.verdict === 'sleeping' && sleeping.state === 'sleeping', `${sleeping.verdict}/${sleeping.state}`);
  check('النوم لا يُنشئ سطر عطل (لا إنذار كاذب)', centerProbeFailureLine(sleeping) === null);
  check('خطة النوم تحذير بيد المهندس لا حرج', (() => { const p = centerVerdictPlan('sleeping'); return p.severity === 'warning' && p.owner === 'engineer'; })());
  const refused = judgeCenterProbe({ url: URL_OK, http: { status: 0, ms: 500, error: 'ECONNREFUSED' }, nowMs: NOW, allTimedOut: false, attempts: 2 });
  check('رفض اتصال (لا مهلة) ⇒ down', refused.verdict === 'down' && refused.state === 'unreachable', `${refused.verdict}/${refused.state}`);

  // حقيقي: خادم يتباطأ عن أول طلب (مهلة) ثم يستجيب ⇒ سليم/في إقلاع بارد، لا انقطاع.
  let slowHits = 0;
  const slow = http.createServer((req, res) => {
    slowHits += 1;
    if (slowHits === 1) { setTimeout(() => { try { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(healthyPayload())); } catch { /* */ } }, 1500); return; }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(healthyPayload()));
  });
  await new Promise<void>((r) => slow.listen(0, '127.0.0.1', () => r()));
  const slowBase = `http://127.0.0.1:${(slow.address() as any).port}`;
  const woke = await probeCenterHealth({ url: slowBase, timeoutMs: 300, retryDelayMs: 10 });
  check('إقلاع بارد: أول محاولة مهلة ثم نجاح ⇒ ok (لا down)', woke.verdict === 'ok' && woke.attempts === 2, `${woke.verdict}/${woke.attempts}`);
  check('حالة الإقلاع البارد waking لا healthy', woke.state === 'waking', woke.state);
  await new Promise<void>((r) => slow.close(() => r()));

  // حقيقي: خادم يتجاهل كل طلب ⇒ كل المحاولات مهلة ⇒ sleeping (لا down).
  const hang = http.createServer(() => { /* لا رد */ });
  await new Promise<void>((r) => hang.listen(0, '127.0.0.1', () => r()));
  const hangBase = `http://127.0.0.1:${(hang.address() as any).port}`;
  const slept = await probeCenterHealth({ url: hangBase, timeoutMs: 200, retryDelayMs: 10 });
  check('خادم لا يرد أبداً ⇒ sleeping لا down', slept.verdict === 'sleeping' && slept.attempts === 2, `${slept.verdict}/${slept.attempts}`);
  await new Promise<void>((r) => hang.close(() => r()));

  // الدليل من التطبيق الرئيسي: تفويض المركز غير مُبصم لكن نسخته متحققة حديثاً ⇒ ok (لا إعادة ربط بلا سبب).
  const proven = judgeCenterProbe({ url: URL_OK, http: httpRes({ payload: healthyPayload({ drive: { configured: true, authStatus: 'unverified', tokenBindingRecorded: false } }) }), nowMs: NOW, ownerDriveProven: true, ownerDriveProvenDetail: 'آخر نسخة متحققة قبل 2 ساعة' });
  check('unverified + نسخة رئيسية متحققة ⇒ ok (المفتاح مُثبت عملياً)', proven.verdict === 'ok' && proven.state === 'healthy', `${proven.verdict}/${proven.state}`);
  check('التفصيل يعلن أن البصمة غائبة لكن المفتاح سليم', /غير مُبصم/.test(proven.detail) && /نسخة Drive متحققة/.test(proven.detail), proven.detail);
  check('بلا دليل ⇒ يبقى unverified (لا ادّعاء)', judgeCenterProbe({ url: URL_OK, http: httpRes({ payload: healthyPayload({ drive: { configured: true, authStatus: 'unverified', tokenBindingRecorded: false } }) }), nowMs: NOW, ownerDriveProven: false }).verdict === 'unverified');
  const centerVerified = judge(httpRes({ payload: healthyPayload({ drive: { configured: true, authStatus: 'verified', tokenBindingRecorded: true } }) }));
  check('المركز يعلن verified (بصمة مطابقة) ⇒ ok', centerVerified.verdict === 'ok', centerVerified.verdict);

  group('8) التوصيل في الخادم: دورية + مشغّل + عرض للمالك (بلا تكرار وظائف)');
  const srv = fs.readFileSync(path.join(REPO_ROOT, 'server.ts'), 'utf8');
  check('دورية الفحص مربوطة بمؤقّت الحارس', /every\(\(\) => runCenterRound\(\), CENTER_PROBE_POLICY\.intervalMs\)/.test(srv));
  check('الفحص الأول بعد الإقلاع', /once\(\(\) => runCenterRound\(\)/.test(srv));
  check('«افحص الآن» يشمل المركز', /runCenterRound\(\{ manual: true \}\)/.test(srv));
  check('مشغّل التحقق verify_center موجود', /case "verify_center": return \{/.test(srv));
  check('غرفة الحارس تعرض حكم المركز', /center: centerLast \?/.test(srv) && /centerConfigured: centerProbeUrl/.test(srv));
  check('لا يوقظ المركز بلا زوار', /centerSkippedIdle \+= 1/.test(srv) && /CENTER_PROBE_POLICY\.selfWakeGuardMs/.test(srv));
  check('لا نداء شبكة خارج الإنتاج بلا DR_CENTER_URL صريح', /NODE_ENV !== "production"\) return centerLast/.test(srv));
  check('سطر العطل يُكتب في السجل ليقرأه سجل الأعطال', /centerProbeFailureLine\(effective\)/.test(srv) && /console\.warn\(line\)/.test(srv));
  check('الفحص يمرّر وجود قناة المالك (لا تجميد لعطل قناة كاذب)', /ownerChannelReachable/.test(srv) && /probeCenterHealth\(\{ url, ownerChannelReachable/.test(srv));
  check('الدليل من التطبيق الرئيسي موصول (لا إعادة ربط بلا سبب)', /ownerDriveProofNow/.test(srv) && /ownerDriveProven: driveProof\.proven/.test(srv));
  check('النوم لا يُنشئ عطلاً ويُصعَّد بعد تكراره', /centerSleepingRounds/.test(srv) && /escalateSleepingRounds/.test(srv));
  check('إغلاق أعطال المركز عند عودته بدليل حي (لا صمت)', /reconcileCenterDefects/.test(srv) && /recordRepair\(defectLedger/.test(srv));

  group('9) لا سرّ في أي حكم أو سطر');
  const all = JSON.stringify([ok, down, changed, noToken, notConfigured, noAlert, unverified, cf, dead]);
  check('لا رمز ولا معرّف عميل ولا سرّ', !/GOCSPX-|1\/\/[A-Za-z0-9_-]{10,}|AIzaSy|BEGIN PRIVATE/.test(all));
  check('لا رمز بوت في أي حكم', !/bot[0-9]{6,}:/.test(all));

  console.log(`\n${'='.repeat(60)}`);
  if (failures.length) {
    console.log(`FAILED: ${failures.length} — passed ${passed}`);
    for (const f of failures) console.log(`  ✗ ${f}`);
    process.exit(1);
  }
  console.log(`PASSED: ${passed} center probe checks`);
}

main().catch((e) => { console.error(e); process.exit(1); });
