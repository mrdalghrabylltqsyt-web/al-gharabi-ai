/**
 * فيديو الإطلاق: مرجع مادة أصدره الخادم + جاهزية المنصات المُعاد حسابها.
 *
 * يثبت الحالات المفصلية التي تفصل «اتصال المنصة» عن «قبولها للفيديو»:
 *  - بلا فيديو: المنصات التي تشترط فيديو تبقى missing_media ولا تُختار.
 *  - بفيديو متحقَّق: يوتيوب/إنستغرام/تيك توك تُفتح، والمنصة التي لا تقبل فيديو
 *    تبقى على الصورة/النص ولا يُدّعى لها فيديو.
 *  - نفس مرجع المادة يُستخدم لكل المنصات (رفع واحد، لا مصنع فيديو).
 *  - التحقق يرفض: رابط خارجي، توقيعاً خاطئاً، مادة غير موجودة، مالكاً آخر،
 *    نوعاً غير مدعوم، ملفاً فارغاً، وحجماً فوق الحد — بلا أي طلب شبكة.
 */

import { createHmac } from 'node:crypto';
import { buildProductLaunchPlan, type LaunchPlatformFact, type LaunchVideoAsset } from '../social/productLaunchPlan';
import {
  verifyLaunchVideoAsset,
  parseServerMediaUrl,
  LAUNCH_VIDEO_MAX_BYTES,
  type LaunchMediaAssetRecord,
} from '../social/launchVideoAsset';

let passed = 0;
const failures: string[] = [];
function check(name: string, condition: boolean, detail = ''): void {
  if (condition) passed += 1;
  else failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
}
function group(title: string): void { console.log(`\n▸ ${title}`); }

const NOW = Date.parse('2026-12-30T09:00:00.000Z');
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
  supportsVideo: over.supportsVideo,
  autoPublic: over.autoPublic,
  setupActionAr: over.setupActionAr || 'اربط الحساب من مركز ربط المنصات.',
});

const FB = platform({ platform: 'facebook', displayName: 'فيسبوك', supportsVideo: true });
const IG = platform({ platform: 'instagram', displayName: 'إنستغرام', requiresMedia: true, acceptsTextOnly: false, supportsVideo: true });
const YT = platform({ platform: 'youtube', displayName: 'يوتيوب', requiresVideo: true, requiresMedia: true, acceptsTextOnly: false, supportsVideo: true });
const TT = platform({ platform: 'tiktok', displayName: 'تيك توك', requiresMedia: true, acceptsTextOnly: false, supportsVideo: true, autoPublic: false });
const TG = platform({ platform: 'telegram', displayName: 'تيليغرام' }); // نص فقط، لا فيديو
const GMB = platform({ platform: 'google_business', displayName: 'Google Business', requiresMedia: true, acceptsTextOnly: false, supportsVideo: false });
const X_UNSUPPORTED = platform({ platform: 'x', displayName: 'X', supportsPublish: false });
const OFF = platform({ platform: 'snapchat', displayName: 'سناب شات', connected: false, providerVerified: false });
const SIXTH = platform({ platform: 'sixth_network', displayName: 'شبكة سادسة', requiresMedia: true, supportsVideo: true });

const VIDEO: LaunchVideoAsset = {
  mediaRef: 'm-0123456789abcdef', url: 'https://app.example.com/api/public/video/m-0123456789abcdef?sig=abc',
  mimeType: 'video/mp4', bytes: 2_000_000, uploadedAt: NOW_ISO,
};

const baseInput = {
  product,
  platforms: [FB, IG, YT, TT, TG, GMB, X_UNSUPPORTED, OFF],
  showroom: { name: 'معرض الغرابي', city: 'بغداد' },
  nowMs: NOW,
};

group('1) بلا فيديو: المنصات التي تشترط فيديو لا تُختار');
const withoutVideo = buildProductLaunchPlan(baseInput);
check('الخطة جاهزة بالصورة وحدها', withoutVideo.status === 'ready', JSON.stringify(withoutVideo.blockers));
check('يوتيوب missing_media بلا فيديو', withoutVideo.platforms.find((p) => p.platform === 'youtube')?.readiness === 'missing_media');
check('يوتيوب غير مختار', !withoutVideo.selectedPlatforms.includes('youtube'));
check('سبب يوتيوب يذكر رفع فيديو من الجهاز', (withoutVideo.platforms.find((p) => p.platform === 'youtube')?.mediaRequirementAr || '').includes('الهاتف'));
check('إنستغرام مختارة بالصورة', withoutVideo.selectedPlatforms.includes('instagram'));
check('وسيط إنستغرام صورة', withoutVideo.platforms.find((p) => p.platform === 'instagram')?.media.type === 'image');
check('الخطة تعلن غياب الفيديو', withoutVideo.media.video.attached === false && withoutVideo.media.video.url === null);
check('منصة غير مربوطة => not_connected', withoutVideo.platforms.find((p) => p.platform === 'snapchat')?.readiness === 'not_connected');
check('منصة بلا قدرة نشر => publish_unsupported', withoutVideo.platforms.find((p) => p.platform === 'x')?.readiness === 'publish_unsupported');
check('إجراء تالٍ يطلب رفع فيديو ليوتيوب', withoutVideo.nextActionsAr.some((a) => a.includes('فيديو')));

