/**
 * نافذة العمل اليومية — منطق صافٍ قابل للاختبار (بلا شبكة/ساعة حقيقية).
 *
 * قرار المالك (2026-12-30، Issue #246): الموظف الرقمي يعمل 08:00 → 23:00 بتوقيت
 * بغداد (UTC+3 ثابت، العراق بلا توقيت صيفي) = 05:00 → 20:00 UTC، وينام 23:00 → 08:00.
 * خارجها تنام الخدمة ولا تلمس القاعدة/المنصات، ويُستأنف الصباح بتقرير حقيقي.
 * هذا ملف السياسة الوحيد: كل مؤقّت يسأل `isWithinActiveWindow` قبل أي عمل دوري،
 * و`dailyCycle.ts` يبني عليه آلة الحالة والاستئناف (لا نسخة ثانية للحدود).
 *
 * لماذا بغداد ثابتة +3؟ العراق ألغى التوقيت الصيفي منذ 2008، فالإزاحة ثابتة؛ لا
 * حاجة لمكتبة مناطق زمنية ولا قاعدة IANA. الحدود قابلة للضبط من البيئة للاختبار
 * أو لقرار مالك لاحق، والافتراضي هو النافذة المتفق عليها.
 */

export interface ActiveWindowConfig {
  /** تفعيل النافذة (افتراضياً true). false = الخدمة تعمل 24/7 (للاختبار/الطوارئ فقط). */
  enabled: boolean;
  /** بداية النافذة بالساعة UTC (0–23). الافتراضي 5 (= 08:00 بغداد). */
  startUtcHour: number;
  /** نهاية النافذة بالساعة UTC (1–24). الافتراضي 20 (= 23:00 بغداد). */
  endUtcHour: number;
  /** إزاحة بغداد بالساعات (ثابتة +3). تُستخدم للعرض فقط. */
  baghdadOffsetHours: number;
}

export const ACTIVE_WINDOW_ENV = Object.freeze({
  enabled: 'GHARABI_ACTIVE_WINDOW_ENABLED',
  start: 'GHARABI_ACTIVE_WINDOW_START_UTC',
  end: 'GHARABI_ACTIVE_WINDOW_END_UTC',
});

/** الافتراضي الملزم: 08:00–23:00 بغداد = 05:00–20:00 UTC (نوم 9 ساعات). */
export const DEFAULT_ACTIVE_WINDOW: ActiveWindowConfig = Object.freeze({
  enabled: true,
  startUtcHour: 5,
  endUtcHour: 20,
  baghdadOffsetHours: 3,
});

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/**
 * يقرأ ساعة UTC من `HH` أو `HH:MM` (أو رقم عشري)، ويقرّبها إلى دقيقة كاملة كي
 * يقع حدّ النافذة على دقيقة صحيحة — وإلا فقد يفوته المؤقّت بسبب فرق ثوانٍ بين
 * حساب الحدّ وفحص الدقيقة. الحدود الافتراضية تبقى 5 و21.
 */
function parseUtcHour(raw: unknown, min: number, max: number, fallback: number): number {
  if (raw == null || String(raw).trim() === '') return fallback;
  const text = String(raw).trim();
  let hours: number;
  const clock = /^(\d{1,2}):(\d{2})$/.exec(text);
  if (clock) {
    const h = Number(clock[1]);
    const m = Number(clock[2]);
    if (m > 59 || h > 24) return fallback;
    hours = h + m / 60;
  } else {
    hours = Number(text);
  }
  if (!Number.isFinite(hours)) return fallback;
  hours = Math.round(hours * 60) / 60;
  return Math.min(max, Math.max(min, hours));
}

/** يقرأ الإعداد من البيئة فقط، مع حدود آمنة (قيمة غائبة/خاطئة تعود للافتراضي). */
export function activeWindowConfig(env: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env): ActiveWindowConfig {
  const enabledRaw = String((env as any)?.[ACTIVE_WINDOW_ENV.enabled] ?? '').trim().toLowerCase();
  const enabled = enabledRaw === 'false' || enabledRaw === '0' || enabledRaw === 'off' ? false : true;
  // البداية 24 تعني منتصف الليل (0). النهاية 0 تعني منتصف الليل (24).
  let startUtcHour = parseUtcHour((env as any)?.[ACTIVE_WINDOW_ENV.start], 0, 24, DEFAULT_ACTIVE_WINDOW.startUtcHour);
  if (startUtcHour >= 24) startUtcHour = 0;
  let endUtcHour = parseUtcHour((env as any)?.[ACTIVE_WINDOW_ENV.end], 0, 24, DEFAULT_ACTIVE_WINDOW.endUtcHour);
  if (endUtcHour <= 0) endUtcHour = 24;
  return { enabled, startUtcHour, endUtcHour, baghdadOffsetHours: DEFAULT_ACTIVE_WINDOW.baghdadOffsetHours };
}

