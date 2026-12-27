/**
 * حساب الربح الحقيقي للصفقات (Issue: ربط البيع بالربح) — منطق صافٍ قابل للاختبار.
 *
 * القواعد الملزمة:
 *  - قيمة المبيعات ليست ربحاً: الربح لا يُعلن إلا بعد تكلفة شراء الجهاز المسجّلة
 *    والمرتجعات والمصروفات المرتبطة بالشهر.
 *  - غياب أي مدخل (تكلفة جهاز، مصروف) ⇒ `status='incomplete'` و`netProfit=null`
 *    مع قائمة المدخلات الناقصة. لا يُعرض ربح تقديري كأنه مؤكد.
 *  - لا اختراع: كل رقم من سجل حقيقي (بيعة/تكلفة منتج/مرتجع/مصروف مسجّل).
 *  - حتمي بالكامل: بلا شبكة ولا ساعة حقيقية (الزمن يُمرَّر).
 */
import type { CommercialSaleRecord } from './commercialSales';
import { monthKeyOf } from './commercialSales';
import { isValidIqdAmount } from './money';

export type ExpenseAttribution = 'owner_asserted' | 'unattributed';

export interface ProfitExpense {
  id: string;
  /** شهر الاستحقاق YYYY-MM (محلي، يقارن نصياً). */
  month: string;
  amount: number;
  note: string;
  /** حملة المصروف: إقرار المالك فقط (لا دليل إعلاني آلي) — أو غير منسوب. */
  campaignId?: string | null;
  campaignAttribution?: ExpenseAttribution;
  /** مفتاح منع تكرار الطلب نفسه. */
  requestId?: string | null;
  /** إلغاء بقيد عكسي موثّق: لا حذف، ويُستبعد من حساب الشهر. */
  voidedAt?: string | null;
  voidedBy?: string | null;
  voidReason?: string | null;
  recordedBy: string;
  recordedAt: string;
}

export interface ProfitReturnRecord {
  id: string;
  saleId: string;
  amount: number;
  reason: string | null;
  requestId?: string | null;
  /** إلغاء بقيد عكسي موثّق: لا حذف، ويُستبعد من خصم الإيراد. */
  voidedAt?: string | null;
  voidedBy?: string | null;
  voidReason?: string | null;
  recordedBy: string;
  recordedAt: string;
}

export type CostStatus = 'recorded' | 'missing';

export interface ProfitLine {
  saleId: string;
  platform: string;
  productId: string | null;
  productName: string;
  /** قيمة البيع المسجّلة (عقد البيع) قبل المرتجعات. */
  revenue: number;
  returnedAmount: number;
  netRevenue: number;
  /** تكلفة شراء الجهاز المسجّلة على المنتج؛ null = غير مسجّلة. */
  purchaseCost: number | null;
  /** netRevenue − purchaseCost؛ null عند غياب التكلفة (لا تخمين). */
  grossProfit: number | null;
  costStatus: CostStatus;
}

export interface ProfitMissingInput {
  code: 'cost_missing' | 'expense_missing' | 'return_unknown_sale' | 'no_sales' | 'invalid_return' | 'invalid_expense' | 'invalid_sale' | 'over_refund';
  saleId?: string;
  detailAr: string;
}

export interface ProfitStatement {
  month: string;
  currency: 'IQD';
  lines: ProfitLine[];
  totals: {
    salesCount: number;
    /** قيمة المبيعات الموقّعة (ليست ربحاً). */
    contractedSales: number;
    returns: number;
    netRevenue: number;
    /** مجموع تكاليف الأجهزة المعروفة فقط. */
    knownCosts: number;
    /** ربح إجمالي ضمن الصفقات ذات تكلفة معروفة فقط (ليس صافي ربح). */
    grossProfitKnownScope: number | null;
    expenses: number;
    /** مصروفات ومرتجعات ملغاة (قيد عكسي) استُبعدت من الشهر — عدد فقط. */
    voidedExpenses: number;
    voidedReturns: number;
    /** صافي الربح؛ لا يُملأ إلا بحالة verified. */
    netProfit: number | null;
  };
  status: 'verified' | 'incomplete';
  missingInputs: ProfitMissingInput[];
  note: string;
}

