/**
 * مصدر سعر المنتج وشروط تقسيطه (Issue #191) — بوابة واحدة قبل أي رد للزبون.
 *
 * القاعدة: لا يُذكر رقم لم يُسجَّل في بيانات المعرض. سعر الكاش يُقتبس فقط إن كان
 * عدداً صحيحاً آمناً ضمن حدود واقعية، والقسط الشهري يُقتبس فقط إن كانت حقول التقسيط
 * **محفوظة على المنتج ومتوافقة** مع المعادلة الواحدة. غياب الحقول يعني أن النسبة
 * الافتراضية (25%) وحدها ستُنتج رقماً — وهذا ممنوع: النسبة الافتراضية ليست سياسة
 * تجارية مؤكدة من المالك، وما يحتاج اعتماده يبقى معلّقاً بلا تخمين.
 *
 * منطق صافٍ بلا شبكة ولا أسرار ولا ساعة حقيقية (الزمن يُمرَّر).
 */
import { computeInstallmentPrice, INSTALLMENT_MARKUP_PERCENT_DEFAULT } from '../../src/utils/installmentPrice';

/** حدود اقتباس سعر الكاش بالدينار العراقي (خارجها = قيمة غير موثوقة لا تُقتبس). */
export const QUOTABLE_CASH_PRICE_MIN = 1_000;
export const QUOTABLE_CASH_PRICE_MAX = 5_000_000_000;
/** أقصى عمر مقبول لسعر مسجّل قبل إعادة المراجعة (بالأيام). */
export const PRICE_STALENESS_MAX_DAYS = 180;

export type PriceProvenanceCode =
  | 'recorded_fields'
  | 'cash_only'
  | 'price_missing'
  | 'price_unsafe'
  | 'price_stale'
  | 'terms_contradictory';

export interface PriceProvenance {
  code: PriceProvenanceCode;
  /** هل يجوز ذكر سعر الكاش للزبون؟ */
  cashQuotable: boolean;
  /** هل يجوز ذكر القسط الشهري للزبون؟ */
  installmentQuotable: boolean;
  /** مصدر نسبة الزيادة المستخدمة في أي حساب (للتشخيص لا للعرض كسياسة). */
  markupSource: 'recorded' | 'default_unconfirmed' | 'none';
  /** عمر السعر بالأيام عند وجود تاريخ تسجيل؛ null = غير مسجّل. */
  ageDays: number | null;
  reasonAr: string;
}

/** سعر كاش صالح للاقتباس: عدد صحيح آمن وضمن حدود واقعية. */
export function isQuotableCashPrice(value: unknown): boolean {
  const n = Number(value);
  return Number.isFinite(n) && Number.isSafeInteger(n) && n >= QUOTABLE_CASH_PRICE_MIN && n <= QUOTABLE_CASH_PRICE_MAX;
}

function recordedMarkup(product: any): { percent: number; source: 'recorded' | 'default_unconfirmed' } {
  const raw = product?.installmentMarkupPercent;
  const n = Number(raw);
  // وسم المصدر المحفوظ يحكم: نسبة حُسبت من الافتراضي 25% تبقى «غير مؤكدة» حتى
  // يسجّل المالك نسبة صريحة، فلا تُعرض لاحقاً كسياسة تجارية معتمدة.
  if (product?.installmentMarkupSource === 'default_unconfirmed') {
    return { percent: Number.isFinite(n) && n >= 0 ? n : INSTALLMENT_MARKUP_PERCENT_DEFAULT, source: 'default_unconfirmed' };
  }
  if (raw !== undefined && raw !== null && raw !== '' && Number.isFinite(n) && n >= 0) return { percent: n, source: 'recorded' };
  return { percent: INSTALLMENT_MARKUP_PERCENT_DEFAULT, source: 'default_unconfirmed' };
}

function recordedMonths(product: any): number | null {
  for (const candidate of [product?.installmentMonths, product?.durationMonths]) {
    const n = Number(candidate);
    if (Number.isInteger(n) && n >= 1 && n <= 60) return n;
  }
  return null;
}

function ageInDays(product: any, nowMs: number): number | null {
  const raw = product?.priceRecordedAt ?? product?.updatedAt;
  if (!raw) return null;
  const t = Date.parse(String(raw));
  if (!Number.isFinite(t)) return null;
  return Math.max(0, Math.floor((nowMs - t) / 86_400_000));
}

const base = (code: PriceProvenanceCode, cashQuotable: boolean, installmentQuotable: boolean, reasonAr: string, markupSource: PriceProvenance['markupSource'], ageDays: number | null): PriceProvenance =>
  ({ code, cashQuotable, installmentQuotable, markupSource, ageDays, reasonAr });

