/**
 * خطة إطلاق منتج بنقرة واحدة — قرارات تسويق مشتقة من السجلات الحقيقية فقط.
 *
 * لماذا: كان بناء الحملة يحتاج من المالك كتابة اسم/مهمة/منصات، ولا يقرأ جاهزية
 * المنصات ولا نوع الوسائط ولا التعلّم من الأداء. فتُنشأ مسودات لمنصات لا تنشر
 * الصورة، وتُجدول في أوقات لم تُتعلَّم. هذه الوحدة تعطي قراراً واحداً قابلاً للتفسير:
 * الهدف، المنصات القابلة للنشر فعلاً، الوسائط، التوقيت، الجمهور، والنطاق الجغرافي.
 *
 * قواعد صارمة:
 *  - منتج غير مسجّل/غير متوفر/بلا سعر مقتبس ⇒ **محجوب** بسببه وإجراء إصلاحه.
 *  - المنصة تدخل الخطة فقط إن كانت متصلة وموثّقة من المزوّد وقادرة على النشر
 *    ووسائطها متوفرة (صورة عامة مسجّلة للمنتج). لا ادعاء جاهزية.
 *  - **لا سقف عددي للمنصات**: كل منصة جاهزة تُختار تلقائياً، وكل منصة في السجل
 *    تظهر بحالتها الدقيقة (جاهزة/مسودة فقط/وسائط ناقصة/صلاحيات/نشر غير مدعوم/غير
 *    مربوطة) — فمنصة سادسة أو سابعة مرتبطة لاحقاً تظهر بلا تعديل كود.
 *  - الاستهداف الجغرافي العضوي غير متاح عبر الواجهات الرسمية ⇒ يُعلن ذلك بصراحة،
 *    ولا يُخترع «جمهور مستهدف» أو منطقة.
 *  - التوقيت لا يُدّعى «أفضل» بلا عيّنة كافية؛ البديل الافتراضي موسوم
 *    `default_unverified` مع الاختبار التالي.
 *
 * منطق صافٍ: لا شبكة، لا أسرار، ولا ساعة حقيقية (الزمن يُمرَّر).
 */

import { priceProvenance, type PriceProvenance } from './priceProvenance';
import { recommendTimingWindow, TIMING_MIN_SAMPLE, type TimingRecommendation, type TimingObservation } from '../brain/timing/timingModel';
import { epochToZonedWallClock, formatWallClock, zonedWallClockToEpoch } from '../../src/utils/scheduleTime';

export type LaunchGoal = 'offer' | 'product_intro' | 'installment_terms' | 'trust_builder' | 'follow_up';
export type LaunchStatus = 'ready' | 'blocked';
export type PlatformSelectionBasis = 'verified_profit' | 'recorded_sales' | 'recorded_inquiries' | 'connected_only';
export type TimingBasis = 'learned' | 'default_unverified';

/**
 * حالة المنصة الواحدة كما تُعرض للمالك — ست حالات منفصلة لا تُخلط:
 * الاتصال ≠ إثبات المزوّد ≠ قدرة النشر ≠ توفر الوسيط ≠ إمكانية الوصول العام.
 */
export type LaunchPlatformReadiness =
  | 'ready_public'        // متصلة + موثّقة + تنشر + وسائط متوفرة + تصل الجمهور تلقائياً
  | 'ready_draft_only'    // الشروط نفسها لكن الرفع مسودة داخل التطبيق (ليست وصولاً عضوياً)
  | 'missing_media'       // متصلة وموثّقة وتنشر، لكن الصورة/الفيديو المطلوب غير متوفر
  | 'permission_needed'   // متصلة لكن المزوّد لم يثبتها (صلاحيات/مراجعة ناقصة)
  | 'publish_unsupported' // سجل الموصل لا يعلن قدرة نشر — لا وعد بقدرة غير موجودة
  | 'not_connected';      // الحساب غير مربوط

