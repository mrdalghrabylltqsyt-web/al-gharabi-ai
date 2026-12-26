/**
 * إشارات تجارية حقيقية يقرؤها العقل المركزي (منطق صافٍ بلا شبكة ولا أسرار).
 *
 * لماذا: كان العقل يرى الأعطال وجاهزية البيع والنشر، لكنه لا يرى **المال**: قيمة
 * المبيعات، التكلفة، المصروف، الربح المتحقق، المخزون، ومصدر السعر. فأولوياته كانت
 * تقنية لا تجارية. هذا الملف يحوّل السجلات الحقيقية إلى إشارات واحدة واحدة، وكل
 * إشارة تُعلن:
 *   - `available` — هل الرقم موجود فعلاً في سجل؟
 *   - `verified`  — هل يكفي دليله للحكم عليه (تكلفة مسجّلة، مصطلح سعر محفوظ…)؟
 *   - `sourceId`  — من أين جاء الرقم بالضبط؟
 *   - `reasonAr`  — لماذا هو غير متاح أو غير متحقق.
 *
 * قواعد ملزمة:
 *  - قيمة المبيعات ليست ربحاً، والربح الإجمالي ليس صافياً. صافي الربح يبقى null
 *    حتى تكتمل المدخلات (`buildProfitStatement` يعطي `status='incomplete'`).
 *  - لا يُفترض صفر لشيء لم يُسجَّل: غياب المصروف يعني «غير مسجّل» لا «صفر إنفاق».
 *  - لا يُشتقّ رقم من اسم منتج ولا من نسبة افتراضية غير معتمدة.
 */
import { buildProfitStatement, type ProfitExpense, type ProfitReturnRecord, type ProfitStatement } from '../commercial/profitAccounting';
import { buildCampaignFinance, type CampaignFinanceLine } from '../commercial/campaignAttribution';
import { monthKeyOf, type CommercialSaleRecord } from '../commercial/commercialSales';
import { isValidIqdAmount } from '../commercial/money';
import { priceProvenance } from '../social/priceProvenance';

export type CommercialSignalUnit = 'iqd' | 'count' | 'ratio';

export interface CommercialSignal {
  id: string;
  labelAr: string;
  /** null = لا رقم. لا يُستبدل بصفر. */
  value: number | null;
  unit: CommercialSignalUnit;
  available: boolean;
  verified: boolean;
  sourceId: string | null;
  reasonAr: string;
}

export interface CommercialPriorityHint {
  signalId: string;
  severity: 'critical' | 'warning' | 'info';
  actor: 'brain' | 'engineer' | 'owner' | 'developer';
  titleAr: string;
  whyAr: string;
}

export interface InventorySummary {
  total: number;
  inStock: number;
  outOfStock: number;
  missingPrice: number;
  /** سعر مسجّل لكن شروط تقسيطه غير محفوظة/غير متسقة (لا يُقتبس قسط). */
  priceNeedsApproval: number;
  /** سعر صالح لكن عمره تجاوز حدّ المراجعة. */
  priceStale: number;
  stockUnrecorded: number;
}

export interface CommercialSignalsInput {
  monthKey: string;
  products?: readonly any[];
  sales?: readonly CommercialSaleRecord[];
  expenses?: readonly ProfitExpense[];
  returns?: readonly ProfitReturnRecord[];
  campaigns?: readonly any[];
  nowMs?: number;
}

export interface CommercialSignalsReport {
  monthKey: string;
  signals: CommercialSignal[];
  hints: CommercialPriorityHint[];
  inventory: InventorySummary;
  profit: ProfitStatement;
  campaigns: CampaignFinanceLine[];
  notes: string[];
}

/** إشارة مالية موجبة من سجل موجود؛ القيمة نفسها لا تكفي لإثباتها إن كان مصدرها ناقصاً. */
function signal(input: Omit<CommercialSignal, 'unit'> & { unit?: CommercialSignalUnit }): CommercialSignal {
  return { unit: 'count', ...input } as CommercialSignal;
}

