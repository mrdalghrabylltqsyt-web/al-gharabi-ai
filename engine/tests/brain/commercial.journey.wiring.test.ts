/**
 * حكم الرحلة التجارية بالأدلة: منتج → مخزون → سعر → كليشة → اعتماد → نشر →
 * تفاعل → عميل → بيع → ربح → تعلّم.
 *
 * يفشل على أي محاولة إعلان رحلة مكتملة بلا دليل: صورة/منتج وحدها لا تكفي،
 * والاعتماد والنشر بمعرّف مزوّد والبيع والربح كلها شروط.
 */
import assert from 'node:assert/strict';
import { buildJourneyEvidence } from '../../brain/journeyEvidence';
import { resolveProductFromPhoto } from '../../social/productPhotoIntake';

let checks = 0;
const check = (name: string, cond: boolean, detail = '') => {
  checks += 1;
  assert.ok(cond, `${name}${detail ? ` — ${detail}` : ''}`);
};

const NOW = Date.parse('2026-12-26T10:00:00.000Z');
const P = {
  id: 'p1', name: 'سبلت 1.5 طن', category: 'appliances', cashPrice: 500_000, inStock: true,
  specs: ['تبريد 1.5 طن', 'انفرتر'], purchaseCost: 400_000, image: 'https://cdn/p1.jpg',
  installmentMonths: 10, installmentMarkupPercent: 25, installmentMarkupSource: 'owner_recorded',
  installmentPrice: 625_000, monthlyInstallment: 62_500, priceRecordedAt: '2026-12-01T00:00:00.000Z',
};
const POST = { id: 'post1', productId: 'p1', status: 'approved', campaignLink: { campaignId: 'camp1', productId: 'p1' }, history: [{ action: 'approve' }] };
const PUBLISH = { id: 'pub1', postId: 'post1', productId: 'p1', state: 'published', providerPostId: 'fb_123' };
const COMMENT = { id: 'cm1', externalId: 'cm_ext1', postExternalId: 'fb_123', ownedByMe: false, text: 'شكد سعرها؟' };
const LEAD = { id: 'l1', platform: 'facebook', interestedProductId: 'p1', replyTarget: { commentId: 'cm_ext1' }, sourceEventIds: ['comment:cm_ext1'], createdAt: '2026-12-20T08:00:00.000Z' };
const SALE = { id: 's1', sourcePlatform: 'facebook', leadId: 'l1', conversationId: null, customerName: 'زبون', productId: 'p1', productName: 'سبلت 1.5 طن', amount: 500_000, campaignId: 'camp1', campaignAttribution: 'verified' as const, recordedBy: 'owner', recordedAt: '2026-12-21T09:00:00.000Z' };
const EXPENSE = { id: 'e1', month: '2026-12', amount: 25_000, note: 'إعلان', campaignId: 'camp1', campaignAttribution: 'owner_asserted' as const, voidedAt: null, recordedBy: 'owner', recordedAt: '2026-12-21T10:00:00.000Z' };

const full = (over: Record<string, any> = {}) => buildJourneyEvidence({
  productId: 'p1', products: [P], posts: [POST], publishRecords: [PUBLISH], comments: [COMMENT],
  leads: [LEAD], sales: [SALE], expenses: [EXPENSE], returns: [], lessons: [{ id: 'lesson:1', saleId: 's1', campaignId: 'camp1' }],
  nowMs: NOW, ...over,
});

// ── 1) رحلة كاملة بدليل ────────────────────────────────────────────────────
{
  const r = full();
  check('★ الرحلة الكاملة = ready', r.assessment.verdict === 'ready', JSON.stringify(r.assessment.blockers));
  check('★ verifiedEndToEnd صريحة', r.assessment.verifiedEndToEnd === true);
  check('كل المراحل الإحدى عشرة حاضرة', r.stages.length === 11 && r.stages.every((s) => s.verdict === 'ready'));
  check('معرّف المزوّد هو دليل النشر', r.stages.find((s) => s.stage === 'publishing')?.sourceId === 'fb_123');
  check('التعلّم من صفقة مسجّلة', r.stages.find((s) => s.stage === 'learning')?.sourceId === 'lesson:1');
}

// ── 2) لا منتج: كل شيء محجوب ───────────────────────────────────────────────
{
  const r = buildJourneyEvidence({ productId: 'missing', products: [P], nowMs: NOW });
  check('★ منتج غير مسجّل = blocked', r.assessment.verdict === 'blocked');
  check('المرحلة الأولى الحاجزة هي المنتج', r.assessment.blockers[0] === 'product');
  check('الإجراء التالي يسمّي المنتج', /منتج/.test(r.nextActionAr));
}

// ── 3) منتج فقط: لا ادعاء رحلة ─────────────────────────────────────────────
{
  const r = buildJourneyEvidence({ productId: 'p1', products: [P], nowMs: NOW });
  check('منتج مسجّل = ready للمنتج', r.stages.find((s) => s.stage === 'product')?.verdict === 'ready');
  check('★ لا كليشة ⇒ محجوب', r.assessment.verdict === 'blocked' && r.assessment.blockers.includes('draft'));
  check('★ لا نشر ولا بيع ولا ربح', ['publishing', 'sale', 'profit', 'learning'].every((s) => r.assessment.stages[s as any].verdict === 'blocked'));
}

