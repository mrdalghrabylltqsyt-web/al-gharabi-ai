/**
 * خطة إطلاق المنتج — منطق صافٍ، بلا شبكة ولا ساعة حقيقية.
 *
 * يثبت أن القرار **مشتق من الأدلة** ولا يخترع شيئاً:
 *  - منتج غير مسجّل/غير متوفر/بلا سعر مقتبس ⇒ محجوب بسببه وإجراء إصلاحه.
 *  - منصة تدخل الخطة فقط إن كانت متصلة وموثّقة وقادرة على النشر ووسائطها متوفرة.
 *  - فيديو مطلوب ⇒ صورة المنتج لا تكفي (لا ادعاء قدرة).
 *  - التوقيت لا يُدّعى «أفضل» بلا عيّنة؛ البديل موسوم default_unverified.
 *  - الاستهداف الجغرافي العضوي يُعلن غير متاح (لا اختراع جمهور/منطقة).
 *  - ترتيب المنصات يبدأ من الربح الموثّق ثم البيع ثم الاستفسارات ثم الاتصال.
 */

import { buildProductLaunchPlan, DEFAULT_PUBLISH_HOUR, MIN_LEAD_TIME_MS } from '../social/productLaunchPlan';
import type { LaunchPlatformFact } from '../social/productLaunchPlan';
import { nextFutureWallClock } from '../social/scheduleShift';

let passed = 0;
const failures: string[] = [];
function check(name: string, condition: boolean, detail = ''): void {
  if (condition) passed += 1;
  else failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
}
function group(title: string): void { console.log(`\n▸ ${title}`); }

const NOW = Date.parse('2026-12-28T09:00:00.000Z'); // 12:00 بغداد
const NOW_ISO = new Date(NOW).toISOString();

const product = {
  id: 'p1', name: 'ثلاجة سامسونج 16 قدم', category: 'appliances',
  cashPrice: 1_000_000, installmentMonths: 10, installmentMarkupPercent: 25,
  installmentPrice: 1_250_000, monthlyInstallment: 125_000,
  installmentMarkupSource: 'owner_recorded', priceRecordedAt: NOW_ISO,
  inStock: true, stockQuantity: 4, image: 'https://cdn.example.com/fridge.jpg',
  specs: ['16 قدم', 'إنفرتر'],
};

const platform = (over: Partial<LaunchPlatformFact> & { platform: string }): LaunchPlatformFact => ({
  platform: over.platform,
  displayName: over.displayName || over.platform,
  connected: over.connected ?? true,
  providerVerified: over.providerVerified ?? true,
  supportsPublish: over.supportsPublish ?? true,
  requiresVideo: over.requiresVideo ?? false,
  requiresMedia: over.requiresMedia ?? false,
  acceptsTextOnly: over.acceptsTextOnly ?? true,
  autoPublic: over.autoPublic,
  setupActionAr: over.setupActionAr || 'اربط الحساب من مركز ربط المنصات.',
});

const FB = platform({ platform: 'facebook', displayName: 'فيسبوك' });
const IG = platform({ platform: 'instagram', displayName: 'إنستغرام', requiresMedia: true, acceptsTextOnly: false });
const YT = platform({ platform: 'youtube', displayName: 'يوتيوب', requiresVideo: true, requiresMedia: true, acceptsTextOnly: false });
const TT_OFF = platform({ platform: 'tiktok', displayName: 'تيك توك', connected: false, providerVerified: false });
const X_UNVERIFIED = platform({ platform: 'x', displayName: 'X', providerVerified: false });

const baseInput = {
  product,
  platforms: [FB, IG, YT, TT_OFF, X_UNVERIFIED],
  showroom: { name: 'معرض الغرابي', city: 'بغداد' },
  nowMs: NOW,
};

group('1) بوابة المنتج');
const noProduct = buildProductLaunchPlan({ ...baseInput, product: null });
check('منتج غير مسجّل ⇒ blocked', noProduct.status === 'blocked');
check('سبب PRODUCT_NOT_RECORDED معلن', noProduct.blockers.some((b) => b.code === 'PRODUCT_NOT_RECORDED'));
check('إجراء الإصلاح مذكور', noProduct.blockers.every((b) => b.fixAr.length > 10));

