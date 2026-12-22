/**
 * حارس الروابط العامة — يمنع SSRF حين يجلب الخادم رابطاً يزوّده المستخدم.
 *
 * القاعدة: http/https فقط، بلا بيانات اعتماد في الرابط، والمضيف يجب أن يُحلّ إلى
 * عنوان عام. كل إعادة توجيه تُعاد التحقق منها (لا redirect: follow أعمى). هذا
 * يمنع الوصول إلى 127.0.0.1/localhost وشبكات RFC1918 و169.254.169.254 (بيانات
 * السحابة) وعناوين IPv6 الداخلية.
 */
import dns from 'node:dns';
import net from 'node:net';

export type HostResolver = (host: string) => Promise<string[]>;

const BLOCKED_HOSTNAMES = new Set([
  'localhost', 'localhost.localdomain', 'metadata', 'metadata.google.internal', 'instance-data',
]);

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let out = 0;
  for (const p of parts) {
    const n = Number(p);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    out = (out << 8) + n;
  }
  return out >>> 0;
}

/** عناوين IPv4 غير العامة (خاصة/محجوزة/حلقة/رابط محلي). */
export function isPrivateIPv4(ip: string): boolean {
  const n = ipv4ToInt(ip);
  if (n == null) return false;
  const inRange = (base: string, bits: number) => {
    const b = ipv4ToInt(base)!;
    const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
    return (n & mask) === (b & mask);
  };
  return (
    inRange('0.0.0.0', 8) ||
    inRange('10.0.0.0', 8) ||
    inRange('100.64.0.0', 10) ||
    inRange('127.0.0.0', 8) ||
    inRange('169.254.0.0', 16) ||
    inRange('172.16.0.0', 12) ||
    inRange('192.0.0.0', 24) ||
    inRange('192.168.0.0', 16) ||
    inRange('198.18.0.0', 15) ||
    inRange('224.0.0.0', 4) ||
    inRange('240.0.0.0', 4)
  );
}

/** عناوين IPv6 غير العامة (حلقة/رابط محلي/فريد محلي/مُدمج مع IPv4 خاص). */
export function isPrivateIPv6(ip: string): boolean {
  const v = ip.toLowerCase().split('%')[0];
  if (v === '::' || v === '::1') return true;
  if (v.startsWith('fe8') || v.startsWith('fe9') || v.startsWith('fea') || v.startsWith('feb')) return true;
  if (v.startsWith('fc') || v.startsWith('fd')) return true;
  const mapped = v.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return isPrivateIPv4(mapped[1]);
  const mappedHex = v.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (mappedHex) {
    const hi = parseInt(mappedHex[1], 16); const lo = parseInt(mappedHex[2], 16);
    return isPrivateIPv4(`${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`);
  }
  return false;
}

export function isPrivateIp(ip: string): boolean {
  const family = net.isIP(ip);
  if (family === 4) return isPrivateIPv4(ip);
  if (family === 6) return isPrivateIPv6(ip);
  return true; // ليس عنواناً صالحاً ⇒ لا يُوثق
}

export interface UrlCheck { ok: boolean; url?: URL; reason?: string }

/** فحص شكلي متزامن: البروتوكول، بيانات الاعتماد، والمضيف الحرفي. */
export function validatePublicUrl(raw: string): UrlCheck {
  let url: URL;
  try { url = new URL(String(raw)); } catch { return { ok: false, reason: 'رابط غير صالح.' }; }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return { ok: false, reason: 'البروتوكول يجب أن يكون http أو https.' };
  if (url.username || url.password) return { ok: false, reason: 'الرابط يحمل بيانات اعتماد — مرفوض.' };
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return { ok: false, reason: 'المضيف مفقود.' };
  if (BLOCKED_HOSTNAMES.has(host) || host.endsWith('.localhost') || host.endsWith('.internal')) {
    return { ok: false, reason: 'المضيف داخلي — مرفوض.' };
  }
  if (net.isIP(host) && isPrivateIp(host)) return { ok: false, reason: 'عنوان خاص/داخلي — مرفوض.' };
  return { ok: true, url };
}