export const LAUNCH_PLATFORM_READINESS_LABELS: Record<LaunchPlatformReadiness, string> = {
  ready_public: 'جاهزة للنشر العام تلقائياً',
  ready_draft_only: 'رفع كمسودة فقط — ليست وصولاً عضوياً',
  missing_media: 'وسيط مطلوب غير متوفر',
  permission_needed: 'متصلة — يلزم إثبات صلاحيات المزوّد',
  publish_unsupported: 'النشر غير مدعوم على هذه المنصة',
  not_connected: 'غير مربوطة',
};

export interface LaunchPlatformFact {
  platform: string;
  displayName: string;
  connected: boolean;
  providerVerified: boolean;
  supportsPublish: boolean;
  requiresVideo: boolean;
  requiresMedia: boolean;
  acceptsTextOnly: boolean;
  /** هل يقبل موصل المنصة فيديو حقيقياً؟ (من سجل قدرات الوسائط — لا افتراض). */
  supportsVideo?: boolean;
  /** إجراء الربط/الإعداد الدقيق حين لا تكون المنصة جاهزة (بلا سرّ). */
  setupActionAr: string;
  /**
   * هل يصل المنشور للجمهور تلقائياً؟ المنصة التي تعلن «رفع كمسودة» فقط
   * (مثل TikTok Content Posting Draft) لا تُقدَّم على منصة نشر عام، ويُعلن ذلك
   * للمالك صراحةً — لا يُعدّ «وصولاً عضوياً» بمجرد نجاح الرفع.
   */
  autoPublic?: boolean;
}

/**
 * فيديو الإطلاق المعتمد — يُبنى فقط بعد تحقّق الخادم من مرجع مادة أصدره هو
 * (توقيع + وجود + ملكية + نوع + حجم). لا يُمرَّر رابط عميل خام إلى هذه البنية.
 */
export interface LaunchVideoAsset {
  mediaRef: string;
  url: string;
  mimeType: string;
  bytes: number;
  uploadedAt?: string | null;
}

/** وسيط المسودة لكل منصة: فيديو حين يقبله الموصل، وإلا الصورة، وإلا نص. */
export interface LaunchPlatformMediaChoice {
  type: 'video' | 'image' | 'none';
  url: string | null;
  mediaRef: string | null;
  reasonAr: string;
}

export interface LaunchPlatformQuality {
  platform: string;
  inquiries: number;
  sales: number;
  /** الربح الموثّق فقط؛ `null` = التكلفة غير مسجّلة. */
  grossProfit: number | null;
}

export interface LaunchAudienceTopic {
  topic: string;
  count: number;
}

export interface ProductLaunchPlanInput {
  product: any | null;
  platforms: LaunchPlatformFact[];
  showroom?: { name?: string | null; city?: string | null } | null;
  /** فيديو مرفوع ومتحقَّق منه على الخادم — يفتح المنصات التي تشترط فيديو. */
  video?: LaunchVideoAsset | null;
  /** ملاحظات أداء حقيقية (منصة/وقت/مؤشر) — التوقيت يتعلّم منها فقط. */
  timingObservations?: TimingObservation[];
  platformQuality?: LaunchPlatformQuality[];
  /** مواضيع أسئلة الزبائن الحقيقية على المنتج أو فئته. */
  audienceTopics?: LaunchAudienceTopic[];
  audienceSampleSize?: number;
  nowMs: number;
  minTimingSample?: number;
}

export interface LaunchBlocker {
  code: string;
  reasonAr: string;
  fixAr: string;
}

export interface LaunchPlatformDecision {
  platform: string;
  displayName: string;
  selected: boolean;
  /** حالة المنصة الصريحة — تُعرض للمالك لكل منصة في السجل، لا للمختارة فقط. */
  readiness: LaunchPlatformReadiness;
  statusLabelAr: string;
  connected: boolean;
  providerVerified: boolean;
  supportsPublish: boolean;
  autoPublic: boolean;
  /** إجراء الربط/الإعداد الدقيق حين لا تكون المنصة جاهزة (بلا سرّ). */
  setupActionAr: string;
  reasonAr: string;
  selectionBasis: PlatformSelectionBasis | null;
  evidenceAr: string;
  mediaRequirementAr: string;
  /** الوسيط الفعلي الذي سيُرفق بمسودة هذه المنصة (فيديو/صورة/نص). */
  media: LaunchPlatformMediaChoice;
  timing: {
    status: TimingRecommendation['status'];
    basis: TimingBasis;
    window: string | null;
    hour: number;
    plannedAtWall: string;
    plannedAtIso: string;
    reasonAr: string;
    sampleSize: number;
  };
}