const outOfStock = buildProductLaunchPlan({ ...baseInput, product: { ...product, inStock: false } });
check('غير متوفر ⇒ blocked OUT_OF_STOCK', outOfStock.blockers.some((b) => b.code === 'OUT_OF_STOCK'));

const noPrice = buildProductLaunchPlan({ ...baseInput, product: { ...product, cashPrice: 0, installmentPrice: undefined, monthlyInstallment: undefined } });
check('بلا سعر ⇒ blocked PRICE_NOT_QUOTABLE', noPrice.blockers.some((b) => b.code === 'PRICE_NOT_QUOTABLE'));
check('لا سعر معلن في الخطة', noPrice.product.cashPrice === null);

group('2) اختيار المنصات بالدليل');
const ready = buildProductLaunchPlan(baseInput);
check('الخطة جاهزة', ready.status === 'ready', JSON.stringify(ready.blockers));
check('فيسبوك مختارة', ready.selectedPlatforms.includes('facebook'));
check('إنستغرام مختارة (صورة عامة موجودة)', ready.selectedPlatforms.includes('instagram'));
check('يوتيوب مستبعد (فيديو مطلوب)', !ready.selectedPlatforms.includes('youtube'));
check('سبب استبعاد يوتيوب يذكر الفيديو', (ready.platforms.find((p) => p.platform === 'youtube')?.reasonAr || '').includes('فيديو'));
check('منصة غير مربوطة مستبعدة', !ready.selectedPlatforms.includes('tiktok'));
check('منصة غير موثّقة مستبعدة', !ready.selectedPlatforms.includes('x'));
check('كل قرار منصة يحمل سبباً', ready.platforms.every((p) => p.reasonAr.length > 5));

const noImage = buildProductLaunchPlan({ ...baseInput, product: { ...product, image: '' } });
check('بلا صورة ⇒ إنستغرام مستبعدة', !noImage.selectedPlatforms.includes('instagram'));
check('بلا صورة ⇒ فيسبوك تبقى (تقبل نصاً)', noImage.selectedPlatforms.includes('facebook'));
check('سبب إنستغرام يذكر الصورة', (noImage.platforms.find((p) => p.platform === 'instagram')?.reasonAr || '').includes('صورة'));

const noneReady = buildProductLaunchPlan({ ...baseInput, platforms: [TT_OFF, X_UNVERIFIED] });
check('لا منصة جاهزة ⇒ blocked NO_READY_PLATFORM', noneReady.blockers.some((b) => b.code === 'NO_READY_PLATFORM'));

const draftOnly = platform({ platform: 'tiktok', displayName: 'تيك توك', requiresMedia: true, acceptsTextOnly: false, autoPublic: false });
const withDraftOnly = buildProductLaunchPlan({
  ...baseInput,
  platforms: [draftOnly, FB, IG],
});
check('منصة «رفع كمسودة» تُرتَّب بعد كل منصات النشر العام', withDraftOnly.selectedPlatforms[withDraftOnly.selectedPlatforms.length - 1] === 'tiktok', JSON.stringify(withDraftOnly.selectedPlatforms));
check('منصة «رفع كمسودة» تُختار بلا سقف لكن بحالة صريحة', withDraftOnly.platforms.find((p) => p.platform === 'tiktok')?.readiness === 'ready_draft_only');
check('سبب الاستبعاد يعلن أنها مسودة داخل التطبيق', String(withDraftOnly.platforms.find((p) => p.platform === 'tiktok')?.reasonAr || '').includes('مسودة'));

