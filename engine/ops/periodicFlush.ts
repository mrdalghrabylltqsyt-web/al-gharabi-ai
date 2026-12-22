/**
 * موعد flush مركزي واحد (2026-12-21) — منطق صافٍ قابل للاختبار (بلا شبكة/أسرار).
 *
 * المشكلة: كانت كتابة حصة YouTube تُنفَّذ على **كل** نداء Data API (كل 5 دقائق عبر
 * المراقب)، فتبقى حوسبة Neon مستيقظة دائماً ولا تنام بعد 5 دقائق خمول. القاعدة الآن:
 * كل كتابة/قراءة دورية تُؤجَّل إلى موعد واحد كل 15 دقيقة (`FLUSH_INTERVAL_MS`)، فلا
 * مؤقّتات كتابة متفرقة. الكتابات الحرجة (نشر/رد/قرار المالك/العتبة/تبدّل اليوم/الإغلاق)
 * تبقى فورية وتتجاوز التجميع.
 *
 * هذا الملف لا يلمس القاعدة بنفسه: يستقبل «مصارف» (sinks) كل منها يكتب حالته عبر
 * المحوّل. المؤقّت الواحد يستدعيها؛ والمحوّل يكشف القيمة المتطابقة فلا كتابة فعلية.
 */

/** موعد flush المركزي الموحّد لكل الكتابات/القراءات الدورية. */
export const FLUSH_INTERVAL_MS = 15 * 60 * 1000;

/** عتبة خمول Neon Free الموثّقة (scale-to-zero) — 5 دقائق بلا استعلام. */
export const NEON_IDLE_SUSPEND_MS = 5 * 60 * 1000;

/** الحد الأعلى لنسبة الاستيقاظ المقبولة لاعتبار الجدولة «تسمح بالنوم». */
export const MAX_AWAKE_RATIO_FOR_SLEEP = 0.6;

export interface FlushSink {
  id: string;
  /** يكتب/يقرأ حالة دورية. يجب ألا يرمي؛ التجميع يعزل الأخطاء. */
  flush: () => void | Promise<void>;
}

export interface TimerHandle { clear: () => void; }

export interface PeriodicFlushOptions {
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => TimerHandle;
  intervalMs?: number;
}

export interface PeriodicFlushStats {
  intervalMs: number;
  started: boolean;
  flushes: number;
  lastFlushAt: number | null;
  sinks: string[];
  dirty: string[];
}

/**
 * جدولة flush واحدة: مؤقّت واحد فقط لكل المصارف. `markDirty` للتوثيق/الملاحظة فقط
 * (لا يحجب flush)؛ كل tick يُفرّغ كل المصارف، والمحوّل يكشف القيمة غير المتغيّرة.
 */
export class PeriodicFlushScheduler {
  private readonly now: () => number;
  private readonly setTimer: (fn: () => void, ms: number) => TimerHandle;
  readonly intervalMs: number;
  private readonly sinks = new Map<string, FlushSink>();
  private readonly dirty = new Set<string>();
  private timer: TimerHandle | null = null;
  private started = false;
  private flushes = 0;
  private lastFlushAt: number | null = null;

  constructor(opts: PeriodicFlushOptions = {}) {
    this.now = opts.now ?? (() => Date.now());
    this.setTimer = opts.setTimer ?? ((fn, ms) => {
      const t = setInterval(fn, ms);
      (t as any).unref?.();
      return { clear: () => clearInterval(t) };
    });
    this.intervalMs = opts.intervalMs && opts.intervalMs > 0 ? opts.intervalMs : FLUSH_INTERVAL_MS;
  }

  register(sink: FlushSink): void {
    if (!sink || !sink.id) return;
    this.sinks.set(sink.id, sink);
  }

  markDirty(id: string): void {
    if (id) this.dirty.add(id);
  }

  /** يبدأ المؤقّت الواحد. آمن للاستدعاء المتكرر. */
  start(): void {
    if (this.started) return;
    this.started = true;
    this.timer = this.setTimer(() => { this.flushNow('interval'); }, this.intervalMs);
  }

  /** يوقف المؤقّت (لا flush). */
  stop(): void {
    if (this.timer) { try { this.timer.clear(); } catch { /* تجاهل */ } this.timer = null; }
    this.started = false;
  }

  /**
   * يُفرّغ كل المصارف الآن (تزامنياً من حيث الترتيب؛ المصارف تُنفَّذ دون انتظارها
   * كي لا يُعلّق الإغلاق). يعزل فشل كل مصرف عن الآخر. يُستخدم أيضاً للكتابة الحرجة
   * والإغلاق (يتجاوز انتظار 15 دقيقة).
   */
  flushNow(_reason = 'manual'): { flushed: number } {
    this.flushes += 1;
    this.lastFlushAt = this.now();
    const list = [...this.sinks.values()];
    for (const s of list) {
      try { void s.flush(); } catch { /* مصرف معزول */ }
    }
    this.dirty.clear();
    return { flushed: list.length };
  }

