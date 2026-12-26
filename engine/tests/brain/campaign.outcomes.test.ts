/**
 * التعلّم من نتيجة الحملة: تفاعل ↛ ربح. يفشل على نظام يفضّل حملة كثيرة التفاعل
 * بلا مبيعات على حملة أقل تفاعلاً وأعلى ربحاً موثّقاً، أو يدّعي ربحاً بلا تكلفة.
 */
import assert from 'node:assert/strict';
import { classifyCampaignOutcomes } from '../../brain/learning/campaignOutcomes';

let checks = 0;
const check = (name: string, cond: boolean, detail = '') => {
  checks += 1;
  assert.ok(cond, `${name}${detail ? ` — ${detail}` : ''}`);
};

const NOW = Date.parse('2026-12-26T12:00:00.000Z');
const MONTH = '2026-12';
const products = [
  { id: 'p1', name: 'سبلت A', cashPrice: 500_000, purchaseCost: 400_000, inStock: true, specs: ['x'] },
  { id: 'p2', name: 'غسالة B', cashPrice: 700_000, purchaseCost: 600_000, inStock: true, specs: ['y'] },
];
const campaigns = [{ id: 'campA', name: 'حملة كثيرة التفاعل' }, { id: 'campB', name: 'حملة أقل تفاعلاً وأربح' }];
const posts = [
  { id: 'postA', productId: 'p1', campaignLink: { campaignId: 'campA', productId: 'p1' } },
  { id: 'postB', productId: 'p2', campaignLink: { campaignId: 'campB', productId: 'p2' } },
];
const publishRecords = [
  { id: 'pubA', postId: 'postA', providerPostId: 'fbA' },
  { id: 'pubB', postId: 'postB', providerPostId: 'fbB' },
];
const performanceRecords = [
  { platform: 'facebook', postExternalId: 'fbA', at: '2026-12-20T18:00:00.000Z', values: { likes: 100, comments: 20, shares: 5, views: 5000 } },
  { platform: 'facebook', postExternalId: 'fbB', at: '2026-12-20T18:30:00.000Z', values: { likes: 4, comments: 1, shares: 0, views: 800 } },
];
const saleB = { id: 'sB', sourcePlatform: 'instagram', leadId: 'lB', conversationId: null, customerName: 'زبون', productId: 'p2', productName: 'غسالة B', amount: 700_000, campaignId: 'campB', campaignAttribution: 'verified' as const, recordedBy: 'owner', recordedAt: '2026-12-22T10:00:00.000Z' };
const expenseB = { id: 'eB', month: MONTH, amount: 20_000, note: 'إعلان B', campaignId: 'campB', campaignAttribution: 'owner_asserted' as const, voidedAt: null, recordedBy: 'owner', recordedAt: '2026-12-22T11:00:00.000Z' };

// ── 1) التفاعل العالي بلا بيع لا يُعدّ نجاحاً ──────────────────────────────
{
  const r = classifyCampaignOutcomes({
    campaigns, posts, publishRecords, performanceRecords, products, sales: [saleB], expenses: [expenseB],
    leads: [{ id: 'lB', platform: 'instagram', createdAt: '2026-12-21T10:00:00.000Z' }], monthKey: MONTH, nowMs: NOW,
  });
  const a = r.outcomes.find((o) => o.campaignId === 'campA')!;
  const b = r.outcomes.find((o) => o.campaignId === 'campB')!;
  check('تفاعل الحملة A مقاس من سجلات الأداء', a.engagement === 125 && a.engagementSource === 'performance_records', `${a.engagement}/${a.engagementSource}`);
  check('★ A: تفاعل بلا بيع', a.classification === 'engagement_without_sales' && a.salesCount === 0 && a.grossProfit === null);
  check('★ B: ربح إجمالي موثّق (إيراد − تكلفة)', b.classification === 'profitable' && b.grossProfit === 100_000, String(b.grossProfit));
  check('ربح إجمالي لكل صفقة', b.profitPerSale === 100_000);
  check('★ المقارنة تفضّل الأربح لا الأكثر تفاعلاً', r.comparison.preferForNextCycleId === 'campB');
  check('★ لا مساواة بين التفاعل والربح', r.comparison.notEquatingEngagementWithProfit === true);
  check('الحكم يسمّي الحملتين بالفرق', /حملة كثيرة التفاعل/.test(r.comparison.verdictAr) && /حملة أقل تفاعلاً وأربح/.test(r.comparison.verdictAr), r.comparison.verdictAr);
  check('★ درس A محفوظ كنتيجة حقيقية', r.lessons.some((l) => l.subject.includes('حملة كثيرة التفاعل') && l.isFact === true && /بلا بيع/.test(l.detail)));
  check('درس B يذكر الربح الموثّق', r.lessons.some((l) => l.subject.includes('حملة أقل تفاعلاً وأربح') && /ربح إجمالي موثّق 100000/.test(l.detail)));
  check('جودة العملاء لكل منصة من سجلات حقيقية', r.platformQuality.find((p) => p.platform === 'instagram')?.sales === 1 && r.platformQuality.find((p) => p.platform === 'instagram')?.grossProfit === 100_000);
}

// ── 2) بيع بلا تكلفة: النتيجة لا تصير حقيقة ربح ───────────────────────────
{
  const r = classifyCampaignOutcomes({
    campaigns: [campaigns[1]], posts: [posts[1]], publishRecords: [publishRecords[1]], performanceRecords,
    products: [{ ...products[1], purchaseCost: undefined }], sales: [saleB], expenses: [expenseB], monthKey: MONTH, nowMs: NOW,
  });
  const b = r.outcomes[0];
  check('★ بلا تكلفة: الربح null', b.grossProfit === null && b.profitPerSale === null);
  check('تصنيف: بيع بلا دليل ربح', b.classification === 'sales_without_profit_evidence');
  check('★ الدرس ليس حقيقة مالية بلا تكلفة', r.lessons[0]?.isFact === false);
  check('★ لا تصويت بحملة أربح بلا دليل', r.comparison.mostProfitableId === null);
}

// ── 3) التوقيت: لا ادعاء بلا عيّنة ────────────────────────────────────────
{
  const few = classifyCampaignOutcomes({ campaigns: [], performanceRecords: performanceRecords.slice(0, 2), nowMs: NOW });
  check('★ عيّنة صغيرة = لا توصية توقيت', few.timing.status === 'insufficient_sample' && few.timing.window === null);
  const many = classifyCampaignOutcomes({
    campaigns: [],
    performanceRecords: Array.from({ length: 6 }, (_, i) => ({ platform: 'facebook', postExternalId: `f${i}`, at: `2026-12-2${i}T18:00:00.000Z`, values: { likes: 10 + i, comments: 1, shares: 0 } })),
    nowMs: NOW,
  });
  check('★ عيّنة كافية: توصية مساءً من البيانات', many.timing.status === 'supported' && many.timing.window === 'evening', JSON.stringify(many.timing));
  check('التوقيت يعلن منطقه وعيّنته', many.timing.sampleSize === 6 && /ملاحظة/.test(many.timing.evidence));
}

// ── 4) لا حملة = لا ادعاء ─────────────────────────────────────────────────
{
  const r = classifyCampaignOutcomes({ campaigns: [], nowMs: NOW });
  check('بلا حملات: لا نتيجة ولا ربح', r.outcomes.length === 0 && r.comparison.mostProfitableId === null);
  check('الحكم يعلن غياب الدليل', /لا حملة بربح موثّق/.test(r.comparison.verdictAr));
}

console.log(`campaign outcomes checks passed (${checks})`);