group('2b) لا سقف عددي: 2 و5 و6 و8 منصات جاهزة');
/** يبني منصة جاهزة للنشر العام برقم متسلسل (لا أسماء ثابتة في الكود). */
const readyPlatform = (n: number) => platform({ platform: `p${n}`, displayName: `منصة ${n}` });
const caps: Array<[number, number]> = [[2, 2], [5, 5], [6, 6], [8, 8]];
for (const [count, expected] of caps) {
  const many = buildProductLaunchPlan({ ...baseInput, platforms: Array.from({ length: count }, (_, i) => readyPlatform(i + 1)) });
  check(`${count} منصة جاهزة ⇒ ${expected} مختارة (بلا سقف)`, many.selectedPlatforms.length === expected, JSON.stringify(many.selectedPlatforms));
  check(`${count} منصة جاهزة ⇒ كلها مختارة`, many.platforms.every((p) => p.selected), JSON.stringify(many.platforms.map((p) => [p.platform, p.selected])));
  check(`${count} منصة جاهزة ⇒ العدّاد يطابق الاختيار`, many.platformSummary.selected === expected && many.platformSummary.readyPublic === expected, JSON.stringify(many.platformSummary));
  const slots = many.platforms.map((p) => p.timing.plannedAtIso);
  check(`${count} منصة ⇒ المواعيد متباعدة بلا تزامن`, new Set(slots).size === slots.length, JSON.stringify(slots));
  check(`${count} منصة ⇒ المواعيد في المستقبل وفي اليوم نفسه`, many.platforms.every((p) => Date.parse(p.timing.plannedAtIso) >= NOW + MIN_LEAD_TIME_MS - 1000 && p.timing.plannedAtWall.includes('T')), JSON.stringify(slots));
  check(`${count} منصة ⇒ المواعيد لا تتجاوز منتصف الليل`, many.platforms.every((p) => Number(p.timing.plannedAtWall.slice(11, 13)) >= DEFAULT_PUBLISH_HOUR), JSON.stringify(many.platforms.map((p) => p.timing.plannedAtWall)));
}

// منصة تُضاف لاحقاً (بدون أي تعديل كود) تظهر وتُختار تلقائياً.
const five = Array.from({ length: 5 }, (_, i) => readyPlatform(i + 1));
const beforeSixth = buildProductLaunchPlan({ ...baseInput, platforms: five });
const afterSixth = buildProductLaunchPlan({ ...baseInput, platforms: [...five, readyPlatform(6)] });
check('خمس منصات ⇒ خمس مختارة', beforeSixth.selectedPlatforms.length === 5);
check('ربط منصة سادسة ⇒ تصير ستة مختارة بلا تعديل', afterSixth.selectedPlatforms.length === 6 && afterSixth.selectedPlatforms.includes('p6'), JSON.stringify(afterSixth.selectedPlatforms));