// ── 4) منتج غير متوفر يحجب الإعلان ────────────────────────────────────────
{
  const r = full({ products: [{ ...P, inStock: false }] });
  check('★ عدم التوفر يحجب الرحلة', r.assessment.verdict === 'blocked' && r.assessment.blockers.includes('inventory'));
  check('السبب يذكر عدم التوفر', /غير متوفر/.test(r.stages.find((s) => s.stage === 'inventory')?.reasonAr || ''));
}

// ── 5) سعر كاش بلا شروط تقسيط = غير متحقق لا محجوب ────────────────────────
{
  const r = full({ products: [{ ...P, installmentPrice: undefined, monthlyInstallment: undefined }] });
  check('★ القسط غير المحفوظ = unverified للسعر', r.assessment.stages.pricing.verdict === 'unverified');
  check('السبب يذكر شروط التقسيط', /التقسيط/.test(r.stages.find((s) => s.stage === 'pricing')?.reasonAr || ''));
}

// ── 6) بلا اعتماد مالك: محجوب ─────────────────────────────────────────────
{
  const r = full({ posts: [{ ...POST, status: 'draft', history: [] }] });
  check('★ لا اعتماد = محجوب', r.assessment.verdict === 'blocked' && r.assessment.blockers.includes('approval'));
}

// ── 7) نشر بلا معرّف مزوّد: محجوب ─────────────────────────────────────────
{
  const r = full({ publishRecords: [{ ...PUBLISH, providerPostId: null, state: 'failed' }] });
  check('★ لا معرّف مزوّد = محجوب النشر', r.assessment.blockers.includes('publishing'));
}

// ── 8) تعليق صوت المعرض لا يُحسب تفاعل زبون ───────────────────────────────
{
  const r = full({ comments: [{ ...COMMENT, ownedByMe: true }] });
  check('★ صوت المعرض ليس تفاعل زبون', r.assessment.blockers.includes('engagement'));
}

// ── 9) بيع بلا تكلفة = ربح غير متحقق (لا محجوب) ───────────────────────────
{
  const r = full({ products: [{ ...P, purchaseCost: undefined }] });
  check('★ الربح غير متحقق بلا تكلفة', r.assessment.stages.profit.verdict === 'unverified');
  check('السبب يذكر تكلفة الشراء', /تكلفة/.test(r.stages.find((s) => s.stage === 'profit')?.reasonAr || ''));
  check('الرحلة الإجمالية unverified لا ready', r.assessment.verdict === 'unverified' && r.assessment.verifiedEndToEnd === false);
}

// ── 10) بيع بلا درس = تعلّم غير متحقق لا محجوب ────────────────────────────
{
  const r = full({ lessons: [] });
  check('★ غياب الدرس = unverified', r.assessment.stages.learning.verdict === 'unverified');
  check('الرحلة unverified لا محجوبة', r.assessment.verdict === 'unverified');
}

// ── 11) صورة → منتج: لا تعريف من صورة وحدها ───────────────────────────────
{
  const imageOnly = resolveProductFromPhoto({ products: [P], imageRef: 'p1.jpg', nowMs: NOW });
  check('★ الصورة وحدها لا تعرّف منتجاً', imageOnly.verdict === 'unidentified' && imageOnly.canGenerateDraft === false);
  const noImage = resolveProductFromPhoto({ products: [P], productId: 'p1' });
  check('بلا صورة لا تبدأ الكليشة', noImage.verdict === 'unidentified' && noImage.missing.includes('image'));
  const selected = resolveProductFromPhoto({ products: [P], imageRef: 'p1.jpg', productId: 'p1', nowMs: NOW });
  check('اختيار المالك + سجل مكتمل ⇒ resolved', selected.verdict === 'resolved' && selected.canGenerateDraft === true, JSON.stringify(selected.missing));
  check('الحقائق من السجل نفسه', selected.facts?.cashPrice === 500_000 && selected.facts?.specs.length === 2);
  const mismatch = resolveProductFromPhoto({ products: [P], imageRef: 'p1.jpg', productId: 'p1', modelText: 'غسالة سامسونج 12 كغم', nowMs: NOW });
  check('★ نص موديل يناقض الاختيار = mismatch', mismatch.verdict === 'mismatch' && mismatch.canGenerateDraft === false);
  const byName = resolveProductFromPhoto({ products: [P], imageRef: 'p1.jpg', modelText: 'سبلت 1.5 طن', nowMs: NOW });
  check('نص الموديل يطابق منتجاً واحداً ⇒ resolved', byName.verdict === 'resolved' && byName.determinedBy === 'name_match');
  const unknown = resolveProductFromPhoto({ products: [P], imageRef: 'p1.jpg', modelText: 'مكيف كاريير 3 طن', nowMs: NOW });
  check('★ موديل مجهول لا يُخترع له منتج', unknown.verdict === 'unidentified' || unknown.verdict === 'ambiguous');
  const outOfStock = resolveProductFromPhoto({ products: [{ ...P, inStock: false }], imageRef: 'p1.jpg', productId: 'p1', nowMs: NOW });
  check('★ منتج غير متوفر لا كليشة', outOfStock.verdict === 'resolved' && outOfStock.canGenerateDraft === false && outOfStock.missing.includes('out_of_stock'));
  const noSpecs = resolveProductFromPhoto({ products: [{ ...P, specs: [] }], imageRef: 'p1.jpg', productId: 'p1', nowMs: NOW });
  check('★ مواصفات ناقصة لا تُخترع', noSpecs.canGenerateDraft === false && noSpecs.missing.includes('specs_not_recorded'));
}

console.log(`commercial journey + photo intake checks passed (${checks})`);
