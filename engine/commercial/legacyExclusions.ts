/**
 * جرد قراءة فقط للسجلات المالية التاريخية التي لا تمرّ من قواعد التحقق الحالية.
 *
 * سبب الوجود: `normalizeProfitExpense`/`normalizeProfitReturn` تُسقِط عند التحميل أي صف
 * لا يصلح، و`buildProfitStatement` يستبعد البيع بمبلغ غير صحيح — فيبقى أثر ذلك في اللقطة
 * الخام وحدها، ولا يظهر في أي شاشة. هذه الوحدة تقرأ اللقطة كما هي **بلا كتابة** وتسمّي
 * كل صف مستبعد وسببه، فلا يُدّعى «كل السجلات سليمة» ولا تُحذف صفوف بصمت.
 *
 * حدود الصدق: هذا **جرد لما يُستبعد**، ولا يثبت سلامة الصفوف المقبولة ولا يطابقها مع
 * سجلات المعرض — المطابقة الفعلية تحتاج جلسة المالك.
 */
import { normalizeCommercialSaleRecord } from './commercialSales';
import { isValidIqdAmount } from './money';
import { normalizeProfitExpense, normalizeProfitReturn } from './profitAccounting';

export type LegacyExclusionReason =
  | 'record_not_object'
  | 'id_missing'
  | 'month_invalid'
  | 'amount_invalid'
  | 'note_missing'
  | 'sale_id_missing'
  | 'product_name_missing';

export interface LegacyExcludedRow {
  index: number;
  id: string | null;
  month: string | null;
  /** المبلغ كما هو مخزَّن (نص مقصوص) أو نوعه إن لم يكن رقماً/نصاً. */
  amountText: string | null;
  storedAmountType: string;
  reason: LegacyExclusionReason;
  reasonAr: string;
  droppedAtLoad: boolean;
}

export interface LegacyFinanceAudit {
  readOnly: true;
  generatedAt: string;
  totals: {
    expensesStored: number;
    expensesDropped: number;
    returnsStored: number;
    returnsDropped: number;
    salesStored: number;
    salesDropped: number;
    salesExcludedFromAccounting: number;
  };
  droppedExpenses: LegacyExcludedRow[];
  droppedReturns: LegacyExcludedRow[];
  droppedSales: LegacyExcludedRow[];
  salesExcludedFromAccounting: LegacyExcludedRow[];
  truncated: boolean;
  assurance: {
    level: 'listing-only';
    matchedWithShowroomBooks: false;
    notesAr: string[];
  };
}

const REASON_AR: Record<LegacyExclusionReason, string> = {
  record_not_object: 'الصف ليس كائناً مقروءاً (قيمة فارغة/نص/مصفوفة) — لا يمكن اعتماده.',
  id_missing: 'معرّف الصف غائب — لا يمكن تعقّبه ولا إلغاؤه.',
  month_invalid: 'شهر غير صحيح (يلزم YYYY-MM) — لا يدخل حساب أي شهر.',
  amount_invalid: 'مبلغ غير صحيح (يلزم دينار عراقي صحيح موجب) — لا يُحسب ولا يُقتبس.',
  note_missing: 'بيان المصروف غائب — لا يُعتمد قيد بلا سبب.',
  sale_id_missing: 'المرتجع غير مرتبط ببيعة — لا يُخصم من إيراد مجهول.',
  product_name_missing: 'اسم المنتج غائب في سجل البيع — لا صف تقرير بلا منتج.',
};

/**
 * أسباب الإسقاط مطابقة لشروط `buildProfitExpense` حرفياً. تُستخدم للشرح فقط،
 * والحكم النهائي من الدالة المطبِّعة نفسها (انظر `auditLegacyFinanceSnapshot`).
 */
function expenseDropReason(raw: unknown): LegacyExclusionReason | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return 'record_not_object';
  const row = raw as Record<string, unknown>;
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(row.month ?? '').trim())) return 'month_invalid';
  const amount = Number(row.amount);
  if (!Number.isSafeInteger(amount) || amount <= 0) return 'amount_invalid';
  if (!String(row.note ?? '').trim()) return 'note_missing';
  return null;
}

function returnDropReason(raw: unknown): LegacyExclusionReason | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return 'record_not_object';
  const row = raw as Record<string, unknown>;
  if (!String(row.saleId ?? '').trim()) return 'sale_id_missing';
  const amount = Number(row.amount);
  if (!Number.isSafeInteger(amount) || amount <= 0) return 'amount_invalid';
  return null;
}

function saleDropReason(raw: unknown): LegacyExclusionReason | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return 'record_not_object';
  const row = raw as Record<string, unknown>;
  if (typeof row.id !== 'string' || !row.id) return 'id_missing';
  const amount = Number(row.amount);
  if (!Number.isFinite(amount) || amount <= 0) return 'amount_invalid';
  if (!String(row.productName ?? '').trim()) return 'product_name_missing';
  return null;
}

