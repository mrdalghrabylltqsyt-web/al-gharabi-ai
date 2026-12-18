/**
 * PR-A (A1): المنصة المنقطعة لا تختفي بصمت.
 *
 * يثبت:
 *   1) reauth_needed أو connected=false بلا تجديد آلي = عطل حرج واحد بيد المالك (حتى 49 يوماً).
 *   2) لا إغراق: 100 دورة = تنبيه واحد معلّق، ثم تذكير كل 3 أيام (5 مرات) ثم أسبوعياً.
 *   3) استعادة الاتصال تُغلق العطل وتُزيل مفتاح التنبيه؛ الانقطاع الجديد يُنبَّه من جديد.
 *   4) الإغلاق بتقرير ✅ بعد تحقق حي (لا اختفاء صامت).
 */
import {
  detectIncidents, decideNext, trackIncidents, closeRecovered, emptyEngineerState,
  type EngineerSnapshot,
} from '../ops/siteEngineer';
import { buildForecasts } from '../ops/engineerProactive';
import { ownerNeedFor } from '../ops/repairCycle';
import {
  defaultOwnerAlertState, syncReauthAlerts, markOwnerAlertSent, enqueueOwnerAlert,
  ownerAlertKey, OWNER_ALERT_REAUTH_REMINDER_MAX,
} from '../notifications/ownerAlerts';

let passed = 0; const failures: string[] = [];
const check = (name: string, ok: boolean, info = '') => { if (ok) passed++; else failures.push(name + (info ? ` — ${info}` : '')); };
const NOW = Date.parse('2026-12-18T12:00:00Z');
const DAY = 86400000;
const iso = (ms: number) => new Date(ms).toISOString();
const SINCE = iso(NOW - 49 * DAY);

const snapshot = (over: Partial<EngineerSnapshot> = {}): EngineerSnapshot => ({
  nowMs: NOW, storageReady: true, persistFailStreak: 0, persistFailingSince: null,
  cycles: [{ key: 'youtube', label: 'مراقب يوتيوب', cadenceMs: 300000, lastRunAt: iso(NOW - 2 * 60000), active: false, deferred: false }],
  backup: { configured: true, level: 'ok', running: false, lastSuccessAt: iso(NOW - 3600000), consecutiveFailures: 0 },
  metaFailing: [],
  youtube: { connected: false, consecutiveErrors: 10021, lastError: 'NOT_CONNECTED', status: 'reauth_needed', providerVerified: false, tokenRefreshable: true, disconnectedSince: SINCE },
  platforms: [{ id: 'youtube', label: 'يوتيوب', status: 'reauth_needed', connected: false, providerVerified: false, tokenRefreshable: true, disconnectedSince: SINCE, wasLinked: true }],
  memoryMb: 200, limitMb: 512, loopLagMs: 3, ...over,
});

// 1) الرصد: عطل واحد حرج بيد المالك، وليس صمتاً
{
  const inc = detectIncidents(snapshot(), {});
  const yt = inc.filter((i) => i.key === 'platform_reauth:youtube');
  check('★ انقطاع YouTube = عطل واحد (لا تكرار)', yt.length === 1, JSON.stringify(inc.map((i) => i.key)));
  check('★ العطل حرج وبيد المالك', yt[0]?.severity === 'critical' && Boolean(yt[0]?.needsOwner), JSON.stringify(yt[0]));
  check('★ العنوان يقول «منقطعة منذ 49 يوماً»', /يوتيوب منقطعة منذ 49 يوماً/.test(yt[0]?.title || ''), yt[0]?.title);
  check('★ الدليل يحمل الحالة وبداية الانقطاع', (yt[0]?.evidence || []).some((e) => /reauth_needed/.test(e)) && (yt[0]?.evidence || []).some((e) => e.includes(SINCE)));
  const d = decideNext(emptyEngineerState(), inc, NOW, { pressureCritical: false });
  check('★ يُصعَّد فوراً (لا محاولة تجديد لا تملك التفويض)', d.kind === 'escalate' && /أعد ربط يوتيوب/.test(d.kind === 'escalate' ? d.reason : ''), JSON.stringify(d));
  const st = emptyEngineerState();
  trackIncidents(st, inc, NOW);
  st.incidents[yt[0].key].escalatedAt = NOW;
  check('★ بعد التصعيد تهدئة 72 ساعة (لا تقرير كل 6 ساعات)', decideNext(st, inc, NOW + 3600000, { pressureCritical: false }).kind === 'wait');
  check('★ بعد 72 ساعة يُعاد النظر بلا إغراق تنبيه', decideNext(st, inc, NOW + 72 * 3600000 + 1000, { pressureCritical: false }).kind === 'escalate');
  const need = ownerNeedFor({ rule: 'platform_reauth', title: yt[0].title, diagnosis: '', evidence: yt[0].evidence, plan: { action: 'owner', instructions: yt[0].needsOwner } });
  check('★ التصعيد يحمل رابطاً جاهزاً لمركز ربط المنصات', need?.code === 'platform_token_expired' && need?.link === 'platform_connections' && /أعد الربط|مركز ربط المنصات/.test(need?.linkLabel || ''), JSON.stringify(need));
  check('★ سبب التصعيد يذكر مدة الانقطاع (لا «قرار بيد المالك»)', /منذ 49 يوماً/.test(need?.reason || ''), need?.reason);
}