export interface ProductLaunchPlan {
  status: LaunchStatus;
  blockers: LaunchBlocker[];
  product: {
    id: string | null;
    name: string | null;
    category: string | null;
    inStock: boolean | null;
    stockQuantity: number | null;
    imageUrl: string | null;
    cashPrice: number | null;
    installmentMonths: number | null;
    priceCode: PriceProvenance['code'] | null;
    priceReasonAr: string;
    specs: string[];
  };
  goal: LaunchGoal;
  goalReasonAr: string;
  task: string;
  tone: string;
  notes: string;
  platforms: LaunchPlatformDecision[];
  selectedPlatforms: string[];
  /** وسيط الإطلاق الفعلي: الفيديو المرفوع مرة واحدة والصورة المسجّلة للمنتج. */
  media: {
    video: {
      attached: boolean;
      mediaRef: string | null;
      mimeType: string | null;
      bytes: number;
      url: string | null;
      reasonAr: string;
    };
    imageUrl: string | null;
    noteAr: string;
  };
  /** عدّاد صريح لكل حالة منصة — لا رقمان مختلفان لنفس الاسم. */
  platformSummary: {
    total: number;
    connected: number;
    selected: number;
    readyPublic: number;
    readyDraftOnly: number;
    missingMedia: number;
    permissionNeeded: number;
    publishUnsupported: number;
    notConnected: number;
  };
  audience: {
    status: 'supported' | 'insufficient_sample';
    topics: LaunchAudienceTopic[];
    sampleSize: number;
    noteAr: string;
  };
  geo: {
    mode: 'organic_only';
    targetable: boolean;
    showroomCity: string | null;
    noteAr: string;
  };
  learning: {
    usedProfitEvidence: boolean;
    noteAr: string;
  };
  nextActionsAr: string[];
  noteAr: string;
}

const TOPIC_LABELS_AR: Record<string, string> = {
  price: 'السعر',
  installment: 'القسط الشهري',
  installment_terms: 'شروط التقسيط',
  availability: 'التوفر',
  location: 'الموقع',
  hours: 'أوقات العمل',
  warranty: 'الضمان',
  delivery: 'التوصيل',
  general: 'أسئلة عامة',
};

/** ساعة النشر الافتراضية حين لا يوجد دليل توقيت: نافذة المساء (19:00 بغداد). */
export const DEFAULT_PUBLISH_HOUR = 19;
/** فارق التوزيع الأقصى بين منصتين في اليوم نفسه لمنع النشر المتزامن (دقائق). */
export const PLATFORM_STAGGER_MINUTES = 45;
/** نهاية اليوم المحلي (23:59) — لا تتجاوزها المواعيد المولّدة مهما زادت المنصات. */
const DAY_END_MINUTES = 23 * 60 + 59;
/** أقل مهلة بين لحظة القرار والموعد المجدول. */
export const MIN_LEAD_TIME_MS = 60 * 60_000;

const isPublicImageUrl = (value: unknown): boolean => /^https?:\/\/\S+$/i.test(String(value ?? '').trim());

/**
 * يحسب موعد النشر: اليوم نفسه في الساعة المختارة (بغداد)، مع إزاحة لكل منصة،
 * ثم يؤجّل يوماً بعد يوم حتى يبقى الموعد في المستقبل بمهلة كافية.
 */
