/**
 * إشارات العقل التجارية: المال والمخزون والسعر من سجلات حقيقية فقط.
 * يفشل على كود يعلن ربحاً بلا تكلفة، أو يخترع صفراً لمصروف غير مسجّل، أو يقتبس
 * قسطاً من النسبة الافتراضية.
 */
import assert from 'node:assert/strict';
import { buildCommercialSignals, findSignal } from '../../brain/commercialSignals';
import { derivePriorities, buildCentralBrainMandate } from '../../brain/mandate';

let checks = 0;
const check = (name: string, cond: boolean, detail = '') => {
  checks += 1;
  assert.ok(cond, `${name}${detail ? ` — ${detail}` : ''}`);
};

const NOW = Date.parse('2026-12-26T10:00:00.000Z');
const MONTH = '2026-12';
const sale = (over: Record<string, any> = {}) => ({
  id: 's1', sourcePlatform: 'facebook', leadId: 'l1', conversationId: 'c1', customerName: 'زبون',
  productId: 'p1', productName: 'سبلت 1.5 طن', amount: 500_000, campaignId: null,
  campaignAttribution: 'unattributed' as const, requestId: null, recordedBy: 'owner', recordedAt: '2026-12-20T09:00:00.000Z',
  ...over,
});
const product = (over: Record<string, any> = {}) => ({
  id: 'p1', name: 'سبلت 1.5 طن', category: 'appliances', cashPrice: 500_000, inStock: true,
  specs: ['تبريد 1.5 طن', 'انفرتر'], purchaseCost: 400_000,
  installmentMonths: 10, installmentMarkupPercent: 25, installmentMarkupSource: 'owner_recorded',
  installmentPrice: 625_000, monthlyInstallment: 62_500,
  priceRecordedAt: '2026-12-01T00:00:00.000Z', ...over,
});
const expense = (over: Record<string, any> = {}) => ({
  id: 'e1', month: MONTH, amount: 25_000, note: 'إعلان', campaignId: null, campaignAttribution: 'unattributed' as const,
  requestId: null, voidedAt: null, voidedBy: null, voidReason: null, recordedBy: 'owner', recordedAt: '2026-12-21T09:00:00.000Z', ...over,
});

// ── 1) لا بيانات: لا ربح ولا صفر مزعوم ────────────────────────────────────────
{
  const r = buildCommercialSignals({ monthKey: MONTH, nowMs: NOW });
  check('السجل الفارغ: قيمة مبيعات 0 (حقيقة تجميع)', findSignal(r, 'sales.revenue.month')?.value === 0);
  check('★ صافي الربح غير متاح بلا صفقات', findSignal(r, 'profit.net.month')?.available === false);
  check('★ المصروف غير المسجّل لا يصير صفراً', findSignal(r, 'expenses.month.recorded')?.available === false && findSignal(r, 'expenses.month.recorded')?.value === null);
  check('لا توصية ربح بلا صفقة', !r.hints.some((h) => h.signalId === 'profit.net.month'));
}

// ── 2) بيعة بلا تكلفة: الإيراد حقيقة، الربح غير مؤكد ────────────────────────
{
  const r = buildCommercialSignals({
    monthKey: MONTH, nowMs: NOW,
    sales: [sale()], products: [product({ purchaseCost: undefined })],
  });
  check('الإيراد = قيمة البيع المسجّلة', findSignal(r, 'sales.revenue.month')?.value === 500_000);
  const net = findSignal(r, 'profit.net.month');
  check('★ صافي الربح null بلا تكلفة (لا اختراع)', net?.value === null && net?.available === false);
  check('★ صافي الربح غير متحقق', net?.verified === false);
  check('الربح الإجمالي غير متاح بلا تكلفة', findSignal(r, 'profit.gross.month')?.available === false);
  const hint = r.hints.find((h) => h.signalId === 'profit.net.month');
  check('★ توصية للمالك: الربح غير مؤكد بسبب التكلفة', Boolean(hint) && hint!.actor === 'owner' && /تكلفة/.test(hint!.whyAr));
}

// ── 3) تكلفة + مصروف: ربح متحقق ────────────────────────────────────────────
{
  const r = buildCommercialSignals({
    monthKey: MONTH, nowMs: NOW,
    sales: [sale()], products: [product()], expenses: [expense()],
  });
  const net = findSignal(r, 'profit.net.month');
  check('★ صافي الربح متحقق = 500000 − 400000 − 25000', net?.available === true && net?.verified === true && net?.value === 75_000, String(net?.value));
  check('المصروف المسجّل مقروء', findSignal(r, 'expenses.month.recorded')?.value === 25_000);
  check('لا توصية «ربح غير مؤكد» عند اكتمال المدخلات', !r.hints.some((h) => h.signalId === 'profit.net.month'));
}

// ── 3ب) تكلفة مسجّلة بلا مصروف: لا صفر مزعوم ─────────────────────────────
{
  const r = buildCommercialSignals({ monthKey: MONTH, nowMs: NOW, sales: [sale()], products: [product()] });
  const net = findSignal(r, 'profit.net.month');
  check('★ بلا مصروف مسجّل: صافي الربح غير متاح لا صفر إنفاق', net?.available === false && net?.value === null, JSON.stringify(net));
  check('السبب يعلن أن غياب المصروف لا يثبت صفر إنفاق', /لا يُثبت صفر إنفاق/.test(net?.reasonAr || ''), net?.reasonAr);
  check('الربح الإجمالي يبقى متحققاً (لا يخصم المصروف)', findSignal(r, 'profit.gross.month')?.verified === true);
  check('توصية مالك لتسجيل المصروف', r.hints.some((h) => h.signalId === 'profit.net.month' && h.actor === 'owner'));
}

