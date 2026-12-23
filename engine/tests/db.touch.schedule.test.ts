/**
 * اختبار flush المركزي بساعة وهمية 24 ساعة (2026-12-21).
 *
 * يسجّل **كل لمسة للقاعدة** على مدى يوم كامل ويثبت:
 *  - توجد فجوات خمول أطول من 5 دقائق (عتبة نوم Neon Free) ⇒ القاعدة تنام.
 *  - نسبة الاستيقاظ أقل من 60%.
 *  - الكود القديم (كتابة حصة YouTube كل 5 دقائق + نبضة/فحص كل 10) **يفشل** هذا الشرط
 *    (فجوة ≤5 د، استيقاظ ≈100%) — لذلك يجب أن يفشل هذا الاختبار على الكود القديم.
 *  - الجدولة الحقيقية `PeriodicFlushScheduler` تستخدم مؤقّتاً واحداً وflush كل 15 د،
 *    و`markDirty` المتكرر (كل 5 د) لا يولّد كتابة إضافية.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  PeriodicFlushScheduler,
  FLUSH_INTERVAL_MS,
  NEON_IDLE_SUSPEND_MS,
  MAX_AWAKE_RATIO_FOR_SLEEP,
  simulatePeriodicTouches,
  analyzeTouches,
  type TouchSource,
} from '../ops/periodicFlush';

const ROOT = process.cwd();
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');
let passed = 0;
const failures: string[] = [];
function check(name: string, ok: boolean, info = ''): void { if (ok) passed += 1; else failures.push(name + (info ? ` — ${info}` : '')); }
function group(title: string): void { console.log(`\n▸ ${title}`); }

const MIN = 60_000;
const DAY = 24 * 60 * MIN;

// ساعة وهمية تدعم مؤقّتاً متكرراً (setInterval) وتقديم الزمن.
class FakeClock {
  t = 0;
  private seq = 0;
  private timers: Array<{ id: number; at: number; fn: () => void; every: number; cleared: boolean }> = [];
  now = () => this.t;
  setInterval = (fn: () => void, ms: number) => {
    const tm = { id: ++this.seq, at: this.t + ms, fn, every: ms, cleared: false };
    this.timers.push(tm);
    return { clear: () => { tm.cleared = true; } };
  };
  advanceTo(target: number): void {
    let guard = 0;
    while (guard++ < 2_000_000) {
      const due = this.timers.filter((x) => !x.cleared && x.at <= target).sort((a, b) => a.at - b.at || a.id - b.id)[0];
      if (!due) break;
      this.t = due.at;
      due.fn();
      due.at = this.t + due.every;
    }
    this.t = target;
  }
}

// ---------------------------------------------------------------------------
group('1) الكود القديم (متفرّق) يفشل شرط النوم — يجب أن يفشل هذا الاختبار على الكود القديم');
{
  // ما كان يلمس القاعدة فعلياً: حصة YouTube لكل نداء (دورة كل 5 د) + نبضة 10 + فحص 10 + عقل 15 + تنبيه 30.
  const legacy: TouchSource[] = [
    { id: 'quota_every_5m', everyMs: 5 * MIN },
    { id: 'life_every_10m', everyMs: 10 * MIN, offsetMs: 10 * MIN },
    { id: 'probe_every_10m', everyMs: 10 * MIN, offsetMs: 10 * MIN },
    { id: 'brain_every_15m', everyMs: 15 * MIN, offsetMs: 15 * MIN },
    { id: 'owner_30m', everyMs: 30 * MIN, offsetMs: 30 * MIN },
  ];
  const events = simulatePeriodicTouches({ durationMs: DAY, sources: legacy });
  const a = analyzeTouches(events, DAY);
  console.log(`   legacy: touches=${a.touchCount} maxGap=${(a.maxGapMs / MIN).toFixed(1)}m gaps>5m=${a.gapsOverIdleMs} awake=${(a.awakeRatio * 100).toFixed(1)}%`);
  check('★ القديم: لا فجوة > 5 د (الكتابة كل 5 د تمنع النوم)', a.gapsOverIdleMs === 0, `gapsOverIdle=${a.gapsOverIdleMs}`);
  check('★ القديم: الاستيقاظ ≈ 100%', a.awakeRatio > 0.9, `awake=${a.awakeRatio}`);
  check('★ القديم: لا يسمح بالنوم (passesSleep=false)', a.passesSleep === false);
}

// ---------------------------------------------------------------------------
group('2) flush مركزي واحد كل 15 د يسمح بالنوم (نموذج اللمسات)');
{
  const central: TouchSource[] = [
    { id: 'central_flush_15m', everyMs: 15 * MIN, offsetMs: 15 * MIN },
    // دورات وظيفية أطول أو مساوية لـ15 د لا تضيف لمسة تحت 15 د:
    { id: 'brain_15m', everyMs: 15 * MIN, offsetMs: 15 * MIN },
    { id: 'owner_30m', everyMs: 30 * MIN, offsetMs: 30 * MIN },
  ];
  const events = simulatePeriodicTouches({ durationMs: DAY, sources: central });
  const a = analyzeTouches(events, DAY);
  const distinct = new Set(events.map((e) => e.atMs)).size;
  console.log(`   central: distinct=${distinct} maxGap=${(a.maxGapMs / MIN).toFixed(1)}m gaps>5m=${a.gapsOverIdleMs} awake=${(a.awakeRatio * 100).toFixed(1)}%`);
  check('المركزي: عدد الأوقات المميزة ≈ 96/يوم', Math.abs(distinct - 96) <= 1, `distinct=${distinct}`);
  check('★ المركزي: أكبر فجوة > 5 دقائق', a.maxGapMs > NEON_IDLE_SUSPEND_MS, `maxGap=${a.maxGapMs}`);
  check('★ المركزي: نسبة الاستيقاظ < 60%', a.awakeRatio < MAX_AWAKE_RATIO_FOR_SLEEP, `awake=${a.awakeRatio}`);
  check('★ المركزي: يسمح بالنوم (passesSleep=true)', a.passesSleep === true);
  check('المركزي: نسبة الاستيقاظ ≈ 1/3 (5/15)', Math.abs(a.awakeRatio - 1 / 3) < 0.02, `awake=${a.awakeRatio}`);
}

// ---------------------------------------------------------------------------
group('3) الجدولة الحقيقية: مؤقّت واحد + flush كل 15 د + markDirty المتكرر لا يضيف كتابة');
{
  const clock = new FakeClock();
  const sched = new PeriodicFlushScheduler({ now: clock.now, setTimer: clock.setInterval, intervalMs: FLUSH_INTERVAL_MS });
  const quotaTouches: number[] = [];
  const lifeTouches: number[] = [];
  const probeTouches: number[] = [];
  sched.register({ id: 'quota', flush: () => { quotaTouches.push(clock.now()); } });
  sched.register({ id: 'life', flush: () => { lifeTouches.push(clock.now()); } });
  sched.register({ id: 'probes', flush: () => { probeTouches.push(clock.now()); } });
  sched.start();
  // محاكاة المراقب: markDirty('quota') كل 5 د (نداء Data API) — يجب ألا يولّد لمسة فورية.
  clock.setInterval(() => { sched.markDirty('quota'); }, 5 * MIN);
  clock.advanceTo(DAY);
  const stats = sched.stats();
  const a = analyzeTouches(quotaTouches.map((atMs) => ({ atMs, id: 'quota' })), DAY);
  console.log(`   scheduler: flushes=${stats.flushes} quotaTouches=${quotaTouches.length} maxGap=${(a.maxGapMs / MIN).toFixed(1)}m awake=${(a.awakeRatio * 100).toFixed(1)}%`);
  check('الجدولة: مؤقّت واحد فقط لكل المصارف', stats.intervalMs === FLUSH_INTERVAL_MS && stats.started === true);
  check('الجدولة: ≈96 flush في 24 ساعة', Math.abs(stats.flushes - 96) <= 1, `flushes=${stats.flushes}`);
  check('★ markDirty كل 5 د لا يولّد كتابة إضافية (اللمسات = flushes)', quotaTouches.length === stats.flushes, `${quotaTouches.length} vs ${stats.flushes}`);
  check('كل المصارف تُفرَّغ معاً (life/probes بعدد flushes)', lifeTouches.length === stats.flushes && probeTouches.length === stats.flushes);
  check('★ الجدولة الحقيقية: أكبر فجوة > 5 د', a.maxGapMs > NEON_IDLE_SUSPEND_MS, `maxGap=${a.maxGapMs}`);
  check('★ الجدولة الحقيقية: استيقاظ < 60%', a.awakeRatio < MAX_AWAKE_RATIO_FOR_SLEEP, `awake=${a.awakeRatio}`);
  check('★ الجدولة الحقيقية: تسمح بالنوم', a.passesSleep === true);
  sched.stop();
}

// ---------------------------------------------------------------------------
group('4) الحرِج فوري: flushNow يكتب خارج الإيقاع (عتبة/إغلاق)');
{
  const clock = new FakeClock();
  const sched = new PeriodicFlushScheduler({ now: clock.now, setTimer: clock.setInterval, intervalMs: FLUSH_INTERVAL_MS });
  const touches: number[] = [];
  sched.register({ id: 'quota', flush: () => { touches.push(clock.now()); } });
  sched.start();
  clock.advanceTo(5 * MIN); // قبل أول flush دوري
  check('لا لمسة قبل 15 د', touches.length === 0, `touches=${touches.length}`);
  sched.flushNow('threshold'); // كتابة حرجة فورية
  check('★ flushNow الحرِج يكتب فوراً', touches.length === 1 && touches[0] === 5 * MIN);
  sched.stop();
}

// ---------------------------------------------------------------------------
group('5) الخادم موصول فعلاً (حراسة ضد التراجع)');
{
  const srv = read('server.ts');
  check('★ FLUSH_INTERVAL_MS = 15 دقيقة', FLUSH_INTERVAL_MS === 15 * MIN);
  check('★ startPeriodicFlush موجود ويُستدعى في startBackgroundServices', srv.includes('function startPeriodicFlush') && /function startBackgroundServices\(\): void \{[\s\S]{0,600}startPeriodicFlush\(\)/.test(srv));
  check('★ saveYouTubeQuota يُؤجّل عبر markDirty (لا كتابة لكل نداء)', /function saveYouTubeQuota\(\): void \{[\s\S]{0,300}periodicFlushScheduler\.markDirty\('quota'\)/.test(srv) && !/function saveYouTubeQuota\(\): void \{[\s\S]{0,300}storageAdapter\.write/.test(srv));
  check('★ الحفظ الفوري للحصة موجود (عتبة/استنفاد/يوم/إغلاق)', srv.includes('function writeYouTubeQuotaNow') && srv.includes('flushYouTubeQuotaNow()') && srv.includes('function flushYouTubeQuotaNow'));
  check('★ recordYouTubeQuota يحفظ فوراً عند العتبة/الاستنفاد', /thresholdJustReached \|\| exhaustedJustReached\) flushYouTubeQuotaNow\(\)/.test(srv));
  check('★ تبدّل اليوم يحفظ فوراً', /youtubeQuotaAlertSent = false;\s*\n\s*flushYouTubeQuotaNow\(\);/.test(srv));
  check('★ الإغلاق يحفظ الحصة فوراً', /function markCleanShutdown\(\)[\s\S]{0,400}writeYouTubeQuotaNow\(\)/.test(srv));
  check('★ flush المركزي يُفرَّغ (بانتظار) ويُوقف عند الإغلاق', /await periodicFlushScheduler\.flushAll\('shutdown'/.test(srv) && srv.includes('periodicFlushScheduler.stop()'));
  // إصلاح إبطال مضاعف watch: getRemainingMs الثلاثة تضرب في مضاعف الاستقبال.
  check('★ مضاعف watch يعمل الآن في getRemainingMs (YouTube)', /getRemainingMs: \(\) => \{\s*\n\s*const cadence = watcherCadenceMs\(\) \* ingestIntervalMultiplier\(currentUsagePressure\(\)\)/.test(srv));
  check('★ مضاعف watch يعمل الآن في getRemainingMs (Meta)', /getRemainingMs: \(\) => \{\s*\n\s*const cadence = metaPollingCadenceMs\(\) \* ingestIntervalMultiplier\(currentUsagePressure\(\)\)/.test(srv));
  check('★ مضاعف watch يعمل الآن في getRemainingMs (Telegram)', /getRemainingMs: \(\) => \{\s*\n\s*const cadence = telegramPollingCadenceMs\(\) \* ingestIntervalMultiplier\(currentUsagePressure\(\)\)/.test(srv));
  // الحوسبة غير المقاسة تُعلن صراحةً.
  check('★ غياب اعتماد Neon يُعلن «غير مقاسة» ولا يُعتبر سليماً', srv.includes("provider: 'neonCompute', period: 'month_utc', unmeasured: true"));
  check('★ عرض الحارس يُعلن الحوسبة غير المقاسة', srv.includes('الحوسبة غير مقاسة') && srv.includes('computeMeasured'));
}

// ---------------------------------------------------------------------------
console.log('\n' + '='.repeat(60));
if (failures.length) {
  console.error(`FAILED: ${failures.length} — passed ${passed}`);
  for (const f of failures) console.error('  ✗ ' + f);
  process.exit(1);
}
console.log(`PASSED: ${passed} periodic-flush / db-touch schedule checks`);
