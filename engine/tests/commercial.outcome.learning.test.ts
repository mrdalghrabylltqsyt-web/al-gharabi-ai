/**
 * حلقة النتيجة التجارية من النشر إلى التعلّم — **بيانات اصطناعية معزولة تماماً**.
 *
 * هذا الاختبار لا يقرأ قاعدة البيانات ولا شبكة ولا حالة إنتاج، وكل معرّف فيه يبدأ
 * بـ`SYNTH_` كي لا يُقرأ أي ناتج كنتيجة تجارية حقيقية للمعرض. وظيفته إثبات أن
 * السجلات الحقيقية تصل إلى العقل والتعلّم ورحلة الأدلة، وأن ما لا دليل له يبقى
 * غير محقق، وأن الربح لا يُعلن بلا مدخلاته.
 *
 * العطل الذي يحرسه:
 *  - سجل Facebook/Instagram يحفظ معرّف المنشور في `providerPostId`، فكان العقل
 *    يقرأ null ويُسجّل النشر الناجح `FAILURE` («نشر فشل/غير مُتحقَّق») — تعلّم
 *    معاكس للحقيقة يُفسد كل تعديل لاحق.
 *  - الوارد الحقيقي (تعليقات الزبائن) لم يكن يُنتج أي حدث تعلّم، فتبقى مؤشرات
 *    التعلّم صفراً رغم تفاعل مسجّل.
 *  - درس الصفقة لم يكن يُحفظ أصلاً، فمرحلة «التعلّم» في الرحلة لا تتحقق أبداً.
 */
import assert from 'node:assert/strict';
import { buildLearningEvents } from '../brain/runtime';
import { buildLearningLoop } from '../brain/learning/learningLoop';
import { learningEventToMemory } from '../brain/learning/learningLoop';
import { commentRowsToRuntime, publishRowsToRuntime, providerPostIdOf } from '../brain/runtimeRecords';
import { buildSaleOutcomeLesson } from '../commercial/saleOutcomeLesson';
import { buildProfitStatement } from '../commercial/profitAccounting';
import { buildJourneyEvidence } from '../brain/journeyEvidence';
import type { CommercialSaleRecord } from '../commercial/commercialSales';

const NOW = Date.parse('2026-12-27T09:00:00Z');
const DAY = '2026-12-26T08:00:00.000Z';
const results: Array<{ name: string; ok: boolean; detail?: string }> = [];
const check = (name: string, ok: boolean, detail?: string) => { results.push({ name, ok, detail }); assert.ok(ok, `${name}${detail ? ` — ${detail}` : ''}`); };

// 1) تحويل سجلات النشر: المعرّف من الحقل الصحيح لكل موصل.
{
  check('providerPostIdOf يقرأ providerPostId', providerPostIdOf({ providerPostId: 'SYNTH_FB_POST_1' }) === 'SYNTH_FB_POST_1');
  check('providerPostIdOf يقرأ externalVideoId', providerPostIdOf({ externalVideoId: 'SYNTH_YT_VIDEO_1' }) === 'SYNTH_YT_VIDEO_1');
  check('providerPostIdOf يقرأ إيصال المنصة', providerPostIdOf({ receipt: { postId: 'SYNTH_RCPT_1' } }) === 'SYNTH_RCPT_1');
  check('providerPostIdOf لا يخترع معرّفاً', providerPostIdOf({ platform: 'facebook' }) === null);

  const mapped = publishRowsToRuntime([
    // سجل Meta الحقيقي: state بحروف صغيرة وبلا verified.
    { platform: 'facebook', postId: 'SYNTH_POST_ROW_1', providerPostId: 'SYNTH_FB_POST_1', state: 'published', at: DAY },
    { platform: 'instagram', providerPostId: 'SYNTH_IG_POST_1', state: 'published', at: DAY },
    { platform: 'youtube', externalVideoId: 'SYNTH_YT_VIDEO_1', state: 'PUBLISHED', verified: true, at: DAY },
    { platform: 'facebook', providerPostId: 'SYNTH_FB_POST_FAILED', state: 'failed', error: 'provider_error', at: DAY },
    // حالة «منشور» بلا معرّف مزوّد: لا تُعدّ نجاحاً ولا فشلاً.
    { platform: 'threads', state: 'published', at: DAY },
  ]);
  check('التحويل يمرّر معرّف Meta', mapped.find((p) => p.platform === 'facebook' && p.state === 'published')?.externalId === 'SYNTH_FB_POST_1');
  check('التحويل يمرّر معرّف إنستغرام', mapped.find((p) => p.platform === 'instagram')?.externalId === 'SYNTH_IG_POST_1');
  check('التحويل يمرّر معرّف يوتيوب', mapped.find((p) => p.platform === 'youtube')?.externalId === 'SYNTH_YT_VIDEO_1');
}

