/**
 * اختبار انحدار: **حكم التعافي والسبب الجذري لتوقف النسخ الاحتياطي**.
 *
 * العطل الإنتاجي (2026-12-26): النسخ متوقف 12 ساعة، والسبب المعلن `drive_reauth_required`
 * بينما `/healthz` يرد 200. المشكلة المزدوجة:
 *  1) `invalid_grant` كان يُقرأ دائماً «انتهى الرمز» بلا تمييز عن تلف الرمز أو تبدّل
 *     عميل OAuth — والحكم يجب أن يحمل درجة يقين ودليلاً، لا تخميناً.
 *  2) لا رسالة تعافٍ للمالك، ويمكن إغلاق حادثة النسخ بزوال ظهورها (نسخة «قيد التشغيل»
 *     تُخفي الحادثة) بلا نسخة جديدة متحققة.
 *
 * يثبت هذا الاختبار بلا شبكة وبلا ساعة حقيقية:
 *  1) invalid_grant وحده ⇒ «محتمل» (likely) مع فرضيتَي الإلغاء/تبدّل العميل، لا «مثبت».
 *  2) invalid_grant + بصمة عميل مختلفة ⇒ client_changed مثبت.
 *  3) رمز تالف الشكل ⇒ token_shape_suspicious (ليس إلغاء إذن).
 *  4) invalid_client/401 ⇒ credentials_rejected، و5xx ⇒ provider_unavailable بلا إجراء مالك.
 *  5) رمز لا يُفكّ ⇒ storage_unreadable.
 *  6) التعافي: لا نجاح بعد العطل ⇒ لا إغلاق ولا رسالة؛ نجاح غير متحقق ⇒ لا إغلاق؛
 *     نجاح متحقق بعد العطل ⇒ recovered + canClose + رسالة تحمل نقطة الاستعادة.
 *  7) نسخة «قيد التشغيل» لا تُغلق الحادثة ولا تُعلن تعافياً.
 *  8) بوابة closeRecovered تحمي المفتاح المحجوب، وتنبيه التعافي يصل طابور المالك
 *     بقناته (بريد/Telegram) بدل إسكات التنبيه فقط.
 */

import { assessBackupRecovery, backupIncidentClosable, explainDriveAuthRejection } from '../../dr/backupRecovery';
import { inspectRefreshTokenShape } from '../../../tools/dr/drive-auth.mjs';
import { closeRecovered, emptyEngineerState, trackIncidents } from '../../ops/siteEngineer';
import { enqueueOwnerAlert, defaultOwnerAlertState, buildOwnerAlertDigest } from '../../notifications/ownerAlerts';

let passed = 0;
const failures: string[] = [];
function check(name: string, condition: boolean, detail = ''): void {
  if (condition) passed += 1;
  else failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
}

const NOW = Date.parse('2026-12-26T06:00:00.000Z');
const H = 3_600_000;
const SUCCESS_BEFORE = '2026-12-25T17:40:29.906Z'; // نسخة نجحت قبل العطل (دليل الإنتاج)
const FAILURE_SINCE = '2026-12-25T23:40:00.000Z';

// ── 1) السبب الجذري: invalid_grant وحده ليس دليلاً ──────────────────────────
{
  const r = explainDriveAuthRejection({ providerCode: 'invalid_grant', httpStatus: 400, reason: 'invalid_grant', bindingStatus: 'unrecorded', tokenShape: 'ok' });
  check('invalid_grant بلا بصمة ⇒ likely لا proven', r.confidence === 'likely', r.confidence);
  check('invalid_grant بلا بصمة ⇒ revoked_or_expired', r.rootCause === 'revoked_or_expired', r.rootCause);
  check('الفرضيات مذكورة صراحةً (إلغاء/انتهاء + تبدّل عميل محتمل)', r.evidenceAr.some((e) => /الفرضيات/.test(e) && /عميل OAuth آخر/.test(e)), JSON.stringify(r.evidenceAr));
  check('الإجراء عند المالك (إعادة ربط)', r.ownerAction === true);
  check('لا كلمة «انتهى» كحقيقة في النص', !/مثبت|مؤكد/.test(r.actionAr), r.actionAr);
}