const isPositiveSafeInt = (v: unknown): v is number => Number.isSafeInteger(Number(v)) && Number(v) > 0;
const isSafeAmount = (v: unknown): boolean => isValidIqdAmount(v, { min: 0 });

/** مصروف مسجّل: مبلغ موجب صحيح آمن + شهر صحيح + بيان غير فارغ. */
export function buildProfitExpense(input: {
  id: string;
  month: unknown;
  amount: unknown;
  note: unknown;
  campaignId?: unknown;
  requestId?: unknown;
  recordedBy: string;
  recordedAt: string;
}): ProfitExpense | null {
  const month = String(input?.month ?? '').trim();
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return null;
  if (!isPositiveSafeInt(input?.amount)) return null;
  const note = String(input?.note ?? '').trim().slice(0, 200);
  if (!note) return null;
  const campaignId = input.campaignId == null || String(input.campaignId).trim() === '' ? null : String(input.campaignId).trim();
  const requestId = input.requestId == null || String(input.requestId).trim() === '' ? null : String(input.requestId).trim().slice(0, 100);
  return {
    id: String(input.id), month, amount: Number(input.amount), note,
    campaignId,
    campaignAttribution: campaignId ? 'owner_asserted' : 'unattributed',
    requestId,
    voidedAt: null, voidedBy: null, voidReason: null,
    recordedBy: String(input.recordedBy), recordedAt: String(input.recordedAt),
  };
}

/** مرتجع مسجّل: مبلغ موجب صحيح آمن مرتبط ببيعة موجودة. */
export function buildProfitReturn(input: {
  id: string;
  saleId: unknown;
  amount: unknown;
  reason?: unknown;
  requestId?: unknown;
  recordedBy: string;
  recordedAt: string;
}): ProfitReturnRecord | null {
  const saleId = String(input?.saleId ?? '').trim();
  if (!saleId) return null;
  if (!isPositiveSafeInt(input?.amount)) return null;
  const reason = input.reason == null || String(input.reason).trim() === '' ? null : String(input.reason).trim().slice(0, 200);
  const requestId = input.requestId == null || String(input.requestId).trim() === '' ? null : String(input.requestId).trim().slice(0, 100);
  return {
    id: String(input.id), saleId, amount: Number(input.amount), reason, requestId,
    voidedAt: null, voidedBy: null, voidReason: null,
    recordedBy: String(input.recordedBy), recordedAt: String(input.recordedAt),
  };
}

export function normalizeProfitExpense(raw: any): ProfitExpense | null {
  if (!raw || typeof raw !== 'object') return null;
  const base = buildProfitExpense({
    id: String(raw.id ?? ''), month: raw.month, amount: raw.amount, note: raw.note,
    campaignId: raw.campaignId, requestId: raw.requestId,
    recordedBy: String(raw.recordedBy ?? 'unknown'), recordedAt: String(raw.recordedAt ?? ''),
  });
  if (!base) return null;
  // حقول الإلغاء تُحفظ كما هي (لا حذف ولا فقدان أثر).
  return {
    ...base,
    voidedAt: typeof raw.voidedAt === 'string' && raw.voidedAt ? raw.voidedAt : null,
    voidedBy: typeof raw.voidedBy === 'string' && raw.voidedBy ? raw.voidedBy : null,
    voidReason: typeof raw.voidReason === 'string' && raw.voidReason ? raw.voidReason : null,
  };
}

export function normalizeProfitReturn(raw: any): ProfitReturnRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const base = buildProfitReturn({
    id: String(raw.id ?? ''), saleId: raw.saleId, amount: raw.amount, reason: raw.reason, requestId: raw.requestId,
    recordedBy: String(raw.recordedBy ?? 'unknown'), recordedAt: String(raw.recordedAt ?? ''),
  });
  if (!base) return null;
  // حقول الإلغاء تُحفظ كما هي (لا حذف ولا فقدان أثر).
  return {
    ...base,
    voidedAt: typeof raw.voidedAt === 'string' && raw.voidedAt ? raw.voidedAt : null,
    voidedBy: typeof raw.voidedBy === 'string' && raw.voidedBy ? raw.voidedBy : null,
    voidReason: typeof raw.voidReason === 'string' && raw.voidReason ? raw.voidReason : null,
  };
}

