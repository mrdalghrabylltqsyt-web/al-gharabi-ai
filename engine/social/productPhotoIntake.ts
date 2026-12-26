/**
 * استقبال صورة منتج من المالك → حسم المنتج المسجّل → حقائق موثّقة (منطق صافٍ).
 *
 * لماذا: المطلوب «أعطِ الموظف صورة سبلت فيعرف المنتج». لكن الصورة وحدها **ليست
 * دليلاً** على أنّ المنتج المسجّل هو نفسه؛ ولا يوجد في المشروع نموذج رؤية يقرأ
 * الصور. الاختيار الصادق: لا نخترع مواصفات من صورة. نطلب إشارة تعريف واحدة معها
 * (اختيار المالك أو نص الموديل/العائلة أو باركود مسجّل)، ونحسمها بمحرّك المطابقة
 * القائم. الصورة تبقى مُرفقاً مطلوباً للكليشة، ومصدرُ الحقائق يبقى سجل المنتج.
 *
 * الحالات:
 *  - `resolved`     — منتج واحد مسجّل، وسعر/مخزون/مواصفات من سجله.
 *  - `ambiguous`    — أكثر من منتج محتمل ⇒ يُعرض المرشحون ويُطلب الاختيار.
 *  - `unidentified` — لا مطابقة ⇒ لا كليشة ولا سعر.
 *  - `mismatch`     — المالك اختار منتجاً لكن نص الموديل يناقضه ⇒ لا دمج.
 *
 * لا كليشة (`canGenerateDraft`) إلا بمواصفات مسجّلة + سعر كاش قابل للاقتباس +
 * مخزون متوفر. الغائب يُعلن في `missing` ولا يُخترع.
 */
import { priceProvenance, type PriceProvenance } from './priceProvenance';
import { extractInquiryAttributes, matchProducts } from './productMatch';
import { productNamedInText } from './productResolution';

export type PhotoIntakeVerdict = 'resolved' | 'ambiguous' | 'unidentified' | 'mismatch';

export interface PhotoIntakeInput {
  products: readonly any[];
  /** مُرفق الصورة (مطلوب للكليشة؛ لا يُستخدم للتعريف الآلي). */
  imageRef?: string | null;
  /** نص الموديل/العائلة كما يكتبه المالك على الصورة. */
  modelText?: string | null;
  /** باركود/SKU إن كان مسجّلاً على المنتج. */
  barcode?: string | null;
  /** اختيار المالك المباشر. */
  productId?: string | null;
  nowMs?: number;
}

export interface PhotoIntakeFacts {
  specs: string[];
  cashPrice: number | null;
  inStock: boolean | null;
  price: PriceProvenance;
  category: string | null;
  image: string | null;
}

export interface PhotoIntakeResult {
  verdict: PhotoIntakeVerdict;
  productId: string | null;
  productName: string | null;
  product: any | null;
  facts: PhotoIntakeFacts | null;
  /** ما الذي استُخدم فعلاً للحسم (شفافية). */
  determinedBy: 'owner_selection' | 'barcode' | 'name_match' | 'attribute_match' | 'none';
  candidates: Array<{ id: string; name: string }>;
  missing: string[];
  canGenerateDraft: boolean;
  reasonAr: string;
}

const clean = (v: unknown): string => String(v == null ? '' : v).trim();

const EMPTY = (verdict: PhotoIntakeVerdict, reasonAr: string, extra: Partial<PhotoIntakeResult> = {}): PhotoIntakeResult => ({
  verdict,
  productId: null,
  productName: null,
  product: null,
  facts: null,
  determinedBy: 'none',
  candidates: [],
  missing: ['product_identification'],
  canGenerateDraft: false,
  reasonAr,
  ...extra,
});

/** يفتح حقائق المنتج من سجله فقط: لا اشتقاق من الصورة ولا من الاسم. */
export function productFacts(product: any, nowMs: number): PhotoIntakeFacts {
  return {
    specs: Array.isArray(product?.specs) ? product.specs.map((s: any) => String(s || '').trim()).filter(Boolean) : [],
    cashPrice: Number.isSafeInteger(Number(product?.cashPrice)) && Number(product?.cashPrice) > 0 ? Number(product.cashPrice) : null,
    inStock: typeof product?.inStock === 'boolean' ? product.inStock : null,
    price: priceProvenance(product, nowMs),
    category: product?.category ? String(product.category) : null,
    image: product?.image ? String(product.image) : null,
  };
}

function barcodeMatch(barcode: string, products: readonly any[]): any | null {
  if (!barcode) return null;
  const hits = products.filter((p) => {
    const values = [p?.barcode, p?.sku, p?.modelNumber].map(clean).filter(Boolean);
    return values.some((v) => v === barcode);
  });
  return hits.length === 1 ? hits[0] : null;
}

