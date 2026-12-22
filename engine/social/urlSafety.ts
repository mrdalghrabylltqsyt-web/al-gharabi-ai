/**
 * حارس عناوين خارجية (SSRF): لا يجوز أن ينزّل الخادم رابطاً يزوّده المستخدم ثم
 * يقرأ به شبكته الداخلية أو بيانات وصفية سحابية (169.254.169.254) أو خدمة محلية.
 *
 * كان `resolveYouTubeBytes` ينفّذ `fetch(url, { redirect: "follow" })` على أي رابط
 * http(s) بلا فحص المضيف ولا الوجهة، فرابط مثل `http://169.254.169.254/...` يُقرأ
 * داخل Render ثم تُرفع بايتاته إلى YouTube (تسريب). هذا الملف يغلق السبب:
 *   1) المخطط http/https فقط، والمنفذ 80/443 فقط، وبلا بيانات اعتماد في الرابط.
 *   2) أسماء داخلية معروفة (localhost، *.internal، metadata…) مرفوضة قبل أي اتصال.
 *   3) كل عنوان يُحلّ له المضيف يُفحص؛ أي عنوان خاص/محلي/وصفي ⇒ رفض.
 *   4) التحويلات (3xx) تُتبع يدوياً ويُعاد فحص كل وجهة — لا `redirect: follow`.
 *
 * منطق صافٍ قابل للاختبار: DNS وfetch يُحقنان، فلا شبكة في الاختبارات.
 */
import { lookup as dnsLookup } from 'node:dns/promises';

export type UrlSafetyCode =
  | 'URL_INVALID'
  | 'SCHEME_NOT_ALLOWED'
  | 'PORT_NOT_ALLOWED'
  | 'CREDENTIALS_IN_URL'
  | 'HOST_BLOCKED'
  | 'ADDRESS_BLOCKED'
  | 'DNS_FAILED'
  | 'TOO_MANY_REDIRECTS'
  | 'REDIRECT_INVALID';

export interface UrlSafetyResult {
  ok: boolean;
  code?: UrlSafetyCode;
  reason?: string;
  /** العنوان الذي فُحص فعلاً (للتوثيق بلا سرّ). */
  host?: string;
  addresses?: string[];
}

export interface UrlSafetyOptions {
  /** منفذات مسموحة (افتراضياً 80 و443). */
  allowedPorts?: number[];
  /** منفّذ DNS بديل للاختبار. */
  resolveHost?: (host: string) => Promise<string[]>;
  /** حدّ التحويلات المسموح. */
  maxRedirects?: number;
}

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata',
  'metadata.google.internal',
  'metadata.goog',
  'instance-data',
]);

/** اسم مضيف داخلي معروف (يُرفض قبل أي DNS). */
export function isBlockedHostname(rawHost: string): boolean {
  const host = String(rawHost || '').trim().toLowerCase().replace(/\.$/, '');
  if (!host) return true;
  if (BLOCKED_HOSTNAMES.has(host)) return true;
  if (host.endsWith('.localhost') || host.endsWith('.internal') || host.endsWith('.local') || host.endsWith('.home.arpa')) return true;
  return false;
}

/**
 * عنوان IP خاص/محلي/وصفي. يشمل IPv4 (RFC1918، loopback، link-local، CGNAT،
 * benchmarking، documentation، multicast/reserved) وIPv6 (loopback، ULA،
 * link-local، IPv4-mapped). أي عنوان غير IPv4/IPv6 صريح يُعدّ مرفوضاً.
 */
export function isBlockedAddress(raw: string): boolean {
  const ip = String(raw || '').trim().toLowerCase();
  if (!ip) return true;
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (v4) {
    const [a, b, c] = [Number(v4[1]), Number(v4[2]), Number(v4[3])];
    if ([a, b, c, Number(v4[4])].some((n) => n > 255)) return true;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a === 169 && b === 254) return true; // link-local + metadata
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
    if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
    if (a === 198 && b === 51 && c === 100) return true;
    if (a === 203 && b === 0 && c === 113) return true;
    if (a >= 224) return true; // multicast + reserved + broadcast
    return false;
  }
  if (ip === '::' || ip === '::1') return true;
  if (ip.startsWith('fe80') || ip.startsWith('fc') || ip.startsWith('fd')) return true;
  if (ip.startsWith('2001:db8')) return true; // documentation
  // IPv4-mapped IPv6: ::ffff:10.0.0.1
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(ip);
  if (mapped) return isBlockedAddress(mapped[1]);
  // IPv6 عام: نسمح فقط بما يبدأ بـ2000::/3 (العناوين العالمية الحالية).
  if (/^[0-9a-f:]+$/.test(ip) && ip.includes(':')) return !/^[23]/.test(ip);
  return true;
}

function parseUrl(raw: string): URL | null {
  try { return new URL(String(raw || '').trim()); } catch { return null; }
}