// ── 2) تبدّل العميل مثبت عند اختلاف البصمة ─────────────────────────────────
{
  const r = explainDriveAuthRejection({ providerCode: 'invalid_grant', httpStatus: 400, bindingStatus: 'client_changed', tokenShape: 'ok' });
  check('اختلاف بصمة العميل ⇒ client_changed', r.rootCause === 'client_changed', r.rootCause);
  check('اختلاف بصمة العميل ⇒ proven', r.confidence === 'proven', r.confidence);
  check('الإجراء يذكر العميل لا «انتهاء الرمز»', /العميل/.test(r.actionAr), r.actionAr);
}

// ── 2ب) نفي فرضية الانتهاء بدليل الاستخدام الأخير ─────────────────────────
{
  const recent = explainDriveAuthRejection({ providerCode: 'invalid_grant', httpStatus: 400, bindingStatus: 'unrecorded', tokenShape: 'ok', lastSuccessAt: SUCCESS_BEFORE, nowMs: NOW });
  check('الرمز كان يعمل قبل ساعات ⇒ فرضية 7 أيام مُسقَطة', recent.evidenceAr.some((e) => /ينقضها الدليل/.test(e)), JSON.stringify(recent.evidenceAr));
  check('لا ذِكر لانتهاء 7 أيام كتفسير عند نقضه', !recent.evidenceAr.join(' ').includes('تنتهي بعد 7 أيام') || !/الفرضيات[^/]*7 أيام\)/.test(recent.evidenceAr.join(' ')), JSON.stringify(recent.evidenceAr));
  check('يذكر ساعات الاستخدام الأخير بصدق', /الرمز كان يعمل قبل 12/.test(recent.actionAr), recent.actionAr);
  check('الحكم يبقى likely لا proven', recent.confidence === 'likely');
  const old = explainDriveAuthRejection({ providerCode: 'invalid_grant', httpStatus: 400, bindingStatus: 'unrecorded', tokenShape: 'ok', lastSuccessAt: '2026-12-01T00:00:00.000Z', nowMs: NOW });
  check('استخدام قديم > 7 أيام ⇒ تبقى فرضية الانتهاء', /7 أيام/.test(old.evidenceAr.join(' ')), JSON.stringify(old.evidenceAr));
}

// ── 3) رمز تالف الشكل: ليس إلغاء إذن ───────────────────────────────────────
{
  const r = explainDriveAuthRejection({ providerCode: 'invalid_grant', httpStatus: 400, bindingStatus: 'unrecorded', tokenShape: 'suspicious' });
  check('شكل مشبوه ⇒ token_shape_suspicious', r.rootCause === 'token_shape_suspicious', r.rootCause);
  check('شكل مشبوه لا يُنسب إلى الإلغاء', r.rootCause !== 'revoked_or_expired');
  check('الإجراء يذكر التحقق من مصدر الرمز/المفتاح', /نفس الصف|المفتاح/.test(r.actionAr), r.actionAr);
}

