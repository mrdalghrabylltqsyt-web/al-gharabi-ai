/**
 * حساب الربح الصادق (قيمة المبيعات ≠ صافي ربح).
 * يثبت: لا صافي ربح بلا تكلفة شراء مسجّلة، والمرتجعات تخفض إيراد صفقتها فقط،
 * والمصروفات تُخصم، والمدخلات غير الصالحة تُعلَن ولا تُحسب، ولا اختراع لأرقام.
 */
import assert from 'node:assert/strict';
import { buildProfitStatement, buildProfitExpense, buildProfitReturn, normalizeProfitExpense, normalizeProfitReturn } from '../commercial/profitAccounting';
import type { CommercialSaleRecord } from '../commercial/commercialSales';

const sale = (id: string, productId: string | null = 'p1', amount = 1_000_000, recordedAt = '2026-12-05T10:00:00Z'): CommercialSaleRecord => ({
  id, sourcePlatform: 'facebook', leadId: 'l1', conversationId: 'c1', customerName: 'زبون', productId, productName: 'ثلاجة', amount, recordedBy: 'owner', recordedAt,
});

// 1) بلا تكلفة شراء ⇒ لا صافي ربح، وحالة incomplete مع سبب صريح.
{
  const statement = buildProfitStatement({ monthKey: '2026-12', sales: [sale('s1')], products: [{ id: 'p1', name: 'ثلاجة', cashPrice: 1_000_000 }] });
  assert.equal(statement.status, 'incomplete');
  assert.equal(statement.totals.netProfit, null, 'لا يُعلن صافٍ بلا تكلفة');
  assert.equal(statement.totals.grossProfitKnownScope, null);
  assert.equal(statement.totals.contractedSales, 1_000_000, 'قيمة المبيعات معلنة كإيراد لا كربح');
  assert.equal(statement.missingInputs.some((m) => m.code === 'cost_missing' && m.saleId === 's1'), true);
  assert.match(statement.note, /ليست صافي ربح/);
}

// 2) كل التكاليف مسجّلة + مصروف ⇒ صافي ربح محسوب بالتسلسل الصحيح.
{
  const statement = buildProfitStatement({
    monthKey: '2026-12',
    sales: [sale('s1', 'p1', 1_000_000)],
    products: [{ id: 'p1', name: 'ثلاجة', cashPrice: 1_000_000, purchaseCost: 700_000 }],
    expenses: [{ id: 'e1', month: '2026-12', amount: 50_000, note: 'إيجار', recordedBy: 'owner', recordedAt: '2026-12-01T00:00:00Z' }],
  });
  assert.equal(statement.status, 'verified');
  assert.equal(statement.lines[0].grossProfit, 300_000);
  assert.equal(statement.totals.netRevenue, 1_000_000);
  assert.equal(statement.totals.knownCosts, 700_000);
  assert.equal(statement.totals.expenses, 50_000);
  assert.equal(statement.totals.netProfit, 250_000, '1,000,000 − 700,000 − 50,000');
  assert.equal(statement.missingInputs.length, 0);
}

// 3) المرتجع يخصم من صفقة واحدة فقط، ولا يتجاوز إيرادها.
{
  const statement = buildProfitStatement({
    monthKey: '2026-12',
    sales: [sale('s1', 'p1', 1_000_000), sale('s2', 'p1', 500_000)],
    products: [{ id: 'p1', purchaseCost: 700_000 }],
    returns: [{ id: 'r1', saleId: 's1', amount: 1_000_000, reason: 'إرجاع', recordedBy: 'owner', recordedAt: '2026-12-10T00:00:00Z' }],
  });
  assert.equal(statement.lines[0].returnedAmount, 1_000_000);
  assert.equal(statement.lines[0].netRevenue, 0);
  assert.equal(statement.lines[1].returnedAmount, 0, 'المرتجع لا يمسّ صفقة أخرى');
  assert.equal(statement.totals.returns, 1_000_000);
  assert.equal(statement.totals.netRevenue, 500_000);
}

