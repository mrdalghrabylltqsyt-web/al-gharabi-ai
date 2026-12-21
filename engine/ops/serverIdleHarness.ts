/**
 * محاكاة جدولة الخادم الدورية على 24 ساعة — ساعة وهمية + مخزن وهمي يسجّل كل
 * قراءة/كتابة مع اسم مصدرها. تستخدم الجدولة الحقيقية نفسها التي يستخدمها الخادم:
 *  - `createWatcherScheduler` (engine/social/youtubeWatcherScheduler) لمراقبي
 *    YouTube/Meta/Telegram بنفس الإيقاع (5 دقائق) ونفس مضاعف الضغط.
 *  - `decideCoalescedWrite` (engine/ops/writeCoalescing) لدمج «مسك الدفاتر».
 *  - flush مركزي (يُمرَّر من الاختبار كـ`PeriodicFlushScheduler` الحقيقي).
 *
 * العملاء (YouTube/Meta/Telegram) وهميون: لا شبكة. الحالة في الذاكرة (كما في
 * الخادم)، واللمسة الوحيدة للقاعدة هي الحفظ. هذا الملف لا يستورد `periodicFlush`
 * كي يعمل أيضاً على `main` (وضع legacy) للمقارنة.
 */

import { createWatcherScheduler, type WatcherScheduler } from '../social/youtubeWatcherScheduler';
import { decideCoalescedWrite, WATCHER_VOLATILE_PATHS, type CoalesceMemo } from './writeCoalescing';
import { usagePressureIngestIntervalMultiplier, type UsagePressureLevel } from './usagePressure';
import { cadenceMinutesToMs, WATCHER_DEFAULT_CADENCE_MINUTES } from '../social/youtubeWatcher';

// ---------------------------------------------------------------------------
// ساعة وهمية
// ---------------------------------------------------------------------------
export interface TimerHandle { clear(): void; }
export interface FakeClock {
  now(): number;
  setInterval(fn: () => void, ms: number): TimerHandle;
  setTimeoutOnce(fn: () => void, ms: number): TimerHandle;
  advanceTo(targetMs: number): void;
  pendingTimers(): number;
}

export function createFakeClock(startMs = 0): FakeClock {
  let t = startMs;
  let seq = 0;
  type Tm = { id: number; at: number; fn: () => void; every: number; cleared: boolean };
  const timers: Tm[] = [];
  const add = (fn: () => void, ms: number, every: number): TimerHandle => {
    const tm: Tm = { id: ++seq, at: t + Math.max(0, ms), fn, every, cleared: false };
    timers.push(tm);
    return { clear: () => { tm.cleared = true; } };
  };
  return {
    now: () => t,
    setInterval: (fn, ms) => add(fn, ms, Math.max(1, ms)),
    setTimeoutOnce: (fn, ms) => add(fn, ms, 0),
    advanceTo(target: number) {
      let guard = 0;
      while (guard++ < 5_000_000) {
        let due: Tm | null = null;
        for (const tm of timers) {
          if (tm.cleared || tm.at > target) continue;
          if (!due || tm.at < due.at || (tm.at === due.at && tm.id < due.id)) due = tm;
        }
        if (!due) break;
        t = due.at;
        if (due.every > 0) due.at = t + due.every; else due.cleared = true;
        due.fn();
      }
      t = target;
    },
    pendingTimers: () => timers.filter((x) => !x.cleared).length,
  };
}

// ---------------------------------------------------------------------------
// مخزن وهمي يسجّل كل لمسة
// ---------------------------------------------------------------------------
export type StoreKind = 'read' | 'write';
export interface StoreTouch { atMs: number; kind: StoreKind; source: string; key: string; }

export interface TouchStore {
  touches: StoreTouch[];
  data: Map<string, unknown>;
  read(key: string, source: string): unknown;
  write(key: string, value: unknown, source: string): void;
  /** يجعل الكتابات التالية تفشل برمز (افتراضي 53000)؛ count=-1 = حتى الإفراج. */
  failNextWrites(code: string, count?: number): void;
  clearFailures(): void;
}

