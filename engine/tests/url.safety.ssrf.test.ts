/**
 * SSRF: حارس الرابط الخارجي الذي ينزّله الخادم (resolveYouTubeBytes).
 * يفشل على الكود القديم: لا وحدة حارس، والجلب كان `redirect: "follow"` على أي رابط.
 */
import { readFileSync } from 'node:fs';
import { assertPublicHttpUrl, guardedFetch, isBlockedAddress, isBlockedHostname } from '../social/urlSafety';

let passed = 0;
const failures: string[] = [];
function check(name: string, condition: boolean, detail = ''): void {
  if (condition) passed += 1;
  else failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
}

async function main(): Promise<void> {
  // 1) عناوين وأسماء داخلية تُرفض قبل أي اتصال.
  {
    const cases = [
      ['http://169.254.169.254/latest/meta-data/', 'ADDRESS_BLOCKED'],
      ['http://127.0.0.1:443/x', 'ADDRESS_BLOCKED'],
      ['http://10.0.0.5/x', 'ADDRESS_BLOCKED'],
      ['http://192.168.1.1/x', 'ADDRESS_BLOCKED'],
      ['http://172.16.0.1/x', 'ADDRESS_BLOCKED'],
      ['http://[::1]/x', 'ADDRESS_BLOCKED'],
      ['http://localhost/x', 'HOST_BLOCKED'],
      ['http://metadata.google.internal/x', 'HOST_BLOCKED'],
      ['http://printer.local/x', 'HOST_BLOCKED'],
    ] as const;
    for (const [url, code] of cases) {
      const r = await assertPublicHttpUrl(url, { resolveHost: async () => ['93.184.216.34'] });
      check(`رفض ${url}`, r.ok === false && r.code === code, JSON.stringify(r));
    }
  }

  // 2) مخطط/منفذ/بيانات اعتماد.
  {
    check('ftp مرفوض', (await assertPublicHttpUrl('ftp://example.com/x')).code === 'SCHEME_NOT_ALLOWED');
    check('file مرفوض', (await assertPublicHttpUrl('file:///etc/passwd')).code === 'SCHEME_NOT_ALLOWED');
    check('منفذ 6379 مرفوض', (await assertPublicHttpUrl('http://example.com:6379/x', { resolveHost: async () => ['93.184.216.34'] })).code === 'PORT_NOT_ALLOWED');
    check('بيانات اعتماد في الرابط مرفوضة', (await assertPublicHttpUrl('https://user:pass@example.com/x', { resolveHost: async () => ['93.184.216.34'] })).code === 'CREDENTIALS_IN_URL');
  }

  // 3) DNS يُحلّ إلى عنوان خاص ⇒ رفض (حتى لو الاسم عاماً).
  {
    const r = await assertPublicHttpUrl('https://public-looking.example/x', { resolveHost: async () => ['10.1.2.3'] });
    check('DNS إلى عنوان خاص مرفوض', r.ok === false && r.code === 'ADDRESS_BLOCKED', JSON.stringify(r));
    const ok = await assertPublicHttpUrl('https://public-looking.example/x', { resolveHost: async () => ['93.184.216.34'] });
    check('DNS إلى عنوان عام مقبول', ok.ok === true && ok.addresses?.[0] === '93.184.216.34', JSON.stringify(ok));
  }

  // 4) التحويلات تُتبع يدوياً: وجهة داخلية لا تُطلب إطلاقاً.
  {
    const calls: string[] = [];
    const fakeFetch: typeof fetch = (async (input: any) => {
      calls.push(String(input));
      return new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/latest/meta-data/' } });
    }) as any;
    const r = await guardedFetch('https://example.com/video.mp4', { fetchImpl: fakeFetch, resolveHost: async () => ['93.184.216.34'] });
    check('تحويل إلى عنوان وصفي مرفوض', r.ok === false && r.code === 'ADDRESS_BLOCKED', JSON.stringify(r));
    check('لم يُطلب العنوان الداخلي إطلاقاً', calls.length === 1 && calls[0] === 'https://example.com/video.mp4', JSON.stringify(calls));
  }

  // 5) حدّ التحويلات.
  {
    let n = 0;
    const fakeFetch: typeof fetch = (async () => {
      n += 1;
      return new Response(null, { status: 302, headers: { location: `https://example.com/hop${n}` } });
    }) as any;
    const r = await guardedFetch('https://example.com/start', { fetchImpl: fakeFetch, maxRedirects: 2, resolveHost: async () => ['93.184.216.34'] });
    check('تجاوز حدّ التحويلات مرفوض', r.ok === false && r.code === 'TOO_MANY_REDIRECTS', JSON.stringify(r));
  }

  // 6) رابط عام سليم يمر (لا حجب زائد).
  {
    const fakeFetch: typeof fetch = (async () => new Response('video-bytes', { status: 200, headers: { 'content-type': 'video/mp4' } })) as any;
    const r = await guardedFetch('https://cdn.example.com/v.mp4', { fetchImpl: fakeFetch, resolveHost: async () => ['93.184.216.34'] });
    check('رابط عام سليم يمر', r.ok === true && r.ok && r.response.status === 200, JSON.stringify({ ok: r.ok }));
  }

  // 7) قواعد الفحص المباشرة.
  check('isBlockedAddress: 169.254.169.254', isBlockedAddress('169.254.169.254') === true);
  check('isBlockedAddress: 8.8.8.8', isBlockedAddress('8.8.8.8') === false);
  check('isBlockedAddress: ::ffff:10.0.0.1', isBlockedAddress('::ffff:10.0.0.1') === true);
  check('isBlockedHostname: localhost', isBlockedHostname('localhost') === true);
  check('isBlockedHostname: example.com', isBlockedHostname('example.com') === false);

  // 8) الخادم يستخدم الحارس فعلاً (يفشل على الكود القديم).
  {
    const src = readFileSync(new URL('../../server.ts', import.meta.url), 'utf8');
    const fn = src.slice(src.indexOf('async function resolveYouTubeBytes'), src.indexOf('async function executePlatformPublishInner'));
    check('resolveYouTubeBytes يستخدم guardedFetch', /guardedFetch\(/.test(fn));
    check('لا fetch مباشر بـredirect: "follow" في مسار تنزيل الفيديو', !/fetch\(url,\s*\{[^}]*redirect:\s*"follow"/s.test(fn));
  }

  console.log(`\n${passed} checks passed, ${failures.length} failed`);
  if (failures.length) { for (const f of failures) console.error('FAILED:', f); process.exit(1); }
  console.log('PASSED: SSRF media URL guard');
}

main().catch((e) => { console.error('FAILED: exception', e); process.exit(1); });