group('2) فيديو متحقَّق: يفتح المنصات التي تقبله فقط');
const withVideo = buildProductLaunchPlan({ ...baseInput, video: VIDEO });
check('يوتيوب صار جاهزاً للنشر العام', withVideo.platforms.find((p) => p.platform === 'youtube')?.readiness === 'ready_public');
check('يوتيوب مختار', withVideo.selectedPlatforms.includes('youtube'));
check('إنستغرام تستخدم الفيديو', withVideo.platforms.find((p) => p.platform === 'instagram')?.media.type === 'video');
check('فيسبوك تستخدم الفيديو', withVideo.platforms.find((p) => p.platform === 'facebook')?.media.type === 'video');
check('تيك توك مسودة فقط وليس وصولاً عاماً', withVideo.platforms.find((p) => p.platform === 'tiktok')?.readiness === 'ready_draft_only');
check('تيك توك مختار كمسودة', withVideo.selectedPlatforms.includes('tiktok'));
check('تيليغرام لا يُدّعى لها فيديو', withVideo.platforms.find((p) => p.platform === 'telegram')?.media.type !== 'video');
check('Google Business تبقى على الصورة (لا تقبل فيديو)', withVideo.platforms.find((p) => p.platform === 'google_business')?.media.type === 'image');
check('كل الوسائط الفيديو تستخدم نفس مرجع المادة (رفع واحد)', withVideo.platforms.filter((p) => p.media.type === 'video').every((p) => p.media.mediaRef === VIDEO.mediaRef));
check('الخطة تعلن الفيديو المرفوع', withVideo.media.video.attached === true && withVideo.media.video.bytes === VIDEO.bytes);
check('لا سقف منصات: كل الجاهز مختار', withVideo.selectedPlatforms.length === withVideo.platformSummary.selected);

group('3) منصة سادسة مرتبطة لاحقاً تظهر وتُختار تلقائياً مع الفيديو');
const six = buildProductLaunchPlan({ ...baseInput, platforms: [...baseInput.platforms, SIXTH], video: VIDEO });
check('الشبكة السادسة ظاهرة', six.platforms.some((p) => p.platform === 'sixth_network'));
check('الشبكة السادسة مختارة بلا تعديل كود', six.selectedPlatforms.includes('sixth_network'));
check('عدّاد المنصات يطابق السجل', six.platformSummary.total === 9);

group('4) منتج بلا صورة لكن مع فيديو: المنصات التي تقبل الفيديو تبقى');
const noImageWithVideo = buildProductLaunchPlan({ ...baseInput, product: { ...product, image: '' }, video: VIDEO });
check('إنستغرام مختارة بالفيديو رغم غياب الصورة', noImageWithVideo.selectedPlatforms.includes('instagram'));
check('يوتيوب مختار بالفيديو', noImageWithVideo.selectedPlatforms.includes('youtube'));
check('Google Business (صورة مطلوبة) مستبعدة بلا صورة', !noImageWithVideo.selectedPlatforms.includes('google_business'));

group('5) شكل مرجع المادة: الشكل الخادمي فقط');
const ok = parseServerMediaUrl(VIDEO.url);
check('رابط الخادم الموقّع يُقرأ', ok?.mediaRef === VIDEO.mediaRef && Boolean(ok?.signature));
check('رابط خارجي مرفوض', parseServerMediaUrl('https://evil.example.com/video.mp4') === null);
check('مسار مختلف مرفوض', parseServerMediaUrl('https://app.example.com/api/public/video/../../etc/passwd?sig=x') === null);
check('معرّف غير صالح مرفوض', parseServerMediaUrl('https://app.example.com/api/public/video/not-a-ref?sig=x') === null);
check('توقيع ناقص مرفوض', parseServerMediaUrl(`https://app.example.com/api/public/video/${VIDEO.mediaRef}`) === null);
check('مصادقة داخل الرابط مرفوضة', parseServerMediaUrl(`https://user:pass@app.example.com/api/public/video/${VIDEO.mediaRef}?sig=x`) === null);