async function defaultResolveHost(host: string): Promise<string[]> {
  const rows = await dnsLookup(host, { all: true, verbatim: true });
  return (Array.isArray(rows) ? rows : []).map((r: any) => String(r?.address || '')).filter(Boolean);
}

/** يفحص رابطاً واحداً (بلا تتبّع تحويلات) — DNS يُحلّ ويُفحص كل عنوان. */
export async function assertPublicHttpUrl(raw: string, opts: UrlSafetyOptions = {}): Promise<UrlSafetyResult> {
  const url = parseUrl(raw);
  if (!url) return { ok: false, code: 'URL_INVALID', reason: 'الرابط غير صالح.' };
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { ok: false, code: 'SCHEME_NOT_ALLOWED', reason: 'يُسمح بـhttp/https فقط.' };
  }
  if (url.username || url.password) {
    return { ok: false, code: 'CREDENTIALS_IN_URL', reason: 'الرابط يحمل بيانات اعتماد؛ مرفوض.' };
  }
  const allowedPorts = opts.allowedPorts && opts.allowedPorts.length ? opts.allowedPorts : [80, 443];
  const port = url.port ? Number(url.port) : (url.protocol === 'https:' ? 443 : 80);
  if (!allowedPorts.includes(port)) {
    return { ok: false, code: 'PORT_NOT_ALLOWED', reason: `المنفذ ${port} غير مسموح للجلب الخارجي.` };
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, '').replace(/^\[|\]$/g, '');
  if (isBlockedHostname(host)) {
    return { ok: false, code: 'HOST_BLOCKED', reason: 'المضيف داخلي/وصفي؛ مرفوض.', host };
  }
  // عنوان IP حرفي: يُفحص مباشرة بلا DNS.
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || host.includes(':')) {
    return isBlockedAddress(host)
      ? { ok: false, code: 'ADDRESS_BLOCKED', reason: 'العنوان خاص/محلي/وصفي؛ مرفوض.', host, addresses: [host] }
      : { ok: true, host, addresses: [host] };
  }
  let addresses: string[];
  try {
    addresses = await (opts.resolveHost || defaultResolveHost)(host);
  } catch (error: any) {
    return { ok: false, code: 'DNS_FAILED', reason: `تعذّر تحليل المضيف (${String(error?.code || 'dns_error').slice(0, 40)}).`, host };
  }
  if (!addresses.length) return { ok: false, code: 'DNS_FAILED', reason: 'المضيف لم يُحلّ إلى أي عنوان.', host };
  const blocked = addresses.find((a) => isBlockedAddress(a));
  if (blocked) {
    return { ok: false, code: 'ADDRESS_BLOCKED', reason: 'المضيف يُحلّ إلى عنوان خاص/محلي/وصفي؛ مرفوض.', host, addresses };
  }
  return { ok: true, host, addresses };
}

export interface GuardedFetchOptions extends UrlSafetyOptions {
  signal?: AbortSignal;
  headers?: Record<string, string>;
  /** منفّذ fetch بديل للاختبار. */
  fetchImpl?: typeof fetch;
}

export interface GuardedFetchResult {
  ok: boolean;
  response?: Response;
  finalUrl?: string;
  code?: UrlSafetyCode;
  reason?: string;
}

/**
 * جلب رابط عام بتباع تحويلات يدوي: كل وجهة تُفحص بالحارس قبل الاتصال بها.
 * لا `redirect: follow` إطلاقاً — وإلا كفى رابط عام يرد 302 إلى 169.254.169.254.
 */
export async function guardedFetch(raw: string, opts: GuardedFetchOptions = {}): Promise<GuardedFetchResult> {
  const fetchImpl = opts.fetchImpl || fetch;
  const maxRedirects = Number.isFinite(Number(opts.maxRedirects)) ? Math.max(0, Number(opts.maxRedirects)) : 3;
  let current = String(raw || '').trim();
  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const check = await assertPublicHttpUrl(current, opts);
    if (!check.ok) return { ok: false, code: check.code || 'URL_INVALID', reason: check.reason || 'رابط مرفوض.' };
    const response = await fetchImpl(current, {
      method: 'GET',
      redirect: 'manual',
      signal: opts.signal,
      headers: opts.headers,
    });
    const status = Number(response.status);
    if (status >= 300 && status < 400) {
      const location = response.headers?.get?.('location') || '';
      if (!location) return { ok: false, code: 'REDIRECT_INVALID', reason: 'تحويل بلا Location.' };
      let next: string;
      try { next = new URL(location, current).toString(); } catch { return { ok: false, code: 'REDIRECT_INVALID', reason: 'وجهة التحويل غير صالحة.' }; }
      current = next;
      continue;
    }
    return { ok: true, response, finalUrl: current };
  }
  return { ok: false, code: 'TOO_MANY_REDIRECTS', reason: `تجاوز حدّ التحويلات (${maxRedirects}).` };
}
