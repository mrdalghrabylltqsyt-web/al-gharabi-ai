/**
 * المهندس — الطبقة الاستباقية: كشف العطل قبل أن يراه المالك (2026-10-28).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { classifyFailure } from '../ops/defectLedger';
import { PROBE_ROUTES, PROACTIVE_POLICY, evaluateProbe, summarizeRound, deployVerdict, RouteLatency, slowRoutes, isSpiking, buildForecasts, notificationHygiene, reauthPlatformOf, notificationFamilyKey, type ForecastInput } from '../ops/engineerProactive';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');
let passed = 0; const failures: string[] = [];
const check = (n: string, ok: boolean, info = '') => { if (ok) passed++; else failures.push(n + (info ? ` — ${info}` : '')); };
const NOW = Date.parse('2026-10-28T12:00:00Z');
const H = 3600000;

// 1) مسارات الفحص: موجودة فعلاً، قراءة داخلية فقط
const server = read('server.ts'); const routes = read('engine/social/routes.ts');
for (const r of PROBE_ROUTES) {
  const base = r.path.split('?')[0];
  const exists = server.includes(`app.get("${base}"`) || routes.includes(`app.get('${base}'`);
  check(`مسار الفحص موجود: ${base}`, exists);
  check(`مسار الفحص لا يكتب ولا يتصل بمزوّد: ${base}`, !/oauth|webhook-info|sync|run|poll|publish|send|refresh|verify|backup/i.test(base));
}
check('★ 15+ شاشة تُفحص', PROBE_ROUTES.length >= 15);

// 2) الحكم على الفحص
const ok = evaluateProbe(PROBE_ROUTES[0], { status: 200, ms: 120 }, NOW);
const bad = evaluateProbe(PROBE_ROUTES[3], { status: 500, ms: 300, detail: '/api/live/room أجاب 500 — x' }, NOW);
const slow = evaluateProbe(PROBE_ROUTES[4], { status: 200, ms: 9000 }, NOW);
check('سليم/فاشل/بطيء', ok.ok && !ok.slow && !bad.ok && slow.ok && slow.slow);
check('لا جواب (0) = فشل', !evaluateProbe(PROBE_ROUTES[0], { status: 0, ms: 45000 }, NOW).ok);
const prev = summarizeRound([ok, evaluateProbe(PROBE_ROUTES[3], { status: 200, ms: 100 }, NOW)], 'schedule', 'aaa', NOW - H);
const round = summarizeRound([ok, bad], 'deploy', 'bbb', NOW);
const v = deployVerdict(round, prev);
check('★ فحص ما بعد النشر يكشف شاشة كانت تعمل وتعطّلت بالنسخة الجديدة', !v.ok && v.regressions.length === 1 && /كانت تعمل قبل النشر/.test(v.summary), v.summary);
check('النسخة السليمة تُعلن سليمة', deployVerdict(summarizeRound([ok], 'deploy', 'ccc', NOW), null).ok);

// 3) زمن المسارات
const L = new RouteLatency();
for (let i = 0; i < 20; i++) L.record('/api/slow', i < 18 ? 6000 : 300, 200, NOW);
for (let i = 0; i < 20; i++) L.record('/api/fast', 50, 200, NOW);
const sum = L.summary();
check('★ p95 لكل مسار والأبطأ أولاً', sum[0].route === '/api/slow' && sum[0].p95 >= 6000 && sum[1].p95 <= 60);
check('★ المسار المتباطئ يُنذر به', slowRoutes(sum).some((x) => x.route === '/api/slow') && !slowRoutes(sum).some((x) => x.route === '/api/fast'));
check('الانتظار الطويل المقصود لا يُعدّ بطئاً', slowRoutes([{ route: '/api/live/room?wait=1', n: 9, p50: 20000, p95: 20000, errors: 0 }]).length === 0);

// 4) التصاعد
check('★ 5 مرات في 10 دقائق = يتصاعد', isSpiking([NOW - 60000, NOW - 50000, NOW - 40000, NOW - 30000, NOW], NOW));
check('متفرقة ≠ تصاعد', !isSpiking([NOW - 5 * H, NOW - 3 * H, NOW - H, NOW - 30 * 60000, NOW], NOW));

// 5) التوقعات
const base: ForecastInput = {
  nowMs: NOW, platforms: [], collections: [], memory: { mb: 200, limitMb: 512, slopeMbPerHour: 0 }, youtubeQuota: null, gemini: null, slow: [], spiking: [], backup: null,
};
check('لا شيء متوقع في حالة سليمة', buildForecasts(base).length === 0);
const fb = buildForecasts({ ...base, platforms: [{ id: 'facebook', label: 'فيسبوك', connected: true, expiresAt: new Date(NOW + 30 * H).toISOString(), refreshable: false }] });
check('★ رمز فيسبوك ينتهي بعد 30 ساعة ⇒ حرج بيد المالك قبل الوقوع', fb[0]?.severity === 'critical' && fb[0].owner === 'owner' && /أعد ربط فيسبوك/.test(fb[0].action), JSON.stringify(fb[0]));
check('رمز يُجدَّد تلقائياً (يوتيوب) لا يُنذر', buildForecasts({ ...base, platforms: [{ id: 'youtube', label: 'يوتيوب', connected: true, expiresAt: new Date(NOW + H).toISOString(), refreshable: true }] }).length === 0);
const cap = buildForecasts({ ...base, collections: [{ key: 'socialComments', label: 'التعليقات', size: 9500, cap: 10000, growthPerDay: 100 }] });
check('★ مجموعة تمتلئ بعد 5 أيام ⇒ حرج قبل القصّ الصامت', cap[0]?.severity === 'critical' && /5 يوم|120 ساعة/.test(cap[0].title), cap[0]?.title);
const mem = buildForecasts({ ...base, memory: { mb: 450, limitMb: 512, slopeMbPerHour: 20 } });
check('★ الذاكرة تبلغ الحد بعد ~3 ساعات ⇒ حرج', mem[0]?.id === 'memory' && mem[0].severity === 'critical');
const gem = buildForecasts({ ...base, gemini: { used: 80, limit: 100, hoursElapsed: 4, hoursLeftInDay: 20 } });
check('حصة Gemini بهذا المعدل تنفد قبل نهاية اليوم ⇒ إنذار', gem.some((x) => x.id === 'gemini-quota'));
check('العطل المتصاعد يظهر في التوقعات', buildForecasts({ ...base, spiking: [{ title: 'x', count10m: 7 }] })[0]?.id === 'spike:x');
check('الحرج قبل التحذير', buildForecasts({ ...base, slow: [{ route: '/a', p95: 6000 }], spiking: [{ title: 'y', count10m: 6 }] })[0].severity === 'critical');

// 6) نظافة الإشعارات
const day = 86400000;
const rows = [
  { id: 'c1', severity: 'critical', createdAt: new Date(NOW - 60 * day).toISOString(), title: 'ربط' },
  { id: 'i1', severity: 'info', createdAt: new Date(NOW - 10 * day).toISOString(), title: 'a', type: 't' },
  { id: 'i2', severity: 'info', createdAt: new Date(NOW - day).toISOString(), title: 'dup', type: 'd' },
  { id: 'i3', severity: 'info', createdAt: new Date(NOW - 2 * day).toISOString(), title: 'dup', type: 'd' },
  { id: 'w1', severity: 'warning', createdAt: new Date(NOW - 10 * day).toISOString(), title: 'w' },
  { id: 'r1', severity: 'info', createdAt: new Date(NOW - 30 * day).toISOString(), title: 'old read', read: true },
];
const h = notificationHygiene(rows, NOW);
check('★ الحرج لا يُلمس أبداً', !h.ids.includes('c1'));
check('★ القديم المعلوماتي والمكرر يُعلَّمان مقروءين', h.ids.includes('i1') && h.ids.includes('i3') && !h.ids.includes('i2'));
check('التحذير الحديث نسبياً يبقى', !h.ids.includes('w1'));
check('المقروء لا يُعاد', !h.ids.includes('r1'));
// الحرج الذي زال سببه (تحقق حي من الخادم) يُغلق؛ الباقي سببه يبقى؛ ومن الحرج المكرر يبقى أحدثه.
const crit = [
  { id: 'k1', severity: 'critical', type: 'youtube_reauth_needed', title: 'أعد ربط يوتيوب', createdAt: new Date(NOW - 3 * day).toISOString() },
  { id: 'k2', severity: 'critical', type: 'engineer_forecast', title: 'قبل أن يقع: x', createdAt: new Date(NOW - day).toISOString() },
  { id: 'k3', severity: 'critical', type: 'engineer_forecast', title: 'قبل أن يقع: x', createdAt: new Date(NOW - 2 * day).toISOString() },
  { id: 'k4', severity: 'warning', type: 'database_stale', title: 'النسخة الاحتياطية أقدم من البيانات', createdAt: new Date(NOW - day).toISOString() },
];
const hc = notificationHygiene(crit, NOW, (n) => n.type === 'youtube_reauth_needed' || n.type === 'database_stale');
check('★ حرج زال سببه يُغلق', hc.ids.includes('k1') && hc.cleared >= 1);
check('★ حرج سببه باقٍ لا يُغلق (أحدثه يبقى)', !hc.ids.includes('k2'));
check('★ الحرج المكرر: الأقدم يُعلَّم مقروءاً', hc.ids.includes('k3'));
check('★ تحذير زال سببه يُغلق قبل عمره', hc.ids.includes('k4'));
check('★ بلا تحقق حي: لا يُغلق أي حرج متفرد', !notificationHygiene(crit, NOW).ids.includes('k1'));
check('★ تحقق يرمي ⇒ يبقى الحرج', !notificationHygiene(crit, NOW, () => { throw new Error('x'); }).ids.includes('k1'));

// إشعارا إعادة الربط لنفس المنصة يُكتبان من مسارين (youtube_* وplatform_*): dedupeKey يجمعهما.
const reauthFamily = [
  { id: 'ra1', severity: 'critical', type: 'youtube_reauth_needed', title: 'إعادة ربط YouTube مطلوبة', dedupeKey: 'reauth:youtube', createdAt: new Date(NOW - day).toISOString() },
  { id: 'ra2', severity: 'critical', type: 'platform_reauth_needed', title: 'انقطاع ربط يوتيوب', dedupeKey: 'reauth:youtube', createdAt: new Date(NOW - 2 * day).toISOString() },
  { id: 'ra3', severity: 'critical', type: 'platform_reauth_needed', title: 'تنبيه قديم بلا مفتاح', createdAt: new Date(NOW - 3 * day).toISOString() },
];
const hra = notificationHygiene(reauthFamily, NOW);
check('★ إشعارا إعادة الربط لنفس المنصة = تكرار واحد (dedupeKey)', hra.ids.includes('ra2') && !hra.ids.includes('ra1') && hra.duplicates === 1);
check('★ تنبيه إعادة ربط قديم بلا منصة في عنوانه لا يُخمَّن', !hra.ids.includes('ra3'));

// تصعيدان لنفس العطل بكودَي حاجة مختلفين ليسا حالتين: المفتاح يُجرَّد من الكود.
const sameIncident = [
  { id: 'e1', severity: 'critical', type: 'engineer_escalation', title: 'المهندس المشرف يحتاجك: تعذّر تجديد رمز يوتيوب', dedupeKey: 'owner_escalation:platform_token_expired:defect:abc', createdAt: new Date(NOW - H).toISOString() },
  { id: 'e2', severity: 'critical', type: 'engineer_escalation', title: 'المهندس المشرف يحتاجك: تعذّر تجديد رمز يوتيوب', dedupeKey: 'owner_escalation:platform_settings:defect:abc', createdAt: new Date(NOW - 2 * H).toISOString() },
];
const hsi = notificationHygiene(sameIncident, NOW);
check('★ تصعيدان لنفس العطل بكودين مختلفين = تكرار واحد', hsi.ids.includes('e2') && !hsi.ids.includes('e1'));

// كل نوع إعادة ربط يزول بالدليل الحي نفسه، وليس بعضها فقط.
check('★ إشعار إعادة ربط أي منصة يزول عند connected+providerVerified', server.includes('const reauthPlatform = reauthPlatformOf(n)') && server.includes('c?.status === "connected" && c?.providerVerified === true'));
check('★ النوع العام platform_reauth_needed تُستخرج منه المنصة من العنوان', reauthPlatformOf({ type: 'platform_reauth_needed', title: 'إعادة ربط YouTube مطلوبة' }) === 'youtube');
check('★ لا تخمين منصة بلا دليل', reauthPlatformOf({ type: 'platform_reauth_needed', title: 'إعادة ربط مطلوبة' }) === null);
check('★ مفتاح عائلة إعادة الربط واحد من المسارين', notificationFamilyKey({ id: 'ra-x', type: 'youtube_reauth_needed', title: 'إعادة ربط YouTube مطلوبة' }) === notificationFamilyKey({ id: 'ra-y', type: 'platform_reauth_needed', title: 'إعادة ربط يوتيوب مطلوبة' }));
check('★ فشل مراقبة يوتيوب يزول عند دورة سليمة', server.includes('case "youtube_watcher_failure"') && server.includes('watcherState.consecutiveErrors || 0) === 0'));
check('★ إنذار حصة يوتيوب يزول عند عودة الحصة', server.includes('case "youtube_quota_warning"') && server.includes('!q.thresholdReached && !q.exhausted'));


// 7) التوصيل
check('★ جولة فحص كل 10 دقائق + فحص ما بعد النشر', server.includes('void runProbeRound("deploy")') && server.includes('PROACTIVE_POLICY.probeIntervalMs'));
check('★ ما يفشل في الفحص يدخل سجل الأعطال فيُصلَح', server.includes('كشفه الفحص الاستباقي قبل أن يراه المالك'));
check('★ الفحص بالمسار الحقيقي ولا يملأ سجل التدقيق', server.includes('engineerReplayGet(route.path, { audit: false })'));
check('★ زمن كل مسار يُقاس من الطلبات الحقيقية', server.includes('routeLatency.record(normalizeRoute(path), ms, status)'));
check('★ العطل المتصاعد يُرفع حرجاً ويُنذر', server.includes('"engineer_spike"'));
check('★ تحرير الأعلام العالقة بتقرير', server.includes('check("metrics", metricsSyncRunning'));
check('★ «افحص الآن» يشغّل جولة الفحص فوراً', server.includes('await runProbeRound("manual");'));
check('★ الشاشات والتوقعات تدخل صحة المشروع', read('engine/ops/engineerPatrol.ts').includes("c('core.probes'") && read('engine/ops/engineerPatrol.ts').includes("c('core.forecasts'"));
check('★ تبويب «الاستباقي» في غرفة المهندس', read('src/components/live/LiveBrainRoom.tsx').includes("['proactive', `الاستباقي"));
const crash = classifyFailure({ source: 'exception', text: 'الخادم انهار…', where: 'crash:oom' });
check('★ انهيار بنفاد الذاكرة يُشخَّص كذلك', crash?.severity === 'critical' && /نفاد الذاكرة/.test(crash.title));
check('★ كشف الانهيار: نبضة + علامة إغلاق نظيف + فحص عند الإقلاع', server.includes('async function startCrashDetection') && server.includes('markCleanShutdown();') && server.includes('!prev.cleanShutdownAt'));
check('سياسة: لا يُلمس الحرج + 10 دقائق', PROACTIVE_POLICY.probeIntervalMs === 600000);

console.log('\n' + '='.repeat(60));
if (failures.length) { console.error(`FAILED: ${failures.length} — passed ${passed}`); for (const f of failures) console.error('  ✗ ' + f); process.exit(1); }
console.log(`PASSED: ${passed} engineer-proactive checks`);
