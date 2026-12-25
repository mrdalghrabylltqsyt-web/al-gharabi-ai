import assert from 'node:assert/strict';
import { resolveCampaignAttribution, traceCommentCampaign, buildCampaignFinance } from '../commercial/campaignAttribution';

let passed = 0;
const check = (name: string, cond: boolean) => { assert.ok(cond, name); passed += 1; };

const campaigns = [
  { id: 'camp-1', name: 'حملة الثلاجات' },
  { id: 'camp-2', name: 'حملة الغسالات' },
];
const comments = [{ platform: 'facebook', externalId: 'cm-1', postExternalId: 'fb-post-9' }];
const publishRecords = [{ platform: 'facebook', providerPostId: 'fb-post-9', postId: 'post-1', simulated: false }];
const posts = [
  { id: 'post-1', campaignLink: { campaignId: 'camp-1' } },
  { id: 'post-2', campaignLink: { campaignId: 'camp-2' } },
];
const commentLead = { platform: 'facebook', replyTarget: { commentId: 'cm-1' } };
const messageLead = { platform: 'facebook', replyTarget: { recipientId: 'u-1' } };

// 1) سلسلة الدليل الكاملة => verified
const traced = traceCommentCampaign({ platform: 'facebook', commentExternalId: 'cm-1', comments, publishRecords, posts });
check('سلسلة الدليل تُحل إلى حملة المنشور', traced?.campaignId === 'camp-1' && traced.evidence.postExternalId === 'fb-post-9');
const verified = resolveCampaignAttribution({ platform: 'facebook', lead: commentLead, comments, publishRecords, posts, campaigns });
check('دليل كامل => verified', verified.ok === true && verified.attribution === 'verified' && verified.campaignId === 'camp-1');
check('verified يحمل الدليل', verified.ok === true && verified.evidence?.postId === 'post-1');

// 2) اختيار مالك يخالف الدليل => رفض صريح (لا ترجيح)
const mismatch = resolveCampaignAttribution({ requestedCampaignId: 'camp-2', platform: 'facebook', lead: commentLead, comments, publishRecords, posts, campaigns });
check('تعارض الاختيار مع الدليل => CAMPAIGN_EVIDENCE_MISMATCH', mismatch.ok === false && mismatch.code === 'CAMPAIGN_EVIDENCE_MISMATCH');

// 3) اختيار مالك بلا دليل => owner_asserted
const asserted = resolveCampaignAttribution({ requestedCampaignId: 'camp-2', platform: 'facebook', lead: messageLead, comments, publishRecords, posts, campaigns });
check('اختيار مالك بلا دليل => owner_asserted', asserted.ok === true && asserted.attribution === 'owner_asserted' && asserted.campaignId === 'camp-2');

// 4) لا دليل ولا اختيار => unattributed (ولا اشتقاق من المنتج)
const none = resolveCampaignAttribution({ platform: 'facebook', lead: messageLead, comments, publishRecords, posts, campaigns });
check('بلا دليل ولا اختيار => unattributed', none.ok === true && none.attribution === 'unattributed' && none.campaignId === null);

// 5) حملة غير محفوظة => رفض
const missing = resolveCampaignAttribution({ requestedCampaignId: 'camp-x', platform: 'facebook', lead: messageLead, campaigns });
check('حملة غير موجودة => CAMPAIGN_NOT_FOUND', missing.ok === false && missing.code === 'CAMPAIGN_NOT_FOUND');

// 6) منشور منشور محاكى أو بلا حملة لا يُعد دليلاً
const simulated = resolveCampaignAttribution({
  platform: 'facebook', lead: commentLead, comments, posts, campaigns,
  publishRecords: [{ platform: 'facebook', providerPostId: 'fb-post-9', postId: 'post-1', simulated: true }],
});
check('نشر محاكى ليس دليلاً', simulated.ok === true && simulated.attribution === 'unattributed');
const postWithoutCampaign = resolveCampaignAttribution({
  platform: 'facebook', lead: commentLead, comments, campaigns,
  publishRecords, posts: [{ id: 'post-1' }],
});
check('منشور بلا حملة ليس دليلاً', postWithoutCampaign.ok === true && postWithoutCampaign.attribution === 'unattributed');

// 7) مالية الحملة: فصل متحقق/إقرار، مصروف مسجّل فقط، ولا ربح بلا تكلفة
const sales = [
  { id: 's1', amount: 1_000_000, campaignId: 'camp-1', campaignAttribution: 'verified', productId: 'p1', recordedAt: '2026-12-02T10:00:00.000Z' },
  { id: 's2', amount: 500_000, campaignId: 'camp-1', campaignAttribution: 'owner_asserted', productId: 'p2', recordedAt: '2026-12-03T10:00:00.000Z' },
  { id: 's3', amount: 900_000, campaignId: null, campaignAttribution: 'unattributed', productId: 'p1', recordedAt: '2026-12-04T10:00:00.000Z' },
];
const expenses = [
  { id: 'e1', amount: 200_000, month: '2026-12', campaignId: 'camp-1', recordedAt: '2026-12-03T10:00:00.000Z' },
  { id: 'e2', amount: 50_000, month: '2026-12', campaignId: 'camp-1', recordedAt: '2026-12-03T11:00:00.000Z', voidedAt: '2026-12-04T00:00:00.000Z' },
  { id: 'e3', amount: 70_000, month: '2026-12', campaignId: 'camp-1', recordedAt: '2026-12-05T10:00:00.000Z' },
];
const noCosts = buildCampaignFinance({ campaigns, sales, expenses, returns: [], products: [{ id: 'p1', purchaseCost: 700_000 }], monthKey: '2026-12' });
check('صف واحد للحملة', noCosts.length === 1 && noCosts[0].campaignId === 'camp-1');
check('المتحقق منفصل عن إقرار المالك', noCosts[0].verified.sales === 1 && noCosts[0].ownerAsserted.sales === 1);
check('الصفقة غير المنسوبة لا تدخل الحملة', noCosts[0].netRevenue === 1_500_000);
check('المصروف الملغى مستبعد', noCosts[0].recordedSpend === 270_000);
check('نقص تكلفة p2 => لا ربح', noCosts[0].costStatus === 'missing' && noCosts[0].grossProfit === null && noCosts[0].profitAfterRecordedSpend === null);
check('نقص التكلفة مُعلن', noCosts[0].missingInputs.some((m) => m.includes('تكلفة')));

const withCosts = buildCampaignFinance({
  campaigns, sales, expenses,
  returns: [{ saleId: 's1', amount: 100_000 }],
  products: [{ id: 'p1', purchaseCost: 700_000 }, { id: 'p2', purchaseCost: 300_000 }],
  monthKey: '2026-12',
});
check('المرتجع يُخصم من إيراد الصفقة', withCosts[0].netRevenue === 1_400_000);
check('كل التكاليف مسجّلة => ربح إجمالي', withCosts[0].costStatus === 'recorded' && withCosts[0].grossProfit === 400_000);
check('بعد المصروف المسجّل فقط', withCosts[0].profitAfterRecordedSpend === 130_000);

const otherMonth = buildCampaignFinance({ campaigns, sales, expenses, products: [], monthKey: '2026-11' });
check('شهر آخر لا يسرّب أرقام الشهر', otherMonth.length === 0);

console.log(`PASSED: ${passed} campaign attribution checks (verified vs owner_asserted vs unattributed, finance honesty)`);
