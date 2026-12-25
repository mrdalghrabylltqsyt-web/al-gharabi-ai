/**
 * إسناد البيع/المصروف إلى حملة — بثلاث حالات منفصلة، وبالدليل لا بالترجيح.
 *
 * القاعدة الملزمة:
 *   - `verified`: سلسلة دليل حقيقية من معرّفات المزوّد:
 *     lead.replyTarget.commentId → socialComments.externalId → postExternalId
 *     → publishRecords.providerPostId → publishRecords.postId → post.campaignLink.campaignId.
 *   - `owner_asserted`: اختيار المالك الصريح لحملة موجودة، بلا سلسلة دليل مكتملة.
 *   - `unattributed`: لا اختيار ولا دليل — لا يُنسب شيء، ولا يُشتقّ من المنتج.
 *
 * سبب الوجود: لا يوجد في الخادم أي حقل يربط بيعاً أو مصروفاً بحملة، وتقرير الشهر
 * كان يعرض «تحويلاً» من مجاميع غير مترابطة. هذا الملف هو المصدر الوحيد للحكم.
 */
import { isValidIqdAmount } from './money';

export type CampaignAttribution = 'verified' | 'owner_asserted' | 'unattributed';

export interface AttributionEvidence {
  platform: string;
  commentExternalId: string;
  postExternalId: string;
  postId: string;
}

export interface CampaignLike {
  id: string;
  name?: string | null;
  title?: string | null;
}

export interface AttributionLeadLike {
  platform?: string | null;
  replyTarget?: { commentId?: string; recipientId?: string; videoId?: string } | null;
}

export interface ResolveAttributionInput {
  requestedCampaignId?: unknown;
  platform?: string | null;
  lead?: AttributionLeadLike | null;
  comments?: readonly any[];
  publishRecords?: readonly any[];
  posts?: readonly any[];
  campaigns?: readonly CampaignLike[];
}

export interface AttributionDecision {
  attribution: CampaignAttribution;
  campaignId: string | null;
  campaignName: string | null;
  evidence: AttributionEvidence | null;
}

export type AttributionResult =
  | ({ ok: true } & AttributionDecision & { noteAr: string })
  | { ok: false; code: 'CAMPAIGN_INVALID' | 'CAMPAIGN_NOT_FOUND' | 'CAMPAIGN_EVIDENCE_MISMATCH'; detailAr: string };

const norm = (v: unknown): string => String(v == null ? '' : v).trim().toLowerCase();

/** يبحث سلسلة الدليل لتعليق عام فقط؛ رسالة خاصة بلا منشور ⇒ لا دليل. */
export function traceCommentCampaign(input: {
  platform?: string | null;
  commentExternalId?: string | null;
  comments?: readonly any[];
  publishRecords?: readonly any[];
  posts?: readonly any[];
}): { evidence: AttributionEvidence; campaignId: string } | null {
  const platform = norm(input.platform);
  const commentExternalId = String(input.commentExternalId || '').trim();
  if (!platform || !commentExternalId) return null;
  const comment = (input.comments || []).find(
    (c) => c && norm(c.platform) === platform && String(c.externalId || '') === commentExternalId,
  );
  const postExternalId = String(comment?.postExternalId || '').trim();
  if (!comment || !postExternalId) return null;
  const record = (input.publishRecords || []).find(
    (r) => r && norm(r.platform) === platform && r.simulated !== true && String(r.providerPostId || '') === postExternalId,
  );
  const postId = String(record?.postId || '').trim();
  if (!record || !postId) return null;
  const post = (input.posts || []).find((p) => p && String(p.id || '') === postId);
  const campaignId = String(post?.campaignLink?.campaignId || '').trim();
  if (!post || !campaignId) return null;
  return { evidence: { platform, commentExternalId, postExternalId, postId }, campaignId };
}

/**
 * يحكم على الإسناد المطلوب. لا يشتقّ حملة من تطابق المنتج، ويرفض التعارض بين
 * الدليل واختيار المالك بدل ترجيح أحدهما.
 */