function minutesOfDayUtc(nowMs: number): number {
  const d = new Date(nowMs);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}

function startOfUtcDay(nowMs: number): number {
  const d = new Date(nowMs);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

/**
 * هل اللحظة داخل النافذة؟ النهاية حصرية (21:00 UTC ليست داخلة). إن تساوت البداية
 * والنهاية (أو كانت النافذة معطّلة) فالنافذة مفتوحة دائماً.
 */
export function isWithinActiveWindow(nowMs: number, cfg: ActiveWindowConfig = DEFAULT_ACTIVE_WINDOW): boolean {
  if (!cfg.enabled) return true;
  const startMin = (cfg.startUtcHour % 24) * 60;
  const endMin = (cfg.endUtcHour % 24) * 60;
  if (startMin === endMin) return true;
  const m = minutesOfDayUtc(nowMs);
  if (startMin < endMin) return m >= startMin && m < endMin;
  return m >= startMin || m < endMin; // نافذة تعبر منتصف الليل
}

export interface WindowBoundary {
  /** وقت الحد التالي (ms). */
  atMs: number;
  /** true = يفتح النافذة، false = يغلقها. */
  opening: boolean;
}

/**
 * الحد التالي (فتح أو إغلاق) بعد اللحظة المعطاة. يعيد null إن كانت النافذة 24/7.
 * يفحص حدود اليوم واليوم التالي فيغطّي النوافذ التي تعبر منتصف الليل.
 */
export function nextActiveWindowBoundary(nowMs: number, cfg: ActiveWindowConfig = DEFAULT_ACTIVE_WINDOW): WindowBoundary | null {
  if (!cfg.enabled) return null;
  const startHour = cfg.startUtcHour % 24;
  const endHour = cfg.endUtcHour % 24;
  if (startHour === endHour) return null;
  const base = startOfUtcDay(nowMs);
  const candidates: WindowBoundary[] = [];
  for (const dayOffset of [0, 1]) {
    const day = base + dayOffset * DAY_MS;
    for (const [hour, opening] of [[startHour, true], [endHour, false]] as const) {
      const atMs = day + hour * HOUR_MS;
      if (atMs > nowMs) candidates.push({ atMs, opening });
    }
  }
  candidates.sort((a, b) => a.atMs - b.atMs);
  return candidates[0] ?? null;
}

export interface ActiveWindowSnapshot {
  active: boolean;
  startUtcHour: number;
  endUtcHour: number;
  baghdadOffsetHours: number;
  nextBoundaryAtMs: number | null;
  nextBoundaryOpening: boolean | null;
  minutesToBoundary: number | null;
  labelAr: string;
}

/** لقطة للعرض/الصحة (بلا سرّ): هل النافذة مفتوحة، ومتى يتغيّر ذلك. */
export function activeWindowSnapshot(nowMs: number, cfg: ActiveWindowConfig = DEFAULT_ACTIVE_WINDOW): ActiveWindowSnapshot {
  const active = isWithinActiveWindow(nowMs, cfg);
  const b = nextActiveWindowBoundary(nowMs, cfg);
  return {
    active,
    startUtcHour: cfg.startUtcHour,
    endUtcHour: cfg.endUtcHour,
    baghdadOffsetHours: cfg.baghdadOffsetHours,
    nextBoundaryAtMs: b ? b.atMs : null,
    nextBoundaryOpening: b ? b.opening : null,
    minutesToBoundary: b ? Math.max(0, Math.round((b.atMs - nowMs) / 60000)) : null,
    labelAr: describeActiveWindow(cfg),
  };
}

/** وصف عربي صريح للنافذة (بغداد ثم UTC). */
export function describeActiveWindow(cfg: ActiveWindowConfig = DEFAULT_ACTIVE_WINDOW): string {
  const fmtClock = (totalMinutes: number) => {
    const total = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
    return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
  };
  const fmt = (hourUtc: number) => fmtClock((hourUtc + cfg.baghdadOffsetHours) * 60);
  const fmtUtc = (h: number) => fmtClock(h * 60);
  const endBaghdad = fmt(cfg.endUtcHour);
  return `${fmt(cfg.startUtcHour)}–${endBaghdad === '00:00' ? '24:00' : endBaghdad} بتوقيت بغداد (${fmtUtc(cfg.startUtcHour)}–${fmtUtc(cfg.endUtcHour)} UTC)`;
}

/** ساعة بغداد الحالية (HH:MM) — للعرض في سجل الانتقال فقط. */
export function baghdadClock(nowMs: number, cfg: ActiveWindowConfig = DEFAULT_ACTIVE_WINDOW): string {
  const total = ((minutesOfDayUtc(nowMs) + cfg.baghdadOffsetHours * 60) % 1440 + 1440) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}