group('2c) كل منصة تظهر بحالتها الصريحة (لا اختفاء ولا ادعاء)');
const draftOnlyText = platform({ platform: 'tiktok', displayName: 'تيك توك', autoPublic: false });
const mixed = buildProductLaunchPlan({
  ...baseInput,
  product: { ...product, image: '' },
  platforms: [
    FB, IG, YT,
    platform({ platform: 'x', displayName: 'X', supportsPublish: false, connected: false, providerVerified: false }),
    platform({ platform: 'wa', displayName: 'واتساب', supportsPublish: false }),
    platform({ platform: 'threads', displayName: 'ثريدز', providerVerified: false }),
    draftOnlyText,
    platform({ platform: 'snap', displayName: 'سناب', connected: false, providerVerified: false }),
  ],
});
check('كل منصة في المدخل لها قرار في الخطة', mixed.platforms.length === 8, String(mixed.platforms.length));
check('جاهزة للنشر العام: فيسبوك فقط بلا صورة', mixed.platforms.find((p) => p.platform === 'facebook')?.readiness === 'ready_public');
check('صورة مطلوبة غير متوفرة: إنستغرام', mixed.platforms.find((p) => p.platform === 'instagram')?.readiness === 'missing_media');
check('فيديو مطلوب: يوتيوب', mixed.platforms.find((p) => p.platform === 'youtube')?.readiness === 'missing_media');
check('صلاحيات المزوّد: ثريدز متصلة وغير موثّقة', mixed.platforms.find((p) => p.platform === 'threads')?.readiness === 'permission_needed');
check('نشر غير مدعوم: X وواتساب', mixed.platforms.find((p) => p.platform === 'x')?.readiness === 'publish_unsupported' && mixed.platforms.find((p) => p.platform === 'wa')?.readiness === 'publish_unsupported');
check('غير مربوطة: سناب', mixed.platforms.find((p) => p.platform === 'snap')?.readiness === 'not_connected');
check('مسودة فقط: تيك توك', mixed.platforms.find((p) => p.platform === 'tiktok')?.readiness === 'ready_draft_only');
check('المختارة = الجاهزة فعلاً فقط', mixed.selectedPlatforms.length === 2 && ['facebook', 'tiktok'].every((p) => mixed.selectedPlatforms.includes(p)), JSON.stringify(mixed.selectedPlatforms));
check('كل منصة غير مختارة تحمل سبباً وإجراءً', mixed.platforms.filter((p) => !p.selected).every((p) => p.reasonAr.length > 10 && p.setupActionAr.length > 5));
check('العدّاد يفصل الحالات الست', mixed.platformSummary.missingMedia === 2 && mixed.platformSummary.permissionNeeded === 1 && mixed.platformSummary.publishUnsupported === 2 && mixed.platformSummary.notConnected === 1 && mixed.platformSummary.readyDraftOnly === 1 && mixed.platformSummary.readyPublic === 1, JSON.stringify(mixed.platformSummary));
check('لا ادعاء نشر عام لمنصة مسودة', mixed.platforms.filter((p) => p.readiness === 'ready_draft_only').every((p) => p.autoPublic === false && !p.reasonAr.includes('نشر عام تلقائي')));
check('لا منصة غير موثّقة مختارة', mixed.platforms.filter((p) => !p.providerVerified).every((p) => !p.selected));
check('لا منصة بلا قدرة نشر مختارة', mixed.platforms.filter((p) => !p.supportsPublish).every((p) => !p.selected));

group('3) الهدف');
check('سعر كاش + تقسيط محفوظ ⇒ offer', ready.goal === 'offer');
const cashOnly = buildProductLaunchPlan({
  ...baseInput,
  product: { ...product, installmentPrice: undefined, monthlyInstallment: undefined, installmentMarkupPercent: undefined },
});
check('سعر كاش فقط ⇒ product_intro', cashOnly.goal === 'product_intro');
check('سبب الهدف معلن', ready.goalReasonAr.includes('تقسيط') && cashOnly.goalReasonAr.includes('الكاش'));

group('4) التوقيت');
check('بلا عيّنة ⇒ default_unverified', ready.platforms.filter((p) => p.selected).every((p) => p.timing.basis === 'default_unverified'));
check('الساعة الافتراضية 19', ready.platforms.filter((p) => p.selected).every((p) => p.timing.hour === DEFAULT_PUBLISH_HOUR));
const slots = ready.platforms.filter((p) => p.selected).map((p) => p.timing.plannedAtIso);
check('مواعيد النشر في المستقبل', slots.every((iso) => Date.parse(iso) >= NOW + MIN_LEAD_TIME_MS - 1000));
check('المواعيد متباعدة (لا نشر متزامن)', new Set(slots).size === slots.length);

const observations = [
  // نافذة الصباح (09:00 بغداد = 06:00Z) بتفاعل عالٍ ⇒ يُتعلَّم
  { platform: 'facebook', at: '2026-12-20T06:10:00.000Z', performance: 40 },
  { platform: 'facebook', at: '2026-12-21T06:20:00.000Z', performance: 35 },
  { platform: 'facebook', at: '2026-12-22T06:30:00.000Z', performance: 38 },
  { platform: 'facebook', at: '2026-12-23T06:05:00.000Z', performance: 41 },
  { platform: 'facebook', at: '2026-12-22T19:00:00.000Z', performance: 2 },
];
const learned = buildProductLaunchPlan({ ...baseInput, timingObservations: observations });
const fbTiming = learned.platforms.find((p) => p.platform === 'facebook')!.timing;
check('توقيت فيسبوك متعلَّم من العيّنة', fbTiming.basis === 'learned' && fbTiming.status === 'supported', JSON.stringify(fbTiming));
check('العيّنة معلنة', fbTiming.sampleSize === 5, String(fbTiming.sampleSize));

