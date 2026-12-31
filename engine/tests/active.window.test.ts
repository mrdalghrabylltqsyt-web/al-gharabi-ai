/**
 * اختبار نافذة العمل 08:00–23:00 بغداد (05:00–20:00 UTC) + محاكاة 30 يوماً.
 *
 * يثبت:
 *  - الحدود الدقيقة (05:00 تفتح، 19:59 مفتوحة، 20:00 مغلقة) والحد التالي.
 *  - الخادم موصول فعلاً: كل مؤقّت دوري يلمس القاعدة/المنصات يمرّ بـperiodicWorkAllowed،
 *    والإغلاق يفرّغ المعلّق ويوقف المؤقّتات، وkeep-alive يطابق النافذة.
 *  - محاكاة 30 يوماً بساعة وهمية: CU-hours في الخمول ومع حركة زبائن، وما يوقظ ليلاً.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  activeWindowConfig,
  isWithinActiveWindow,
  nextActiveWindowBoundary,
  describeActiveWindow,
  baghdadClock,
  DEFAULT_ACTIVE_WINDOW,
} from '../ops/activeWindow';
import { simulateActiveWindowMonth } from '../ops/activeWindowSim';
import { NEON_BUDGET_DEFAULTS } from '../ops/neonBudget';

const ROOT = process.cwd();
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');
let passed = 0;
const failures: string[] = [];
function check(name: string, ok: boolean, info = ''): void { if (ok) passed += 1; else failures.push(name + (info ? ` — ${info}` : '')); }
function group(t: string): void { console.log(`\n▸ ${t}`); }
const at = (iso: string) => Date.parse(iso);
const iso = (ms: number) => new Date(ms).toISOString();

async function main(): Promise<void> {
  const cfg = activeWindowConfig({});

  // -------------------------------------------------------------------------
  group('1) الحدود الدقيقة: 08:00–23:00 بغداد = 05:00–20:00 UTC');
  check('الوصف العربي صريح', describeActiveWindow(cfg).includes('08:00–23:00') && describeActiveWindow(cfg).includes('05:00–20:00 UTC'), describeActiveWindow(cfg));
  check('04:59 UTC مغلقة (07:59 بغداد)', isWithinActiveWindow(at('2026-12-21T04:59:00Z'), cfg) === false);
  check('★ 05:00 UTC تفتح (08:00 بغداد)', isWithinActiveWindow(at('2026-12-21T05:00:00Z'), cfg) === true);
  check('19:59 UTC مفتوحة (22:59 بغداد)', isWithinActiveWindow(at('2026-12-21T19:59:00Z'), cfg) === true);
  check('★ 20:00 UTC مغلقة (23:00 بغداد)', isWithinActiveWindow(at('2026-12-21T20:00:00Z'), cfg) === false);
  check('00:00 UTC مغلقة (03:00 بغداد)', isWithinActiveWindow(at('2026-12-21T00:00:00Z'), cfg) === false);
  check('ساعة بغداد = UTC+3', baghdadClock(at('2026-12-21T05:00:00Z'), cfg) === '08:00' && baghdadClock(at('2026-12-21T20:00:00Z'), cfg) === '23:00');
  check('تعطيل النافذة = 24/7 (للاختبار فقط)', isWithinActiveWindow(at('2026-12-21T02:00:00Z'), activeWindowConfig({ GHARABI_ACTIVE_WINDOW_ENABLED: 'false' })) === true);

  // -------------------------------------------------------------------------
  group('2) الحد التالي (فتح/إغلاق)');
  const mid = nextActiveWindowBoundary(at('2026-12-21T12:00:00Z'), cfg);
  check('★ من منتصف النهار: الحد التالي إغلاق 20:00 UTC', !!mid && mid.opening === false && iso(mid.atMs) === '2026-12-21T20:00:00.000Z', mid ? iso(mid.atMs) : 'null');
  const late = nextActiveWindowBoundary(at('2026-12-21T23:00:00Z'), cfg);
  check('★ من الليل: الحد التالي فتح 05:00 UTC غداً', !!late && late.opening === true && iso(late.atMs) === '2026-12-22T05:00:00.000Z', late ? iso(late.atMs) : 'null');
  const atOpen = nextActiveWindowBoundary(at('2026-12-21T05:00:00Z'), cfg);
  check('من لحظة الفتح: الحد التالي إغلاق', !!atOpen && atOpen.opening === false);
  check('النافذة 24/7 بلا حدود', nextActiveWindowBoundary(at('2026-12-21T12:00:00Z'), activeWindowConfig({ GHARABI_ACTIVE_WINDOW_ENABLED: 'false' })) === null);

  // -------------------------------------------------------------------------
  group('2ب) دقة الدقيقة (للضبط الدقيق واختبار الإغلاق)');
  const minuteCfg = activeWindowConfig({ GHARABI_ACTIVE_WINDOW_START_UTC: '05:30', GHARABI_ACTIVE_WINDOW_END_UTC: '21:45' });
  check('HH:MM يُقرأ كساعة عشرية', minuteCfg.startUtcHour === 5.5 && minuteCfg.endUtcHour === 21.75, `${minuteCfg.startUtcHour}/${minuteCfg.endUtcHour}`);
  check('★ 05:29 مغلقة و05:30 مفتوحة', isWithinActiveWindow(at('2026-12-21T05:29:00Z'), minuteCfg) === false && isWithinActiveWindow(at('2026-12-21T05:30:00Z'), minuteCfg) === true);
  check('★ 21:44 مفتوحة و21:45 مغلقة', isWithinActiveWindow(at('2026-12-21T21:44:00Z'), minuteCfg) === true && isWithinActiveWindow(at('2026-12-21T21:45:00Z'), minuteCfg) === false);
  check('الوصف يحمل الدقائق', describeActiveWindow(minuteCfg).includes('08:30–00:45') && describeActiveWindow(minuteCfg).includes('05:30–21:45 UTC'), describeActiveWindow(minuteCfg));
  const minuteBoundary = nextActiveWindowBoundary(at('2026-12-21T12:00:00Z'), minuteCfg);
  check('★ الحد التالي بالدقيقة (21:45 UTC)', !!minuteBoundary && minuteBoundary.opening === false && iso(minuteBoundary.atMs) === '2026-12-21T21:45:00.000Z', minuteBoundary ? iso(minuteBoundary.atMs) : 'null');
  const endMidnight = activeWindowConfig({ GHARABI_ACTIVE_WINDOW_START_UTC: '5', GHARABI_ACTIVE_WINDOW_END_UTC: '0' });
  check('النهاية 0 تعني 24:00', endMidnight.endUtcHour === 24 && isWithinActiveWindow(at('2026-12-21T23:59:00Z'), endMidnight) === true && isWithinActiveWindow(at('2026-12-21T04:59:00Z'), endMidnight) === false);
  check('قيمة HH:MM غير صالحة تعود للافتراضي', activeWindowConfig({ GHARABI_ACTIVE_WINDOW_START_UTC: '05:99' }).startUtcHour === DEFAULT_ACTIVE_WINDOW.startUtcHour);

  // -------------------------------------------------------------------------
  group('3) الخادم موصول فعلاً (حراسة ضد التراجع)');
  const srv = read('server.ts');
  check('★ نافذة العمل مُعرَّفة من المحرك', srv.includes('activeWindowConfig(process.env)') && srv.includes('function periodicWorkAllowed()'));
  check('★ جدولة flush لا تبدأ خارج النافذة', /if \(periodicWorkAllowed\(\)\) periodicFlushScheduler\.start\(\)/.test(srv));
  check('★ الإغلاق يفرّغ المعلّق قبل السكون', srv.includes("periodicFlushScheduler.flushNow('window_close')"));
  check('★ الإغلاق يوقف flush ويوقف المراقبين', srv.includes('periodicFlushScheduler.stop()') && srv.includes('watcherScheduler?.stop?.()') && srv.includes('metaPollingScheduler?.stop?.()') && srv.includes('telegramPollingScheduler?.stop?.()'));
  check('★ الإغلاق يجدّد الرموز قبل السكون', srv.includes("runTokenKeeper('window_close')"));
  check('★ مؤقّت الحدود يُسلَّح', srv.includes('function startActiveWindowScheduler') && srv.includes('startActiveWindowScheduler();'));
  check('★ إقلاع خارج النافذة يُطفئ ما بدأ', /applyActiveWindowState\(isWithinActiveWindow\(Date\.now\(\), ACTIVE_WINDOW\), 'boot'\)/.test(srv));
  const gated = [
    ['safe-job', /safeTimerCallback\(\(\) => \{ if \(!periodicWorkAllowed\(\)\) return; runSafeJobPreflight\(\)/],
    ['job-auto', /if \(!periodicWorkAllowed\(\)\) return; void runJobAutoExecuteCycle/],
    ['tiktok-reconcile', /if \(!periodicWorkAllowed\(\)\) return;\s*\n\s*\/\/ إصلاح 2026-10-20: يُؤجَّل عند critical/],
    ['metrics-sync', /if \(!periodicWorkAllowed\(\)\) return;\s*\n\s*\/\/ قراءة خفيفة/],
    ['brain-runtime', /if \(!periodicWorkAllowed\(\)\) return;\s*\n\s*const lastRunAtMs/],
    ['patrol', /if \(!periodicWorkAllowed\(\)\) return;\s*\n\s*try \{/],
    ['engineer', /if \(!periodicWorkAllowed\(\)\) return; void engineerTick\(\)/],
    ['proactive', /if \(!periodicWorkAllowed\(\)\) return; probeNextAt/],
    ['token-keeper', /if \(!periodicWorkAllowed\(\)\) return; void runTokenKeeper/],
    ['youtube-quota-retry', /if \(!periodicWorkAllowed\(\)\) return;\s*\n\s*\/\/ إصلاح 2026-10-20: عمل ثقيل/],
    ['neon-usage', /if \(!periodicWorkAllowed\(\)\) return; void refreshNeonActualUsage\(\)/],
  ] as const;
  for (const [name, re] of gated) check(`★ حارس النافذة في ${name}`, re.test(srv));
  check('★ المراقبون الثلاثة محجوبون خارج النافذة', (srv.match(/if \(!periodicWorkAllowed\(\)\) \{ record\w+WatcherDeferral\(/g) || []).length >= 3);
  check('★ العقل التجاري محجوب خارج النافذة', /if \(!periodicWorkAllowed\(\)\) return;\s*\n\s*\/\/ Kill Switch/.test(srv));
  check('★ الحارس (canary/edge/storage) محجوب خارج النافذة', (srv.match(/if \(!periodicWorkAllowed\(\)\) return;/g) || []).length >= 2);
  check('★ دورة تنبيه المالك لا تبدأ خارج النافذة', /if \(!periodicWorkAllowed\(\)\) return;\s*\n\s*ownerAlertTimer = setInterval/.test(srv));
  // صدق اللوحة (Issue: لا «فشل» لمجرد النوم): تأخّر الدورات داخل نافذة النوم متوقّع، لا يُعلن النظام غير سليم.
  check('★ صحة الدورات تفرّق النوم عن العطل', /function cycleHealthWarning\(workAllowed = periodicWorkAllowed\(\)\)/.test(srv) && /const sleeping = !workAllowed/.test(srv) && /expectedDuringSleep/.test(srv));
  const closeBlock = srv.slice(srv.indexOf('async function applyActiveWindowState'), srv.indexOf('function startActiveWindowScheduler'));
  check(
    '★ الإغلاق يفرّغ المعلّق قبل إيقاف المؤقّتات',
    closeBlock.indexOf("flushNow('window_close')") > 0 && closeBlock.indexOf("flushNow('window_close')") < closeBlock.indexOf('periodicFlushScheduler.stop()'),
  );
  check(
    '★ SIGTERM يُفرّغ طابوري المراقبين والعقل قبل إغلاق المخزن',
    srv.includes('await watcherStateFlushQueue.flush(Date.now())') && srv.includes('await brainControlFlushQueue.flush(Date.now())'),
  );

  // -------------------------------------------------------------------------
  group('4) keep-alive يطابق النافذة');
  const ka = read('.github/workflows/keep-alive.yml');
  check('★ نبضة نهارية بين 05:00 و19:59 UTC', ka.includes('cron: "*/10 5-19 * * *"'));
  check('★ استيقاظ صباحي واحد 04:45 UTC', ka.includes('cron: "45 4 * * *"'));
  check('لا نبضة بين 20:00 و04:59 UTC', !ka.includes('*/10 5-20') && !ka.includes('*/10 5-21') && !ka.includes('*/10 0-23') && !ka.includes('*/10 * * * *'));
  check('★ حارس وقت التشغيل يمنع النبضة خارج النافذة', ka.includes('"$hour" -lt 8') && ka.includes('"$hour" -ge 23'));
  check('★ الاستيقاظ يتحقق فعلياً ولا يدّعي نجاحاً', ka.includes('10 محاولات') && ka.includes('/api/health') && ka.includes('::error::فشل الإيقاظ الصباحي'));

  // -------------------------------------------------------------------------
  group('5) محاكاة 30 يوماً — الخمول (بلا زبائن)');
  const idle = simulateActiveWindowMonth({ startMs: at('2026-12-01T00:00:00Z'), days: 30, cfg, customerPerDay: 0 });
  console.log(`   idle: windowH/day=${idle.windowHoursPerDay} awakeH=${idle.awakeHours} CU-h=${idle.cuHours} dbIn=${idle.dbTouchesInWindow} dbOut=${idle.dbTouchesOutsideWindow}`);
  check('النافذة = 15 ساعة/يوم', idle.windowHoursPerDay === 15, String(idle.windowHoursPerDay));
  check('★ الخمول: لا لمسة قاعدة خارج النافذة', idle.dbTouchesOutsideWindow === 0, String(idle.dbTouchesOutsideWindow));
  check('★ الخمول: لا موقظ ليلي', idle.nightWakeSources.length === 0, JSON.stringify(idle.nightWakeSources));
  check('★ الخمول: CU-hours أقل من ميزانية 66', idle.cuHours < NEON_BUDGET_DEFAULTS.limitCuHours, `${idle.cuHours}`);
  check('الخمول: الاستيقاظ ≈ 21% (15 ساعة × 5/15)', Math.abs(idle.awakeRatio - (15 / 24) * (5 / 15)) < 0.03, idle.awakeRatio.toFixed(3));

  // -------------------------------------------------------------------------
  group('6) محاكاة 30 يوماً — حركة زبائن مفترضة (24/يوم موزّعة)');
  const busy = simulateActiveWindowMonth({ startMs: at('2026-12-01T00:00:00Z'), days: 30, cfg, customerPerDay: 24 });
  console.log(`   busy: CU-h=${busy.cuHours} dbOut=${busy.dbTouchesOutsideWindow} night=${JSON.stringify(busy.nightWakeSources)}`);
  check('★ حركة الزبائن: اللمسات الليلية = webhook فقط', busy.nightWakeSources.length === 1 && busy.nightWakeSources[0].source === 'inbound.webhook', JSON.stringify(busy.nightWakeSources));
  check('★ حركة الزبائن: لا مؤقّت دوري ليلي', busy.dbTouchesOutsideWindow === busy.nightWakeSources[0]?.count, `${busy.dbTouchesOutsideWindow} vs ${busy.nightWakeSources[0]?.count}`);
  check('حركة الزبائن ترفع الاستهلاك فوق الخمول', busy.cuHours > idle.cuHours, `${busy.cuHours} > ${idle.cuHours}`);
  check('★ حتى مع 24 رسالة/يوم: CU-hours < 66', busy.cuHours < NEON_BUDGET_DEFAULTS.limitCuHours, `${busy.cuHours}`);

  // -------------------------------------------------------------------------
  group('7) محاكاة 30 يوماً — حركة كثيفة (72/يوم) تُظهر حدود الميزانية');
  const heavy = simulateActiveWindowMonth({ startMs: at('2026-12-01T00:00:00Z'), days: 30, cfg, customerPerDay: 72 });
  console.log(`   heavy: CU-h=${heavy.cuHours} dbOut=${heavy.dbTouchesOutsideWindow}`);
  check('حركة كثيفة: كل الموقظات الليلية webhook', heavy.nightWakeSources.every((s) => s.source === 'inbound.webhook'));
  check('حركة كثيفة: الرقم محسوب فعلاً', heavy.cuHours >= busy.cuHours, `${heavy.cuHours} >= ${busy.cuHours}`);

  // -------------------------------------------------------------------------
  console.log('\n' + '='.repeat(64));
  if (failures.length) {
    console.error(`FAILED: ${failures.length} — passed ${passed}`);
    for (const f of failures) console.error('  ✗ ' + f);
    process.exit(1);
  }
  console.log(`PASSED: ${passed} active-window checks`);
}

main().catch((e) => { console.error(e); process.exit(1); });