function monthSales(sales: readonly CommercialSaleRecord[], monthKey: string): CommercialSaleRecord[] {
  // مبلغ غير صحيح لا يُجمع: لا يتحوّل رقم فاسد إلى «إيراد».
  return sales.filter((s) => s && monthKeyOf(s.recordedAt) === monthKey && isValidIqdAmount(s.amount));
}

/** مبيعات الشهر بعد المرتجعات غير الملغاة (الملغى بقيد عكسي يبقى في السجل ولا يُخصم). */
function returnsAppliedTo(sales: readonly CommercialSaleRecord[], returns: readonly ProfitReturnRecord[]): number {
  const ids = new Set(sales.map((s) => String(s.id)));
  return returns
    .filter((r) => r && ids.has(String(r.saleId)) && !r.voidedAt)
    .reduce((sum, r) => sum + Number(r.amount), 0);
}

function summarizeInventory(products: readonly any[], nowMs: number): InventorySummary {
  const out: InventorySummary = { total: products.length, inStock: 0, outOfStock: 0, missingPrice: 0, priceNeedsApproval: 0, priceStale: 0, stockUnrecorded: 0 };
  for (const p of products) {
    if (!p) continue;
    if (typeof p.inStock === 'boolean') { if (p.inStock) out.inStock += 1; else out.outOfStock += 1; }
    else out.stockUnrecorded += 1;
    const prov = priceProvenance(p, nowMs);
    if (prov.code === 'price_missing' || prov.code === 'price_unsafe') out.missingPrice += 1;
    else if (prov.code === 'price_stale') { out.priceStale += 1; out.priceNeedsApproval += 1; }
    else if (prov.code === 'terms_contradictory' || (prov.cashQuotable && !prov.installmentQuotable)) out.priceNeedsApproval += 1;
  }
  return out;
}

/**
 * يبني إشارات الشهر من السجلات. لا يقرأ ساعة حقيقية: الزمن يُمرَّر (`nowMs`).
 * مخرجه حتمي لنفس المدخلات.
 */
