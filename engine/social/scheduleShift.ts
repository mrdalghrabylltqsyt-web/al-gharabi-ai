/**
 * إزاحة موعد مجدول إلى الأمام حين يكون قد مضى (اعتماد متأخر للمالك).
 *
 * المعنى المخزَّن في المشروع هو **جدار بغداد** (`YYYY-MM-DDTHH:mm`, Asia/Baghdad = +03:00
 * بلا توقيت صيفي منذ 2008)، لا UTC. الدالة تحفظ نفس الساعة المحلية وتزيد أياماً
 * كاملة، ولا تخترع ساعة جديدة ولا تنشر فوراً في وقت غير مخطط.
 */

export const BAGHDAD_OFFSET_MS = 3 * 60 * 60 * 1000;
export const MAX_SHIFT_DAYS = 7;

function wallToEpoch(wall: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(wall);
  if (!m) return NaN;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5])) - BAGHDAD_OFFSET_MS;
}
function epochToWall(epoch: number): string {
  return new Date(epoch + BAGHDAD_OFFSET_MS).toISOString().slice(0, 16);
}

/**
 * يعيد `{ wall, shiftedDays }` — نفس الساعة المحلية في أول يوم مستقبلي.
 * `wall` غير صالح ⇒ `{ wall: null, shiftedDays: 0 }` (لا تخمين).
 */
export function nextFutureWallClock(wall: string, nowMs: number, maxDays = MAX_SHIFT_DAYS): { wall: string | null; shiftedDays: number } {
  const base = wallToEpoch(String(wall || ''));
  if (!Number.isFinite(base)) return { wall: null, shiftedDays: 0 };
  if (base > nowMs) return { wall, shiftedDays: 0 };
  for (let days = 1; days <= maxDays; days += 1) {
    const candidate = base + days * 86_400_000;
    if (candidate > nowMs) return { wall: epochToWall(candidate), shiftedDays: days };
  }
  return { wall: null, shiftedDays: 0 };
}
