/**
 * رحلة تجارية واحدة موصولة بالأدلة (منتج → إعلان → زبون → بيع → ربح → تعلّم).
 *
 * لماذا: وجود الملفات لا يعني أن الأقسام تتبادل البيانات. هذا المُجمِّع يقرأ
 * **السجلات الحقيقية فقط** ويبني لقطة أدلة لكل مرحلة من المراحل الإحدى عشرة، ثم
 * يحكم عليها بالعقد الصارم `assessCommercialJourney` (ناقص = محجوب، بلا دليل = غير
 * متحقق). فلا يمكن إعلان «رحلة مكتملة» لأن صورة منتج موجودة.
 *
 * كل مرحلة تحمل:
 *  - `sourceId`  — معرّف السجل الذي يثبتها (منتج/منشور/سجل نشر/تعليق/lead/بيعة/درس).
 *  - `reasonAr`  — ما هو الدليل، أو لماذا غاب.
 *  - `fixAr`     — الإجراء الدقيق التالي (بيد المالك أو بيد العقل).
 *
 * منطق صافٍ: لا شبكة، لا أسرار، لا ساعة حقيقية (تُمرَّر). لا يكتب شيئاً.
 */
import { assessCommercialJourney, JOURNEY_STAGES, type JourneyAssessment, type JourneySnapshot, type JourneyStage, type JourneyVerdict } from './commercialJourney';
import { buildProfitStatement, type ProfitExpense, type ProfitReturnRecord } from '../commercial/profitAccounting';
import { monthKeyOf, type CommercialSaleRecord } from '../commercial/commercialSales';
import { priceProvenance } from '../social/priceProvenance';

export const JOURNEY_STAGE_LABELS_AR: Readonly<Record<JourneyStage, string>> = Object.freeze({
  product: 'المنتج المسجّل',
  inventory: 'المخزون',
  pricing: 'السعر وشروط التقسيط',
  draft: 'الكليشة',
  approval: 'موافقة المالك',
  publishing: 'النشر بمعرّف مزوّد',
  engagement: 'تفاعل الزبون',
  lead: 'عميل مؤهل',
  sale: 'بيعة مسجّلة',
  profit: 'ربح موثّق',
  learning: 'درس محفوظ',
});

export interface JourneyLessonRef {
  id: string;
  saleId?: string | null;
  campaignId?: string | null;
  kind?: string;
}

export interface JourneyRecordsInput {
  productId: string | null;
  products?: readonly any[];
  posts?: readonly any[];
  publishRecords?: readonly any[];
  comments?: readonly any[];
  leads?: readonly any[];
  sales?: readonly CommercialSaleRecord[];
  expenses?: readonly ProfitExpense[];
  returns?: readonly ProfitReturnRecord[];
  lessons?: readonly JourneyLessonRef[];
  nowMs?: number;
}

export interface JourneyStageView {
  stage: JourneyStage;
  labelAr: string;
  verdict: JourneyVerdict;
  sourceId: string | null;
  reasonAr: string;
  fixAr: string | null;
}

export interface JourneyEvidenceReport {
  productId: string | null;
  productName: string | null;
  assessment: JourneyAssessment;
  stages: JourneyStageView[];
  /** أول حجب/عدم تحقق مع الإجراء الدقيق. */
  nextActionAr: string;
  noteAr: string;
}

const FIX_AR: Readonly<Record<JourneyStage, string>> = Object.freeze({
  product: 'اختر منتجاً مسجّلاً في المعرض أو أضف المنتج بمواصفاته — الصورة وحدها لا تُثبت منتجاً.',
  inventory: 'سجّل حالة المخزون على المنتج؛ لا يُنشر توفّر غير مسجّل.',
  pricing: 'سجّل سعر الكاش واعتمد نسبة/أشهر التقسيط حتى يُقتبس القسط بدليل.',
  draft: 'أنشئ كليشة من بيانات المنتج المسجّلة (حملة أو مسودة منشور).',
  approval: 'اعتمد الكليشة بنقرة المالك قبل أي نشر خارجي.',
  publishing: 'انشر عبر النظام على منصة جاهزة فعلاً، واحفظ معرّف المنشور من المزوّد.',
  engagement: 'انتظر/استقبل تعليقاً أو رسالة حقيقية على المنشور (لا تحسب صوت المعرض).',
  lead: 'سجّل العميل المؤهل من التفاعل الحقيقي (سؤال شراء/سعر/توفر).',
  sale: 'سجّل البيع من صندوق الزبائن مع مبلغ دقيق وربط الـlead.',
  profit: 'سجّل تكلفة شراء الجهاز على المنتج؛ بلا تكلفة لا يُعلن ربح.',
  learning: 'استخلص درساً من نتيجة الصفقة واحفظه في الذاكرة ليؤثر في القرار التالي.',
});

