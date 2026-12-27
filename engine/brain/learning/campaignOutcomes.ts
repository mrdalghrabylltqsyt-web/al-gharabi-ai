/**
 * نتائج الحملات: هل التفاعل صار بيعاً؟ وهل البيع صار ربحاً؟ (منطق صافٍ).
 *
 * لماذا: كان التعلّم يقيس التفاعل والتسليم، وهو ليس بيعاً ولا ربحاً. فحملة كثيرة
 * التفاعل بلا صفقة كانت تبدو «أفضل» من حملة أقل تفاعلاً وأعلى ربحاً. هذا الملف
 * يقارن الحملات على **النتيجة المالية الموثّقة** أولاً، ويعلن التفاعل مؤشراً لا
 * ربحاً، ويصدر درساً قابلاً للحفظ في الذاكرة (LearningEvent) من الأرقام الحقيقية:
 *  - صفقات الحملة من `commercialSales` بإسناد `verified` منفصل عن `owner_asserted`.
 *  - الإيراد بعد المرتجعات، والتكلفة من سجل المنتج فقط (بلا تخمين).
 *  - المصروف المسجّל على الحملة فقط؛ غيابه لا يعني صفر إنفاق.
 *  - عند نقص التكلفة يبقى الربح `null` ويُعلن نقص الدليل، لا يُقدَّر.
 */
import type { LearningEvent } from './learningLoop';
import { buildCampaignFinance, type CampaignFinanceLine } from '../../commercial/campaignAttribution';
import type { CommercialSaleRecord } from '../../commercial/commercialSales';
import type { ProfitExpense, ProfitReturnRecord } from '../../commercial/profitAccounting';
import { recommendTimingWindow, type TimingRecommendation } from '../timing/timingModel';

export type CampaignOutcomeClass =
  | 'engagement_without_sales'
  | 'sales_without_profit_evidence'
  | 'profitable'
  | 'no_evidence';

export interface CampaignOutcome {
  campaignId: string;
  campaignName: string | null;
  /** تفاعل مقاس فعلاً على منشورات الحملة (إعجابات+تعليقات+مشاركات) أو تعليقات واردة. */
  engagement: number;
  engagementSource: 'performance_records' | 'inbound_comments' | 'none';
  salesCount: number;
  verifiedSales: number;
  ownerAssertedSales: number;
  netRevenue: number;
  recordedSpend: number;
  grossProfit: number | null;
  profitPerSale: number | null;
  revenuePerEngagement: number | null;
  classification: CampaignOutcomeClass;
  evidenceRefs: string[];
  notes: string[];
}

export interface PlatformQuality {
  platform: string;
  inquiries: number;
  sales: number;
  netRevenue: number;
  grossProfit: number | null;
}

export interface CampaignOutcomeInput {
  campaigns?: readonly any[];
  posts?: readonly any[];
  publishRecords?: readonly any[];
  comments?: readonly any[];
  performanceRecords?: readonly any[];
  leads?: readonly any[];
  sales?: readonly CommercialSaleRecord[];
  expenses?: readonly ProfitExpense[];
  returns?: readonly ProfitReturnRecord[];
  products?: readonly any[];
  monthKey?: string;
  nowMs?: number;
}

export interface CampaignOutcomeReport {
  outcomes: CampaignOutcome[];
  comparison: {
    mostEngagedId: string | null;
    mostProfitableId: string | null;
    preferForNextCycleId: string | null;
    verdictAr: string;
    notEquatingEngagementWithProfit: true;
  };
  lessons: LearningEvent[];
  platformQuality: PlatformQuality[];
  timing: TimingRecommendation;
  notes: string[];
}

const num = (v: unknown): number => (Number.isFinite(Number(v)) ? Number(v) : 0);

/** تفاعل منشور حقيقي من سجلات الأداء (إعجابات + تعليقات + مشاركات). */
function engagementOf(values: any): number {
  if (!values || typeof values !== 'object') return 0;
  return num(values.likes) + num(values.comments) + num(values.shares);
}