// 2) التوقع الاستباقي لا يتخطى المنصة المنقطعة
{
  const f = buildForecasts({
    nowMs: NOW, platforms: [{ id: 'youtube', label: 'يوتيوب', connected: false, expiresAt: null, refreshable: true, reauthNeeded: true, disconnectedSince: SINCE }],
    collections: [], memory: { mb: 200, limitMb: 512, slopeMbPerHour: 0 }, youtubeQuota: null, gemini: null, slow: [], spiking: [], backup: null,
  });
  check('★ التوقع يعلن الانقطاع منذ 49 يوماً ويطلب إعادة الربط', f.length === 1 && /منذ 49 يوماً/.test(f[0].title) && f[0].owner === 'owner' && /أعد ربط يوتيوب/.test(f[0].action), JSON.stringify(f[0]));
  const neverLinked = buildForecasts({
    nowMs: NOW, platforms: [{ id: 'x', label: 'X', connected: false, expiresAt: null, refreshable: false, wasLinked: false }],
    collections: [], memory: { mb: 200, limitMb: 512, slopeMbPerHour: 0 }, youtubeQuota: null, gemini: null, slow: [], spiking: [], backup: null,
  });
  check('★ منصة لم تُربط يوماً ليست عطلاً (لا إنذار كاذب)', neverLinked.length === 0, JSON.stringify(neverLinked));
}

