/**
 * B8 — ربط البيع بالمحادثة + تقرير شهري حتمي (منطق صافٍ قابل للاختبار).
 *
 * الغرض: تسجيل صفقة حقيقية (زر «تم البيع») مرتبطة بالمحادثة/الـlead الذي جاءت
 * منه، مع **المنصة المصدر** والمنتج والمبلغ، ثم بناء تقرير شهري حتمي (عدد
 * الاستفسارات والمبيعات لكل منصة) من البيانات الحقيقية فقط.
 *
 * مبادئ ملزمة:
 *   - **لا اختراع**: كل رقم يُشتقّ من سجل حقيقي (استفسار وارد / صفقة مسجّلة).
 *   - **لا جدول جديد**: السجل يبقى داخل مخزن الحالة القائم (مفتاح `commercial`)،
 *     فلا تغيير في مخطط قاعدة البيانات. (قرار المالك: أي جدول جديد يتوقف لموافقته.)
 *   - **حتمي بالكامل**: بلا شبكة، بلا أسرار، بلا ساعة حقيقية (الزمن يُمرَّر).
 */
import { isValidIqdAmount } from './money';
import type { AttributionEvidence, CampaignAttribution } from './campaignAttribution';

export interface CommercialSaleRecord {
  id: string;
  /** منصة المصدر (facebook/instagram/telegram/… أو 'unknown' عند الجهل). */
  sourcePlatform: string;
  /** معرّف الـlead/المحادثة المصدر (إن وُجد). */
  leadId: string | null;
  conversationId: string | null;
  customerName: string | null;
  productId: string | null;
  productName: string;
  /** مبلغ البيع (د.ع صحيح) — من إدخال المالك، لا يُخترع. */
  amount: number;
  /** الحملة المنسوبة + نوع الإسناد (متحقق/إقرار مالك/غير منسوب) — اختيارية لسجلات قديمة. */
  campaignId?: string | null;
  campaignAttribution?: CampaignAttribution;
  /** سلسلة الدليل المحفوظة وقت التسجيل (تثبت `verified` ولو تغيّر المنشور لاحقاً). */
  campaignEvidence?: AttributionEvidence | null;
  /** مفتاح منع تكرار الطلب نفسه (اختياري من العميل). */
  requestId?: string | null;
  /** مُنشئ السجل (معرّف المستخدم) + طابعه الزمني. */
  recordedBy: string;
  recordedAt: string;
}

export const COMMERCIAL_SALE_SOURCE_UNKNOWN = 'unknown';

/** يُطبّع منصة مصدر (حروف صغيرة، بلا فراغات) مع قيمة صريحة عند الجهل. */
export function normalizeSourcePlatform(raw: unknown): string {
  const s = String(raw == null ? '' : raw).trim().toLowerCase();
  return s || COMMERCIAL_SALE_SOURCE_UNKNOWN;
}

/**
 * يبني سجل بيع حقيقي من مدخلات المالك. **يرفض** المدخلات الناقصة (بلا مبلغ موجب
 * أو بلا اسم منتج) بإرجاع null — فلا يُسجَّل بيع وهمي.
 */