export function classifyCampaignOutcomes(input: CampaignOutcomeInput): CampaignOutcomeReport {
  const campaigns = input.campaigns || [];
  const posts = input.posts || [];
  const publishRecords = input.publishRecords || [];
  const comments = input.comments || [];
  const performanceRecords = input.performanceRecords || [];
  const leads = input.leads || [];
  const sales = input.sales || [];
  const expenses = input.expenses || [];
  const returns = input.returns || [];
  const products = input.products || [];
  const nowMs = Number.isFinite(input.nowMs) ? Number(input.nowMs) : Date.now();

  const finance: CampaignFinanceLine[] = buildCampaignFinance({
    campaigns, sales, expenses, returns, products, monthKey: input.monthKey || undefined,
  });
  const financeById = new Map(finance.map((l) => [l.campaignId, l]));

  const outcomes: CampaignOutcome[] = campaigns.map((campaign: any) => {
    const campaignId = String(campaign?.id || '');
    const campaignPosts = posts.filter((p: any) => p && String(p?.campaignLink?.campaignId || '') === campaignId);
    const postIds = new Set(campaignPosts.map((p: any) => String(p.id)));
    const providerIds = new Set<string>();
    for (const r of publishRecords) {
      if (!r) continue;
      const providerId = r.providerPostId || r.externalVideoId;
      if (providerId && postIds.has(String(r.postId || ''))) {
        providerIds.add(String(providerId));
      }
    }
    const perfRows = performanceRecords.filter((r: any) => r && providerIds.has(String(r.postExternalId || '')));
    const perfEngagement = perfRows.reduce((sum, r: any) => sum + engagementOf(r.values), 0);
    const inbound = comments.filter((c: any) => c && c.ownedByMe !== true && providerIds.has(String(c.postExternalId || '')));
    const engagement = perfEngagement > 0 ? perfEngagement : inbound.length;
    const engagementSource: CampaignOutcome['engagementSource'] = perfEngagement > 0 ? 'performance_records' : inbound.length ? 'inbound_comments' : 'none';

    const line = financeById.get(campaignId) || null;
    const salesCount = line ? line.verified.sales + line.ownerAsserted.sales : 0;
    const netRevenue = line ? line.netRevenue : 0;
    const grossProfit = line ? line.grossProfit : null;
    const notes: string[] = [];
    if (line) notes.push(...line.missingInputs);
    else notes.push('لا بيع ولا مصروف مسجّل على هذه الحملة.');

    const classification: CampaignOutcomeClass =
      salesCount > 0 && grossProfit !== null ? 'profitable'
        : salesCount > 0 ? 'sales_without_profit_evidence'
          : engagement > 0 ? 'engagement_without_sales'
            : 'no_evidence';

    const evidenceRefs = [campaignId];
    if (providerIds.size) evidenceRefs.push(...[...providerIds].slice(0, 3));
    if (line) evidenceRefs.push('campaignFinance');

    return {
      campaignId,
      campaignName: campaign?.name || campaign?.title || null,
      engagement,
      engagementSource,
      salesCount,
      verifiedSales: line ? line.verified.sales : 0,
      ownerAssertedSales: line ? line.ownerAsserted.sales : 0,
      netRevenue,
      recordedSpend: line ? line.recordedSpend : 0,
      grossProfit,
      profitPerSale: grossProfit !== null && salesCount > 0 ? Math.round(grossProfit / salesCount) : null,
      revenuePerEngagement: engagement > 0 ? Math.round(netRevenue / engagement) : null,
      classification,
      evidenceRefs,
      notes,
    };
  });

  const withProfit = outcomes.filter((o) => o.grossProfit !== null && o.salesCount > 0);
  const mostProfitable = withProfit.slice().sort((a, b) => Number(b.grossProfit) - Number(a.grossProfit))[0] || null;
  const mostEngaged = outcomes.slice().sort((a, b) => b.engagement - a.engagement)[0] || null;
  const mostEngagedWithoutSales = outcomes.filter((o) => o.classification === 'engagement_without_sales').sort((a, b) => b.engagement - a.engagement)[0] || null;
  const prefer = mostProfitable || (mostEngaged && mostEngaged.engagement > 0 ? mostEngaged : null);
  const verdictAr = mostProfitable && mostEngagedWithoutSales && mostEngagedWithoutSales.campaignId !== mostProfitable.campaignId
    ? `«${mostProfitable.campaignName || mostProfitable.campaignId}» ربحها موثّق (${mostProfitable.grossProfit} د.ع) بينما «${mostEngagedWithoutSales.campaignName || mostEngagedWithoutSales.campaignId}» لها تفاعل (${mostEngagedWithoutSales.engagement}) بلا بيع مسجّل — التفاعل ليس ربحاً.`
    : mostProfitable
      ? `الحملة الأعلى ربحاً موثّقاً هي «${mostProfitable.campaignName || mostProfitable.campaignId}» (${mostProfitable.grossProfit} د.ع).`
      : 'لا حملة بربح موثّق بعد — لا تُقارن الحملات على الربح حتى تُسجَّل التكلفة والبيع.';

  const lessons: LearningEvent[] = [];
  for (const o of outcomes) {
    if (o.classification === 'no_evidence') continue;
    const isFact = o.classification !== 'sales_without_profit_evidence';
    const detail = o.classification === 'engagement_without_sales'
      ? `تفاعل ${o.engagement} بلا بيع مسجّل — لا يُعدّ نجاحاً تجارياً.`
      : o.classification === 'profitable'
        ? `${o.salesCount} صفقة، إيراد صافٍ ${o.netRevenue} د.ع، ربح إجمالي موثّق ${o.grossProfit} د.ع.`
        : `${o.salesCount} صفقة لكن تكلفة جهاز واحدة على الأقل غير مسجّلة — ربح غير مؤكد.`;
    lessons.push({
      id: `lesson:campaign-outcome:${o.campaignId}`,
      kind: 'OUTCOME',
      subject: `حملة ${o.campaignName || o.campaignId}`,
      detail,
      source: 'campaignOutcomes',
      sampleSize: Math.max(o.salesCount, o.engagement),
      confidence: o.salesCount >= 3 ? 'medium' : 'low',
      isFact,
      at: new Date(nowMs).toISOString(),
      providerId: o.evidenceRefs[1] || null,
      sourceRef: `campaign:${o.campaignId}`,
      refs: { campaignId: o.campaignId },
    });
  }

  const platformQuality: PlatformQuality[] = [];
  const platformSet = new Set<string>([
    ...sales.map((s) => String(s.sourcePlatform || 'unknown')),
    ...leads.map((l: any) => String(l?.platform || 'unknown')),
  ]);
  for (const platform of [...platformSet].sort()) {
    const platformSales = sales.filter((s) => String(s.sourcePlatform || 'unknown') === platform);
    const monthSales = input.monthKey ? platformSales.filter((s) => String(s.recordedAt || '').startsWith(input.monthKey!)) : platformSales;
    const platformLeads = input.monthKey ? leads.filter((l: any) => String(l?.createdAt || '').startsWith(input.monthKey!)) : leads;
    const netRevenue = monthSales.reduce((sum, s) => {
      const returned = returns.filter((r) => String(r.saleId) === String(s.id) && !r.voidedAt).reduce((x, r) => x + Number(r.amount || 0), 0);
      return sum + Number(s.amount || 0) - Math.min(Number(s.amount || 0), returned);
    }, 0);
    const costStatusAllKnown = monthSales.length > 0 && monthSales.every((s) => {
      const p = products.find((x: any) => String(x?.id || '') === String(s.productId || ''));
      return Number.isSafeInteger(Number(p?.purchaseCost)) && Number(p?.purchaseCost) > 0;
    });
    const knownCosts = costStatusAllKnown
      ? monthSales.reduce((sum, s) => {
        const p = products.find((x: any) => String(x?.id || '') === String(s.productId || ''));
        return sum + Number(p?.purchaseCost || 0);
      }, 0)
      : null;
    platformQuality.push({
      platform,
      inquiries: platformLeads.filter((l: any) => String(l?.platform || 'unknown') === platform).length,
      sales: monthSales.length,
      netRevenue,
      grossProfit: costStatusAllKnown && knownCosts !== null ? netRevenue - knownCosts : null,
    });
  }

  const observations = performanceRecords
    .map((r: any) => ({
      platform: String(r?.platform || ''),
      segmentId: r?.productCategory ? String(r.productCategory) : null,
      contentType: r?.contentType ? String(r.contentType) : null,
      at: String(r?.at || r?.publishedAt || ''),
      performance: engagementOf(r?.values) || num(r?.values?.views),
    }))
    .filter((o) => o.platform && Number.isFinite(Date.parse(o.at)) && o.performance > 0);
  const timing = recommendTimingWindow({ observations });

  return {
    outcomes,
    comparison: {
      mostEngagedId: mostEngaged ? mostEngaged.campaignId : null,
      mostProfitableId: mostProfitable ? mostProfitable.campaignId : null,
      preferForNextCycleId: prefer ? prefer.campaignId : null,
      verdictAr,
      notEquatingEngagementWithProfit: true,
    },
    lessons,
    platformQuality,
    timing,
    notes: [
      'الربح الموثّق يحتاج تكلفة شراء مسجّلة على المنتج؛ وإلا يبقى null.',
      'التفاعل مؤشر انتشار لا ربح، ولا يُقارن بالمال بلا صفقات مسجّلة.',
      'التوقيت لا يُوصى به إلا بعيّنة كافية من ملاحظات حقيقية.',
    ],
  };
}