group('6) التحقق من المادة: توقيع/وجود/ملكية/نوع/حجم');
const secret = 'launch-video-test-secret';
const sign = (ref: string) => createHmac('sha256', secret).update(`media:${ref}`).digest('base64url');
const record = (over: Partial<LaunchMediaAssetRecord> = {}): LaunchMediaAssetRecord => ({
  mediaRef: VIDEO.mediaRef, ownerId: 'owner-1', mimeType: 'video/mp4', bytes: 1_000_000, createdAt: NOW_ISO, ...over,
});
const deps = (assets: Record<string, LaunchMediaAssetRecord>) => ({
  verifySignature: (ref: string, sig: string) => sig === sign(ref),
  lookup: (ref: string) => assets[ref] || null,
  canonicalUrl: (ref: string) => `https://app.example.com/api/public/video/${ref}?sig=${sign(ref)}`,
});
const url = (ref: string, sig = sign(ref)) => `https://app.example.com/api/public/video/${ref}?sig=${sig}`;
const verify = (videoUrl: unknown, requesterId = 'owner-1', isOwner = true, assets: Record<string, LaunchMediaAssetRecord> = { [VIDEO.mediaRef]: record() }) =>
  verifyLaunchVideoAsset({ videoUrl, requesterId, isOwner, deps: deps(assets) });

const good = verify(url(VIDEO.mediaRef));
check('مادة سليمة تُقبل', good.ok === true && good.asset?.mediaRef === VIDEO.mediaRef, JSON.stringify(good));
check('الرابط المعتمد يُعاد من الخادم لا من نص العميل', good.ok && good.asset?.url.includes(`sig=${sign(VIDEO.mediaRef)}`));
check('بلا فيديو ⇒ VIDEO_NOT_PROVIDED', verify('').code === 'VIDEO_NOT_PROVIDED');
check('رابط خارجي ⇒ VIDEO_NOT_SERVER_HOSTED', verify('https://evil.example.com/v.mp4').code === 'VIDEO_NOT_SERVER_HOSTED');
check('توقيع خاطئ ⇒ VIDEO_SIGNATURE_INVALID', verify(url(VIDEO.mediaRef, 'bad')).code === 'VIDEO_SIGNATURE_INVALID');
check('مادة محذوفة/منتهية ⇒ VIDEO_ASSET_UNAVAILABLE', verify(url('m-ffffffffffffffff')).code === 'VIDEO_ASSET_UNAVAILABLE');
check('مادة مستخدم آخر ⇒ VIDEO_ASSET_FORBIDDEN', verify(url(VIDEO.mediaRef), 'staff-9', false).code === 'VIDEO_ASSET_FORBIDDEN');
check('المالك يستطيع استخدام مادة موظفه', verify(url(VIDEO.mediaRef), 'owner-1', true, { [VIDEO.mediaRef]: record({ ownerId: 'staff-1' }) }).ok === true);
check('نوع غير مدعوم ⇒ VIDEO_MIME_UNSUPPORTED', verify(url(VIDEO.mediaRef), 'owner-1', true, { [VIDEO.mediaRef]: record({ mimeType: 'image/png' }) }).code === 'VIDEO_MIME_UNSUPPORTED');
check('ملف فارغ ⇒ VIDEO_EMPTY', verify(url(VIDEO.mediaRef), 'owner-1', true, { [VIDEO.mediaRef]: record({ bytes: 0 }) }).code === 'VIDEO_EMPTY');
check('حجم فوق الحد ⇒ VIDEO_TOO_LARGE', verify(url(VIDEO.mediaRef), 'owner-1', true, { [VIDEO.mediaRef]: record({ bytes: LAUNCH_VIDEO_MAX_BYTES + 1 }) }).code === 'VIDEO_TOO_LARGE');
check('مادة سجلها الخادم بلا مالك تُقبل', verify(url(VIDEO.mediaRef), 'staff-1', false, { [VIDEO.mediaRef]: record({ ownerId: null }) }).ok === true);

group('7) فيديو غير صالح لا يفتح منصة');
const bogus = buildProductLaunchPlan({ ...baseInput, video: { mediaRef: '', url: '', mimeType: '', bytes: 0 } });
check('فيديو بلا مرجع/رابط يُعامل كغير موجود', bogus.media.video.attached === false);
check('يوتيوب يبقى مستبعداً', !bogus.selectedPlatforms.includes('youtube'));

console.log(`\n${failures.length ? '❌' : '✅'} فيديو الإطلاق: ${passed} فحصاً ناجحاً، ${failures.length} فاشلاً.`);
if (failures.length) { for (const f of failures) console.error(`  - ${f}`); process.exit(1); }