/** يُحلّ المضيف ويرفض إن أعاد أي عنوان خاص (حماية من DNS rebinding البسيط). */
export async function assertPublicHttpUrl(raw: string, resolveHost?: HostResolver): Promise<UrlCheck> {
  const base = validatePublicUrl(raw);
  if (!base.ok || !base.url) return base;
  const host = base.url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (net.isIP(host)) return base;
  const resolver: HostResolver = resolveHost || (async (h) => (await dns.promises.lookup(h, { all: true })).map((a) => a.address));
  let addresses: string[];
  try { addresses = await resolver(host); } catch { return { ok: false, reason: 'تعذّر تحليل اسم المضيف.' }; }
  if (!addresses.length) return { ok: false, reason: 'المضيف لا يُحلّ إلى أي عنوان.' };
  if (addresses.some((a) => isPrivateIp(a))) return { ok: false, reason: 'المضيف يُحلّ إلى عنوان داخلي — مرفوض.' };
  return base;
}

export interface PublicFetchOptions {
  fetchImpl?: typeof fetch;
  resolveHost?: HostResolver;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
}

export interface PublicFetchResult {
  ok: boolean;
  status?: number;
  contentType?: string | null;
  body?: Buffer;
  finalUrl?: string;
  reason?: string;
  code?: 'URL_BLOCKED' | 'TIMEOUT' | 'TOO_LARGE' | 'HTTP_ERROR' | 'FETCH_FAILED' | 'REDIRECT_BLOCKED';
}

/**
 * جلب رابط عام بأمان: تحقق قبل كل طلب وقبل كل إعادة توجيه، بلا متابعة عمياء.
 * يفرض حدّ الحجم على الترويسة وعلى البايتات الفعلية.
 */
export async function fetchPublicUrl(raw: string, options: PublicFetchOptions = {}): Promise<PublicFetchResult> {
  const fetchImpl = options.fetchImpl || fetch;
  const maxBytes = options.maxBytes ?? 200 * 1024 * 1024;
  const maxRedirects = options.maxRedirects ?? 3;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 60_000);
  try {
    let current = String(raw);
    for (let hop = 0; hop <= maxRedirects; hop += 1) {
      const checked = await assertPublicHttpUrl(current, options.resolveHost);
      if (!checked.ok || !checked.url) return { ok: false, code: 'URL_BLOCKED', reason: checked.reason || 'رابط غير آمن.' };
      const resp = await fetchImpl(checked.url.toString(), { method: 'GET', redirect: 'manual', signal: controller.signal });
      if (resp.status >= 300 && resp.status < 400) {
        const location = resp.headers.get('location');
        if (!location) return { ok: false, code: 'REDIRECT_BLOCKED', status: resp.status, reason: 'إعادة توجيه بلا وجهة.' };
        if (hop === maxRedirects) return { ok: false, code: 'REDIRECT_BLOCKED', status: resp.status, reason: 'عدد إعادات التوجيه تجاوز الحد.' };
        current = new URL(location, checked.url).toString();
        continue;
      }
      if (!resp.ok) return { ok: false, code: 'HTTP_ERROR', status: resp.status, reason: `HTTP ${resp.status}` };
      const len = Number(resp.headers.get('content-length') || 0);
      if (Number.isFinite(len) && len > maxBytes) return { ok: false, code: 'TOO_LARGE', status: resp.status, reason: `الحجم ${len} يتجاوز الحد ${maxBytes}.` };
      const body = Buffer.from(await resp.arrayBuffer());
      if (body.length > maxBytes) return { ok: false, code: 'TOO_LARGE', status: resp.status, reason: `الحجم ${body.length} يتجاوز الحد ${maxBytes}.` };
      return { ok: true, status: resp.status, contentType: resp.headers.get('content-type'), body, finalUrl: checked.url.toString() };
    }
    return { ok: false, code: 'REDIRECT_BLOCKED', reason: 'إعادات توجيه كثيرة.' };
  } catch (e: any) {
    const aborted = e?.name === 'AbortError' || e?.code === 'ABORT_ERR';
    return { ok: false, code: aborted ? 'TIMEOUT' : 'FETCH_FAILED', reason: aborted ? 'انتهت المهلة.' : String(e?.message || e).slice(0, 150) };
  } finally {
    clearTimeout(timer);
  }
}