// 2) التعلّم من النشر: نجاح Meta لا يصير فشلاً، والفشل يبقى فشلاً.
{
  const publishes = publishRowsToRuntime([
    { platform: 'facebook', providerPostId: 'SYNTH_FB_POST_1', state: 'published', at: DAY },
    { platform: 'instagram', providerPostId: 'SYNTH_IG_POST_1', state: 'published', at: DAY },
    { platform: 'youtube', externalVideoId: 'SYNTH_YT_VIDEO_1', state: 'PUBLISHED', verified: true, at: DAY },
    { platform: 'facebook', providerPostId: 'SYNTH_FB_POST_FAILED', state: 'failed', error: 'provider_error', at: DAY },
    { platform: 'threads', state: 'published', at: DAY },
  ]);
  const events = buildLearningEvents({ replies: [], publishes, watcher: [], comments: [], now: NOW });
  const failures = events.filter((e) => e.kind === 'FAILURE');
  const outcomes = events.filter((e) => e.kind === 'OUTCOME');
  const verifications = events.filter((e) => e.kind === 'VERIFICATION');
  check('نشر ناجح من Meta/إنستغرام/يوتيوب = 3 نتائج', outcomes.length === 3, JSON.stringify(outcomes.map((e) => e.providerId)));
  check('كل نتيجة تحمل معرّف مزوّداً', outcomes.every((e) => Boolean(e.providerId)));
  check('تحقق لكل نجاح', verifications.length === 3);
  check('فشل واحد فقط (المزوّد رفض فعلاً)', failures.length === 1 && failures[0].providerId === 'SYNTH_FB_POST_FAILED');
  check('لا رسالة «نشر فشل» على نشر ناجح', !events.some((e) => e.kind !== 'FAILURE' && String(e.detail).includes('نشر فشل')));
  check('النشر بلا معرّف لا يُعلن نجاحاً/فشلاً', !events.some((e) => e.platform === 'threads'));

  const loop = buildLearningLoop({ events, now: NOW });
  check('حلقة التعلّم تستخرج دروساً من النشر', loop.lessons.length >= 3);
  check('حلقة التعلّم لا تُعلن الدروس إحصائية بلا عيّنة كافية', loop.statisticallyValid === false);
}

// 3) التعلّم من التفاعل الحقيقي: تجميع يومي بعيّنة صادقة، وصوت المعرض مستبعد.
{
  const rawComments = [
    { platform: 'facebook', externalId: 'SYNTH_C_ECHO', text: 'حياك الله، موقعنا في المعرض', createdAt: DAY, selfAuthored: true },
    { platform: 'facebook', externalId: 'SYNTH_C_1', text: 'شكد قسط الثلاجة؟', createdAt: DAY },
    { platform: 'facebook', externalId: 'SYNTH_C_2', text: 'متوفر 12 شهر؟', createdAt: DAY },
    { platform: 'facebook', externalId: 'SYNTH_C_3', text: 'وين موقعكم؟', createdAt: DAY },
    { platform: 'instagram', externalId: 'SYNTH_C_4', text: 'سعر الغسالة؟', createdAt: DAY },
  ];
  const comments = commentRowsToRuntime(rawComments);
  const events = buildLearningEvents({ replies: [], publishes: [], watcher: [], comments, now: NOW });
  const audience = events.filter((e) => e.kind === 'AUDIENCE_RESPONSE');
  const fb = audience.find((e) => e.platform === 'facebook');
  check('تفاعل الزبائن يُنتج حدث تعلّم', audience.length === 2, JSON.stringify(audience.map((e) => e.id)));
  check('صوت المعرض مستبعد من العدد', fb?.sampleSize === 3, String(fb?.sampleSize));
  check('الثقة من حجم العيّنة', fb?.confidence === 'high');
  check('الحدث حقيقة مسجّلة لا ادعاء بيع', fb?.isFact === true && !String(fb?.detail).includes('بيع'));
  check('وسم صوت المعرض يصل من السجل', commentRowsToRuntime(rawComments)[0].selfAuthored === true);

  const loop = buildLearningLoop({ events, now: NOW });
  check('حلقة التعلّم تعلّمت من تفاعل حقيقي', loop.lessons.some((l) => l.source.includes('الوارد الحقيقي')));
  check('عيّنة 3 تُعلن إحصائية', loop.statisticallyValid === true);
}