export function createTouchStore(clock: FakeClock): TouchStore {
  const touches: StoreTouch[] = [];
  const data = new Map<string, unknown>();
  let failCode: string | null = null;
  let failCount = 0;
  return {
    touches, data,
    read(key, source) { touches.push({ atMs: clock.now(), kind: 'read', source, key }); return data.get(key); },
    write(key, value, source) {
      if (failCode && failCount !== 0) {
        if (failCount > 0) failCount -= 1;
        touches.push({ atMs: clock.now(), kind: 'write', source: source + ':FAILED', key });
        const err: any = new Error('flush_failed'); err.code = failCode; throw err;
      }
      touches.push({ atMs: clock.now(), kind: 'write', source, key });
      data.set(key, value);
    },
    failNextWrites(code, count = -1) { failCode = code; failCount = count; },
    clearFailures() { failCode = null; failCount = 0; },
  };
}

// ---------------------------------------------------------------------------
// عملاء وهميون (بلا شبكة)
// ---------------------------------------------------------------------------
export interface VirtualClient { poll(): void; callsPerCycle: number; }
export interface VirtualClients { youtube: VirtualClient; meta: VirtualClient; telegram: VirtualClient; }
export function createVirtualClients(): VirtualClients {
  return {
    // YouTube Data API: videos.list + commentThreads.list + channels.list (تقدير محافظ).
    youtube: { callsPerCycle: 3, poll() { /* لا شبكة */ } },
    meta: { callsPerCycle: 1, poll() { /* لا شبكة */ } },
    telegram: { callsPerCycle: 1, poll() { /* لا شبكة */ } },
  };
}

// ---------------------------------------------------------------------------
// flush قابل للحقن (PeriodicFlushScheduler الحقيقي من الاختبار)
// ---------------------------------------------------------------------------
export interface FlushLike {
  register(sink: { id: string; flush: () => void | Promise<void> }): void;
  markDirty(id: string): void;
  start(): void;
  stop(): void;
  flushNow(reason?: string): unknown;
  stats(): { flushes: number };
}

// ---------------------------------------------------------------------------
// محاكاة يوم كامل
// ---------------------------------------------------------------------------
export const HOUR_MS = 60 * 60 * 1000;
export const MIN_MS = 60 * 1000;
export const QUOTA_KEY = 'youtube_quota';
export const LIFE_KEY = 'life';
export const PROBES_KEY = 'probes';
export const CONTROL_KEY = 'control';
export const STATE_KEY = 'state';

export interface IdleSimOptions {
  mode: 'legacy' | 'central';
  clock: FakeClock;
  store: TouchStore;
  clients: VirtualClients;
  flush?: FlushLike;
  durationMs: number;
  pressureLevel?: UsagePressureLevel;
  cadenceMinutes?: number;
  /** عدد قراءات النسخ الاحتياطي (كل 6 ساعات) — قراءة فقط لا تكسر الخمول. */
  drBackupEveryMs?: number;
}

export interface IdleSimResult {
  mode: 'legacy' | 'central';
  durationMs: number;
  touches: StoreTouch[];
  perSource: Array<{ source: string; reads: number; writes: number; total: number }>;
  timers: Array<{ name: string; intervalMs: number; db: boolean }>;
  maxGapMs: number;
  awakeMs: number;
  awakeRatio: number;
  gapsOverIdleMs: number;
  activeHoursMonth: number;
  cuHoursMonth: number;
}

interface WatcherModel {
  id: 'youtube' | 'meta' | 'telegram';
  key: string;
  cadenceMs: number;
  state: any;
  memo: CoalesceMemo | undefined;
  lastPollAt: number | null;
  scheduler: WatcherScheduler | null;
}