// 2ب) فترة سماح 30 دقيقة: ربط جديد بلا providerVerified لا يُنذر فوراً
{
  const fresh = snapshot({ platforms: [{ id: 'facebook', label: 'فيسبوك', status: 'connected', connected: false, providerVerified: false, tokenRefreshable: true, wasLinked: true, connectedAt: iso(NOW - 5 * 60000) }] });
  const freshInc = detectIncidents(fresh, {});
  check('★ ربط جديد (5 د) بلا إثبات = لا عطل بعد', freshInc.filter((i) => i.key === 'platform_reauth:facebook').length === 0, JSON.stringify(freshInc.map((i) => i.key)));
  const old = snapshot({ platforms: [{ id: 'facebook', label: 'فيسبوك', status: 'connected', connected: false, providerVerified: false, tokenRefreshable: true, wasLinked: true, connectedAt: iso(NOW - 31 * 60000) }] });
  const oldInc = detectIncidents(old, {});
  check('★ بعد 31 دقيقة بلا إثبات = عطل حرج', oldInc.filter((i) => i.key === 'platform_reauth:facebook').length === 1, JSON.stringify(oldInc.map((i) => i.key)));
  const fFresh = buildForecasts({
    nowMs: NOW, platforms: [{ id: 'facebook', label: 'فيسبوك', connected: false, expiresAt: null, refreshable: true, reauthNeeded: true, unverifiedConnected: true, wasLinked: true, connectedAt: iso(NOW - 5 * 60000) }],
    collections: [], memory: { mb: 200, limitMb: 512, slopeMbPerHour: 0 }, youtubeQuota: null, gemini: null, slow: [], spiking: [], backup: null,
  });
  const fOld = buildForecasts({
    nowMs: NOW, platforms: [{ id: 'facebook', label: 'فيسبوك', connected: false, expiresAt: null, refreshable: true, reauthNeeded: true, unverifiedConnected: true, wasLinked: true, connectedAt: iso(NOW - 31 * 60000) }],
    collections: [], memory: { mb: 200, limitMb: 512, slopeMbPerHour: 0 }, youtubeQuota: null, gemini: null, slow: [], spiking: [], backup: null,
  });
  check('★ التوقع يحترم فترة السماح ثم يعلنها بعدها', fFresh.length === 0 && fOld.length === 1, JSON.stringify({ fFresh, fOld }));
  const alertFresh = syncReauthAlerts(defaultOwnerAlertState(), [{ platform: 'facebook', status: 'connected', providerVerified: false, connectedAt: iso(NOW - 5 * 60000) }], iso(NOW));
  const alertOld = syncReauthAlerts(defaultOwnerAlertState(), [{ platform: 'facebook', status: 'connected', providerVerified: false, connectedAt: iso(NOW - 31 * 60000) }], iso(NOW));
  check('★ تنبيه المالك يحترم فترة السماح ثم ينبّه بعدها', alertFresh.pending.length === 0 && alertOld.pending.length === 1, JSON.stringify({ fresh: alertFresh.pending, old: alertOld.pending }));
  const alerted = syncReauthAlerts(defaultOwnerAlertState(), [{ platform: 'facebook', status: 'reauth_needed' }], iso(NOW));
  const reconnected = syncReauthAlerts(alerted, [{ platform: 'facebook', status: 'connected', providerVerified: false, connectedAt: iso(NOW + 5 * 60000) }], iso(NOW + 5 * 60000));
  const afterGrace = syncReauthAlerts(reconnected, [{ platform: 'facebook', status: 'connected', providerVerified: false, connectedAt: iso(NOW + 5 * 60000) }], iso(NOW + 36 * 60000));
  check('★ إعادة الربط الحديثة تُغلق التنبيه القديم، ثم يعود بعد 30 دقيقة بلا إثبات', reconnected.pending.length === 0 && afterGrace.pending.length === 1, JSON.stringify({ reconnected: reconnected.pending, afterGrace: afterGrace.pending }));
}