// ── 4) المرتجع: الساري يُخصم والملغى لا ────────────────────────────────────
{
  const base = { monthKey: MONTH, nowMs: NOW, sales: [sale()], products: [product()], expenses: [expense()] };
  const live = buildCommercialSignals({ ...base, returns: [{ id: 'r1', saleId: 's1', amount: 100_000, reason: 'عيب', recordedBy: 'owner', recordedAt: '2026-12-22T00:00:00.000Z' }] });
  check('مرتجع ساري يخفض الإيراد', findSignal(live, 'sales.net_revenue.month')?.value === 400_000 && findSignal(live, 'returns.month.amount')?.value === 100_000);
  const voided = buildCommercialSignals({ ...base, returns: [{ id: 'r1', saleId: 's1', amount: 100_000, reason: 'عيب', voidedAt: '2026-12-23T00:00:00.000Z', voidedBy: 'owner', voidReason: 'خطأ إدخال', recordedBy: 'owner', recordedAt: '2026-12-22T00:00:00.000Z' }] });
  check('★ المرتجع الملغى بقيد عكسي لا يخصم', findSignal(voided, 'sales.net_revenue.month')?.value === 500_000 && findSignal(voided, 'returns.month.amount')?.value === 0);
  check('الملغى لا يغيّر صافي الربح', findSignal(voided, 'profit.net.month')?.value === 75_000);
}

// ── 5) المخزون والسعر ─────────────────────────────────────────────────────
{
  const r = buildCommercialSignals({
    monthKey: MONTH, nowMs: NOW,
    products: [
      product({ id: 'p1' }),
      product({ id: 'p2', name: 'غسالة', cashPrice: null }),
      product({ id: 'p3', name: 'ثلاجة', installmentPrice: undefined, monthlyInstallment: undefined }),
      product({ id: 'p4', name: 'شاشة', inStock: false }),
      product({ id: 'p5', name: 'مكيف قديم', priceRecordedAt: '2025-01-01T00:00:00.000Z' }),
    ],
  });
  check('★ منتج بلا سعر محسوب', r.inventory.missingPrice === 1, String(r.inventory.missingPrice));
  check('★ سعر كاش بلا شروط تقسيط يحتاج اعتماداً', r.inventory.priceNeedsApproval >= 1);
  check('★ السعر القديم يحتاج مراجعة', r.inventory.priceStale === 1);
  check('منتج غير متوفر محسوب', r.inventory.outOfStock === 1);
  check('توصية اعتماد السعر', r.hints.some((h) => h.signalId === 'pricing.needs_approval'));
}

// ── 6) الحملات: مصروف بلا بيع ──────────────────────────────────────────────
{
  const r = buildCommercialSignals({
    monthKey: MONTH, nowMs: NOW,
    sales: [sale({ campaignId: 'camp1', campaignAttribution: 'owner_asserted' })],
    products: [product()], expenses: [expense({ campaignId: 'camp2' })],
    campaigns: [{ id: 'camp1', name: 'حملة أ' }, { id: 'camp2', name: 'حملة ب' }],
  });
  check('حملة عليها مصروف وبلا بيع = 1', findSignal(r, 'campaign.spend_without_sales')?.value === 1);
  check('★ توصية للعقل بإعادة النظر في الحملة', r.hints.some((h) => h.signalId === 'campaign.spend_without_sales' && h.actor === 'brain'));
  check('الصفقة المنسوبة بإقرار المالك ليست متحققة', findSignal(r, 'sales.attribution.verified')?.value === 0 && findSignal(r, 'sales.attribution.unattributed')?.value === 0);
}

// ── 7) الربط بالعقل: الإشارات تصير أولويات ────────────────────────────────
{
  const r = buildCommercialSignals({ monthKey: MONTH, nowMs: NOW, sales: [sale()], products: [product({ purchaseCost: undefined })] });
  const priorities = derivePriorities({ commercial: { monthKey: MONTH, signals: r.signals, hints: r.hints } });
  check('★ الأولوية المالية تظهر في العقل', priorities.some((p) => /ربح/.test(p.title) && p.actor === 'owner'));
  const mandate = buildCentralBrainMandate({ commercial: { monthKey: MONTH, signals: r.signals, hints: r.hints } });
  check('★ التفويض يعلن توفر الإشارات التجارية', (mandate.live as any).commercial.available === true && (mandate.live as any).commercial.signalCount === r.signals.length);
  const empty = buildCentralBrainMandate({});
  check('★ بلا إشارات: «غير متاح» لا صفر', (empty.live as any).commercial.available === false);
}

// ── 8) الحتمية: نفس المدخلات = نفس المخرجات ────────────────────────────────
{
  const input = { monthKey: MONTH, nowMs: NOW, sales: [sale()], products: [product()], expenses: [expense()] };
  check('★ حتمي بالكامل', JSON.stringify(buildCommercialSignals(input)) === JSON.stringify(buildCommercialSignals(input)));
}

// ── 9) لا رقم من مبلغ فاسد ────────────────────────────────────────────────
{
  const r = buildCommercialSignals({ monthKey: MONTH, nowMs: NOW, sales: [sale({ amount: 1234.5 })], products: [product()] });
  check('★ مبلغ كسري لا يصير إيراداً', findSignal(r, 'sales.revenue.month')?.value === 0);
}

console.log(`commercial signals checks passed (${checks})`);