export function estimateCuHoursMonth(awakeRatio: number, cuSize = 0.25, hoursPerMonth = 730): number {
  return Math.round(awakeRatio * hoursPerMonth * cuSize * 100) / 100;
}

export function runIdleSimulation(opts: IdleSimOptions): IdleSimResult {
  const { mode, clock, store, clients } = opts;
  const duration = Math.max(0, opts.durationMs);
  const level = opts.pressureLevel ?? 'normal';
  const cadenceMs = cadenceMinutesToMs(opts.cadenceMinutes ?? WATCHER_DEFAULT_CADENCE_MINUTES);
  const multiplier = usagePressureIngestIntervalMultiplier(level);

  const pendingStates = new Map<string, unknown>();
  let pendingQuota: any = null;
  let pendingControl = false;
  let quotaState = { day: '2026-12-01', calls: 0 };

  const watchers: WatcherModel[] = (['youtube', 'meta', 'telegram'] as const).map((id) => ({
    id,
    key: id === 'youtube' ? 'watcher_state' : id === 'meta' ? 'meta_polling_state' : 'telegram_polling_state',
    cadenceMs,
    state: { lastPollAt: null, pollCount: 0, lastScanned: null, processed: [], processedWindow: [] as number[], audit: [] as string[], controls: { enabled: true, cadenceMinutes: opts.cadenceMinutes ?? WATCHER_DEFAULT_CADENCE_MINUTES } },
    memo: undefined,
    lastPollAt: null,
    scheduler: null,
  }));

  const recordQuota = () => {
    quotaState = { ...quotaState, calls: quotaState.calls + 1 };
    if (mode === 'legacy') store.write(QUOTA_KEY, { ...quotaState }, 'quota');
    else { pendingQuota = { ...quotaState }; opts.flush?.markDirty('quota'); }
  };

  const persistState = (w: WatcherModel, now: number) => {
    const d = decideCoalescedWrite(w.memo, w.state, now, { volatilePaths: WATCHER_VOLATILE_PATHS });
    if (!d.write) return;
    w.memo = d.memo;
    // الإصلاح: التغيّر الحقيقي (`changed`/`first` = سجل منع التكرار) فوري؛
    // الدفترية (`max_delay`) فقط تُؤجَّل إلى flush المركزي.
    if (mode === 'legacy' || d.reason === 'changed' || d.reason === 'first') store.write(w.key, w.state, w.id + '.state');
    else { pendingStates.set(w.key, w.state); opts.flush?.markDirty('states'); }
  };

  const runCycle = (w: WatcherModel) => {
    const now = clock.now();
    w.lastPollAt = now;
    w.state.lastPollAt = now;
    w.state.pollCount += 1;
    w.state.lastScanned = now;
    // حقول متطايرة تُغيّر البصمة الظاهرة فقط (تُستبعد من بصمة الأهمية).
    w.state.processedWindow.push(now);
    w.state.audit.push('poll_complete');
    clients[w.id].poll();
    if (w.id === 'youtube') for (let i = 0; i < clients.youtube.callsPerCycle; i++) recordQuota();
    persistState(w, now);
  };

  // flush مركزي: life + probes كل دورة، وquota/states إن كانت معلّقة. يحتفظ
  // المعلّق عند الفشل (لا يُسقط بيانات عند رمز 53000).
  if (mode === 'central' && opts.flush) {
    opts.flush.register({ id: 'quota', flush: () => { if (pendingQuota) { try { store.write(QUOTA_KEY, pendingQuota, 'flush:quota'); pendingQuota = null; } catch { /* يبقى معلّقاً */ } } } });
    opts.flush.register({ id: 'life', flush: () => { store.write(LIFE_KEY, { at: clock.now() }, 'flush:life'); } });
    opts.flush.register({ id: 'probes', flush: () => { store.write(PROBES_KEY, { at: clock.now() }, 'flush:probes'); } });
    opts.flush.register({ id: 'states', flush: () => { for (const [k, v] of [...pendingStates]) { try { store.write(k, v, 'flush:' + k); pendingStates.delete(k); } catch { /* يبقى معلّقاً */ } } } });
    opts.flush.register({ id: 'control', flush: () => { if (pendingControl) { try { store.write(CONTROL_KEY, { at: clock.now() }, 'flush:control'); pendingControl = false; } catch { /* يبقى معلّقاً */ } } } });
  }

  // قراءات الإقلاع (مرة واحدة).
  store.read(STATE_KEY, 'boot.read');
  for (const w of watchers) store.read(w.key, 'boot.read');

  // كل مؤقتات الخادم الدورية (وهمية): ما يلمس القاعدة يسجّل باسمه، وما يعمل في
  // الذاكرة (حارس الرموز/مصالحة TikTok/المهام/التنبيه/الدورية/المهندس/التنظيف/
  // الحارس كناري/الحافة) يعمل بلا لمس القاعدة في الخمول.
  const timers: Array<{ name: string; intervalMs: number; db: boolean }> = [];
  const every = (name: string, intervalMs: number, fn: () => void, db: boolean) => {
    timers.push({ name, intervalMs, db });
    clock.setInterval(fn, intervalMs);
  };
  every('dr.backup', opts.drBackupEveryMs ?? 6 * HOUR_MS, () => store.read(STATE_KEY, 'dr.read'), true);
  every('metrics.sync', 6 * HOUR_MS, () => { store.read(STATE_KEY, 'metrics.read'); store.write('metrics', { at: clock.now() }, 'metrics.write'); }, true);
  every('guardian.storage', 6 * HOUR_MS, () => store.read('db_size', 'guardian.size'), true);
  every('guardian.persist', 6 * HOUR_MS, () => store.write('guardian', { at: clock.now() }, 'guardian.persist'), true);
  every('neon.usage', 1 * HOUR_MS, () => store.read('neon_usage', 'neon.read'), true);
  every('tokenKeeper', 15 * MIN_MS, () => { /* تجديد عند الحاجة فقط — لا كتابة في الخمول */ }, false);
  every('tiktokReconcile', 60 * 1000, () => { /* كتابة عند تغيّر فعلي فقط */ }, false);
  every('safeJob', 60 * 1000, () => { /* كتابة عند مهمة جاهزة فقط */ }, false);
  every('jobAutoExecute', 60 * 1000, () => { /* معطَّل افتراضياً */ }, false);
  every('ownerAlert', 60 * 1000, () => { /* بريد كل 30 د — لا كتابة في الخمول */ }, false);
  every('patrol', 30 * 1000, () => { /* في الذاكرة */ }, false);
  every('engineer', 60 * 1000, () => { /* في الذاكرة */ }, false);
  every('proactive', 60 * 1000, () => { /* في الذاكرة */ }, false);
  every('runtimeCleanup', 5 * MIN_MS, () => { /* في الذاكرة */ }, false);
  every('guardian.canary', 30 * MIN_MS, () => { /* في الذاكرة */ }, false);
  every('guardian.edge', 30 * MIN_MS, () => { /* شبكة، لا قاعدة */ }, false);

  // الحياة والفحص: في main كل 10 د كتابة؛ في الوضع المركزي داخل flush الـ15 د.
  if (mode === 'legacy') {
    every('life', 10 * MIN_MS, () => store.write(LIFE_KEY, { at: clock.now() }, 'life'), true);
    every('probes', 10 * MIN_MS, () => store.write(PROBES_KEY, { at: clock.now() }, 'probes'), true);
  } else {
    timers.push({ name: 'life', intervalMs: 15 * MIN_MS, db: true });
    timers.push({ name: 'probes', intervalMs: 15 * MIN_MS, db: true });
  }

  // العقل المركزي: دورة كل 15 د تبدأ عند 90 ثانية من الإقلاع (BRAIN_RUNTIME_BOOT_DELAY_MS).
  // في main تُكتب حالته فوراً (فجوة 90 ثانية عن flush)؛ في PR تُؤجَّل إلى flush المركزي.
  const brainTick = () => {
    if (mode === 'legacy') store.write(CONTROL_KEY, { at: clock.now() }, 'brain');
    else { pendingControl = true; opts.flush?.markDirty('control'); }
  };
  const scheduleBrain = (delayMs: number) => {
    clock.setTimeoutOnce(() => { brainTick(); scheduleBrain(15 * MIN_MS); }, delayMs);
  };
  scheduleBrain(90 * 1000);

  // الجدولة الحقيقية لكل مراقب.
  for (const w of watchers) {
    w.scheduler = createWatcherScheduler({
      setTimer: (fn, ms) => clock.setInterval(fn, ms),
      setTimeoutOnce: (fn, ms) => clock.setTimeoutOnce(fn, ms),
      getCadenceMs: () => Math.max(1, w.cadenceMs * multiplier),
      getRemainingMs: () => {
        const cad = w.cadenceMs * multiplier;
        if (cad <= 0) return 0;
        if (w.lastPollAt == null) return 0;
        return Math.max(0, w.lastPollAt + cad - clock.now());
      },
      isDue: () => w.lastPollAt == null || clock.now() - w.lastPollAt >= w.cadenceMs,
      runCycle: () => runCycle(w),
    });
    w.scheduler.start();
  }
  opts.flush?.start();

  clock.advanceTo(duration);

  for (const w of watchers) w.scheduler?.stop();
  opts.flush?.stop();

  const events = store.touches.map((t) => ({ atMs: t.atMs, id: t.source }));
  const times = events.map((e) => Math.max(0, Math.min(duration, e.atMs))).sort((a, b) => a - b);
  // تحليل الفجوات/الاستيقاظ على كل اللمسات (قراءة أو كتابة تُبقي Neon صاحياً 5 د).
  const idle = 5 * MIN_MS;
  let maxGap = 0, gapsOverIdle = 0, prev = 0;
  for (const t of times) { const g = t - prev; if (g > maxGap) maxGap = g; if (g > idle) gapsOverIdle += 1; prev = t; }
  const tail = duration - prev; if (tail > maxGap) maxGap = tail; if (tail > idle) gapsOverIdle += 1;
  let awake = 0, curStart = -1, curEnd = -1;
  for (const t of times) {
    const s = t, e = Math.min(duration, t + idle);
    if (curStart < 0) { curStart = s; curEnd = e; continue; }
    if (s <= curEnd) { if (e > curEnd) curEnd = e; } else { awake += Math.max(0, curEnd - curStart); curStart = s; curEnd = e; }
  }
  if (curStart >= 0) awake += Math.max(0, curEnd - curStart);
  const awakeRatio = duration > 0 ? Math.min(1, awake / duration) : 0;

  const bySource = new Map<string, { reads: number; writes: number; total: number }>();
  for (const t of store.touches) {
    const rec = bySource.get(t.source) || { reads: 0, writes: 0, total: 0 };
    if (t.kind === 'read') rec.reads += 1; else rec.writes += 1;
    rec.total += 1;
    bySource.set(t.source, rec);
  }
  const perSource = [...bySource.entries()].map(([source, v]) => ({ source, ...v })).sort((a, b) => b.total - a.total);

  return {
    mode,
    durationMs: duration,
    touches: store.touches,
    perSource,
    timers,
    maxGapMs: maxGap,
    awakeMs: awake,
    awakeRatio,
    gapsOverIdleMs: gapsOverIdle,
    activeHoursMonth: Math.round(awakeRatio * 730 * 100) / 100,
    cuHoursMonth: estimateCuHoursMonth(awakeRatio),
  };
}