function plannedSlot(nowMs: number, hour: number, index: number, staggerMinutes: number): { wall: string; iso: string } {
  const minutes = hour * 60 + index * staggerMinutes;
  const baseHour = Math.floor(minutes / 60) % 24;
  const baseMinute = minutes % 60;
  const local = new Date(nowMs + 180 * 60_000);
  const dayStartUtc = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());
  let epoch = NaN;
  for (let addDays = 0; addDays <= 14; addDays += 1) {
    const day = new Date(dayStartUtc + addDays * 86_400_000);
    const clock = {
      year: day.getUTCFullYear(), month: day.getUTCMonth() + 1, day: day.getUTCDate(),
      hour: baseHour, minute: baseMinute, second: 0,
    };
    epoch = zonedWallClockToEpoch(clock);
    if (Number.isFinite(epoch) && epoch >= nowMs + MIN_LEAD_TIME_MS) break;
    epoch = NaN;
  }
  if (!Number.isFinite(epoch)) epoch = nowMs + 24 * 3_600_000;
  return { wall: formatWallClock(epochToZonedWallClock(epoch)), iso: new Date(epoch).toISOString() };
}

/** يبني خطة إطلاق منتج واحدة من حقائق مُمرَّرة فقط. */
export function buildProductLaunchPlan(input: ProductLaunchPlanInput): ProductLaunchPlan {
  const nowMs = Number.isFinite(input.nowMs) ? Number(input.nowMs) : Date.now();
  const product = input.product || null;
  const showroom = input.showroom || {};
  const blockers: LaunchBlocker[] = [];
  const imageUrl = isPublicImageUrl(product?.image) ? String(product.image).trim() : null;
  // الفيديو يُقبل فقط إن كان متحقَّقاً من الخادم (مرجع موقّع موجود ونوعه/حجمه سليم).
  const video = input.video && input.video.url && input.video.mediaRef ? input.video : null;
  const price: PriceProvenance | null = product ? priceProvenance(product, nowMs) : null;
  const months = (() => {
    for (const candidate of [product?.installmentMonths, product?.durationMonths]) {
      const n = Number(candidate);
      if (Number.isInteger(n) && n >= 1 && n <= 60) return n;
    }
    return null;
  })();

  const productView: ProductLaunchPlan['product'] = {
    id: product ? String(product.id) : null,
    name: product?.name ? String(product.name) : null,
    category: product?.category ? String(product.category) : null,
    inStock: typeof product?.inStock === 'boolean' ? product.inStock : null,
    stockQuantity: Number.isFinite(Number(product?.stockQuantity)) ? Number(product.stockQuantity) : null,
    imageUrl,
    cashPrice: price?.cashQuotable ? Number(product?.cashPrice) : null,
    installmentMonths: months,
    priceCode: price?.code ?? null,
    priceReasonAr: price?.reasonAr || 'لا سعر مسجّل — لا يُعلن أي رقم.',
    specs: Array.isArray(product?.specs) ? product.specs.filter((s: any) => typeof s === 'string' && s.trim()).slice(0, 8) : [],
  };

  // 1) بوابة المنتج: لا خطة على منتج غير مسجّل أو غير متوفر أو بلا سعر مقتبس.
  if (!product) {
    blockers.push({ code: 'PRODUCT_NOT_RECORDED', reasonAr: 'لا منتج مسجّل بهذا المعرّف.', fixAr: 'أضف المنتج في قاعدة بيانات المعرض أولاً — الصورة وحدها لا تُثبت منتجاً.' });
  } else {
    if (product.inStock !== true) {
      blockers.push({ code: 'OUT_OF_STOCK', reasonAr: 'المنتج غير متوفر بالمخزون؛ الإعلان عنه محجوب.', fixAr: 'حدّث المخزون على المنتج أو اختر منتجاً متوفراً.' });
    }
    if (!price || !price.cashQuotable) {
      blockers.push({ code: 'PRICE_NOT_QUOTABLE', reasonAr: productView.priceReasonAr, fixAr: 'سجّل سعر الكاش الصحيح (دينار صحيح) واعتمد شروط التقسيط على المنتج.' });
    }
  }

  // 2) الهدف: عرض سعر وتقسيط حين يكون القسط مقتبساً بدليل، وإلا تعريف بالمنتج.
  const goal: LaunchGoal = price?.installmentQuotable ? 'offer' : 'product_intro';
  const goalReasonAr = goal === 'offer'
    ? 'سعر الكاش وحقول التقسيط محفوظة ومتوافقة ⇒ عرض سعر وتقسيط مقتبس من بيانات المعرض.'
    : (price?.cashQuotable
      ? 'سعر الكاش مسجّل فقط ⇒ تعريف بالمنتج وسعر الكاش بلا ادعاء قسط غير محفوظ.'
      : 'لا سعر مقتبس ⇒ لا يُنشأ محتوى تجاري (محجوب).');

  // 3) المنصات: كل منصة في السجل تُصنَّف بحالة واحدة صريحة، والمختارة هي كل
  // الجاهزة فعلاً — بلا سقف عددي ولا أسماء ثابتة (منصة جديدة مرتبطة تظهر تلقائياً).
  const quality = new Map((input.platformQuality || []).map((q) => [q.platform, q]));
  const candidates = input.platforms.map((p, order) => {
    const q = quality.get(p.platform);
    const verifiedProfit = q && typeof q.grossProfit === 'number' && q.grossProfit > 0 ? q.grossProfit : null;
    const basis: PlatformSelectionBasis | null = verifiedProfit !== null
      ? 'verified_profit'
      : (q && q.sales > 0 ? 'recorded_sales' : (q && q.inquiries > 0 ? 'recorded_inquiries' : 'connected_only'));
    const score = verifiedProfit !== null ? 3 : basis === 'recorded_sales' ? 2 : basis === 'recorded_inquiries' ? 1 : 0;
    // الفيديو المرفوع يُفعّل المنصات التي تشترطه أو تقبله؛ الصورة تبقى للمنصات
    // التي لا تقبل فيديو أو حين لا يوجد فيديو. لا ادعاء وسيط غير موجود.
    const videoCapable = p.supportsVideo === true;
    const mediaOk = p.requiresVideo
      ? Boolean(video)
      : p.requiresMedia
        ? Boolean((video && videoCapable) || imageUrl)
        : true;
    const mediaChoice: LaunchPlatformMediaChoice = video && videoCapable
      ? {
        type: 'video',
        url: video.url,
        mediaRef: video.mediaRef,
        reasonAr: p.requiresVideo
          ? 'يُرفع الفيديو الحقيقي عبر مسار الرفع المخصص لهذه المنصة.'
          : 'الفيديو المرفوع من الجهاز يُستخدم لهذه المنصة (رابط عام أو رفع فعلي حسب موصلها).',
      }
      : imageUrl
        ? { type: 'image', url: imageUrl, mediaRef: null, reasonAr: 'صورة المنتج المسجّلة (رابط عام) — هذه المنصة لا تقبل الفيديو أو لم يُرفع فيديو.' }
        : { type: 'none', url: null, mediaRef: null, reasonAr: 'لا وسيط مرفق؛ تُنشر نصاً فقط حيث يسمح الموصل.' };
    const autoPublic = p.autoPublic !== false;
    const readiness: LaunchPlatformReadiness = !p.supportsPublish
      ? 'publish_unsupported'
      : !p.connected
        ? 'not_connected'
        : !p.providerVerified
          ? 'permission_needed'
          : !mediaOk
            ? 'missing_media'
            : (autoPublic ? 'ready_public' : 'ready_draft_only');
    const publishable = readiness === 'ready_public' || readiness === 'ready_draft_only';
    const mediaRequirementAr = p.requiresVideo
      ? (video ? 'فيديو حقيقي مرفوع من الجهاز ومتحقَّق منه — يغطي شرط هذه المنصة.' : 'تحتاج فيديو فعلياً — ارفع فيديو المنتج من الهاتف أو الحاسوب؛ صورة المنتج لا تكفي.')
      : p.requiresMedia
        ? (video && videoCapable
          ? 'الفيديو المرفوع من الجهاز يُستخدم لهذه المنصة.'
          : imageUrl
            ? 'تقبل صورة برابط عام (صورة المنتج المسجّلة) أو فيديو مرفوعاً.'
            : 'تحتاج رابط صورة عام أو فيديو مرفوعاً؛ المنتج بلا صورة مسجّلة.')
        : 'تقبل نصاً مجرّداً.';
    const readinessReasonAr = readiness === 'publish_unsupported'
      ? 'سجل الموصل لا يعلن قدرة نشر على هذه المنصة — لا تُنشأ لها مسودة ولا يُوعَد بوصول.'
      : readiness === 'not_connected'
        ? 'الحساب غير مربوط — لا تُنشأ مسودة لمنصة غير متصلة.'
        : readiness === 'permission_needed'
          ? 'الاتصال قائم لكن المزوّد لم يثبته (صلاحيات/مراجعة ناقصة) — لا نشر بلا إثبات.'
          : readiness === 'missing_media'
            ? `وسائط غير متوفرة: ${mediaRequirementAr}`
            : (basis === 'verified_profit'
              ? `أعلى ربح موثّق على هذه المنصة (${verifiedProfit!.toLocaleString('en-US')} د.ع) — تُقدَّم على غيرها.`
              : basis === 'recorded_sales'
                ? `بيعات مسجّلة سابقة على هذه المنصة (${q!.sales}) — دليل تشغيل لا ضمان نتيجة.`
                : basis === 'recorded_inquiries'
                  ? `استفسارات زبائن مسجّلة على هذه المنصة (${q!.inquiries}).`
                  : 'منصة متصلة وموثّقة من المزوّد وقادرة على النشر — لا دليل أداء سابق بعد.');
    const reasonAr = autoPublic
      ? readinessReasonAr
      : `${readinessReasonAr} — تُرفع كمسودة داخل تطبيق المنصة ولا تصل الجمهور تلقائياً؛ أكملها يدوياً.`;
    return { fact: p, order, score, autoPublic, basis, publishable, readiness, reasonAr, mediaRequirementAr, mediaChoice };
  });

  // الربح/البيع أولاً، ثم النشر العام قبل «الرفع كمسودة»، ثم ترتيب السجل.
  // **بلا سقف**: كل منصة جاهزة تُختار، فلا تُحجب منصة سادسة/سابعة بصمت.
  const selected = candidates
    .filter((c) => c.publishable)
    .sort((a, b) => (b.score - a.score) || (Number(b.autoPublic) - Number(a.autoPublic)) || (a.order - b.order));
  if (!selected.length) {
    blockers.push({
      code: 'NO_READY_PLATFORM',
      reasonAr: 'لا منصة متصلة وموثّقة قادرة على نشر هذا المنتج الآن.',
      fixAr: input.platforms.find((p) => p.connected)?.setupActionAr
        || 'اربط منصة واحدة على الأقل من مركز ربط المنصات (OAuth/رمز بوت) وأعد المحاولة.',
    });
  }

  // 4) التوقيت: تعلّم من ملاحظات الأداء الحقيقية؛ وإلا افتراضي موسوم صراحةً.
  const observations = (input.timingObservations || []).filter((o) => Number.isFinite(o.performance) && o.performance > 0);
  const minSample = Math.max(2, input.minTimingSample ?? TIMING_MIN_SAMPLE);
  const platformDecisions: LaunchPlatformDecision[] = candidates.map((c) => {
    const selectedIndex = selected.findIndex((s) => s.fact.platform === c.fact.platform);
    const isSelected = selectedIndex >= 0;
    const timing = recommendTimingWindow({ observations, platform: c.fact.platform, minSample });
    const hour = timing.status === 'supported' && timing.suggestedHour !== null ? timing.suggestedHour : DEFAULT_PUBLISH_HOUR;
    // الإزاحة تتقلّص مع زيادة المنصات كي تبقى المواعيد في اليوم نفسه ولا تتزامن.
    const staggerMinutes = selected.length <= 1
      ? 0
      : Math.max(1, Math.min(PLATFORM_STAGGER_MINUTES, Math.floor((DAY_END_MINUTES - hour * 60) / (selected.length - 1))));
    const slot = plannedSlot(nowMs, hour, Math.max(0, selectedIndex), staggerMinutes);
    return {
      platform: c.fact.platform,
      displayName: c.fact.displayName,
      selected: isSelected,
      readiness: c.readiness,
      statusLabelAr: LAUNCH_PLATFORM_READINESS_LABELS[c.readiness],
      connected: c.fact.connected,
      providerVerified: c.fact.providerVerified,
      supportsPublish: c.fact.supportsPublish,
      autoPublic: c.autoPublic,
      setupActionAr: c.fact.setupActionAr,
      reasonAr: c.reasonAr,
      selectionBasis: c.basis,
      evidenceAr: c.basis === 'verified_profit' || c.basis === 'recorded_sales' || c.basis === 'recorded_inquiries'
        ? 'من سجلات البيع/الاستفسار المحفوظة لهذه المنصة.'
        : 'من حالة الاتصال الموثّقة في سجل المنصات.',
      mediaRequirementAr: c.mediaRequirementAr,
      media: c.mediaChoice,
      timing: {
        status: timing.status,
        basis: timing.status === 'supported' ? 'learned' : 'default_unverified',
        window: timing.window,
        hour,
        plannedAtWall: slot.wall,
        plannedAtIso: slot.iso,
        reasonAr: timing.status === 'supported'
          ? timing.reason
          : `لا عيّنة توقيت كافية لهذه المنصة (${timing.sampleSize} < ${minSample}) — استُخدم موعد افتراضي غير مُتعلَّم.`,
        sampleSize: timing.sampleSize,
      },
    };
  });

  const platformSummary: ProductLaunchPlan['platformSummary'] = {
    total: platformDecisions.length,
    connected: platformDecisions.filter((p) => p.connected).length,
    selected: selected.length,
    readyPublic: platformDecisions.filter((p) => p.readiness === 'ready_public').length,
    readyDraftOnly: platformDecisions.filter((p) => p.readiness === 'ready_draft_only').length,
    missingMedia: platformDecisions.filter((p) => p.readiness === 'missing_media').length,
    permissionNeeded: platformDecisions.filter((p) => p.readiness === 'permission_needed').length,
    publishUnsupported: platformDecisions.filter((p) => p.readiness === 'publish_unsupported').length,
    notConnected: platformDecisions.filter((p) => p.readiness === 'not_connected').length,
  };

  // 5) الجمهور: من أسئلة الزبائن الفعلية فقط؛ لا سمات شخصية ولا تخمين.
  const topics = (input.audienceTopics || []).filter((t) => t && typeof t.topic === 'string' && t.count > 0).slice(0, 6);
  const audienceSampleSize = Number.isFinite(input.audienceSampleSize) ? Number(input.audienceSampleSize) : topics.reduce((n, t) => n + t.count, 0);
  const audienceStatus = audienceSampleSize >= 3 && topics.length > 0 ? 'supported' : 'insufficient_sample';

  const task = product
    ? `عرض تسويقي لمنتج ${productView.name} من ${String(showroom.name || 'معرض الغرابي')} بسعره وشروط تقسيطه المسجّلة.`
    : '';
  const notes = topics.length
    ? `أسئلة الزبائن الأكثر تكراراً: ${topics.map((t) => TOPIC_LABELS_AR[t.topic] || t.topic).join('، ')}.`
    : '';

  const nextActionsAr: string[] = [];
  const notSelectedConnected = platformDecisions.filter((p) => p.connected && !p.selected);
  if (blockers.length) nextActionsAr.push(blockers[0].fixAr);
  else {
    nextActionsAr.push(`اعتمد المسودات بنقرة واحدة؛ ستُجدول تلقائياً في المواعيد أعلاه (${selected.length} منصة مختارة من ${platformSummary.connected} متصلة).`);
    if (notSelectedConnected.length) {
      nextActionsAr.push(`منصات متصلة لم تُختر لهذا المنتج: ${notSelectedConnected.map((p) => `${p.displayName} (${p.statusLabelAr})`).join(' · ')} — كل سبب معلن أدناه.`);
    }
    if (platformDecisions.filter((p) => p.selected).every((p) => p.timing.basis === 'default_unverified')) {
      nextActionsAr.push('المواعيد افتراضية غير مُتعلَّمة؛ بعد أول نشر مقاس سيتعلّم النظام النافذة الأفضل.');
    }
    if (video) {
      nextActionsAr.push(`الفيديو مرفوع مرة واحدة (${Math.ceil(video.bytes / 1024)} كيلوبايت) ويُستخدم على كل منصة يقبل موصلها الفيديو؛ لا رفع مكرر لكل منصة.`);
    } else if (input.platforms.some((p) => p.requiresVideo && p.connected)) {
      nextActionsAr.push('ارفع فيديو المنتج من الهاتف أو الحاسوب لتفتح المنصات التي تشترط فيديو (يوتيوب) — الصورة وحدها لا تكفي.');
    }
    if (!imageUrl && !video) nextActionsAr.push('أضف رابط صورة عام للمنتج لتمكين إنستغرام/تيك توك من النشر.');
  }

  return {
    status: blockers.length ? 'blocked' : 'ready',
    blockers,
    product: productView,
    goal,
    goalReasonAr,
    task,
    tone: 'احترافية ومباشرة موجهة لعملاء التقسيط',
    notes,
    platforms: platformDecisions,
    selectedPlatforms: selected.map((s) => s.fact.platform),
    media: {
      video: video
        ? {
          attached: true,
          mediaRef: video.mediaRef,
          mimeType: video.mimeType,
          bytes: video.bytes,
          url: video.url,
          reasonAr: 'فيديو حقيقي اختاره المالك من جهازه، رُفع مرة واحدة وتحقّق الخادم من مرجعه ونوعه وحجمه وملكيته.',
        }
        : {
          attached: false,
          mediaRef: null,
          mimeType: null,
          bytes: 0,
          url: null,
          reasonAr: 'لم يُرفع فيديو؛ تُستخدم صورة المنتج المسجّلة، والمنصات التي تشترط فيديو تبقى مستبعدة بسببها.',
        },
      imageUrl,
      noteAr: video
        ? 'الفيديو يُرفع مرة واحدة ويُوزَّع على المنصات التي يقبلها موصلها؛ لا مصنع فيديو ولا رفع منفصل لكل منصة. لا نشر قبل اعتماد المالك.'
        : 'لا فيديو مرفوع. الصورة المسجّلة تُستخدم حيث تكفي، ولا يُختلق وسيط لمنصة تشترط فيديو.',
    },
    platformSummary,
    audience: {
      status: audienceStatus,
      topics,
      sampleSize: audienceSampleSize,
      noteAr: audienceStatus === 'supported'
        ? 'الجمهور موصوف بأسئلة حقيقية مسجّلة، لا بسمات شخصية.'
        : 'لا عيّنة كافية من أسئلة الزبائن على هذا المنتج؛ لا يُدّعى جمهور مستهدف.',
    },
    geo: {
      mode: 'organic_only',
      targetable: false,
      showroomCity: showroom.city ? String(showroom.city).trim() || null : null,
      noteAr: 'الوصول العضوي لا يوفّر استهدافاً جغرافياً عبر واجهات المنصات الرسمية؛ يُذكر موقع المعرض فقط إن كان مسجّلاً. الاستهداف المدفوع خارج نطاق هذه الخطة.',
    },
    learning: {
      usedProfitEvidence: [...quality.values()].some((q) => typeof q.grossProfit === 'number' && q.grossProfit > 0),
      noteAr: 'ترتيب المنصات يبدأ من الربح الموثّق، ثم البيع المسجّل، ثم الاستفسارات، ثم الاتصال فقط — لا من التفاعل.',
    },
    nextActionsAr,
    noteAr: 'خطة حتمية من بيانات المعرض والاتصالات الحقيقية؛ لا تنشر شيئاً بنفسها. تُعرض كل منصة في السجل بحالتها، وتُختار تلقائياً كل منصة جاهزة بلا سقف عددي.',
  };
}