export function buildCommercialSaleRecord(input: {
  id: string;
  sourcePlatform?: unknown;
  leadId?: unknown;
  conversationId?: unknown;
  customerName?: unknown;
  productId?: unknown;
  productName?: unknown;
  amount: unknown;
  campaignId?: unknown;
  campaignAttribution?: unknown;
  campaignEvidence?: AttributionEvidence | null;
  requestId?: unknown;
  recordedBy: string;
  recordedAt: string;
}): CommercialSaleRecord | null {
  // الدينار الصحيح فقط: الكسر/المنطقي/العدد غير الآمن لا يصبح بيعة.
  if (!isValidIqdAmount(input.amount)) return null;
  const amount = Number(input.amount);
  const productName = String(input.productName == null ? '' : input.productName).trim().slice(0, 200);
  if (!productName) return null;
  const campaignId = input.campaignId == null || String(input.campaignId).trim() === '' ? null : String(input.campaignId).trim();
  const attribution = input.campaignAttribution === 'verified' || input.campaignAttribution === 'owner_asserted'
    ? input.campaignAttribution
    : (campaignId ? 'owner_asserted' : 'unattributed');
  // لا `verified` بلا سلسلة دليل محفوظة، ولا حملة بلا إسناد.
  const evidence = attribution === 'verified' && input.campaignEvidence ? input.campaignEvidence : null;
  const finalAttribution: CampaignAttribution = attribution === 'verified' && !evidence ? (campaignId ? 'owner_asserted' : 'unattributed') : attribution;
  return {
    id: String(input.id),
    sourcePlatform: normalizeSourcePlatform(input.sourcePlatform),
    leadId: input.leadId == null || String(input.leadId).trim() === '' ? null : String(input.leadId).trim(),
    conversationId: input.conversationId == null || String(input.conversationId).trim() === '' ? null : String(input.conversationId).trim(),
    customerName: input.customerName == null || String(input.customerName).trim() === '' ? null : String(input.customerName).trim().slice(0, 120),
    productId: input.productId == null || String(input.productId).trim() === '' ? null : String(input.productId).trim(),
    productName,
    amount,
    campaignId: finalAttribution === 'unattributed' ? null : campaignId,
    campaignAttribution: finalAttribution,
    campaignEvidence: evidence,
    requestId: input.requestId == null || String(input.requestId).trim() === '' ? null : String(input.requestId).trim().slice(0, 100),
    recordedBy: String(input.recordedBy),
    recordedAt: String(input.recordedAt),
  };
}

/** يُطبّع سجلاً محفوظاً (توافق خلفي: يرفض غير الصالح). */
export function normalizeCommercialSaleRecord(raw: unknown): CommercialSaleRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== 'string' || !r.id) return null;
  const amount = Number(r.amount);
  // توافق خلفي: السجل القديم يبقى كما هو؛ تصفية المبلغ غير الصالح تحدث في التقارير.
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const productName = String(r.productName || '').trim();
  if (!productName) return null;
  const campaignId = typeof r.campaignId === 'string' && r.campaignId.trim() ? r.campaignId.trim() : null;
  const rawAttribution = r.campaignAttribution;
  const evidence = r.campaignEvidence && typeof r.campaignEvidence === 'object'
    ? (r.campaignEvidence as AttributionEvidence)
    : null;
  const campaignAttribution: CampaignAttribution = evidence && campaignId
    ? 'verified'
    : rawAttribution === 'owner_asserted' && campaignId
      ? 'owner_asserted'
      : campaignId && rawAttribution === 'verified'
        ? 'owner_asserted'
        : 'unattributed';
  return {
    id: r.id,
    sourcePlatform: normalizeSourcePlatform(r.sourcePlatform),
    leadId: typeof r.leadId === 'string' && r.leadId ? r.leadId : null,
    conversationId: typeof r.conversationId === 'string' && r.conversationId ? r.conversationId : null,
    customerName: typeof r.customerName === 'string' && r.customerName ? r.customerName : null,
    productId: typeof r.productId === 'string' && r.productId ? r.productId : null,
    productName,
    amount,
    campaignId: campaignAttribution === 'unattributed' ? null : campaignId,
    campaignAttribution,
    campaignEvidence: campaignAttribution === 'verified' ? evidence : null,
    requestId: typeof r.requestId === 'string' && r.requestId ? r.requestId : null,
    recordedBy: typeof r.recordedBy === 'string' ? r.recordedBy : 'unknown',
    recordedAt: typeof r.recordedAt === 'string' ? r.recordedAt : '',
  };
}

/** مفتاح الشهر المحلي (YYYY-MM) من طابع ISO — يُقارَن نصياً فلا زحزحة مناطق. */
export function monthKeyOf(iso: unknown): string | null {
  const s = String(iso == null ? '' : iso);
  const m = /^(\d{4})-(\d{2})/.exec(s);
  if (!m) return null;
  return `${m[1]}-${m[2]}`;
}

export interface MonthlyPlatformRow {
  platform: string;
  /** عدد الاستفسارات الحقيقية (leads) الواردة على هذه المنصة. */
  inquiries: number;
  /** عدد المبيعات المسجّلة المصدرها هذه المنصة. */
  sales: number;
  /** إجمالي قيمة المبيعات (د.ع). */
  salesValue: number;
}

