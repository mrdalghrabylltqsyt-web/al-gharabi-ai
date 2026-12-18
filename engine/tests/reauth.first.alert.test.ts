/**
 * PR-A2: التنبيه الأول لمنصة ما زالت منقطعة، ثم إيقاع تذكير بلا إغراق.
 *
 * الحالة الحقيقية (2026-12-18): يوتيوب `reauth_needed` منذ 49 يوماً، ومفتاح
 * `platform_reauth:youtube:reauth` موجود في `sentKeys` من تنبيه قديم، ولا توجد
 * حالة `reauthReminders` (أُضيفت بعد ذلك التنبيه). كانت الدورة تُنتج pending=0
 * فلا يصل للمالك أي تنبيه جديد رغم أن الانقطاع ما زال قائماً.
 */
import {
  defaultOwnerAlertState,
  markOwnerAlertSent,
  normalizeOwnerAlertState,
  ownerAlertKey,
  syncReauthAlerts,
  OWNER_ALERT_REAUTH_REMINDER_MAX,
  OWNER_ALERT_REAUTH_REMINDER_MS,
  OWNER_ALERT_REAUTH_WEEKLY_MS,
} from '../notifications/ownerAlerts';

const NOW = Date.parse('2026-12-18T23:00:00Z');
const DAY = 86400000;
const MIN = 60000;
const SINCE = new Date(NOW - 49 * DAY).toISOString();
const ISO = new Date(NOW).toISOString();
const baseKey = ownerAlertKey('platform_reauth', 'youtube', 'reauth');
const conn = {
  platform: 'youtube',
  status: 'reauth_needed',
  reason: 'فشل تجديد رمز Google أو أُبطل التفويض لدى المزود.',
  disconnectedSince: SINCE,
};

let passed = 0;
const failures: string[] = [];
const check = (name: string, ok: boolean, info = '') => {
  if (ok) passed++;
  else failures.push(name + (info ? ` — ${info}` : ''));
};

// 1) إعادة إنتاج الإنتاج: مفتاح قديم في sentKeys بلا reauthReminders.
{
  const legacy = { ...defaultOwnerAlertState(), sentKeys: [baseKey] };
  const out = syncReauthAlerts(legacy, [conn], ISO);
  check('★ حالة الإنتاج: مفتاح قديم في sentKeys بلا reauthReminders تُنشئ تنبيهاً أولاً', out.pending.length === 1, `pending=${out.pending.length}`);
  check('★ التنبيه الأول هو مفتاح المنصة نفسه ولا يتكرر', out.pending[0]?.key === baseKey && out.pending[0]?.platform === 'youtube', JSON.stringify(out.pending));
  check('★ النص يذكر مدة الانقطاع الحقيقية', /منقطعة منذ 49 يوماً/.test(out.pending[0]?.snippet || ''), out.pending[0]?.snippet);
  check('★ المفتاح القديم لا يمنع الإدراج ويُزال حتى الإرسال', !out.sentKeys.includes(baseKey) && Object.keys(out.reauthReminders).length === 0);

  let s = legacy;
  for (let i = 0; i < 100; i++) s = syncReauthAlerts(s, [conn], new Date(NOW + i * MIN).toISOString());
  check('★ 100 دورة قبل الإرسال = تنبيه واحد فقط', s.pending.length === 1, `pending=${s.pending.length}`);

  const sent = markOwnerAlertSent(s, NOW, 'sent');
  check('★ بعد الإرسال: لا معلّق ويُحفظ مفتاح الإرسال', sent.pending.length === 0 && sent.sentKeys.includes(baseKey));
  check('★ بدأ الإيقاع من وقت الإرسال', sent.reauthReminders.youtube?.remindersSent === 0 && sent.reauthReminders.youtube?.lastSentAt === ISO);

  const before3 = syncReauthAlerts(sent, [conn], new Date(NOW + OWNER_ALERT_REAUTH_REMINDER_MS - 1000).toISOString());
  check('★ قبل 3 أيام: لا تذكير', before3.pending.length === 0, JSON.stringify(before3.pending));
  const after3 = syncReauthAlerts(sent, [conn], new Date(NOW + OWNER_ALERT_REAUTH_REMINDER_MS + 1000).toISOString());
  check('★ بعد 3 أيام: تذكير واحد فقط', after3.pending.length === 1 && after3.pending[0]?.key.endsWith(':reminder:1'), JSON.stringify(after3.pending));

  let r = after3;
  for (let i = 0; i < 100; i++) r = syncReauthAlerts(r, [conn], new Date(NOW + OWNER_ALERT_REAUTH_REMINDER_MS + 2000 + i * MIN).toISOString());
  check('★ 100 دورة أثناء التذكير المعلّق = لا إغراق', r.pending.length === 1, `pending=${r.pending.length}`);
}