// ── 4) أخطاء اعتماد/مزوّد ─────────────────────────────────────────────────
{
  const bad = explainDriveAuthRejection({ providerCode: 'invalid_client', httpStatus: 401, reason: 'invalid_client' });
  check('invalid_client ⇒ credentials_rejected proven', bad.rootCause === 'credentials_rejected' && bad.confidence === 'proven', JSON.stringify(bad));
  const down = explainDriveAuthRejection({ providerCode: 'backend_error', httpStatus: 503, reason: 'backend_error' });
  check('5xx ⇒ provider_unavailable', down.rootCause === 'provider_unavailable', down.rootCause);
  check('5xx لا يطالب المالك بإعادة ربط', down.ownerAction === false);
  const timeout = explainDriveAuthRejection({ providerCode: 'ETIMEDOUT', httpStatus: null, reason: 'timeout' });
  check('مهلة شبكة ⇒ provider_unavailable', timeout.rootCause === 'provider_unavailable', timeout.rootCause);
  const undecrypt = explainDriveAuthRejection({ reason: 'refresh_token_undecryptable' });
  check('رمز لا يُفكّ ⇒ storage_unreadable proven', undecrypt.rootCause === 'storage_unreadable' && undecrypt.confidence === 'proven', JSON.stringify(undecrypt));
  const unknown = explainDriveAuthRejection({ reason: 'token_refresh_other_error' });
  check('سبب مجهول ⇒ unknown بلا إجراء مالك', unknown.rootCause === 'unknown' && unknown.ownerAction === false);
}

// ── 5) شكل الرمز (بلا كشف قيمة) ────────────────────────────────────────────
{
  check('شكل رمز Google المعتاد ⇒ ok', inspectRefreshTokenShape('1//0' + 'a'.repeat(60)).state === 'ok');
  check('رمز مقصوص/غريب ⇒ suspicious', inspectRefreshTokenShape('abc').state === 'suspicious');
  check('رمز فارغ ⇒ empty', inspectRefreshTokenShape('').state === 'empty' && inspectRefreshTokenShape(null).state === 'empty');
  check('الشكل لا يحمل الرمز نفسه', !JSON.stringify(inspectRefreshTokenShape('1//0' + 'a'.repeat(60))).includes('aaaa'));
}

// ── 6) حكم التعافي ────────────────────────────────────────────────────────
{
  const base = {
    nowMs: NOW,
    lastSuccessAt: SUCCESS_BEFORE,
    lastRecoveryPointId: 'rp-153',
    failureSince: FAILURE_SINCE,
    failureReason: 'drive_reauth_required',
    consecutiveFailures: 2,
    running: false,
    lastResultState: 'failed',
  };
  const awaiting = assessBackupRecovery(base);
  check('نجاح أقدم من العطل ⇒ owner_reauth_required', awaiting.verdict === 'owner_reauth_required', awaiting.verdict);
  check('لا إغلاق حادثة بلا نسخة جديدة', awaiting.canCloseIncident === false);
  check('لا رسالة تعافٍ كاذبة', awaiting.messageAr === null);

  const running = assessBackupRecovery({ ...base, running: true, lastResultState: 'publishing' });
  check('نسخة قيد التشغيل ⇒ running ولا إغلاق', running.verdict === 'running' && !running.canCloseIncident);

  const unverified = assessBackupRecovery({ ...base, lastSuccessAt: '2026-12-26T05:50:00.000Z', lastSuccessVerified: false, lastResultState: 'backed_up' });
  check('نجاح جديد غير متحقق ⇒ لا تعافٍ', unverified.verdict === 'awaiting_new_backup', unverified.verdict);

  const recovered = assessBackupRecovery({ ...base, lastSuccessAt: '2026-12-26T05:50:00.000Z', lastRecoveryPointId: 'rp-154', lastSuccessVerified: true, lastResultState: 'backed_up', consecutiveFailures: 0 });
  check('نجاح متحقق بعد العطل ⇒ recovered', recovered.verdict === 'recovered', recovered.verdict);
  check('التعافي يفتح الإغلاق', recovered.canCloseIncident === true);
  check('رسالة التعافي تحمل نقطة الاستعادة', /rp-154/.test(recovered.messageAr || ''), recovered.messageAr || '');

  const never = assessBackupRecovery({ nowMs: NOW, lastSuccessAt: null, running: false });
  check('لا نسخة قط ⇒ never_backed_up بلا إغلاق', never.verdict === 'never_backed_up' && !never.canCloseIncident);
}