// 3) تنبيه المالك: واحد الآن، ثم تذكير 3 أيام ×5، ثم أسبوعي — لا إغراق
{
  const conn = { platform: 'youtube', status: 'reauth_needed', reason: 'رفضت Google تجديد الرمز (invalid_grant).', disconnectedSince: SINCE };
  let st = defaultOwnerAlertState();
  for (let i = 0; i < 100; i++) st = syncReauthAlerts(st, [conn], iso(NOW + i * 60000));
  check('★ 100 دورة = تنبيه واحد معلّق فقط', st.pending.length === 1 && st.pending[0].key === ownerAlertKey('platform_reauth', 'youtube', 'reauth'), JSON.stringify(st.pending));
  check('★ التنبيه الأول يحمل السبب الحقيقي والمنصة', /invalid_grant/.test(st.pending[0].snippet) && st.pending[0].platform === 'youtube');
  const disconnectedNoRefresh = syncReauthAlerts(defaultOwnerAlertState(), [{ platform: 'facebook', status: 'disconnected', reauthRequired: true, reason: 'انقطاع بلا تجديد آلي.' }], iso(NOW));
  check('★ connected=false بلا تجديد آلي = تنبيه أيضاً', disconnectedNoRefresh.pending.length === 1 && disconnectedNoRefresh.pending[0].platform === 'facebook');
  st = markOwnerAlertSent(st, NOW, 'sent');
  check('★ بعد الإرسال: لا معلّق، ومفتاح الإرسال محفوظ', st.pending.length === 0 && st.sentKeys.includes(ownerAlertKey('platform_reauth', 'youtube', 'reauth')));
  check('★ بدأ عدّ التذكير من وقت الإرسال', st.reauthReminders.youtube?.remindersSent === 0 && st.reauthReminders.youtube?.lastSentAt === iso(NOW));

  for (let i = 0; i < 50; i++) st = syncReauthAlerts(st, [conn], iso(NOW + 2 * DAY + i * 60000));
  check('★ قبل 3 أيام: لا تذكير ولا تكرار', st.pending.length === 0, JSON.stringify(st.pending));

  let t = NOW;
  for (let n = 1; n <= OWNER_ALERT_REAUTH_REMINDER_MAX; n++) {
    t += 3 * DAY + 1000;
    for (let i = 0; i < 10; i++) st = syncReauthAlerts(st, [conn], iso(t + i * 60000));
    check(`★ تذكير ${n}/${OWNER_ALERT_REAUTH_REMINDER_MAX}: واحد فقط`, st.pending.length === 1 && st.pending[0].key.endsWith(`:reminder:${n}`), JSON.stringify(st.pending));
    st = markOwnerAlertSent(st, t, 'sent');
    check(`عدّاد التذكير بعد ${n}`, st.reauthReminders.youtube?.remindersSent === n);
  }
  const afterFive = t;
  for (let i = 0; i < 50; i++) st = syncReauthAlerts(st, [conn], iso(afterFive + 6 * DAY + i * 60000));
  check('★ بعد 5 تذكيرات: الفاصل صار أسبوعاً (لا تذكير في اليوم السادس)', st.pending.length === 0, JSON.stringify(st.pending));
  st = syncReauthAlerts(st, [conn], iso(afterFive + 7 * DAY + 1000));
  check('★ بعد أسبوع: تذكير أسبوعي واحد', st.pending.length === 1 && /تذكير أسبوعي/.test(st.pending[0].title), JSON.stringify(st.pending));
  st = markOwnerAlertSent(st, afterFive + 7 * DAY + 1000, 'sent');

  // 4) استعادة الاتصال: تُغلق السبب وتُزيل مفتاح التنبيه، ثم انقطاع جديد يُنبَّه
  const connected = syncReauthAlerts(st, [{ platform: 'youtube', status: 'connected' }], iso(afterFive + 8 * DAY));
  check('★ استعادة الاتصال تُزيل التنبيه المعلّق ومفتاحه وحالة تذكيره', connected.pending.length === 0 && !connected.sentKeys.some((k) => k.startsWith('platform_reauth:youtube:')) && !connected.reauthReminders.youtube);
  const reDisconnected = syncReauthAlerts(connected, [conn], iso(afterFive + 8 * DAY + 60000));
  check('★ انقطاع جديد بعد استعادة = تنبيه أول جديد (لا صمت أبدي)', reDisconnected.pending.length === 1 && reDisconnected.pending[0].key === ownerAlertKey('platform_reauth', 'youtube', 'reauth'));

  // 5) الإغلاق بتقرير ✅ بعد تحقق حي
  const inc = detectIncidents(snapshot(), {});
  const est = emptyEngineerState();
  trackIncidents(est, inc, NOW);
  est.incidents[inc[0].key].escalatedAt = NOW;
  const closures = closeRecovered(est, new Set(), NOW + 2 * 3600000);
  check('★ عطل انقطاع صُعِّد ثم زال = إغلاق «بعد إجراء المالك» بتقرير', closures.some((c) => c.key === 'platform_reauth:youtube' && c.how === 'after_owner'));
  check('★ الفحص بعد استعادة الاتصال لا يعيد العطل', !detectIncidents(snapshot({ platforms: [{ id: 'youtube', label: 'يوتيوب', status: 'connected', connected: true, providerVerified: true, tokenRefreshable: true, wasLinked: true }], youtube: { connected: true, consecutiveErrors: 0, lastError: null, status: 'connected', providerVerified: true, tokenRefreshable: true } }), {}).some((i) => i.key === 'platform_reauth:youtube'));
}

// 6) أنواع التنبيه الأخرى لا تتكرر (الضجيج لا يُصلَح بإغراق)
{
  let st = defaultOwnerAlertState();
  for (let i = 0; i < 20; i++) st = enqueueOwnerAlert(st, { key: 'backup:same', kind: 'backup_stale', platform: null, title: 'نسخة متأخرة', snippet: 's', at: iso(NOW + i * 1000) });
  check('★ نفس مفتاح التنبيه = حدث واحد', st.pending.length === 1, JSON.stringify(st.pending));
}

console.log('\n' + '='.repeat(60));
if (failures.length) { console.error(`FAILED: ${failures.length} — passed ${passed}`); for (const f of failures) console.error('  ✗ ' + f); process.exit(1); }
console.log(`PASSED: ${passed} reauth-critical-alert checks`);