const labelOf = (stage: JourneyStage) => JOURNEY_STAGE_LABELS_AR[stage] || stage;

/** يبني لقطة أدلة من السجلات، ثم يحكم عليها بالعقد. حتمي بالكامل. */
export function buildJourneyEvidence(input: JourneyRecordsInput): JourneyEvidenceReport {
  const products = input.products || [];
  const posts = input.posts || [];
  const publishRecords = input.publishRecords || [];
  const comments = input.comments || [];
  const leads = input.leads || [];
  const sales = input.sales || [];
  const expenses = input.expenses || [];
  const returns = input.returns || [];
  const lessons = input.lessons || [];
  const nowMs = Number.isFinite(input.nowMs) ? Number(input.nowMs) : Date.now();

  const product = input.productId
    ? products.find((p) => p && String(p.id) === String(input.productId)) || null
    : null;
  const pid = product ? String(product.id) : (input.productId ? String(input.productId) : null);

  const linkedPosts = product
    ? posts.filter((p) => p && (String(p.productId || '') === pid || String(p?.campaignLink?.productId || '') === pid))
    : [];
  const draftPost = linkedPosts[0] || null;
  const approvedPost = linkedPosts.find((p) => p?.status === 'approved'
    || (Array.isArray(p?.history) && p.history.some((h: any) => h?.action === 'approve'))) || null;
  const publishRecord = (product
    ? publishRecords.filter((r) => r && String(r.productId || '') === pid)
    : publishRecords.filter((r) => r && draftPost && String(r.postId || '') === String(draftPost.id)))
    .find((r) => Boolean(r?.providerPostId || r?.externalVideoId)) || null;
  const providerPostId = publishRecord ? String(publishRecord.providerPostId || publishRecord.externalVideoId) : null;
  const inboundComment = providerPostId
    ? comments.find((c) => c && String(c.postExternalId || '') === providerPostId && c.ownedByMe !== true && c.selfAuthored !== true) || null
    : null;
  const commentExternalId = inboundComment ? String(inboundComment.externalId || inboundComment.id || '') : null;
  const lead = commentExternalId
    ? leads.find((l) => l && (
      String(l?.replyTarget?.commentId || '') === commentExternalId
      || (Array.isArray(l?.sourceEventIds) && l.sourceEventIds.includes(`comment:${commentExternalId}`))
    )) || null
    : (product ? leads.find((l) => l && String(l.interestedProductId || '') === pid) || null : null);
  const sale = lead ? sales.find((s) => s && String(s.leadId || '') === String((lead as any).id)) || null : null;

  const snapshot: JourneySnapshot = {};
  const stageDetails = new Map<JourneyStage, { sourceId: string | null; reason: string; available: boolean; verified: boolean }>();
  const set = (stage: JourneyStage, available: boolean, verified: boolean, sourceId: string | null, reason: string) => {
    snapshot[stage] = { available, verified, sourceId, reason };
    stageDetails.set(stage, { available, verified, sourceId, reason });
  };

  // 1) المنتج
  if (product) set('product', true, true, pid, 'منتج مسجّل في قاعدة المعرض بالمعرّف نفسه.');
  else set('product', false, false, null, 'لا منتج مسجّل بهذا المعرّف — لا تُبنى رحلة على صورة وحدها.');

  // 2) المخزون
  if (!product) set('inventory', false, false, null, 'لا منتج ⇒ لا مخزون.');
  else if (typeof product.inStock !== 'boolean') set('inventory', false, false, pid, 'حالة المخزون غير مسجّلة على المنتج.');
  else if (product.inStock !== true) set('inventory', false, false, pid, 'المنتج غير متوفر بالمخزون — الإعلان محجوب.');
  else set('inventory', true, true, `${pid}:inStock`, 'المخزون مسجّل ومتوفر.');

  // 3) السعر وشروط التقسيط
  if (!product) set('pricing', false, false, null, 'لا منتج ⇒ لا سعر.');
  else {
    const prov = priceProvenance(product, nowMs);
    if (prov.code === 'recorded_fields') set('pricing', true, true, `${pid}:price`, 'سعر الكاش وشروط التقسيط محفوظة ومتوافقة.');
    else if (prov.cashQuotable) set('pricing', true, false, `${pid}:price`, `سعر الكاش مقتبس لكن ${prov.reasonAr}`);
    else set('pricing', false, false, null, prov.reasonAr);
  }

  // 4) الكليشة
  if (draftPost) set('draft', true, true, String(draftPost.id), 'منشور/مسودة مرتبطة بالمنتج صراحةً.');
  else set('draft', false, false, null, 'لا كليشة مرتبطة بالمنتج.');

  // 5) موافقة المالك
  if (approvedPost) set('approval', true, true, String(approvedPost.id), 'المنشور معتمد (حالة approved أو سجل اعتماد).');
  else set('approval', false, false, null, 'لا اعتماد مالك مسجّل على الكليشة.');

  // 6) النشر
  if (publishRecord && providerPostId) set('publishing', true, true, providerPostId, 'معرّف منشور حقيقي من المزوّد محفوظ.');
  else set('publishing', false, false, null, 'لا سجل نشر يحمل معرّف مزوّد حقيقياً.');

  // 7) تفاعل الزبون
  if (!providerPostId) set('engagement', false, false, null, 'لا منشور منشور ⇒ لا تفاعل.');
  else if (inboundComment) set('engagement', true, true, commentExternalId, 'تعليق/رسالة زبون حقيقية على المنشور (لا صوت المعرض).');
  else set('engagement', false, false, providerPostId, 'لا تفاعل زبون مسجّل على المنشور بعد.');

  // 8) عميل مؤهل
  if (lead) set('lead', true, true, String((lead as any).id), 'عميل مؤهل مربوط بتفاعل حقيقي.');
  else set('lead', false, false, null, 'لا عميل مؤهل مسجّل من هذا التفاعل.');

  // 9) البيع
  if (sale) set('sale', true, true, String(sale.id), 'بيعة مسجّلة مربوطة بالـlead.');
  else set('sale', false, false, null, 'لا بيعة مسجّلة لهذا العميل.');

  // 10) الربح
  if (!sale) set('profit', false, false, null, 'لا بيعة ⇒ لا ربح.');
  else {
    const monthKey = monthKeyOf(sale.recordedAt) || '';
    const statement = buildProfitStatement({ monthKey, sales, products, expenses, returns });
    const line = statement.lines.find((l) => String(l.saleId) === String(sale.id)) || null;
    if (line && line.costStatus === 'recorded' && line.grossProfit !== null) {
      set('profit', true, true, `${sale.id}:purchaseCost`, 'تكلفة الجهاز مسجّلة والربح الإجمالي محسوب — لا صافي ربح الشركة.');
    } else if (line) {
      set('profit', true, false, `${sale.id}:purchaseCost`, 'تكلفة شراء الجهاز غير مسجّلة — ربح هذه الصفقة غير مؤكد.');
    } else {
      set('profit', false, false, null, 'البيعة غير موجودة في قائمة ربح شهرها (مبلغ/سجل غير صالح).');
    }
  }

  // 11) التعلّم
  if (!sale) set('learning', false, false, null, 'لا بيعة ⇒ لا نتيجة ⇒ لا درس.');
  else {
    const lesson = lessons.find((l) => l && (String(l.saleId || '') === String(sale.id)
      || (sale.campaignId && String(l.campaignId || '') === String(sale.campaignId)))) || null;
    if (lesson) set('learning', true, true, String(lesson.id), 'درس محفوظ مشتق من نتيجة هذه الصفقة/الحملة.');
    else set('learning', true, false, null, 'لم يُستخلص درس من نتيجة هذه الصفقة بعد — التعلّم معلّق لا محجوب.');
  }

  const assessment = assessCommercialJourney(snapshot);
  const stages: JourneyStageView[] = JOURNEY_STAGES.map((stage) => {
    const detail = stageDetails.get(stage);
    const judged = assessment.stages[stage];
    return {
      stage,
      labelAr: labelOf(stage),
      verdict: judged?.verdict || 'blocked',
      sourceId: judged?.sourceId ?? detail?.sourceId ?? null,
      reasonAr: judged?.reason || detail?.reason || '',
      fixAr: judged?.verdict === 'ready' ? null : FIX_AR[stage],
    };
  });
  const firstGap = stages.find((s) => s.verdict !== 'ready');
  return {
    productId: pid,
    productName: product ? String(product.name || '') || null : null,
    assessment,
    stages,
    nextActionAr: firstGap ? `${firstGap.labelAr}: ${firstGap.fixAr}` : 'الرحلة مكتملة بدليل مسجّل لكل مرحلة — لا ادعاء ربح صافٍ بلا تكلفة.',
    noteAr: 'حكم واحد من السجلات فقط: المرحلة الناقصة محجوبة، وبلا دليل غير متحققة. ظهور الملفات لا يُثبت الترابط.',
  };
}