  /**
   * يُفرّغ كل المصارف **وينتظر انتهاءها** بمهلة لكل مصرف. للإغلاق: `flushNow`
   * لا ينتظر، فقد تُغلق قاعدة البيانات قبل أن تكتمل كتابة مصرف جارية.
   */
  async flushAll(_reason = 'manual', timeoutMs = 5_000): Promise<{ flushed: number; failed: string[] }> {
    this.flushes += 1;
    this.lastFlushAt = this.now();
    const list = [...this.sinks.values()];
    const failed: string[] = [];
    await Promise.all(list.map(async (s) => {
      let timer: any = null;
      let timedOut = false;
      try {
        await Promise.race([
          Promise.resolve().then(() => s.flush()),
          new Promise<void>((resolve) => { timer = setTimeout(() => { timedOut = true; resolve(); }, Math.max(100, timeoutMs)); }),
        ]);
        if (timedOut) failed.push(s.id);
      } catch { failed.push(s.id); }
      finally { if (timer) clearTimeout(timer); }
    }));
    this.dirty.clear();
    return { flushed: list.length, failed };
  }

  stats(): PeriodicFlushStats {
    return {
      intervalMs: this.intervalMs,
      started: this.started,
      flushes: this.flushes,
      lastFlushAt: this.lastFlushAt,
      sinks: [...this.sinks.keys()],
      dirty: [...this.dirty],
    };
  }
}

// ---------------------------------------------------------------------------
// محاكاة جدولة اللمسات (لساعة وهمية 24 ساعة)
// ---------------------------------------------------------------------------

export interface TouchSource { id: string; everyMs: number; offsetMs?: number; }
export interface TouchEvent { atMs: number; id: string; }

/** يولّد أحداث اللمس الدورية لمصادرها على مدى مدة. */
export function simulatePeriodicTouches(input: {
  durationMs: number;
  sources: readonly TouchSource[];
  startMs?: number;
}): TouchEvent[] {
  const start = input.startMs ?? 0;
  const duration = Math.max(0, Number(input.durationMs) || 0);
  const out: TouchEvent[] = [];
  for (const src of input.sources) {
    const every = Number(src.everyMs);
    if (!Number.isFinite(every) || every <= 0) continue;
    const offset = Number.isFinite(Number(src.offsetMs)) ? Math.max(0, Number(src.offsetMs)) : 0;
    for (let t = offset; t < duration; t += every) out.push({ atMs: start + t, id: src.id });
  }
  return out.sort((a, b) => a.atMs - b.atMs || (a.id < b.id ? -1 : 1));
}

export interface SleepAnalysis {
  durationMs: number;
  touchCount: number;
  /** أكبر فجوة بين لمسة والتي تليها (وتشمل بداية المدة ونهايتها). */
  maxGapMs: number;
  /** عدد الفجوات الأطول من عتبة خمول Neon (5 د). */
  gapsOverIdleMs: number;
  /** الزمن الذي تبقى فيه الحوسبة صاحية (اتحاد نوافذ [لمسة، لمسة+5د]). */
  awakeMs: number;
  awakeRatio: number;
  idleSuspendMs: number;
  /** يسمح بالنوم = توجد فجوة > 5 د ونسبة الاستيقاظ أقل من الحد. */
  passesSleep: boolean;
}

/**
 * يحلّل سلسلة لمسات القاعدة على مدة: الفجوات ونسبة الاستيقاظ (بافتراض أن Neon يبقى
 * صاحياً 5 دقائق بعد كل استعلام ثم ينام).
 */
export function analyzeTouches(
  events: readonly TouchEvent[],
  durationMs: number,
  idleSuspendMs: number = NEON_IDLE_SUSPEND_MS,
): SleepAnalysis {
  const duration = Math.max(0, Number(durationMs) || 0);
  const idle = Math.max(0, Number(idleSuspendMs) || 0);
  const times = events.map((e) => Math.max(0, Math.min(duration, Number(e.atMs) || 0))).sort((a, b) => a - b);
  const touchCount = times.length;

  // الفجوات: من بداية المدة إلى أول لمسة، بين اللمسات، ومن آخر لمسة إلى نهاية المدة.
  let maxGap = 0;
  let gapsOverIdle = 0;
  let prev = 0;
  for (const t of times) {
    const gap = t - prev;
    if (gap > maxGap) maxGap = gap;
    if (gap > idle) gapsOverIdle += 1;
    prev = t;
  }
  const tail = duration - prev;
  if (tail > maxGap) maxGap = tail;
  if (tail > idle) gapsOverIdle += 1;

  // نوافذ الاستيقاظ: اتحاد [t, t+idle] مقصوصة على المدة.
  let awake = 0;
  let curStart = -1;
  let curEnd = -1;
  for (const t of times) {
    const s = t;
    const e = Math.min(duration, t + idle);
    if (curStart < 0) { curStart = s; curEnd = e; continue; }
    if (s <= curEnd) { if (e > curEnd) curEnd = e; }
    else { awake += Math.max(0, curEnd - curStart); curStart = s; curEnd = e; }
  }
  if (curStart >= 0) awake += Math.max(0, curEnd - curStart);
  const awakeRatio = duration > 0 ? Math.min(1, awake / duration) : 0;

  return {
    durationMs: duration,
    touchCount,
    maxGapMs: maxGap,
    gapsOverIdleMs: gapsOverIdle,
    awakeMs: awake,
    awakeRatio,
    idleSuspendMs: idle,
    passesSleep: gapsOverIdle >= 1 && awakeRatio < MAX_AWAKE_RATIO_FOR_SLEEP,
  };
}