group('5) الجمهور والنطاق الجغرافي');
check('بلا أسئلة ⇒ insufficient_sample', ready.audience.status === 'insufficient_sample');
check('لا موضوع مخترع', ready.audience.topics.length === 0);
const withAudience = buildProductLaunchPlan({
  ...baseInput,
  audienceTopics: [{ topic: 'price', count: 4 }, { topic: 'installment', count: 2 }],
  audienceSampleSize: 6,
});
check('أسئلة حقيقية ⇒ supported', withAudience.audience.status === 'supported');
check('النطاق الجغرافي غير قابل للاستهداف عضوياً', ready.geo.targetable === false && ready.geo.mode === 'organic_only');
check('مدينة المعرض المسجّلة تُذكر', ready.geo.showroomCity === 'بغداد');
check('ملاحظة النطاق صريحة', ready.geo.noteAr.includes('جغرافي'));

group('6) التعلّم من الربح');
const profitRanked = buildProductLaunchPlan({
  ...baseInput,
  platformQuality: [
    { platform: 'facebook', inquiries: 1, sales: 0, grossProfit: null },
    { platform: 'instagram', inquiries: 3, sales: 2, grossProfit: 150_000 },
  ],
});
check('الربح الموثّق يتقدّم على غيره', profitRanked.selectedPlatforms[0] === 'instagram', JSON.stringify(profitRanked.selectedPlatforms));
check('دليل الربح معلن', profitRanked.platforms.find((p) => p.platform === 'instagram')!.selectionBasis === 'verified_profit');
check('learning.usedProfitEvidence = true', profitRanked.learning.usedProfitEvidence === true);

const inquiryRanked = buildProductLaunchPlan({
  ...baseInput,
  platformQuality: [
    { platform: 'facebook', inquiries: 0, sales: 0, grossProfit: null },
    { platform: 'instagram', inquiries: 5, sales: 0, grossProfit: null },
  ],
});
check('الاستفسارات ترتّب عند غياب الربح', inquiryRanked.selectedPlatforms[0] === 'instagram');

group('7) اعتماد متأخر: الموعد الماضي يُنقل ليوم لاحق بنفس الساعة المحلية');
const NOW_MS = NOW; // 12:00 بغداد
const pastSameDay = nextFutureWallClock('2026-12-28T09:00', NOW_MS);
check('موعد مضى في اليوم نفسه ⇒ غداً 09:00', pastSameDay.wall === '2026-12-29T09:00' && pastSameDay.shiftedDays === 1, JSON.stringify(pastSameDay));
const futureSlot = nextFutureWallClock('2026-12-28T19:00', NOW_MS);
check('موعد مستقبل يبقى كما هو', futureSlot.wall === '2026-12-28T19:00' && futureSlot.shiftedDays === 0);
const oldWall = nextFutureWallClock('2026-12-25T19:00', NOW_MS);
check('موعد قديم بأيام يُنقل لأقرب تكرار مستقبلي (اليوم نفسه 19:00)', oldWall.wall === '2026-12-28T19:00' && oldWall.shiftedDays === 3, JSON.stringify(oldWall));
check('جدار بغداد محفوظ (لا انزياح 3 ساعات)', String(oldWall.wall).endsWith('T19:00'));
check('متأخر أكثر من أسبوع ⇒ لا إزاحة صامتة (يُعاد التخطيط)', nextFutureWallClock('2026-12-01T19:00', NOW_MS).wall === null);
check('موعد غير صالح ⇒ لا تخمين', nextFutureWallClock('غير صالح', NOW_MS).wall === null);

console.log(`\n${failures.length ? '❌' : '✅'} خطة الإطلاق: ${passed} فحصاً ناجحاً، ${failures.length} فاشلاً.`);
if (failures.length) {
  for (const f of failures) console.log(`  - ${f}`);
  process.exit(1);
}