// 2) حالة نظيفة: أول تنبيه ثم الإيقاع نفسه.
{
  const clean = defaultOwnerAlertState();
  const first = syncReauthAlerts(clean, [conn], ISO);
  check('★ الحالة النظيفة: تنبيه أول واحد', first.pending.length === 1 && first.pending[0]?.key === baseKey);
  const sent = markOwnerAlertSent(first, NOW, 'sent');
  const after3 = syncReauthAlerts(sent, [conn], new Date(NOW + OWNER_ALERT_REAUTH_REMINDER_MS + 1000).toISOString());
  check('★ الحالة النظيفة: التذكير الأول بعد 3 أيام', after3.pending.length === 1 && after3.pending[0]?.key.endsWith(':reminder:1'));
  check('★ لا تذكير قبل 3 أيام', syncReauthAlerts(sent, [conn], new Date(NOW + OWNER_ALERT_REAUTH_REMINDER_MS - 1000).toISOString()).pending.length === 0);
}

// 3) إعادة الربط: تُغلق التنبيه والمفتاح والتذكير، ثم انقطاع جديد يُنبَّه أولاً.
{
  const first = syncReauthAlerts(defaultOwnerAlertState(), [conn], ISO);
  const sent = markOwnerAlertSent(first, NOW, 'sent');
  const recovered = syncReauthAlerts(sent, [{ platform: 'youtube', status: 'connected' }], new Date(NOW + DAY).toISOString());
  check('★ عودة الربط تُزيل التنبيه والمفتاح والتذكير', recovered.pending.length === 0 && !recovered.sentKeys.some((k) => k.startsWith('platform_reauth:youtube:')) && !recovered.reauthReminders.youtube);
  const again = syncReauthAlerts(recovered, [conn], new Date(NOW + DAY + MIN).toISOString());
  check('★ انقطاع جديد بعد العودة = تنبيه أول جديد', again.pending.length === 1 && again.pending[0]?.key === baseKey);
  const pendingRecovered = syncReauthAlerts(first, [{ platform: 'youtube', status: 'connected' }], new Date(NOW + MIN).toISOString());
  check('★ عودة الربط قبل الإرسال تُلغي التنبيه المعلّق', pendingRecovered.pending.length === 0 && !pendingRecovered.reauthReminders.youtube);
}

// 4) الحالة المحفوظة القديمة تُطبَّع، والحالة المعطّلة لا تُدرج.
{
  const legacyRaw = { enabled: true, pending: [], sentKeys: [baseKey], lastSentAt: null, lastResult: null, lastError: null, sentCount: 0, skippedNoProvider: 0 };
  const normalized = normalizeOwnerAlertState(legacyRaw);
  check('★ الحالة القديمة بلا reauthReminders تُطبَّع إلى {}', normalized.reauthReminders && Object.keys(normalized.reauthReminders).length === 0);
  const out = syncReauthAlerts(normalized, [conn], ISO);
  check('★ الحالة القديمة بعد التطبيع تُنبّه أولاً', out.pending.length === 1);
  const disabled = syncReauthAlerts({ ...defaultOwnerAlertState(), enabled: false, sentKeys: [baseKey] }, [conn], ISO);
  check('★ المعطّل لا يُدرج شيئاً', disabled.pending.length === 0);
}

// 5) حدود الإيقاع: 5 تذكيرات ثم أسبوعي، بلا تكرار.
{
  let s = markOwnerAlertSent(syncReauthAlerts(defaultOwnerAlertState(), [conn], ISO), NOW, 'sent');
  for (let n = 1; n <= OWNER_ALERT_REAUTH_REMINDER_MAX; n++) {
    const at = NOW + n * OWNER_ALERT_REAUTH_REMINDER_MS + 1000;
    s = syncReauthAlerts(s, [conn], new Date(at).toISOString());
    check(`★ تذكير ${n}/${OWNER_ALERT_REAUTH_REMINDER_MAX} واحد فقط`, s.pending.length === 1 && s.pending[0]?.key.endsWith(`:reminder:${n}`), JSON.stringify(s.pending));
    s = markOwnerAlertSent(s, at, 'sent');
  }
  const beforeWeek = syncReauthAlerts(s, [conn], new Date(NOW + 5 * OWNER_ALERT_REAUTH_REMINDER_MS + 6 * DAY).toISOString());
  check('★ بعد 5 تذكيرات: لا تذكير قبل أسبوع', beforeWeek.pending.length === 0);
  const weekly = syncReauthAlerts(s, [conn], new Date(NOW + 5 * OWNER_ALERT_REAUTH_REMINDER_MS + OWNER_ALERT_REAUTH_WEEKLY_MS + 1000).toISOString());
  check('★ بعد أسبوع: تذكير أسبوعي واحد', weekly.pending.length === 1 && /تذكير أسبوعي/.test(weekly.pending[0]?.title || ''));
}