// 4) مرتجع لبيعة غير مسجّلة إطلاقاً ⇒ يُعلن؛ ومرتجع لشهر آخر لا يشوّه حكم هذا الشهر.
{
  const statement = buildProfitStatement({
    monthKey: '2026-12',
    sales: [sale('s1', 'p1', 1_000_000)],
    products: [{ id: 'p1', purchaseCost: 700_000 }],
    returns: [{ id: 'r1', saleId: 'missing', amount: 10_000, reason: null, recordedBy: 'owner', recordedAt: '2026-12-10T00:00:00Z' }],
  });
  assert.equal(statement.status, 'incomplete');
  assert.equal(statement.totals.netProfit, null);
  assert.equal(statement.totals.returns, 0);
  assert.equal(statement.missingInputs.some((m) => m.code === 'return_unknown_sale'), true);

  // مرتجع على بيعة الشهر الماضي: يخصّ شهره ولا يمنع تحقق هذا الشهر.
  const otherMonth = buildProfitStatement({
    monthKey: '2026-12',
    sales: [sale('s-nov', 'p1', 500_000, '2026-11-10T10:00:00Z'), sale('s1', 'p1', 1_000_000)],
    products: [{ id: 'p1', purchaseCost: 700_000 }],
    expenses: [{ id: 'e1', month: '2026-12', amount: 50_000, note: 'إعلان', recordedBy: 'owner', recordedAt: '2026-12-01T00:00:00Z' }],
    returns: [{ id: 'r-nov', saleId: 's-nov', amount: 50_000, reason: 'إرجاع', recordedBy: 'owner', recordedAt: '2026-12-02T00:00:00Z' }],
  });
  assert.equal(otherMonth.status, 'verified', JSON.stringify(otherMonth.missingInputs));
  assert.equal(otherMonth.totals.netProfit, 250_000);
  assert.equal(otherMonth.missingInputs.length, 0);
}

// 5) صفقات خارج الشهر لا تدخل القائمة.
{
  const statement = buildProfitStatement({ monthKey: '2026-12', sales: [sale('s1', 'p1', 100, '2026-11-05T10:00:00Z')], products: [] });
  assert.equal(statement.lines.length, 0);
  assert.equal(statement.status, 'incomplete');
  assert.equal(statement.missingInputs[0].code, 'no_sales');
  assert.equal(statement.totals.netProfit, null);
}

// 6) مدخلات غير صالحة تُرفض عند البناء والاسترجاع (لا فيض ولا كسور ولا صفر).
{
  assert.equal(buildProfitExpense({ id: 'e', month: '2026-12', amount: 0, note: 'x', recordedBy: 'o', recordedAt: '' }), null);
  assert.equal(buildProfitExpense({ id: 'e', month: '2026-12', amount: 1.5, note: 'x', recordedBy: 'o', recordedAt: '' }), null);
  assert.equal(buildProfitExpense({ id: 'e', month: '2026-13', amount: 10, note: 'x', recordedBy: 'o', recordedAt: '' }), null);
  assert.equal(buildProfitExpense({ id: 'e', month: '2026-12', amount: 10, note: '', recordedBy: 'o', recordedAt: '' }), null);
  assert.equal(buildProfitReturn({ id: 'r', saleId: '', amount: 10, recordedBy: 'o', recordedAt: '' }), null);
  assert.equal(buildProfitReturn({ id: 'r', saleId: 's1', amount: 1e21, recordedBy: 'o', recordedAt: '' }), null);
  assert.equal(normalizeProfitExpense(null), null);
  assert.equal(normalizeProfitReturn({ saleId: 's1', amount: -5 }), null);
  assert.equal(normalizeProfitExpense({ id: 'e', month: '2026-12', amount: 1_000, note: 'كهرباء', recordedBy: 'o', recordedAt: '' })?.amount, 1_000);
}

// 7) قيمة مبيعات ضخمة غير آمنة لا تُعلن ربحاً (حتى لو التكلفة موجودة).
{
  const statement = buildProfitStatement({ monthKey: '2026-12', sales: [sale('s1', 'p1', 1e21)], products: [{ id: 'p1', purchaseCost: 700_000 }] });
  assert.equal(statement.status, 'incomplete');
  assert.equal(statement.totals.netProfit, null);
}

console.log('PASS honest profit statement (gross sales are never reported as net profit)');