/** يحسم منتجاً واحداً من الإشارات المتاحة، ثم يبني حقائقه وخطة الكليشة. */
export function resolveProductFromPhoto(input: PhotoIntakeInput): PhotoIntakeResult {
  const nowMs = Number.isFinite(input.nowMs) ? Number(input.nowMs) : Date.now();
  const products = (Array.isArray(input.products) ? input.products : []).filter(Boolean);
  const imageRef = clean(input.imageRef);
  const modelText = clean(input.modelText);
  const barcode = clean(input.barcode);
  const selectedId = clean(input.productId);

  if (!imageRef) {
    return EMPTY('unidentified', 'لا صورة مقدَّمة — لا تبدأ رحلة إعلان بلا صورة أو منتج محدّد.', { missing: ['image'] });
  }

  let product: any = null;
  let determinedBy: PhotoIntakeResult['determinedBy'] = 'none';
  const candidates: any[] = [];

  if (selectedId) {
    product = products.find((p) => String(p.id) === selectedId) || null;
    if (!product) return EMPTY('unidentified', 'المنتج المحدّد غير موجود في سجل المعرض.', { missing: ['product_registered'] });
    determinedBy = 'owner_selection';
    // إذا أضاف المالك نص موديل، فيجب أن يطابق المنتج المحدّد — وإلا لا دمج بلا دليل.
    if (modelText && productNamedInText(modelText, [product]) === null) {
      return EMPTY('mismatch', 'نص الموديل لا يطابق المنتج المحدّد — لا تُبنى كليشة على تطابق غير مثبت.', {
        missing: ['product_identification_conflict'],
      });
    }
  } else if (barcode) {
    product = barcodeMatch(barcode, products);
    if (!product) return EMPTY('unidentified', 'لا منتج مسجّل بهذا الباركود/SKU (أو عدّة منتجات) — أضف الباركود على المنتج أو اختره يدوياً.', { missing: ['product_registered_by_barcode'] });
    determinedBy = 'barcode';
  } else if (modelText) {
    const named = productNamedInText(modelText, products);
    if (named) { product = named; determinedBy = 'name_match'; }
    else {
      const matched = matchProducts(extractInquiryAttributes(modelText), products);
      if (matched.confident && matched.best) { product = matched.best; determinedBy = 'attribute_match'; }
      else {
        const cands = matched.candidates.map((c) => ({ id: String(c.id), name: String(c.name || '') }));
        if (cands.length > 0) {
          return EMPTY('ambiguous', 'أكثر من منتج محتمل — اختر المنتج الصحيح من المرشحين.', { candidates: cands });
        }
        return EMPTY('unidentified', 'لا منتج مسجّل يطابق هذا الموديل — لا اختراع مواصفات أو سعر.', { missing: ['product_registered'] });
      }
    }
  } else {
    return EMPTY('unidentified', 'الصورة وحدها لا تُثبت المنتج — أضف الموديل أو الباركود أو اختر المنتج المسجّل. لا تُخترع مواصفات من صورة.', { missing: ['product_identification'] });
  }

  const facts = productFacts(product, nowMs);
  const missing: string[] = [];
  if (facts.specs.length === 0) missing.push('specs_not_recorded');
  if (facts.cashPrice === null) missing.push('price_not_recorded');
  if (facts.inStock === null) missing.push('stock_not_recorded');
  else if (facts.inStock === false) missing.push('out_of_stock');
  if (facts.price.code === 'price_stale') missing.push('price_stale');
  if (facts.cashPrice !== null && facts.price.cashQuotable !== true) missing.push(`price_${facts.price.code}`);

  const canGenerateDraft = missing.length === 0;
  const reasonAr = canGenerateDraft
    ? 'منتج مسجّل بمواصفات وسعر ومخزون ومرفق صورة — الكليشة تُبنى من هذه الحقائق فقط.'
    : `لا كليشة بعد: ${missing.map((m) => ({
      specs_not_recorded: 'المواصفات غير مسجّلة',
      price_not_recorded: 'السعر غير مسجّل',
      stock_not_recorded: 'حالة المخزون غير مسجّلة',
      out_of_stock: 'المنتج غير متوفر',
      price_stale: 'السعر قديم ويحتاج مراجعة',
    } as Record<string, string>)[m] || 'السعر غير قابل للاقتباس').join('، ')}.`;

  return {
    verdict: 'resolved',
    productId: String(product.id),
    productName: String(product.name || '') || null,
    product,
    facts,
    determinedBy,
    candidates: [],
    missing,
    canGenerateDraft,
    reasonAr,
  };
}
