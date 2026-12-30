/**
 * التحقق من فيديو الإطلاق المُستضاف داخل المشروع — منطق صافٍ بلا شبكة.
 *
 * لماذا: مسار الإطلاق يجب أن يقبل **مرجع مادة أصدره الخادم نفسه** فقط، لا أي
 * رابط يرسله العميل. رابط عشوائي (أو رابط خارجي) قد يجعل المزوّد يسحب محتوى
 * غير مملوك أو عنواناً داخلياً (SSRF) أو وسيطاً غير صالح. القاعدة:
 *  - يُقبل فقط شكل `/api/public/video/<ref>?sig=<hmac>` الذي يبنيه `publicMediaUrl`.
 *  - التوقيع HMAC يُتحقق منه قبل أي شيء (لا تخمين معرّف ملف غيره).
 *  - المادة يجب أن تكون مسجّلة في مخزن الوسائط (لم تُحذف/تُستبدل).
 *  - الملكية: من رفع المادة أو المالك فقط.
 *  - النوع والحجم من سجل المادة نفسه لا من تصريح العميل.
 *  - الرابط المعتمد يُعاد من الخادم (canonicalUrl) فلا يُستخدم نص العميل في النشر.
 */

/** الأنواع المقبولة — نفس قائمة مخزن الوسائط ومنفّذ الرفع. */
export const LAUNCH_VIDEO_ALLOWED_MIME: ReadonlySet<string> = new Set([
  'video/mp4', 'video/webm', 'video/quicktime', 'video/x-matroska', 'video/x-msvideo',
]);
/** سقف حجم المادة — نفس سقف مخزن المحتوى (12MB). */
export const LAUNCH_VIDEO_MAX_BYTES = 12 * 1024 * 1024;

export type LaunchVideoErrorCode =
  | 'VIDEO_NOT_PROVIDED'
  | 'VIDEO_NOT_SERVER_HOSTED'
  | 'VIDEO_SIGNATURE_INVALID'
  | 'VIDEO_ASSET_UNAVAILABLE'
  | 'VIDEO_ASSET_FORBIDDEN'
  | 'VIDEO_EMPTY'
  | 'VIDEO_MIME_UNSUPPORTED'
  | 'VIDEO_TOO_LARGE';

export interface VerifiedLaunchVideo {
  mediaRef: string;
  /** رابط عام يُعاد بناؤه من الخادم — لا يُستخدم نص العميل. */
  url: string;
  mimeType: string;
  bytes: number;
  uploadedAt: string | null;
}

/**
 * حكم واحد مسطّح (لا اتحاد مميَّز): `ok=true` مع `asset`، أو `ok=false` مع
 * `code`/`reasonAr`. الشكل المسطّح يجعل كل مستدعٍ يقرأ نفس الحقول بلا تضييق أنواع.
 */
export interface LaunchVideoVerification {
  ok: boolean;
  asset: VerifiedLaunchVideo | null;
  code: LaunchVideoErrorCode | null;
  reasonAr: string;
}

export interface LaunchMediaAssetRecord {
  mediaRef: string;
  /** معرّف من رفع المادة؛ null لمادة سجّلها الخادم نفسه. */
  ownerId: string | null;
  mimeType: string;
  bytes: number;
  createdAt?: string | null;
}

export interface VerifyLaunchVideoDeps {
  /** تحقق توقيع HMAC لمادة (زمن ثابت في الخادم). */
  verifySignature: (mediaRef: string, signature: string) => boolean;
  /** قراءة سجل المادة من مخزن الوسائط — null إن لم تعد موجودة. */
  lookup: (mediaRef: string) => LaunchMediaAssetRecord | null;
  /** بناء الرابط العام المعتمد من الخادم. */
  canonicalUrl: (mediaRef: string) => string;
  allowedMime?: ReadonlySet<string>;
  maxBytes?: number;
}

/**
 * يستخرج مرجع المادة وتوقيعه من رابط خدمة الوسائط العامة.
 * يُعيد null لأي رابط لا يطابق الشكل (رابط خارجي/مسار آخر/توقيع ناقص).
 */