// 8) السلسلة الكاملة: استفسار ← تأهيل ← تفاوض ← اقتراح ← تأكيد المالك ← بيع ← ربح.
{
  const { createCommercialLead, mergeCommercialInteraction, evaluateNegotiation, defaultNegotiationLimits, buildCommercialProposal, confirmCommercialProposal } = await import('../commercial/commercialBrain');
  const { buildCommercialSaleRecord, buildMonthlyCommercialReport } = await import('../commercial/commercialSales');
  const at = '2026-12-02T09:00:00Z';
  const inquiry: any = { externalId: 'evt-9', platform: 'facebook', conversationId: 'th-9', customerName: 'زبون جاد', text: 'شكد قسط الثلاجة؟', at, fromCustomer: true, classification: { isBusinessInquiry: true, intent: 'business_inquiry', topic: 'price', isSpam: false } };
  const lead = createCommercialLead(inquiry);
  assert.equal(lead.stage, 'QUALIFIED', 'الاستفسار الحقيقي يؤهّل الصفقة');
  mergeCommercialInteraction(lead, inquiry);
  const negotiation = evaluateNegotiation({ cashPrice: 1_000_000, requestedDiscountPercent: 3, installmentMonths: 10, limits: defaultNegotiationLimits() });
  assert.equal(negotiation.outcome, 'accept');
  const proposal = buildCommercialProposal({ id: 'prop-9', product: { id: 'p1', name: 'ثلاجة', cashPrice: 1_000_000 }, negotiation, installmentMonths: 10, at });
  assert.ok(proposal);
  const pending = { ...lead, stage: 'PROPOSAL_PENDING' as const, pendingProposal: proposal };
  assert.equal(confirmCommercialProposal({ lead: pending, proposalId: 'prop-9', confirmedBy: 'owner', allowed: false, at }).ok, false, 'بلا إذن لا تأكيد');
  const confirmed = confirmCommercialProposal({ lead: pending, proposalId: 'prop-9', confirmedBy: 'owner', allowed: true, at });
  assert.equal(confirmed.leadStage, 'WON');
  const saleRecord = buildCommercialSaleRecord({ id: 'csale-9', leadId: lead.id, conversationId: lead.conversationId, sourcePlatform: lead.platform, productId: 'p1', productName: 'ثلاجة', amount: confirmed.proposal!.finalPrice, recordedBy: 'owner', recordedAt: '2026-12-03T10:00:00Z' });
  assert.ok(saleRecord);
  const report = buildMonthlyCommercialReport({ monthKey: '2026-12', leads: [{ platform: lead.platform, createdAt: lead.createdAt }], sales: [saleRecord!] });
  assert.equal(report.totals.sales, 1);

  // بلا تكلفة مسجّلة: الربح ليس مؤكداً (ولا يُعرض كأنه كذلك).
  const withoutCost = buildProfitStatement({ monthKey: '2026-12', sales: [saleRecord!], products: [{ id: 'p1', name: 'ثلاجة', cashPrice: 1_000_000 }] });
  assert.equal(withoutCost.status, 'incomplete');
  assert.equal(withoutCost.totals.netProfit, null);

  // بعد تسجيل تكلفة الجهاز والمصروف: الربح يُحسب من بيانات حقيقية.
  const expense = { id: 'e-9', month: '2026-12', amount: 20_000, note: 'إعلان', recordedBy: 'owner', recordedAt: '2026-12-03T11:00:00Z' };
  const priced = buildProfitStatement({ monthKey: '2026-12', sales: [saleRecord!], products: [{ id: 'p1', name: 'ثلاجة', cashPrice: 1_000_000, purchaseCost: 780_000 }], expenses: [expense] });
  assert.equal(priced.status, 'verified', JSON.stringify(priced.missingInputs));
  assert.equal(priced.totals.netProfit, confirmed.proposal!.finalPrice - 780_000 - 20_000);

  // تكلفة مسجّلة بلا مصروف مسجّل ⇒ لا صافي مؤكد (غياب المصروف ليس صفر إنفاق).
  const noExpense = buildProfitStatement({ monthKey: '2026-12', sales: [saleRecord!], products: [{ id: 'p1', purchaseCost: 780_000 }] });
  assert.equal(noExpense.status, 'incomplete');
  assert.equal(noExpense.totals.netProfit, null);
  assert.equal(noExpense.missingInputs.some((m) => m.code === 'expense_missing'), true);

  // مرتجع مسجّل على الصفقة نفسها يخفض ربحها بالقدر المسجّل فقط.
  const withReturn = buildProfitStatement({
    monthKey: '2026-12', sales: [saleRecord!],
    products: [{ id: 'p1', name: 'ثلاجة', purchaseCost: 780_000 }],
    expenses: [expense],
    returns: [{ id: 'ret-9', saleId: 'csale-9', amount: 100_000, reason: 'إرجاع جزئي', recordedBy: 'owner', recordedAt: '2026-12-20T10:00:00Z' }],
  });
  assert.equal(withReturn.totals.netProfit, confirmed.proposal!.finalPrice - 780_000 - 20_000 - 100_000);
}

console.log('PASS full sales cycle: inquiry → qualification → proposal → owner confirmation → sale → verified profit');