// 4) بيع ← درس محفوظ ← مرحلة «التعلّم» في الرحلة تتحقق (بمرجع البيع لا بالنص).
const sale = (over: Partial<CommercialSaleRecord> = {}): CommercialSaleRecord => ({
  id: 'SYNTH_SALE_1', sourcePlatform: 'facebook', leadId: 'SYNTH_LEAD_1', conversationId: 'SYNTH_CONV_1',
  customerName: 'زبون اصطناعي', productId: 'SYNTH_PRODUCT_1', productName: 'ثلاجة اصطناعية',
  amount: 1_000_000, campaignId: null, campaignAttribution: 'unattributed', requestId: null,
  recordedBy: 'owner', recordedAt: '2026-12-26T10:00:00.000Z', ...over,
} as CommercialSaleRecord);

const productWithCost = { id: 'SYNTH_PRODUCT_1', name: 'ثلاجة اصطناعية', inStock: true, cashPrice: 1_000_000, purchaseCost: 700_000 };
const expense = { id: 'SYNTH_EXP_1', month: '2026-12', amount: 50_000, note: 'إعلان اصطناعي', campaignId: null, campaignAttribution: 'unattributed' as const, requestId: null, voidedAt: null, voidedBy: null, voidReason: null, recordedBy: 'owner', recordedAt: '2026-12-01T00:00:00.000Z' };
const journeyBase = {
  productId: 'SYNTH_PRODUCT_1',
  products: [productWithCost],
  posts: [{ id: 'SYNTH_POST_1', productId: 'SYNTH_PRODUCT_1', status: 'approved' }],
  publishRecords: [{ platform: 'facebook', postId: 'SYNTH_POST_1', productId: 'SYNTH_PRODUCT_1', providerPostId: 'SYNTH_FB_POST_1', state: 'published' }],
  comments: [
    { platform: 'facebook', externalId: 'SYNTH_ECHO_1', postExternalId: 'SYNTH_FB_POST_1', text: 'ردّ المعرض', selfAuthored: true },
    { platform: 'facebook', externalId: 'SYNTH_C_1', postExternalId: 'SYNTH_FB_POST_1', text: 'شكد قسط الثلاجة؟' },
  ],
  leads: [{ id: 'SYNTH_LEAD_1', platform: 'facebook', interestedProductId: 'SYNTH_PRODUCT_1', replyTarget: { commentId: 'SYNTH_C_1' } }],
  sales: [sale()],
  expenses: [expense],
  nowMs: NOW,
};
{
  const lesson = buildSaleOutcomeLesson({ sale: sale(), sales: [sale()], products: [productWithCost], expenses: [expense] });
  check('درس البيع يُبنى من السجل نفسه', lesson.id === 'lesson:sale-outcome:SYNTH_SALE_1' && lesson.sourceRef === 'sale:SYNTH_SALE_1');
  check('الدرس يحمل مرجعي البيع والحملة', lesson.refs?.saleId === 'SYNTH_SALE_1' && lesson.refs?.campaignId === null);
  check('بالتكلفة المسجّلة الدرس حقيقة', lesson.isFact === true && String(lesson.detail).includes('ربح إجمالي موثّق'));
  check('الدرس لا يدّعي صافي ربح الشركة', !String(lesson.detail).includes('صافي'));

  // الذاكرة تحفظ المرجع نفسه ⇒ رحلة الأدلة تُطابق الدرس بالبيع لا بالنص.
  const { entry } = learningEventToMemory(lesson, NOW);
  const refs = entry.refs as Record<string, unknown>;
  check('الذاكرة تحفظ saleId/campaignId', refs.saleId === 'SYNTH_SALE_1' && refs.campaignId === null, JSON.stringify(refs));

  // صفقتان متطابقتان (منتج/مبلغ/شهر) لا تندمجان في درس واحد: الموضوع يحمل معرّف البيع.
  const secondSale = sale({ id: 'SYNTH_SALE_2' });
  const secondLesson = buildSaleOutcomeLesson({ sale: secondSale, sales: [sale(), secondSale], products: [productWithCost], expenses: [expense] });
  const secondEntry = learningEventToMemory(secondLesson, NOW).entry;
  check('درسان لصفقتين متطابقتين يبقيان منفصلين', secondEntry.id !== entry.id && secondEntry.summary !== entry.summary);

  const journey = buildJourneyEvidence({ ...journeyBase, lessons: [{ id: lesson.id, saleId: String(refs.saleId || ''), campaignId: null }] });
  const stageOf = (name: string) => journey.stages.find((s) => s.stage === name)!;
  check('مرحلة البيع متحققة بالمعرّف', stageOf('sale').sourceId === 'SYNTH_SALE_1' && stageOf('sale').verdict === 'ready');
  check('مرحلة الربح متحققة بالتكلفة المسجّلة', stageOf('profit').verdict === 'ready' && String(stageOf('profit').sourceId).includes('purchaseCost'));
  check('مرحلة التعلّم تتحقق بالدرس المحفوظ', stageOf('learning').verdict === 'ready' && stageOf('learning').sourceId === lesson.id);
  check('التفاعل يستبعد ردّ المعرض ويثبت الزبون', stageOf('engagement').sourceId === 'SYNTH_C_1');

  const statement = buildProfitStatement({ monthKey: '2026-12', sales: [sale()], products: [productWithCost], expenses: [expense] });
  check('صافي الربح = إيراد − تكلفة − مصروف', statement.status === 'verified' && statement.totals.netProfit === 250_000, String(statement.totals.netProfit));
}

