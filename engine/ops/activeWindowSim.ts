/**
 * محاكاة 30 يوماً لنافذة العمل — ساعة وهمية، بلا شبكة وبلا قاعدة حقيقية.
 *
 * تجيب السؤال التشغيلي: كم CU-ساعة تستهلك حوسبة Neon شهرياً داخل النافذة وفي
 * الخمول ومع حركة زبائن مفترضة؟ وما الذي يوقظ الخدمة ليلاً (خارج النافذة)؟
 *
 * النموذج صادق بالحد الأدنى:
 *  - داخل النافذة: flush مركزي كل 15 د (لمسة قاعدة)، مراقبون كل 5 د (نداء منصة
 *    بلا لمسة قاعدة إلا عند تغيّر فعلي)، نسخة احتياطية ومزامنة أرقام كل 6 س.
 *  - خارج النافذة: **لا مؤقّت دوري إطلاقاً**. الوحيد الذي يوقظ الخدمة ويلمس
 *    القاعدة هو webhook زبون وارد — يُعالَج فوراً ويُحفظ (لا يضيع).
 *  - كل لمسة قاعدة تُبقي حوسبة Neon صاحية 5 د (scale-to-zero). CU-ساعة = زمن
 *    الاستيقاظ × 0.25 CU.
 *
 * لا يعتمد على `serverIdleHarness` كي لا يغيّر أرقام اختبار الخمول القائم.
 */

import { isWithinActiveWindow, DEFAULT_ACTIVE_WINDOW, type ActiveWindowConfig } from './activeWindow';

const MIN_MS = 60_000;
const HOUR_MS = 60 * MIN_MS;
const DAY_MS = 24 * HOUR_MS;

export interface SimTouch { atMs: number; source: string; kind: 'db' | 'platform'; inWindow: boolean; }

export interface ActiveWindowSimInput {
  startMs: number;
  days?: number;
  cfg?: ActiveWindowConfig;
  /** لمسة flush المركزي (افتراضياً 15 د) — تُولَّد داخل النافذة فقط. */
  flushEveryMs?: number;
  /** نداء المراقبين للمنصات (افتراضياً 5 د) — داخل النافذة فقط، بلا لمسة قاعدة. */
  watcherEveryMs?: number;
  /** نسخة احتياطية/مزامنة أرقام (افتراضياً 6 س) — داخل النافذة فقط. */
  heavyEveryMs?: number;
  /** عدد رسائل/تعليقات الزبائن الواردة يومياً، موزّعة بانتظام على 24 ساعة. */
  customerPerDay?: number;
  /** مهلة بقاء حوسبة Neon صاحية بعد آخر استعلام (5 د). */
  idleSuspendMs?: number;
  cuSize?: number;
}

export interface ActiveWindowSimResult {
  days: number;
  windowHoursPerDay: number;
  touches: SimTouch[];
  /** لمسات قاعدة داخل/خارج النافذة. */
  dbTouchesInWindow: number;
  dbTouchesOutsideWindow: number;
  /** ما أوقظ القاعدة خارج النافذة مجمّعاً بالمصدر. */
  nightWakeSources: Array<{ source: string; count: number }>;
  awakeHours: number;
  cuHours: number;
  /** نسبة الاستيقاظ من إجمالي الشهر. */
  awakeRatio: number;
  /** ما يوقظ خدمة Render نفسها (keep-alive داخل النافذة + webhooks ليلاً). */
  renderAwakeHours: number;
}

