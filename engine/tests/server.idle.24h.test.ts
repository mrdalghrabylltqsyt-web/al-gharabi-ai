/**
 * اختبار 24 ساعة بساعة وهمية: يشغّل جدولة الخادم الحقيقية (createWatcherScheduler
 * + flush مركزي) مع مخزن وهمي يسجّل كل قراءة/كتابة باسم مصدرها، ويربط YouTube/Meta/
 * Telegram وهمياً (بلا شبكة). يعرض: عدد اللمسات لكل مصدر، أكبر فجوة، نسبة الاستيقاظ
 * (كل لمسة تُبقي 5 دقائق)، وتقدير CU-hours شهرياً على 0.25 CU. ويقارن وضع main
 * (legacy: كتابة الحصة فوراً) بالوضع المركزي (PR).
 *
 * يعمل أيضاً على main: الاستيراد الديناميكي لـperiodicFlush/pendingFlush يفشل هناك
 * فيُشغَّل وضع legacy فقط (نفس الأرقام) وتُتخطّى فحوص PR.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  createFakeClock,
  createTouchStore,
  createVirtualClients,
  runIdleSimulation,
  estimateCuHoursMonth,
  MIN_MS,
  HOUR_MS,
  type IdleSimResult,
  type FlushLike,
} from '../ops/serverIdleHarness';

const ROOT = process.cwd();
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');
let passed = 0;
const failures: string[] = [];
function check(name: string, ok: boolean, info = ''): void { if (ok) passed += 1; else failures.push(name + (info ? ` — ${info}` : '')); }
function group(t: string): void { console.log(`\n▸ ${t}`); }
const pct = (x: number) => (x * 100).toFixed(1) + '%';
const min = (ms: number) => (ms / MIN_MS).toFixed(1) + 'm';

function printResult(r: IdleSimResult): void {
  console.log(`\n   [${r.mode}] 24h — maxGap=${min(r.maxGapMs)}  awake=${pct(r.awakeRatio)}  gaps>5m=${r.gapsOverIdleMs}  CU-h/month=${r.cuHoursMonth}`);
  console.log(`   timers simulated: ${r.timers.length} (db=${r.timers.filter((t) => t.db).length}, memory=${r.timers.filter((t) => !t.db).length})`);
  console.log('   per-source (reads/writes):');
  for (const s of r.perSource) console.log(`     - ${s.source.padEnd(22)} r=${String(s.reads).padStart(4)} w=${String(s.writes).padStart(4)} total=${s.total}`);
}

const REQUIRED_TIMERS = [
  'dr.backup', 'metrics.sync', 'guardian.storage', 'guardian.persist', 'neon.usage',
  'tokenKeeper', 'tiktokReconcile', 'safeJob', 'jobAutoExecute', 'ownerAlert', 'patrol',
  'engineer', 'proactive', 'runtimeCleanup', 'guardian.canary', 'guardian.edge', 'life', 'probes',
];
function hasAllTimers(r: IdleSimResult): { ok: boolean; missing: string[] } {
  const names = new Set(r.timers.map((t) => t.name));
  const missing = REQUIRED_TIMERS.filter((n) => !names.has(n));
  return { ok: missing.length === 0, missing };
}

async function main(): Promise<void> {
  // استيراد ديناميكي: على main لا توجد هذه الملفات.
  let PeriodicFlushScheduler: any = null;
  let PendingFlushQueue: any = null;
  try { PeriodicFlushScheduler = (await import('../ops/periodicFlush')).PeriodicFlushScheduler; } catch { /* main */ }
  try { PendingFlushQueue = (await import('../ops/pendingFlush')).PendingFlushQueue; } catch { /* main */ }
  const FLUSH_INTERVAL_MS = 15 * MIN_MS;

  // -------------------------------------------------------------------------
  group('1) وضع main (legacy): كتابة الحصة فوراً عند كل نداء Data API');
  let legacy: IdleSimResult;
  {
    const clock = createFakeClock(0);
    const store = createTouchStore(clock);
    legacy = runIdleSimulation({ mode: 'legacy', clock, store, clients: createVirtualClients(), durationMs: 24 * HOUR_MS });
    printResult(legacy);
    const lt = hasAllTimers(legacy);
    check('★ main/legacy: كل المؤقتات محاكاة (18)', lt.ok, `missing=${lt.missing.join(',')}`);
    check('main/legacy: الحياة والفحص كل 10 د', legacy.perSource.some((s) => s.source === 'life' && s.writes >= 140) && legacy.perSource.some((s) => s.source === 'probes' && s.writes >= 140));
    check('★ main/legacy: أكبر فجوة ≤ 5 د (لا نوم)', legacy.maxGapMs <= 5 * MIN_MS, `maxGap=${min(legacy.maxGapMs)}`);
    check('★ main/legacy: الاستيقاظ > 90%', legacy.awakeRatio > 0.9, `awake=${pct(legacy.awakeRatio)}`);
    check('★ main/legacy: CU-hours/شهر > 100', legacy.cuHoursMonth > 100, `cu=${legacy.cuHoursMonth}`);
    check('main/legacy: كتابة الحصة الفورية موجودة (source=quota)', legacy.perSource.some((s) => s.source === 'quota' && s.writes > 0));
    check('main/legacy: العقل المركزي يكتب فوراً (source=brain)', legacy.perSource.some((s) => s.source === 'brain' && s.writes > 0));
  }

  // -------------------------------------------------------------------------
  group('2) الوضع المركزي (PR): flush واحد كل 15 د');
  let central: IdleSimResult | null = null;
  if (PeriodicFlushScheduler) {
    const clock = createFakeClock(0);
    const store = createTouchStore(clock);
    const flush: FlushLike = new PeriodicFlushScheduler({ now: clock.now, setTimer: clock.setInterval, intervalMs: FLUSH_INTERVAL_MS });
    central = runIdleSimulation({ mode: 'central', clock, store, clients: createVirtualClients(), flush, durationMs: 24 * HOUR_MS });
    printResult(central);
    const ct = hasAllTimers(central);
    check('★ PR/central: كل المؤقتات محاكاة (18)', ct.ok, `missing=${ct.missing.join(',')}`);
    check('★ PR/central: أكبر فجوة > 5 د', central.maxGapMs > 5 * MIN_MS, `maxGap=${min(central.maxGapMs)}`);
    check('★ PR/central: أكبر فجوة ≈ 15 د', Math.abs(central.maxGapMs - FLUSH_INTERVAL_MS) <= 2 * MIN_MS, `maxGap=${min(central.maxGapMs)}`);
    check('★ PR/central: الاستيقاظ < 60%', central.awakeRatio < 0.6, `awake=${pct(central.awakeRatio)}`);
    check('★ PR/central: CU-hours/شهر < 100', central.cuHoursMonth < 100, `cu=${central.cuHoursMonth}`);
    check('PR/central: لا كتابة حصة فورية (source=quota = 0)', !central.perSource.some((s) => s.source === 'quota'));
    check('PR/central: العقل المركزي مؤجَّل إلى flush (لا source=brain)', !central.perSource.some((s) => s.source === 'brain'));
    check('PR/central: flush العقل المركزي موجود (source=flush:control)', central.perSource.some((s) => s.source === 'flush:control' && s.writes > 0));
    const fq = central.perSource.find((s) => s.source === 'flush:quota');
    check('PR/central: flush الحصة ≈ 96/يوم', !!fq && Math.abs(fq.writes - 96) <= 1, `writes=${fq?.writes}`);
    check('★ PR/central أفضل من main في CU-hours', central.cuHoursMonth < legacy.cuHoursMonth, `${central.cuHoursMonth} < ${legacy.cuHoursMonth}`);
  } else {
    console.log('   (تخطٍّ: periodicFlush غير موجود — وضع main)');
  }

  // -------------------------------------------------------------------------
  group('3) فشل flush برمز 53000 لا يُسقط البيانات المعلّقة');
  if (PendingFlushQueue) {
    const clock = createFakeClock(0);
    const store = createTouchStore(clock);
    const q = new PendingFlushQueue((key: string, value: string) => store.write(key, value, 'flush:' + key));
    q.enqueue('watcher_state', 'v1');
    q.enqueue('meta_polling_state', 'm1');
    store.failNextWrites('53000'); // أول flush يفشل
    const r1 = await q.flush(clock.now());
    console.log(`   flush#1 (53000): attempted=${r1.attempted} written=${r1.written} failed=${r1.failed} retained=${q.size()} code=${q.lastFailure()?.code}`);
    check('★ 53000: flush فشل يُبقي المعلّق (لم يُفقد)', r1.failed === 2 && q.size() === 2, `failed=${r1.failed} size=${q.size()}`);
    check('★ 53000: آخر فشل مُسجَّل برمزه', q.lastFailure()?.code === '53000', `code=${q.lastFailure()?.code}`);
    store.clearFailures();
    const r2 = await q.flush(clock.now());
    console.log(`   flush#2 (released): attempted=${r2.attempted} written=${r2.written} failed=${r2.failed} retained=${q.size()}`);
    check('★ 53000: الإفراج اللاحق يكتب كل المعلّق', r2.written === 2 && q.size() === 0, `written=${r2.written} size=${q.size()}`);
    check('53000: البيانات وصلت فعلاً للمخزن بعد الإفراج', store.data.get('watcher_state') === 'v1' && store.data.get('meta_polling_state') === 'm1');
  } else {
    console.log('   (تخطٍّ: pendingFlush غير موجود — وضع main)');
  }

  // -------------------------------------------------------------------------
  group('4) الخادم موصول فعلاً (حراسة ضد التراجع)');
  if (PeriodicFlushScheduler && PendingFlushQueue) {
    const srv = read('server.ts');
    check('★ حالات المراقبين تُؤجَّل إلى flush المركزي', /watcherStateFlushQueue\.enqueue\(key, value\)/.test(srv) && srv.includes("periodicFlushScheduler.register({ id: \"states\""));
    check('★ طابور flush يُفرَّغ عند الإغلاق', srv.includes('await watcherStateFlushQueue.flush(Date.now())'));
    check('★ الطابور يحتفظ بالمعلّق (PendingFlushQueue)', /class PendingFlushQueue/.test(read('engine/ops/pendingFlush.ts')));
    check('★ جدولة الخادم تستخدم getRemainingMs بالمضاعف (YouTube/Meta/Telegram)', (srv.match(/usagePressureIngestIntervalMultiplier\(currentUsagePressure\(\)\.level\)/g) || []).length >= 6);
    // العقل المركزي كان يكتب عند ~90 ثانية فيكسر الخمول؛ الآن مؤجَّل إلى flush واحد.
    check('★ العقل المركزي مؤجَّل (لا كتابة عند 90 ثانية)', /if \(!force && periodicFlushStarted\) \{ brainControlFlushQueue\.enqueue/.test(srv) && srv.includes('periodicFlushScheduler.register({ id: "control"'));
    check('★ flush العقل المركزي عند الإغلاق', srv.includes('await brainControlFlushQueue.flush(Date.now())'));
    // مؤقتات < 15 د تبقى في الذاكرة أو تُكتب عند تغيّر فعلي فقط (لا لمس دوري للقاعدة).
    check('TikTok reconcile (60s) يكتب عند تغيّر فقط', srv.includes('if (changed) await persistStateDurable();'));
    check('safe-job preflight (60s) يكتب عند تغيّر فقط', /if \(changed\) \{\s*persistState\(\);/.test(srv));
    check('job auto execute (60s) معطَّل افتراضياً (لا كتابة)', /if \(!jobAutomationState\.autoExecuteApproved\) return/.test(srv));
    check('metrics-sync كل 6 س (فجوة كبيرة)', /METRICS_SYNC_INTERVAL_MS = 6 \* 60 \* 60 \* 1000/.test(srv));
  } else {
    console.log('   (تخطٍّ: وصل PR غير موجود — وضع main)');
  }

  // -------------------------------------------------------------------------
  console.log('\n' + '='.repeat(64));
  if (failures.length) {
    console.error(`FAILED: ${failures.length} — passed ${passed}`);
    for (const f of failures) console.error('  ✗ ' + f);
    process.exit(1);
  }
  console.log(`PASSED: ${passed} server-idle 24h checks`);
}

main().catch((e) => { console.error(e); process.exit(1); });