// 6) إعادة التشغيل: الحالة المحفوظة بعد الإرسال لا تُكرر التنبيه ولا تُعيد المفتاح القديم.
{
  const legacyState = { ...defaultOwnerAlertState(), sentKeys: [baseKey] };
  const first = markOwnerAlertSent(syncReauthAlerts(legacyState, [conn], ISO), NOW, 'sent');
  const reloaded = normalizeOwnerAlertState(JSON.parse(JSON.stringify(first)));
  check('★ بعد إعادة التحميل: التنبيه الأول مُرسل والمفتاح محفوظ', reloaded.pending.length === 0 && reloaded.sentKeys.includes(baseKey) && reloaded.reauthReminders.youtube?.lastSentAt === ISO);
  let r = reloaded;
  for (let i = 1; i <= 10; i++) r = syncReauthAlerts(r, [conn], new Date(NOW + i * MIN).toISOString());
  check('★ 10 دورات بعد إعادة التشغيل: لا إرسال مكرر ولا مفتاح قديم يعود', r.pending.length === 0 && r.sentKeys.includes(baseKey) && r.reauthReminders.youtube?.lastSentAt === ISO);
  const dueIso = new Date(NOW + OWNER_ALERT_REAUTH_REMINDER_MS + 1000).toISOString();
  const due = syncReauthAlerts(r, [conn], dueIso);
  check('★ الإيقاع يعتمد على lastSentAt: تذكير 1 بعد 3 أيام من الإرسال', due.pending.length === 1 && due.pending[0]?.key.endsWith(':reminder:1'));
  const afterReload = normalizeOwnerAlertState(JSON.parse(JSON.stringify(markOwnerAlertSent(due, Date.parse(dueIso), 'sent'))));
  let r2 = afterReload;
  for (let i = 1; i <= 10; i++) r2 = syncReauthAlerts(r2, [conn], new Date(Date.parse(dueIso) + i * MIN).toISOString());
  check('★ بعد تذكير مُرسل وإعادة تحميل: لا تكرار', r2.pending.length === 0 && r2.reauthReminders.youtube?.remindersSent === 1 && r2.reauthReminders.youtube?.lastSentAt === dueIso);
}

// 7) فشل قناة الإرسال: التنبيه لا يُفقد ولا يُكرر بلا حد.
{
  const first = syncReauthAlerts(defaultOwnerAlertState(), [conn], ISO);
  const failed = markOwnerAlertSent(first, NOW, 'failed', 'send_failed');
  check('★ فشل الإرسال يُبقي التنبيه معلّقاً', failed.pending.length === 1 && failed.sentKeys.length === 0 && failed.lastResult === 'failed');
  let r = failed;
  for (let i = 0; i < 100; i++) r = syncReauthAlerts(r, [conn], new Date(NOW + i * MIN).toISOString());
  check('★ 100 دورة بعد فشل القناة = تنبيه واحد فقط', r.pending.length === 1 && r.sentKeys.length === 0);
  const noProvider = markOwnerAlertSent(r, NOW, 'no_provider');
  check('★ غياب المزوّد لا يفقد التنبيه ويُعلن السبب', noProvider.pending.length === 1 && noProvider.skippedNoProvider === 1 && noProvider.lastResult === 'no_provider');
  let r2 = noProvider;
  for (let i = 0; i < 100; i++) r2 = syncReauthAlerts(r2, [conn], new Date(NOW + i * MIN).toISOString());
  check('★ 100 دورة بلا مزوّد = تنبيه واحد فقط', r2.pending.length === 1);
  const recovered = markOwnerAlertSent(r2, NOW + MIN, 'sent');
  check('★ نجاح القناة لاحقاً يُرسل مرة واحدة ويبدأ الإيقاع', recovered.pending.length === 0 && recovered.sentKeys.includes(baseKey) && recovered.reauthReminders.youtube?.lastSentAt === new Date(NOW + MIN).toISOString());
}

console.log('\n' + '='.repeat(60));
if (failures.length) {
  console.error(`FAILED: ${failures.length} — passed ${passed}`);
  for (const f of failures) console.error('  ✗ ' + f);
  process.exit(1);
}
console.log(`PASSED: ${passed} reauth-first-alert checks`);