/**
 * يبني قائمة ربح الشهر. التكلفة تأتي من سجل المنتج (`purchaseCost`) المرتبط
 * بمعرّف المنتج فقط؛ لا تُشتقّ من سعر البيع ولا من نسبة ثابتة.
 */
export function buildProfitStatement(input: {
  monthKey: string;
  sales: readonly CommercialSaleRecord[];
  products: readonly any[];
  expenses?: readonly ProfitExpense[];
  returns?: readonly ProfitReturnRecord[];
}): ProfitStatement {
  const month = String(input?.monthKey || '');
  const empty: ProfitStatement = {
    month,
    currency: 'IQD',
    lines: [],
    totals: { salesCount: 0, contractedSales: 0, returns: 0, netRevenue: 0, knownCosts: 0, grossProfitKnownScope: null, expenses: 0, voidedExpenses: 0, voidedReturns: 0, netProfit: null },
    status: 'incomplete',
    missingInputs: [{ code: 'no_sales', detailAr: 'لا توجد مبيعات مسجّلة في هذا الشهر — لا يُعلن أي ربح.' }],
    note: 'لا ربح بلا بيانات: قيمة المبيعات ليست صافي ربح.',
  };
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return { ...empty, missingInputs: [{ code: 'no_sales', detailAr: 'شهر غير صالح — لا حساب ولا ادّعاء.' }] };

  const products = Array.isArray(input.products) ? input.products : [];
  const costOf = (productId: string | null): number | null => {
    if (!productId) return null;
    const product = products.find((p: any) => String(p?.id ?? '') === productId);
    if (!product) return null;
    const cost = Number(product?.purchaseCost);
    return Number.isSafeInteger(cost) && cost > 0 ? cost : null;
  };

  const missing: ProfitMissingInput[] = [];
  const monthSales = (Array.isArray(input.sales) ? input.sales : []).filter((sale) => {
    if (monthKeyOf(sale?.recordedAt) !== month) return false;
    // مبلغ غير صحيح آمن لا يدخل الحساب: لا نُعلن ربحاً من رقم فاسد.
    if (!Number.isSafeInteger(Number(sale.amount)) || Number(sale.amount) <= 0) {
      missing.push({ code: 'invalid_sale', saleId: sale?.id, detailAr: 'بيعة بمبلغ غير صالح — لم تُحسب.' });
      return false;
    }
    return true;
  });
  const returns = (Array.isArray(input.returns) ? input.returns : []);
  const allSales = Array.isArray(input.sales) ? input.sales : [];
  const returnsBySale = new Map<string, number>();
  let voidedReturns = 0;
  for (const record of returns) {
    if (!record || typeof record.saleId !== 'string') continue;
    const sale = monthSales.find((s) => s.id === record.saleId);
    // الملغى بقيد عكسي يبقى في السجل ولا يُخصم من الإيراد — يُعدّ فقط ضمن شهر البيع.
    if (record.voidedAt) { if (sale) voidedReturns += 1; continue; }
    if (!sale) {
      // مرتجع على بيعة مسجّلة في شهر آخر يخصّ شهرها: لا يشوّه حكم هذا الشهر.
      if (!allSales.some((s) => s.id === record.saleId)) {
        missing.push({ code: 'return_unknown_sale', saleId: record.saleId, detailAr: 'مرتجع مرتبط ببيعة غير مسجّلة إطلاقاً — لم يُحسب في الإيراد.' });
      }
      continue;
    }
    if (!isPositiveSafeInt(record.amount)) { missing.push({ code: 'invalid_return', saleId: record.saleId, detailAr: 'مرتجع بمبلغ غير صالح — لم يُحسب.' }); continue; }
    returnsBySale.set(record.saleId, (returnsBySale.get(record.saleId) || 0) + Number(record.amount));
  }
  // مرتجع يتجاوز قيمة البيع: يُكشف بدل إخفائه بالقصّ (القصّ يبقى حمايةً للجمع).
  for (const [saleId, refunded] of returnsBySale) {
    const sale = monthSales.find((s) => s.id === saleId);
    if (sale && refunded > Number(sale.amount)) {
      missing.push({ code: 'over_refund', saleId, detailAr: 'مجموع المرتجعات يتجاوز قيمة البيع — راجع السجل.' });
    }
  }

  const lines: ProfitLine[] = monthSales.map((sale) => {
    const revenue = Number(sale.amount);
    const returnedAmount = Math.min(revenue, returnsBySale.get(sale.id) || 0);
    const netRevenue = revenue - returnedAmount;
    const purchaseCost = costOf(sale.productId);
    if (purchaseCost === null) missing.push({ code: 'cost_missing', saleId: sale.id, detailAr: `تكلفة شراء «${sale.productName}» غير مسجّلة — ربح هذه الصفقة غير مؤكد.` });
    return {
      saleId: sale.id,
      platform: sale.sourcePlatform,
      productId: sale.productId,
      productName: sale.productName,
      revenue,
      returnedAmount,
      netRevenue,
      purchaseCost,
      grossProfit: purchaseCost === null ? null : netRevenue - purchaseCost,
      costStatus: purchaseCost === null ? 'missing' : 'recorded',
    };
  });

  const monthExpenses = (input.expenses || []).filter((e) => e && e.month === month);
  const voidedExpenses = monthExpenses.filter((e) => Boolean(e.voidedAt));
  const validExpenses = monthExpenses.filter((e) => {
    if (e.voidedAt) return false;
    if (isSafeAmount(e.amount)) return true;
    missing.push({ code: 'invalid_expense', detailAr: 'مصروف بمبلغ غير صالح — لم يُحسب.' });
    return false;
  });

  const contractedSales = lines.reduce((sum, l) => sum + l.revenue, 0);
  const totalReturns = lines.reduce((sum, l) => sum + l.returnedAmount, 0);
  const netRevenue = contractedSales - totalReturns;
  const knownCosts = lines.reduce((sum, l) => sum + (l.purchaseCost ?? 0), 0);
  const grossProfitKnownScope = lines.some((l) => l.grossProfit !== null) ? lines.reduce((sum, l) => sum + (l.grossProfit ?? 0), 0) : null;
  const expenses = validExpenses.reduce((sum, e) => sum + Number(e.amount), 0);

  const allCostsRecorded = lines.length > 0 && lines.every((l) => l.costStatus === 'recorded');
  // غياب المصروف المسجّل يعني «غير مسجّل» لا «صفر إنفاق»: بلا قيد واحد لا يُعلن صافٍ.
  if (lines.length > 0 && validExpenses.length === 0) {
    missing.push({ code: 'expense_missing', detailAr: 'لا مصروف مسجّل لهذا الشهر — غيابه لا يُثبت صفر إنفاق، فلا يُعلن صافٍ.' });
  }
  const status: ProfitStatement['status'] = allCostsRecorded && missing.length === 0 ? 'verified' : 'incomplete';
  const netProfit = status === 'verified' ? netRevenue - knownCosts - expenses : null;

  return {
    month,
    currency: 'IQD',
    lines,
    totals: { salesCount: lines.length, contractedSales, returns: totalReturns, netRevenue, knownCosts, grossProfitKnownScope, expenses, voidedExpenses: voidedExpenses.length, voidedReturns, netProfit },
    status,
    missingInputs: lines.length === 0 ? [{ code: 'no_sales', detailAr: 'لا توجد مبيعات مسجّلة في هذا الشهر — لا يُعلن أي ربح.' }, ...missing] : missing,
    note: status === 'verified'
      ? 'صافي الربح = الإيراد بعد المرتجعات − تكاليف الأجهزة − المصروفات، وكلها مسجّلة.'
      : 'قيمة المبيعات ليست صافي ربح: بعض المدخلات (تكلفة/مصروف/مرتجع) غير مسجّلة، فلا يُعلن صافٍ.',
  };
}
