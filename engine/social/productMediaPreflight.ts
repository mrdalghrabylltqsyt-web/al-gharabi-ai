// Safe, read-only product-media preflight. No uploads, external publication or fake media.
// Network probing must only be called from a trusted server environment.
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

export type MediaPreflight =
  | { ok: true; kind: 'image'; url: string; mime: 'image/jpeg' | 'image/png' | 'image/webp' }
  | { ok: false; code: 'MISSING_IMAGE' | 'UNSAFE_URL' | 'UNREACHABLE' | 'NOT_IMAGE' | 'TOO_LARGE'; reasonAr: string };

function isPrivateIp(address: string): boolean {
  if (address.includes(':')) {
    const s = address.toLowerCase();
    return s === '::1' || s === '::' || s.startsWith('fc') || s.startsWith('fd') || s.startsWith('fe8') || s.startsWith('fe9') || s.startsWith('fea') || s.startsWith('feb') || s.startsWith('::ffff:');
  }
  const n = address.split('.').map(Number);
  return n.length !== 4 || n.some((x) => !Number.isInteger(x) || x < 0 || x > 255) || n[0] === 0 || n[0] === 10 || n[0] === 127 || n[0] >= 224 || (n[0] === 169 && n[1] === 254) || (n[0] === 172 && n[1] >= 16 && n[1] <= 31) || (n[0] === 192 && n[1] === 168) || (n[0] === 100 && n[1] >= 64 && n[1] <= 127) || (n[0] === 192 && n[1] === 0) || (n[0] === 198 && (n[1] === 18 || n[1] === 19));
}

export async function safePublicMediaUrl(raw: unknown, resolver: typeof lookup = lookup): Promise<string | null> {
  if (typeof raw !== 'string' || raw.length > 2048) return null;
  let url: URL;
  try { url = new URL(raw); } catch { return null; }
  if (url.protocol !== 'https:' || url.username || url.password || url.port && url.port !== '443' || !url.hostname.includes('.') || url.hostname.endsWith('.local')) return null;
  if (isIP(url.hostname)) return null;
  try {
    const records = await resolver(url.hostname, { all: true, verbatim: true });
    if (!records.length || records.some((r) => isPrivateIp(r.address))) return null;
  } catch { return null; }
  return url.toString();
}

export async function preflightProductImage(raw: unknown, options: {
  resolver?: typeof lookup;
  request?: typeof fetch;
  maxBytes?: number;
} = {}): Promise<MediaPreflight> {
  if (!raw) return { ok: false, code: 'MISSING_IMAGE', reasonAr: 'لا توجد صورة حقيقية مسجلة للمنتج.' };
  const url = await safePublicMediaUrl(raw, options.resolver);
  if (!url) return { ok: false, code: 'UNSAFE_URL', reasonAr: 'رابط الصورة غير آمن أو ليس رابط HTTPS عاماً.' };
  const max = Math.min(Math.max(1024, options.maxBytes ?? 8_000_000), 8_000_000);
  try {
    const response = await (options.request ?? fetch)(url, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(5000) });
    if (!response.ok || response.status >= 300 && response.status < 400) return { ok: false, code: 'UNREACHABLE', reasonAr: 'تعذر الوصول إلى الصورة من رابط عام.' };
    const mime = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
    if (mime !== 'image/jpeg' && mime !== 'image/png' && mime !== 'image/webp') return { ok: false, code: 'NOT_IMAGE', reasonAr: 'الرابط لا يعيد صورة JPEG/PNG/WebP.' };
    const size = Number(response.headers.get('content-length'));
    if (Number.isFinite(size) && size > max) return { ok: false, code: 'TOO_LARGE', reasonAr: 'حجم الصورة يتجاوز الحد المسموح.' };
    return { ok: true, kind: 'image', url, mime };
  } catch {
    return { ok: false, code: 'UNREACHABLE', reasonAr: 'تعذر التحقق من الصورة، ولا يمكن اعتبارها جاهزة للنشر.' };
  }
}

export function mediaDecisionForPlatform(platform: { requiresVideo: boolean; requiresMedia: boolean }, image: MediaPreflight, videoUrl?: string | null) {
  if (platform.requiresVideo) return videoUrl && /^https:\/\//i.test(videoUrl)
    ? { ready: false, reasonAr: 'الفيديو يحتاج فحصاً منفصلاً لصيغته وإمكانية وصول المزوّد قبل اعتماده.' }
    : { ready: false, reasonAr: 'المنصة تتطلب فيديو حقيقياً أو فيديو شرائح مُنشأ من صور أصلية؛ الصورة وحدها لا تكفي.' };
  if (platform.requiresMedia && !image.ok) return { ready: false, reasonAr: image.reasonAr };
  return { ready: true, reasonAr: 'الوسيط المطلوب متوفر حسب فحص الصورة.' };
}