export function buildCommercialSignals(input: CommercialSignalsInput): CommercialSignalsReport {
  const nowMs = Number.isFinite(input.nowMs) ? Number(input.nowMs) : Date.now();
  const monthKey = String(input.monthKey || '');
  const sales = Array.isArray(input.sales) ? input.sales : [];
  const products = Array.isArray(input.products) ? input.products : [];
  const expenses = Array.isArray(input.expenses) ? input.expenses : [];
  const returns = Array.isArray(input.returns) ? input.returns : [];
  const campaigns = Array.isArray(input.campaigns) ? input.campaigns : [];

  const month = monthSales(sales, monthKey);
  const revenue = month.reduce((sum, s) => sum + Number(s.amount || 0), 0);
  const returnsTotal = returnsAppliedTo(month, returns);
  const netRevenue = revenue - returnsTotal;
  const monthExpenses = expenses.filter((e) => e && String(e.month) === monthKey && !e.voidedAt);
  const recordedExpenses = monthExpenses.reduce((sum, e) => sum + Number(e.amount || 0), 0);
  const statement = buildProfitStatement({ monthKey, sales, products, expenses, returns });
  const inventory = summarizeInventory(products, nowMs);
  const campaignLines = buildCampaignFinance({
    campaigns, sales, expenses, returns, products, monthKey: monthKey || undefined,
  });

  // «صافي الربح» لا يُعلن بلا مصروف مسجّل: غياب السجل لا يثبت صفر إنفاق.
  // (الربح الإجمالي يبقى صالحاً لأنه لا يخصم المصروف.)
  const expensesRecorded = monthExpenses.length > 0;
  const costsComplete = statement.lines.length > 0 && statement.lines.every((l) => l.costStatus === 'recorded');
  const netVerified = statement.status === 'verified' && expensesRecorded;
  const netReasonAr = statement.totals.netProfit === null
    ? `غير مؤكد: ${statement.missingInputs.map((m) => m.detailAr).slice(0, 3).join(' | ')}`
    : !expensesRecorded
      ? 'التكاليف مسجّلة لكن لا مصروف مسجّل لهذا الشهر — غياب السجل لا يُثبت صفر إنفاق، فلا يُعلن صافٍ.'
      : 'صافي متحقق بعد التكاليف والمرتجعات والمصروفات.';

  const verifiedSales = month.filter((s) => s.campaignAttribution === 'verified').length;
  const ownerAssertedSales = month.filter((s) => s.campaignAttribution === 'owner_asserted').length;
  const unattributedSales = month.length - verifiedSales - ownerAssertedSales;
  const campaignsWithSpendNoSales = campaignLines.filter((l) => l.recordedSpend > 0 && l.netRevenue === 0);
  const attributedRevenue = campaignLines.reduce((sum, l) => sum + l.verified.value + l.ownerAsserted.value, 0);
  const recordedSpend = campaignLines.reduce((sum, l) => sum + l.recordedSpend, 0);

  const signals: CommercialSignal[] = [
    signal({
      id: 'sales.revenue.month', labelAr: 'قيمة المبيعات المسجّلة هذا الشهر', value: revenue, unit: 'iqd',
      available: true, verified: true, sourceId: 'commercialSales',
      reasonAr: 'مجموع مبالغ صفقات مسجّلة (عقد بيع) — ليست ربحاً.',
    }),
    signal({
      id: 'sales.net_revenue.month', labelAr: 'الإيراد بعد المرتجعات غير الملغاة', value: netRevenue, unit: 'iqd',
      available: true, verified: true, sourceId: 'commercialSales+profitReturns',
      reasonAr: returnsTotal > 0 ? `خُصم ${returnsTotal} د.ع مرتجعات سارية.` : 'لا مرتجع ساري هذا الشهر (ليس افتراضاً: يقرأ السجل).',
    }),
    signal({
      id: 'sales.count.month', labelAr: 'عدد الصفقات المسجّلة هذا الشهر', value: month.length,
      available: true, verified: true, sourceId: 'commercialSales', reasonAr: 'عدد سجلات البيع الحقيقية.',
    }),
    signal({
      id: 'returns.month.amount', labelAr: 'المرتجعات السارية هذا الشهر', value: returnsTotal, unit: 'iqd',
      available: true, verified: true, sourceId: 'profitReturns', reasonAr: 'المرتجع الملغى بقيد عكسي لا يُخصم.',
    }),
    signal({
      id: 'expenses.month.recorded', labelAr: 'المصروفات المسجّلة هذا الشهر', value: monthExpenses.length ? recordedExpenses : null, unit: 'iqd',
      available: monthExpenses.length > 0, verified: monthExpenses.length > 0, sourceId: monthExpenses.length ? 'profitExpenses' : null,
      reasonAr: monthExpenses.length ? 'مصروفات مسجّلة بقيد (الملغى مستبعد).' : 'لا مصروف مسجّل — غيابه لا يثبت صفر إنفاق.',
    }),
    signal({
      id: 'profit.gross.month', labelAr: 'الربح الإجمالي ضمن الصفقات ذات تكلفة معروفة', value: statement.totals.grossProfitKnownScope, unit: 'iqd',
      available: statement.totals.grossProfitKnownScope !== null,
      verified: costsComplete,
      sourceId: costsComplete ? 'profitStatement' : null,
      reasonAr: statement.totals.grossProfitKnownScope === null
        ? 'لا تكلفة شراء مسجّلة لأي صفقة — لا ربح إجمالي.'
        : statement.status === 'verified' ? 'كل التكاليف والمصروفات مسجّلة.' : 'جزئي: بعض التكاليف/المصروفات ناقصة — ليس صافياً.',
    }),
    signal({
      id: 'profit.net.month', labelAr: 'صافي ربح الشهر', value: netVerified ? statement.totals.netProfit : null, unit: 'iqd',
      available: netVerified, verified: netVerified, sourceId: netVerified ? 'profitStatement' : null,
      reasonAr: netReasonAr,
    }),
    signal({
      id: 'inventory.total', labelAr: 'منتجات مسجّلة', value: inventory.total, available: true, verified: true, sourceId: 'workspace.products', reasonAr: 'عدد سجلات المنتجات.',
    }),
    signal({
      id: 'inventory.out_of_stock', labelAr: 'منتجات غير متوفرة', value: inventory.outOfStock, available: true, verified: true, sourceId: 'workspace.products:inStock',
      reasonAr: 'حقل `inStock` المسجّل على المنتج — لا يُستنتج من الصورة.',
    }),
    signal({
      id: 'inventory.stock_unrecorded', labelAr: 'منتجات بلا حالة مخزون مسجّلة', value: inventory.stockUnrecorded, available: true, verified: inventory.stockUnrecorded === 0, sourceId: 'workspace.products:inStock',
      reasonAr: inventory.stockUnrecorded === 0 ? 'كل منتج يعلن حالة مخزونه.' : 'غياب `inStock` يعني مخزوناً غير مؤكد — لا يُنشر إعلان توفّر.',
    }),
    signal({
      id: 'inventory.missing_price', labelAr: 'منتجات بلا سعر صالح للاقتباس', value: inventory.missingPrice, available: true, verified: inventory.missingPrice === 0, sourceId: 'priceProvenance',
      reasonAr: inventory.missingPrice === 0 ? 'كل منتج له سعر كاش صالح.' : 'لا يُقتبس سعر منتج بلا سعر مسجّل أو بغير عدد صحيح آمن.',
    }),
    signal({
      id: 'pricing.needs_approval', labelAr: 'منتجات تحتاج اعتماد شروط السعر/التقسيط', value: inventory.priceNeedsApproval, available: true, verified: inventory.priceNeedsApproval === 0, sourceId: 'priceProvenance',
      reasonAr: inventory.priceNeedsApproval === 0 ? 'شروط السعر والتقسيط محفوظة ومتوافقة.' : 'سعر كاش مقتبس لكن القسط غير محفوظ/غير متسق — يحتاج اعتماد المالك.',
    }),
    signal({
      id: 'campaign.recorded_spend.month', labelAr: 'المصروف المسجّل على الحملات', value: campaignLines.length ? recordedSpend : null, unit: 'iqd',
      available: campaignLines.length > 0, verified: campaignLines.length > 0, sourceId: campaignLines.length ? 'profitExpenses:campaignId' : null,
      reasonAr: campaignLines.length ? 'مصروف منسوب بإقرار المالك على حملة.' : 'لا مصروف حملة مسجّل هذا الشهر.',
    }),
    signal({
      id: 'campaign.attributed_revenue.month', labelAr: 'إيراد منسوب للحملات (متحقق + إقرار مالك)', value: campaignLines.length ? attributedRevenue : null, unit: 'iqd',
      available: campaignLines.length > 0, verified: campaignLines.some((l) => l.verified.sales > 0), sourceId: campaignLines.length ? 'commercialSales:campaignId' : null,
      reasonAr: campaignLines.length ? 'متحقق بسلسلة دليل منفصل عن إقرار المالك — لا يُجمعان في رقم واحد.' : 'لا صفقة منسوبة لحملة.',
    }),
    signal({
      id: 'campaign.spend_without_sales', labelAr: 'حملات عليها مصروف وبلا بيع', value: campaignsWithSpendNoSales.length,
      available: true, verified: campaignsWithSpendNoSales.length === 0, sourceId: 'buildCampaignFinance',
      reasonAr: campaignsWithSpendNoSales.length === 0 ? 'لا حملة مسجّلة عليها مصروف بلا بيع.' : `حملات: ${campaignsWithSpendNoSales.map((l) => l.campaignName || l.campaignId).slice(0, 4).join('، ')}`,
    }),
    signal({
      id: 'sales.attribution.verified', labelAr: 'صفقات بسلسلة دليل متحققة', value: verifiedSales, available: true, verified: true, sourceId: 'commercialSales:campaignAttribution', reasonAr: 'سلسلة منشور→تعليق→lead→بيع محفوظة وقت التسجيل.',
    }),
    signal({
      id: 'sales.attribution.unattributed', labelAr: 'صفقات بلا إسناد حملة', value: unattributedSales, available: true, verified: true, sourceId: 'commercialSales:campaignAttribution', reasonAr: 'لا دليل حملة ولا اختيار مالك — لا تُشتقّ من اسم المنتج.',
    }),
  ];

  const byId = new Map(signals.map((s) => [s.id, s]));
  const hints: CommercialPriorityHint[] = [];
  const push = (h: CommercialPriorityHint) => hints.push(h);
  if (month.length > 0 && !netVerified) {
    push({
      signalId: 'profit.net.month', severity: 'warning', actor: 'owner',
      titleAr: `ربح ${month.length} صفقة هذا الشهر غير مؤكد`,
      whyAr: netReasonAr,
    });
  }
  if (inventory.priceNeedsApproval > 0) {
    push({
      signalId: 'pricing.needs_approval', severity: 'warning', actor: 'owner',
      titleAr: `${inventory.priceNeedsApproval} منتجاً يحتاج اعتماد شروط السعر/التقسيط`,
      whyAr: 'القسط لا يُقتبس من نسبة افتراضية غير معتمدة — اعتمد النسبة أو اتركه معلّقاً.',
    });
  }
  if (inventory.outOfStock > 0) {
    push({
      signalId: 'inventory.out_of_stock', severity: 'info', actor: 'brain',
      titleAr: `${inventory.outOfStock} منتجاً غير متوفر`,
      whyAr: 'لا يُنشر إعلان توفّر لمنتج غير متوفر — يحوّل العقل المحتوى إلى المتوفر.',
    });
  }
  if (inventory.missingPrice > 0) {
    push({
      signalId: 'inventory.missing_price', severity: 'warning', actor: 'owner',
      titleAr: `${inventory.missingPrice} منتجاً بلا سعر صالح`,
      whyAr: 'أي رد سعري عليها سيُصعَّد بدل الاقتباس — سجّل السعر.',
    });
  }
  if (inventory.priceStale > 0) {
    push({
      signalId: 'inventory.missing_price', severity: 'warning', actor: 'owner',
      titleAr: `${inventory.priceStale} سعراً تجاوز حدّ المراجعة`,
      whyAr: 'السعر القديم لا يُقتبس كأنه مؤكد — راجع السعر الحالي.',
    });
  }
  if (campaignsWithSpendNoSales.length > 0) {
    push({
      signalId: 'campaign.spend_without_sales', severity: 'warning', actor: 'brain',
      titleAr: `${campaignsWithSpendNoSales.length} حملة عليها مصروف وبلا بيع`,
      whyAr: 'راجع الاستهداف/العرض قبل زيادة الإنفاق؛ المصروف مسجّل والبيع غير موجود.',
    });
  }
  if (unattributedSales > 0) {
    push({
      signalId: 'sales.attribution.unattributed', severity: 'info', actor: 'brain',
      titleAr: `${unattributedSales} صفقة بلا إسناد حملة`,
      whyAr: 'بلا إسناد دقيق لا يُقاس أثر الحملات — لا يُخترع إسناد من اسم المنتج.',
    });
  }

  return {
    monthKey,
    signals,
    hints,
    inventory,
    profit: statement,
    campaigns: campaignLines,
    notes: [
      'الإشارات من سجلات حقيقية فقط؛ الغائب يُعلن غير متاح ولا يُقدَّر.',
      'قيمة المبيعات ليست ربحاً، والربح الإجمالي ضمن نطاق معروف ليس صافياً.',
    ],
  };
}

/** بحث سريع عن إشارة بعينها (للاستهلاك في التفويض/الاختبارات). */
export function findSignal(report: CommercialSignalsReport, id: string): CommercialSignal | null {
  return report.signals.find((s) => s.id === id) || null;
}
