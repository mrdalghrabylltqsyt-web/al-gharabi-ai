/**
 * مبالغ المشروع: دينار عراقي صحيح فقط، بلا كسور ولا قيم غير آمنة.
 *
 * سبب الوجود: مسار تسجيل البيع كان يقبل الكسور والمنطقيات والأعداد خارج المدى
 * الآمن (`Number(true) === 1`) بينما بند الربح يستبعدها كـ`invalid_sale`، فينتج
 * رقمان مختلفان لنفس الشهر من مسارين مالكيين. هنا قاعدة واحدة تُستخدم في
 * البيع والمصروف والمرتجع والتقارير.
 */

/** سقف معلن لكل قيد مالي (د.ع) — يمنع الأرقام الشاذة ويبقي الجمع آمناً. */
export const IQD_MAX_AMOUNT = 1_000_000_000_000;

export type IqdAmountCode =
  | 'AMOUNT_REQUIRED'
  | 'AMOUNT_NOT_NUMERIC'
  | 'AMOUNT_NOT_INTEGER'
  | 'AMOUNT_OUT_OF_RANGE';

export type IqdAmountResult =
  | { ok: true; amount: number }
  | { ok: false; code: IqdAmountCode; detailAr: string };

/** يحذف فواصل الآلاف والفراغات فقط؛ لا يقبل رموزاً ولا كسوراً. */
function digitsOnly(raw: string): string {
  return raw.replace(/[\s,_٬،]/g, '');
}

/**
 * يطبّع مبلغاً من جسم طلب. يرفض boolean وnull والكسور والنصوص غير الرقمية
 * والأعداد خارج المدى الآمن — برمز صريح لكل حالة.
 */
export function normalizeIqdAmount(value: unknown, opts: { min?: number; max?: number } = {}): IqdAmountResult {
  const min = opts.min ?? 1;
  const max = opts.max ?? IQD_MAX_AMOUNT;
  if (value === null || value === undefined || value === '') {
    return { ok: false, code: 'AMOUNT_REQUIRED', detailAr: 'المبلغ مطلوب.' };
  }
  if (typeof value === 'boolean') {
    return { ok: false, code: 'AMOUNT_NOT_NUMERIC', detailAr: 'المبلغ يجب أن يكون رقماً بالدينار العراقي، لا قيمة منطقية.' };
  }
  let numeric: number;
  if (typeof value === 'number') {
    numeric = value;
  } else if (typeof value === 'string') {
    const digits = digitsOnly(value);
    if (!/^\d{1,16}$/.test(digits)) {
      return { ok: false, code: 'AMOUNT_NOT_NUMERIC', detailAr: 'المبلغ يجب أن يكون رقماً صحيحاً بالدينار العراقي (بلا رموز أو كسور).' };
    }
    numeric = Number(digits);
  } else {
    return { ok: false, code: 'AMOUNT_NOT_NUMERIC', detailAr: 'المبلغ يجب أن يكون رقماً بالدينار العراقي.' };
  }
  if (!Number.isFinite(numeric)) {
    return { ok: false, code: 'AMOUNT_NOT_NUMERIC', detailAr: 'المبلغ غير صالح.' };
  }
  if (!Number.isInteger(numeric)) {
    return { ok: false, code: 'AMOUNT_NOT_INTEGER', detailAr: 'المبالغ بالدينار العراقي الصحيح فقط — لا كسور.' };
  }
  if (!Number.isSafeInteger(numeric) || numeric < min || numeric > max) {
    return { ok: false, code: 'AMOUNT_OUT_OF_RANGE', detailAr: `المبلغ خارج المدى المسموح (${min} إلى ${max} د.ع).` };
  }
  return { ok: true, amount: numeric };
}

/** فحص سجل مخزَّن (بلا تحويل نصي) — تقارير وربح وتصفية سجلات قديمة. */
export function isValidIqdAmount(value: unknown, opts: { min?: number; max?: number } = {}): value is number {
  const min = opts.min ?? 1;
  const max = opts.max ?? IQD_MAX_AMOUNT;
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;
}