// ── 7) بوابة إغلاق حادثة النسخ ────────────────────────────────────────────
{
  const incident = '2026-12-26T05:34:58.930Z';
  check('لا نجاح ⇒ لا إغلاق', backupIncidentClosable({ incidentFirstSeenAt: incident, lastSuccessAt: null }).canClose === false);
  check('نجاح قبل الحادثة ⇒ لا إغلاق', backupIncidentClosable({ incidentFirstSeenAt: incident, lastSuccessAt: SUCCESS_BEFORE, lastSuccessVerified: true }).canClose === false);
  check('نجاح بعد الحادثة وقيد التشغيل ⇒ لا إغلاق', backupIncidentClosable({ incidentFirstSeenAt: incident, lastSuccessAt: '2026-12-26T05:55:00.000Z', lastSuccessVerified: true, running: true }).canClose === false);
  check('نجاح بعد الحادثة غير متحقق ⇒ لا إغلاق', backupIncidentClosable({ incidentFirstSeenAt: incident, lastSuccessAt: '2026-12-26T05:55:00.000Z', lastSuccessVerified: false, lastResultState: 'failed' }).canClose === false);
  const ok = backupIncidentClosable({ incidentFirstSeenAt: incident, lastSuccessAt: '2026-12-26T05:55:00.000Z', lastSuccessVerified: true, lastResultState: 'backed_up', running: false });
  check('نجاح متحقق بعد الحادثة ⇒ إغلاق مسموح', ok.canClose === true, ok.whyAr);
}

// ── 8) closeRecovered يحترم الحجب ─────────────────────────────────────────
{
  const state = emptyEngineerState();
  const t0 = NOW - 2 * H;
  trackIncidents(state, [{ key: 'backup_stale', kind: 'backup_stale', module: 'backup', severity: 'critical', title: 'النسخة الاحتياطية متأخرة', evidence: [] } as any], t0);
  const blocked = closeRecovered(state, new Set<string>(), NOW, new Set(['backup_stale']));
  check('الحادثة المحجوبة لا تُغلق ولا تُحذف', blocked.length === 0 && Boolean(state.incidents['backup_stale']));
  const unblocked = closeRecovered(state, new Set<string>(), NOW + 20 * 60 * 1000);
  check('بعد زوال الحجب تُغلق بتقرير', unblocked.length === 1 && unblocked[0].key === 'backup_stale', JSON.stringify(unblocked));
}

// ── 9) تنبيه التعافي يصل طابور المالك برسالته ─────────────────────────────
{
  let st = defaultOwnerAlertState();
  st = enqueueOwnerAlert(st, { key: 'backup_recovered:rp-154', kind: 'backup_recovered', platform: null, title: 'عاد النسخ الاحتياطي للعمل', snippet: 'نقطة rp-154 تحققت سلامتها', at: '2026-12-26T06:00:00.000Z' });
  check('التعافي يدخل طابور قنوات المالك', st.pending.length === 1 && st.pending[0].kind === 'backup_recovered', JSON.stringify(st.pending));
  const again = enqueueOwnerAlert(st, { key: 'backup_recovered:rp-154', kind: 'backup_recovered', platform: null, title: 'عاد النسخ الاحتياطي للعمل', snippet: 'مكرر', at: '2026-12-26T06:05:00.000Z' });
  check('لا تكرار لتنبيه التعافي نفسه', again.pending.length === 1);
  const digest = buildOwnerAlertDigest(st, null);
  check('ملخّص المالك يعلن التعافي صراحةً', /عاد النسخ الاحتياطي/.test(digest.text), digest.text.slice(0, 200));
}

if (failures.length) {
  console.error(`\n❌ فشل ${failures.length} فحصاً من ${passed + failures.length}:`);
  for (const f of failures.slice(0, 20)) console.error(' - ' + f);
  process.exit(1);
}
console.log(`✅ backup recovery guard: ${passed} فحصاً ناجحاً`);

// trigger