// 5) بلا تكلفة مسجّلة: لا ربح، والدرس يبقى غير مؤكد (لا تعلّم من نتيجة غير موثقة).
{
  const noCostProduct = { id: 'SYNTH_PRODUCT_1', name: 'ثلاجة اصطناعية', inStock: true, cashPrice: 1_000_000 };
  const lesson = buildSaleOutcomeLesson({ sale: sale(), sales: [sale()], products: [noCostProduct], expenses: [expense] });
  check('بلا تكلفة الدرس غير حقيقي', lesson.isFact === false);
  check('بلا تكلفة لا ادعاء ربح', !String(lesson.detail).includes('موثّق') && String(lesson.detail).includes('غير مؤكد'));

  const journey = buildJourneyEvidence({
    ...journeyBase, products: [noCostProduct],
    lessons: [{ id: lesson.id, saleId: 'SYNTH_SALE_1', campaignId: null }],
  });
  const profit = journey.stages.find((s) => s.stage === 'profit')!;
  check('مرحلة الربح غير متحققة بلا تكلفة', profit.verdict === 'unverified', `${profit.verdict}:${profit.reasonAr}`);
  check('الرحلة لا تُعلن نهاية موثقة', journey.assessment.verifiedEndToEnd === false);
  const statement = buildProfitStatement({ monthKey: '2026-12', sales: [sale()], products: [noCostProduct], expenses: [expense] });
  check('لا صافي ربح بلا تكلفة', statement.totals.netProfit === null && statement.status === 'incomplete');
}

// 6) بلا مصروف مسجّل: لا صافي مؤكد (غياب المصروف ليس صفر إنفاق).
{
  const statement = buildProfitStatement({ monthKey: '2026-12', sales: [sale()], products: [productWithCost] });
  check('غياب المصروف يمنع verified', statement.status === 'incomplete' && statement.totals.netProfit === null);
  check('السبب معلن', statement.missingInputs.some((m) => m.code === 'expense_missing'));
}

const failed = results.filter((r) => !r.ok);
console.log(`PASS commercial outcome learning (synthetic, isolated): ${results.length - failed.length}/${results.length} checks`);
console.log('NOTE: كل المعرّفات SYNTH_* اصطناعية — لا رقم هنا نتيجة تجارية حقيقية.');