/**
 * يصنّف مصدر سعر المنتج وشروط تقسيطه. `installmentQuotable` لا تصير true إلا
 * بحقول محفوظة متوافقة — لا بحساب من النسبة الافتراضية.
 */
export function priceProvenance(product: any, nowMs: number = Date.now()): PriceProvenance {
  if (!product) return base('price_missing', false, false, 'لا يوجد منتج محدّد — لا يُقتبس أي سعر.', 'none', null);
  if (!isQuotableCashPrice(product?.cashPrice)) {
    const n = Number(product?.cashPrice);
    if (!Number.isFinite(n) || n <= 0) return base('price_missing', false, false, 'سعر الكاش غير مسجّل — لا يُقتبس رقم.', 'none', null);
    return base('price_unsafe', false, false, 'سعر الكاش غير آمن (كسر أو خارج الحدود الواقعية) — لا يُقتبس حتى يُصحّح المالك.', 'none', null);
  }
  const cashPrice = Number(product.cashPrice);
  const markup = recordedMarkup(product);
  const age = ageInDays(product, nowMs);
  if (age !== null && age > PRICE_STALENESS_MAX_DAYS) {
    return base('price_stale', false, false, `سعر مسجّل منذ ${age} يوماً يتجاوز حد ${PRICE_STALENESS_MAX_DAYS} — يُراجع المالك قبل الاقتباس.`, markup.source, age);
  }
  const months = recordedMonths(product);
  const storedPrice = product?.installmentPrice;
  const storedMonthly = product?.monthlyInstallment ?? product?.installmentFrom;
  const hasStoredTerms = storedPrice !== undefined && storedPrice !== null && storedPrice !== ''
    && storedMonthly !== undefined && storedMonthly !== null && storedMonthly !== '';
  if (!hasStoredTerms || months === null) {
    // لا حقول تقسيط محفوظة: سعر الكاش فقط. أي قسط هنا سيُشتق من النسبة الافتراضية.
    return base('cash_only', true, false, 'سعر الكاش مسجّل، لكن شروط التقسيط غير محفوظة على المنتج — القسط يبقى معلّقاً حتى يسجّله المالك.', markup.source, age);
  }
  const computed = computeInstallmentPrice({ cashPrice, installmentMonths: months, installmentMarkupPercent: markup.source === 'recorded' ? markup.percent : undefined });
  const storedIp = Number(storedPrice);
  const storedM = Number(storedMonthly);
  const consistent = computed.ok
    && Number.isSafeInteger(storedIp) && Number.isSafeInteger(storedM)
    && storedIp === computed.installmentPrice && storedM === computed.monthlyInstallment;
  if (!consistent) {
    return base('terms_contradictory', true, false, 'حقول التقسيط المحفوظة تناقض سعر الكاش والمدة — لا يُقتبس قسط حتى تصحيحها.', markup.source, age);
  }
  return base('recorded_fields', true, true, 'سعر الكاش وحقول التقسيط محفوظة على المنتج ومتوافقة مع المعادلة الواحدة.', markup.source, age);
}

/** ملخّص قصير للعرض للمالك (بلا أرقام مُختلقة). */
export function priceProvenanceLabelAr(code: PriceProvenanceCode): string {
  switch (code) {
    case 'recorded_fields': return 'سعر وقسط محفوظان ومتوافقان';
    case 'cash_only': return 'سعر كاش فقط (التقسيط غير محفوظ)';
    case 'price_missing': return 'السعر غير مسجّل';
    case 'price_unsafe': return 'السعر غير آمن';
    case 'price_stale': return 'السعر قديم يحتاج مراجعة';
    case 'terms_contradictory': return 'حقول التقسيط متناقضة';
    default: return 'غير معروف';
  }
}

/** نص سعر الكاش للزبون — أو null إن لم يكن السعر قابلاً للاقتباس. */
export function quotablePriceText(product: any, nowMs: number = Date.now()): string | null {
  const provenance = priceProvenance(product, nowMs);
  if (!provenance.cashQuotable) return null;
  return `${Number(product.cashPrice).toLocaleString('en-US')} د.ع`;
}

/** نص القسط الشهري للزبون — أو null إن لم تكن شروط التقسيط محفوظة ومتوافقة. */
export function quotableMonthlyInstallmentText(product: any, nowMs: number = Date.now()): string | null {
  const provenance = priceProvenance(product, nowMs);
  if (!provenance.installmentQuotable) return null;
  const monthly = Number(product?.monthlyInstallment ?? product?.installmentFrom);
  if (!Number.isSafeInteger(monthly) || monthly <= 0) return null;
  return `${monthly.toLocaleString('en-US')} د.ع`;
}
