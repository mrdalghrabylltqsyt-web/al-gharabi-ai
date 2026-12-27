/**
 * نتيجة بيع حقيقية → درس تعلّم (منطق صافٍ).
 *
 * لماذا: كانت حلقة التعلّم تُغذّى من استجابة المنصات فقط، فالبحث في «الرحلة»
 * (منتج → ... → بيع → ربح → تعلّم) لا يجد درساً مشتقاً من البيع أبداً، وعدّاد
 * الذاكرة في حلقة التعلّم يبقى صفراً رغم صفقات مسجّلة. هنا يُبنى الدرس من **سجل
 * البيع نفسه** مع مرجعي `saleId`/`campaignId` كي تُطابقه رحلة الأدلة.
 *
 * قواعد الصدق:
 *  - `isFact` لا يكون true إلا بتكلفة شراء مسجّلة (ربح إجمالي موثّق)؛ بلا تكلفة
 *    يبقى الدرس ملاحظة غير مؤكدة، ولا يُدّعى ربح صافٍ إطلاقاً.
 *  - لا رقم من نسبة افتراضية ولا من اسم منتج: التكلفة من سجل المنتج فقط.
 */
import { buildProfitStatement, type ProfitExpense, type ProfitReturnRecord } from './profitAccounting';
import { monthKeyOf, type CommercialSaleRecord } from './commercialSales';
import type { LearningEvent } from '../brain/learning/learningLoop';

export function buildSaleOutcomeLesson(input: {
  sale: CommercialSaleRecord;
  sales: readonly CommercialSaleRecord[];
  products?: readonly any[];
  expenses?: readonly ProfitExpense[];
  returns?: readonly ProfitReturnRecord[];
}): LearningEvent {
  const sale = input.sale;
  const monthKey = monthKeyOf(sale.recordedAt) || '';
  const statement = buildProfitStatement({
    monthKey, sales: input.sales, products: input.products || [],
    expenses: input.expenses || [], returns: input.returns || [],
  });
  const line = statement.lines.find((l) => String(l.saleId) === String(sale.id)) || null;
  const verified = Boolean(line && line.costStatus === 'recorded' && line.grossProfit !== null);
  return {
    id: `lesson:sale-outcome:${sale.id}`,
    kind: 'OUTCOME',
    // معرّف البيع داخل الموضوع يمنع دمج درسين مختلفين لصفقتين متطابقتين (نفس المنتج والمبلغ).
    subject: `صفقة ${sale.productName || sale.productId || sale.id} — ${sale.id}`,
    detail: verified && line
      ? `بيع ${sale.amount} د.ع على ${sale.sourcePlatform} بربح إجمالي موثّق ${line.grossProfit} د.ع (تكلفة الجهاز مسجّلة) — سجل ${sale.id}.`
      : `بيع ${sale.amount} د.ع على ${sale.sourcePlatform} بلا تكلفة شراء مسجّلة — ربح غير مؤكد ولا ادعاء صافٍ (سجل ${sale.id}).`,
    source: 'commercialSales',
    sourceRef: `sale:${sale.id}`,
    sampleSize: 1,
    confidence: 'low',
    isFact: verified,
    at: sale.recordedAt,
    providerId: null,
    refs: { saleId: sale.id, campaignId: sale.campaignId || null },
  };
}