export function parseServerMediaUrl(raw: unknown): { mediaRef: string; signature: string } | null {
  if (typeof raw !== 'string') return null;
  const value = raw.trim();
  if (!value || value.length > 2048) return null;
  let url: URL;
  try { url = new URL(value); } catch { return null; }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.username || url.password) return null;
  const match = /^\/api\/public\/video\/([^/]+)$/.exec(url.pathname);
  if (!match) return null;
  let mediaRef: string;
  try { mediaRef = decodeURIComponent(match[1]); } catch { return null; }
  if (!/^m-[0-9a-f]{8,64}$/i.test(mediaRef)) return null;
  const signature = url.searchParams.get('sig') || '';
  if (!signature) return null;
  return { mediaRef, signature };
}

/**
 * حكم واحد على فيديو الإطلاق: مقبول بمرجعه المعتمد، أو مرفوض بسببه الصريح.
 * لا يلمس الشبكة ولا يثق بأي حقل يرسله العميل (النوع/الحجم من السجل).
 */
export function verifyLaunchVideoAsset(input: {
  videoUrl: unknown;
  requesterId: string;
  isOwner: boolean;
  deps: VerifyLaunchVideoDeps;
}): LaunchVideoVerification {
  const raw = input.videoUrl;
  if (raw === undefined || raw === null || (typeof raw === 'string' && !raw.trim())) {
    return { ok: false, asset: null, code: 'VIDEO_NOT_PROVIDED', reasonAr: 'لم يُرفع فيديو لهذا الإطلاق.' };
  }
  const parsed = parseServerMediaUrl(raw);
  if (!parsed) {
    return {
      ok: false,
      asset: null,
      code: 'VIDEO_NOT_SERVER_HOSTED',
      reasonAr: 'رابط الفيديو ليس مرجعاً أصدره الخادم بعد رفع الملف؛ لا تُقبل الروابط الخارجية أو المُدخلة يدوياً.',
    };
  }
  if (!input.deps.verifySignature(parsed.mediaRef, parsed.signature)) {
    return { ok: false, asset: null, code: 'VIDEO_SIGNATURE_INVALID', reasonAr: 'توقيع رابط الفيديو غير صالح؛ أعد رفع الملف من زر الرفع.' };
  }
  const record = input.deps.lookup(parsed.mediaRef);
  if (!record) {
    return {
      ok: false,
      asset: null,
      code: 'VIDEO_ASSET_UNAVAILABLE',
      reasonAr: 'المادة المرفوعة لم تعد متوفرة في المخزن (انتهت صلاحيتها أو أُزيلت)؛ أعد رفع الفيديو.',
    };
  }
  if (record.ownerId && record.ownerId !== input.requesterId && !input.isOwner) {
    return { ok: false, asset: null, code: 'VIDEO_ASSET_FORBIDDEN', reasonAr: 'هذه المادة رفعها مستخدم آخر؛ لا يمكن استخدامها في إطلاقك.' };
  }
  const bytes = Number(record.bytes);
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return { ok: false, asset: null, code: 'VIDEO_EMPTY', reasonAr: 'ملف الفيديو فارغ أو تالف؛ أعد اختيار ملف صالح.' };
  }
  const allowed = input.deps.allowedMime || LAUNCH_VIDEO_ALLOWED_MIME;
  const mimeType = String(record.mimeType || '').toLowerCase().split(';')[0].trim();
  if (!allowed.has(mimeType)) {
    return { ok: false, asset: null, code: 'VIDEO_MIME_UNSUPPORTED', reasonAr: `نوع الفيديو (${mimeType || 'غير معروف'}) غير مدعوم للنشر.` };
  }
  const maxBytes = Number.isFinite(Number(input.deps.maxBytes)) ? Number(input.deps.maxBytes) : LAUNCH_VIDEO_MAX_BYTES;
  if (bytes > maxBytes) {
    return { ok: false, asset: null, code: 'VIDEO_TOO_LARGE', reasonAr: `حجم الفيديو يتجاوز الحد المسموح (${Math.floor(maxBytes / 1048576)}MB).` };
  }
  return {
    ok: true,
    code: null,
    reasonAr: 'فيديو مرفوع ومتحقَّق منه.',
    asset: {
      mediaRef: record.mediaRef,
      url: input.deps.canonicalUrl(record.mediaRef),
      mimeType,
      bytes,
      uploadedAt: record.createdAt ? String(record.createdAt) : null,
    },
  };
}