export interface MonthlyCommercialReport {
  month: string;
  rows: MonthlyPlatformRow[];
  totals: { inquiries: number; sales: number; salesValue: number };
  /** صفقات مستبعدة من المجاميع لأن مبلغها غير صالح (كسر/غير آمن) — تعلن ولا تُخفى. */
  excluded: { invalidAmountSales: number };
  noteAr: string;
}

export interface AttributedSplit { sales: number; value: number }

/** مجاميع الإسناد الثلاثة لشهر محدد — منفصلة ولا تُجمع في رقم واحد. */
export function summarizeSaleAttribution(sales: readonly CommercialSaleRecord[], monthKey: string): {
  verified: AttributedSplit; ownerAsserted: AttributedSplit; unattributed: AttributedSplit;
} {
  const out = { verified: { sales: 0, value: 0 }, ownerAsserted: { sales: 0, value: 0 }, unattributed: { sales: 0, value: 0 } };
  for (const sale of sales || []) {
    if (!sale || monthKeyOf(sale.recordedAt) !== monthKey || !isValidIqdAmount(sale.amount)) continue;
    const bucket = sale.campaignAttribution === 'verified' ? out.verified
      : sale.campaignAttribution === 'owner_asserted' ? out.ownerAsserted : out.unattributed;
    bucket.sales += 1;
    bucket.value += Number(sale.amount);
  }
  return out;
}

/**
 * يبني تقريراً شهرياً حتمياً (عدد الاستفسارات والمبيعات لكل منصة) من:
 *  - leads: { platform, createdAt } — استفسارات حقيقية.
 *  - sales: CommercialSaleRecord — صفقات مسجّلة (بـsourcePlatform).
 * الشهر يُحدَّد بـ`monthKey` (YYYY-MM). الصفوف تشمل كل منصة ظهرت في أي منهما.
 * لا يُخترع أي صف لمنصة لم تُسجَّل عليها بيانات.
 */
export function buildMonthlyCommercialReport(input: {
  monthKey: string;
  leads: Array<{ platform?: string | null; createdAt?: string | null }>;
  sales: CommercialSaleRecord[];
}): MonthlyCommercialReport {
  const rows = new Map<string, MonthlyPlatformRow>();
  const ensure = (platform: string): MonthlyPlatformRow => {
    let r = rows.get(platform);
    if (!r) { r = { platform, inquiries: 0, sales: 0, salesValue: 0 }; rows.set(platform, r); }
    return r;
  };
  for (const lead of input.leads || []) {
    if (monthKeyOf(lead?.createdAt) !== input.monthKey) continue;
    ensure(normalizeSourcePlatform(lead?.platform)).inquiries += 1;
  }
  let invalidAmountSales = 0;
  for (const sale of input.sales || []) {
    if (monthKeyOf(sale.recordedAt) !== input.monthKey) continue;
    // نفس قاعدة بند الربح: المبلغ غير الصالح لا يدخل أي مجموع، ويُعلن مستبعداً.
    if (!isValidIqdAmount(sale.amount)) { invalidAmountSales += 1; continue; }
    const row = ensure(sale.sourcePlatform);
    row.sales += 1;
    row.salesValue += sale.amount;
  }
  const list = Array.from(rows.values()).sort((a, b) => (b.sales - a.sales) || (b.inquiries - a.inquiries) || a.platform.localeCompare(b.platform));
  const totals = list.reduce((acc, r) => ({ inquiries: acc.inquiries + r.inquiries, sales: acc.sales + r.sales, salesValue: acc.salesValue + r.salesValue }), { inquiries: 0, sales: 0, salesValue: 0 });
  return {
    month: input.monthKey,
    rows: list,
    totals,
    excluded: { invalidAmountSales },
    noteAr: invalidAmountSales > 0
      ? `${invalidAmountSales} صفقة مستبعدة لأن مبلغها غير صالح (الدينار الصحيح فقط).`
      : 'المجاميع من السجلات الحقيقية فقط، والمبالغ بالدينار الصحيح.',
  };
}