function amountText(value: unknown): { amountText: string | null; storedAmountType: string } {
  if (typeof value === 'number') return { amountText: Number.isFinite(value) ? String(value).slice(0, 40) : null, storedAmountType: 'number' };
  if (typeof value === 'string') return { amountText: value.slice(0, 40), storedAmountType: 'string' };
  return { amountText: null, storedAmountType: value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value };
}

function rowOf(index: number, raw: unknown, reason: LegacyExclusionReason, droppedAtLoad: boolean): LegacyExcludedRow {
  const obj = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const amount = amountText(obj.amount);
  return {
    index,
    id: typeof obj.id === 'string' && obj.id ? obj.id.slice(0, 80) : null,
    month: typeof obj.month === 'string' ? obj.month.slice(0, 20) : null,
    amountText: amount.amountText,
    storedAmountType: amount.storedAmountType,
    reason,
    reasonAr: REASON_AR[reason],
    droppedAtLoad,
  };
}

const DEFAULT_LIMIT = 200;

/**
 * يقرأ اللقطة الخام (كائن مفتاح `commercial`) ويعيد جرداً. لا يعدّل المدخل ولا يكتب.
 * يعيد `null` إن لم تكن هناك لقطة صلبة (تشغيل أول أو تلف) فلا يُختلق جرد فارغ كأنه سليم.
 */
export function auditLegacyFinanceSnapshot(raw: unknown, opts: { limit?: number; nowIso?: string } = {}): LegacyFinanceAudit | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const snapshot = raw as Record<string, unknown>;
  const limit = Math.max(1, Math.min(1000, Number(opts.limit) || DEFAULT_LIMIT));
  const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

  const rawExpenses = list(snapshot.profitExpenses);
  const rawReturns = list(snapshot.profitReturns);
  const rawSales = list(snapshot.sales);

  const droppedExpenses: LegacyExcludedRow[] = [];
  rawExpenses.forEach((row, index) => {
    // الحكم من المطبِّع نفسه، والسبب للشرح فقط — فإن اختلف الاثنان يُعلن السبب الخاص.
    if (normalizeProfitExpense(row)) return;
    droppedExpenses.push(rowOf(index, row, expenseDropReason(row) ?? 'amount_invalid', true));
  });

  const droppedReturns: LegacyExcludedRow[] = [];
  rawReturns.forEach((row, index) => {
    if (normalizeProfitReturn(row)) return;
    droppedReturns.push(rowOf(index, row, returnDropReason(row) ?? 'amount_invalid', true));
  });

  const droppedSales: LegacyExcludedRow[] = [];
  const salesExcluded: LegacyExcludedRow[] = [];
  rawSales.forEach((row, index) => {
    if (!normalizeCommercialSaleRecord(row)) {
      droppedSales.push(rowOf(index, row, saleDropReason(row) ?? 'amount_invalid', true));
      return;
    }
    const amount = Number((row as any).amount);
    // البيع يبقى محمَّلاً لكن التقارير تستبعده: يُعلن هنا لا يُترك صامتاً.
    if (!isValidIqdAmount(amount)) salesExcluded.push(rowOf(index, row, 'amount_invalid', false));
  });

  const cap = (rows: LegacyExcludedRow[]) => rows.slice(0, limit);
  const truncated = [droppedExpenses, droppedReturns, droppedSales, salesExcluded].some((rows) => rows.length > limit);

  return {
    readOnly: true,
    generatedAt: opts.nowIso || new Date().toISOString(),
    totals: {
      expensesStored: rawExpenses.length,
      expensesDropped: droppedExpenses.length,
      returnsStored: rawReturns.length,
      returnsDropped: droppedReturns.length,
      salesStored: rawSales.length,
      salesDropped: droppedSales.length,
      salesExcludedFromAccounting: salesExcluded.length,
    },
    droppedExpenses: cap(droppedExpenses),
    droppedReturns: cap(droppedReturns),
    droppedSales: cap(droppedSales),
    salesExcludedFromAccounting: cap(salesExcluded),
    truncated,
    assurance: {
      level: 'listing-only',
      matchedWithShowroomBooks: false,
      notesAr: [
        'قراءة فقط من اللقطة الخام: لا حذف ولا تعديل ولا تصحيح تلقائي — القرار للمالك.',
        'هذا جرد لما يُستبعد، ولا يثبت سلامة الصفوف المقبولة.',
        'مطابقة الأرقام مع سجلات المعرض تحتاج جلسة المالك؛ لا يُعلن اكتمال التدقيق هنا.',
      ],
    },
  };
}