export function resolveCampaignAttribution(input: ResolveAttributionInput): AttributionResult {
  const campaigns = input.campaigns || [];
  const rawRequested = input.requestedCampaignId;
  let requested: string | null = null;
  if (rawRequested !== null && rawRequested !== undefined && String(rawRequested).trim() !== '') {
    if (typeof rawRequested !== 'string') {
      return { ok: false, code: 'CAMPAIGN_INVALID', detailAr: 'معرّف الحملة يجب أن يكون نصاً.' };
    }
    requested = rawRequested.trim();
  }
  const requestedCampaign = requested ? campaigns.find((c) => c && String(c.id) === requested) || null : null;
  if (requested && !requestedCampaign) {
    return { ok: false, code: 'CAMPAIGN_NOT_FOUND', detailAr: 'الحملة المطلوبة غير موجودة؛ لا يُنسب بيع إلى حملة غير محفوظة.' };
  }

  const platform = norm(input.lead?.platform || input.platform);
  const traced = traceCommentCampaign({
    platform,
    commentExternalId: input.lead?.replyTarget?.commentId,
    comments: input.comments,
    publishRecords: input.publishRecords,
    posts: input.posts,
  });
  const evidenceCampaign = traced ? campaigns.find((c) => c && String(c.id) === traced.campaignId) || null : null;

  if (traced && evidenceCampaign) {
    if (requested && requested !== evidenceCampaign.id) {
      return {
        ok: false,
        code: 'CAMPAIGN_EVIDENCE_MISMATCH',
        detailAr: `الدليل يربط الصفقة بالحملة «${evidenceCampaign.name || evidenceCampaign.title || evidenceCampaign.id}» لا بالحملة المختارة. لا يُغيَّر الدليل باختيار.`,
      };
    }
    return {
      ok: true,
      attribution: 'verified',
      campaignId: evidenceCampaign.id,
      campaignName: evidenceCampaign.name || evidenceCampaign.title || null,
      evidence: traced.evidence,
      noteAr: 'إسناد متحقق: تعليق الزبون ← منشور المزوّد ← حملة المنشور، كلها معرّفات حقيقية.',
    };
  }

  if (requestedCampaign) {
    return {
      ok: true,
      attribution: 'owner_asserted',
      campaignId: requestedCampaign.id,
      campaignName: requestedCampaign.name || requestedCampaign.title || null,
      evidence: null,
      noteAr: 'إسناد بإقرار المالك فقط: لا توجد سلسلة دليل كاملة تربط المحادثة بحملة.',
    };
  }

  return {
    ok: true,
    attribution: 'unattributed',
    campaignId: null,
    campaignName: null,
    evidence: null,
    noteAr: 'غير منسوب: لا دليل حملة ولا اختيار مالك — لا يُشتقّ من اسم المنتج.',
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// مالية الحملة: ما هو مسجّل فقط، والفصل بين المتحقق والمنسوب بإقرار المالك
// ─────────────────────────────────────────────────────────────────────────────

export interface CampaignFinanceLine {
  campaignId: string;
  campaignName: string | null;
  verified: { sales: number; value: number };
  ownerAsserted: { sales: number; value: number };
  /** المصروف المسجّل على الحملة فقط (غيابه لا يثبت صفر إنفاق). */
  recordedSpend: number;
  /** الإيراد بعد المرتجعات لصفقات الحملة. */
  netRevenue: number;
  knownCosts: number;
  costStatus: 'recorded' | 'missing';
  /** بعد المرتجعات − تكلفة الأجهزة، فقط عند اكتمال التكاليف. */
  grossProfit: number | null;
  /** grossProfit − المصروف المسجّل. ليس صافي ربح الشركة. */
  profitAfterRecordedSpend: number | null;
  missingInputs: string[];
  noteAr: string;
}

const monthOf = (iso: unknown): string | null => {
  const s = String(iso == null ? '' : iso);
  const m = /^(\d{4})-(\d{2})/.exec(s);
  return m ? `${m[1]}-${m[2]}` : null;
};

/**
 * يجمع مالية كل حملة من السجلات الحقيقية. لا يعلن صافياً ولا يخلط
 * `verified` مع `owner_asserted`، ويعلن نقص التكلفة بدل تقديرها.
 */
export function buildCampaignFinance(input: {
  campaigns: readonly CampaignLike[];
  sales: readonly any[];
  expenses?: readonly any[];
  returns?: readonly any[];
  products?: readonly any[];
  monthKey?: string;
}): CampaignFinanceLine[] {
  const products = input.products || [];
  const costOf = (productId: unknown): number | null => {
    if (productId == null || productId === '') return null;
    const product = products.find((p) => p && String(p.id) === String(productId));
    const cost = Number(product?.purchaseCost);
    return Number.isSafeInteger(cost) && cost > 0 ? cost : null;
  };
  const returnsBySale = new Map<string, number>();
  for (const r of input.returns || []) {
    const saleId = String(r?.saleId || '');
    if (!saleId || !isValidIqdAmount(r?.amount)) continue;
    // الملغى بقيد عكسي لا يُخصم من إيراد الحملة (يبقى في السجل).
    if (r?.voidedAt) continue;
    returnsBySale.set(saleId, (returnsBySale.get(saleId) || 0) + Number(r.amount));
  }

  const lines: CampaignFinanceLine[] = [];
  for (const campaign of input.campaigns || []) {
    if (!campaign || !campaign.id) continue;
    const campaignSales = (input.sales || []).filter((s) => {
      if (!s || String(s.campaignId || '') !== String(campaign.id)) return false;
      if (input.monthKey && monthOf(s.recordedAt) !== input.monthKey) return false;
      return isValidIqdAmount(s.amount);
    });
    const campaignExpenses = (input.expenses || []).filter((e) => {
      if (!e || String(e.campaignId || '') !== String(campaign.id)) return false;
      if (e.voidedAt) return false;
      if (input.monthKey && String(e.month || '') !== input.monthKey) return false;
      return isValidIqdAmount(e.amount, { min: 0 });
    });
    if (!campaignSales.length && !campaignExpenses.length) continue;

    let verifiedSales = 0, verifiedValue = 0, assertedSales = 0, assertedValue = 0;
    let netRevenue = 0, knownCosts = 0, missingCost = 0;
    for (const sale of campaignSales) {
      const amount = Number(sale.amount);
      const returned = Math.min(amount, returnsBySale.get(String(sale.id)) || 0);
      const net = amount - returned;
      netRevenue += net;
      if (sale.campaignAttribution === 'verified') { verifiedSales += 1; verifiedValue += amount; }
      else { assertedSales += 1; assertedValue += amount; }
      const cost = costOf(sale.productId);
      if (cost === null) missingCost += 1;
      else knownCosts += cost;
    }
    const recordedSpend = campaignExpenses.reduce((sum, e) => sum + Number(e.amount), 0);
    const costStatus: CampaignFinanceLine['costStatus'] = campaignSales.length > 0 && missingCost === 0 ? 'recorded' : 'missing';
    const grossProfit = costStatus === 'recorded' ? netRevenue - knownCosts : null;
    const missingInputs: string[] = [];
    if (missingCost > 0) missingInputs.push(`${missingCost} صفقة بلا تكلفة شراء مسجّلة`);
    if (campaignExpenses.length === 0) missingInputs.push('لا مصروف مسجّل على الحملة — غيابه لا يثبت صفر إنفاق');
    lines.push({
      campaignId: String(campaign.id),
      campaignName: campaign.name || campaign.title || null,
      verified: { sales: verifiedSales, value: verifiedValue },
      ownerAsserted: { sales: assertedSales, value: assertedValue },
      recordedSpend,
      netRevenue,
      knownCosts,
      costStatus,
      grossProfit,
      profitAfterRecordedSpend: grossProfit === null ? null : grossProfit - recordedSpend,
      missingInputs,
      noteAr: 'المتحقق والمنسوب بإقرار المالك منفصلان. المصروف المسجّل فقط. هذا ليس صافي ربح الشركة.',
    });
  }
  return lines.sort((a, b) => (b.verified.value + b.ownerAsserted.value) - (a.verified.value + a.ownerAsserted.value) || a.campaignId.localeCompare(b.campaignId));
}