function startOfUtcDay(ms: number): number {
  const d = new Date(ms);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

/** اتحاد نوافذ [لمسة، لمسة + خمول] — زمن بقاء الحوسبة صاحية. */
function awakeMs(times: readonly number[], idleMs: number): number {
  const sorted = [...times].sort((a, b) => a - b);
  let total = 0;
  let curStart = -1;
  let curEnd = -1;
  for (const t of sorted) {
    const s = t;
    const e = t + idleMs;
    if (curStart < 0) { curStart = s; curEnd = e; continue; }
    if (s <= curEnd) { if (e > curEnd) curEnd = e; }
    else { total += Math.max(0, curEnd - curStart); curStart = s; curEnd = e; }
  }
  if (curStart >= 0) total += Math.max(0, curEnd - curStart);
  return total;
}

export function simulateActiveWindowMonth(input: ActiveWindowSimInput): ActiveWindowSimResult {
  const cfg = input.cfg ?? DEFAULT_ACTIVE_WINDOW;
  const days = Math.max(1, Math.floor(input.days ?? 30));
  const durationMs = days * DAY_MS;
  const start = input.startMs;
  const end = start + durationMs;
  const flushEveryMs = Math.max(MIN_MS, input.flushEveryMs ?? 15 * MIN_MS);
  const watcherEveryMs = Math.max(MIN_MS, input.watcherEveryMs ?? 5 * MIN_MS);
  const heavyEveryMs = Math.max(MIN_MS, input.heavyEveryMs ?? 6 * HOUR_MS);
  const customerPerDay = Math.max(0, Math.floor(input.customerPerDay ?? 0));
  const idleMs = Math.max(0, input.idleSuspendMs ?? 5 * MIN_MS);
  const cuSize = input.cuSize && input.cuSize > 0 ? input.cuSize : 0.25;

  const touches: SimTouch[] = [];
  const push = (atMs: number, source: string, kind: 'db' | 'platform') => {
    if (atMs < start || atMs >= end) return;
    touches.push({ atMs, source, kind, inWindow: isWithinActiveWindow(atMs, cfg) });
  };

  for (let day = 0; day < days; day++) {
    const dayStart = startOfUtcDay(start + day * DAY_MS);
    // داخل النافذة فقط: flush + مراقبون + عمل ثقيل.
    for (let t = dayStart; t < dayStart + DAY_MS; t += flushEveryMs) {
      if (isWithinActiveWindow(t, cfg)) push(t, 'flush.central', 'db');
    }
    for (let t = dayStart; t < dayStart + DAY_MS; t += watcherEveryMs) {
      if (isWithinActiveWindow(t, cfg)) push(t, 'watcher.poll', 'platform');
    }
    for (let t = dayStart; t < dayStart + DAY_MS; t += heavyEveryMs) {
      if (isWithinActiveWindow(t, cfg)) { push(t, 'dr.backup', 'db'); push(t, 'metrics.sync', 'db'); }
    }
    // حركة الزبائن: موزّعة بانتظام على 24 ساعة (تقع ليلاً خارج النافذة أيضاً).
    if (customerPerDay > 0) {
      const step = DAY_MS / customerPerDay;
      for (let i = 0; i < customerPerDay; i++) {
        const t = dayStart + Math.floor(i * step + step / 2);
        push(t, 'inbound.webhook', 'db');
      }
    }
  }

  const dbTimes = touches.filter((t) => t.kind === 'db').map((t) => t.atMs);
  const awake = awakeMs(dbTimes, idleMs);
  const windowHoursPerDay = (() => {
    let minutes = 0;
    for (let m = 0; m < 1440; m++) if (isWithinActiveWindow(startOfUtcDay(start) + m * MIN_MS, cfg)) minutes += 1;
    return Math.round((minutes / 60) * 100) / 100;
  })();

  const outside = touches.filter((t) => !t.inWindow);
  const nightMap = new Map<string, number>();
  for (const t of outside) nightMap.set(t.source, (nightMap.get(t.source) || 0) + 1);
  const nightWakeSources = [...nightMap.entries()].map(([source, count]) => ({ source, count })).sort((a, b) => b.count - a.count);

  // Render: يبقى صاحياً داخل النافذة (keep-alive)، وخارجها فقط عند وصول webhook.
  const renderNight = awakeMs(touches.filter((t) => !t.inWindow).map((t) => t.atMs), idleMs);
  const renderAwakeHours = Math.round(((windowHoursPerDay * days * HOUR_MS + renderNight) / HOUR_MS) * 100) / 100;

  return {
    days,
    windowHoursPerDay,
    touches,
    dbTouchesInWindow: touches.filter((t) => t.kind === 'db' && t.inWindow).length,
    dbTouchesOutsideWindow: touches.filter((t) => t.kind === 'db' && !t.inWindow).length,
    nightWakeSources,
    awakeHours: Math.round((awake / HOUR_MS) * 100) / 100,
    cuHours: Math.round((awake / HOUR_MS) * cuSize * 100) / 100,
    awakeRatio: durationMs > 0 ? Math.min(1, awake / durationMs) : 0,
    renderAwakeHours,
  };
}
