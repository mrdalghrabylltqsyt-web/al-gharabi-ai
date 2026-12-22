/**
 * حارس الروابط (SSRF): لا جلب لعنوان داخلي، ولا متابعة إعادة توجيه عمياء.
 * يفشل على الكود القديم: كان `fetch(videoUrl, { redirect: "follow" })` بلا فحص.
 */
import { readFileSync } from 'node:fs';
import { isPrivateIPv4, isPrivateIPv6, isPrivateIp, validatePublicUrl, assertPublicHttpUrl, fetchPublicUrl } from '../../engine/ops/urlGuard';

let passed = 0;
const failures: string[] = [];
function check(name: string, condition: boolean, detail = ''): void {
  if (condition) passed += 1;
  else failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
}

async function main(): Promise<void> {
  // 1) IPv4.
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '240.0.0.1']) {
    check(`${ip} خاص`, isPrivateIPv4(ip) === true);
  }
  for (const ip of ['8.8.8.8', '1.1.1.1', '172.32.0.1', '93.184.216.34']) {
    check(`${ip} عام`, isPrivateIPv4(ip) === false);
  }
  // 2) IPv6.
  for (const ip of ['::1', '::', 'fe80::1', 'fd00::1', 'fc00::1', '::ffff:127.0.0.1', '::ffff:10.0.0.1']) {
    check(`${ip} داخلي`, isPrivateIPv6(ip) === true);
  }
  check('2001:4860::8888 عام', isPrivateIPv6('2001:4860::8888') === false);
  check('نص ليس عنواناً يُرفض', isPrivateIp('not-an-ip') === true);

  // 3) فحص الرابط الشكلي.
  check('file:// مرفوض', validatePublicUrl('file:///etc/passwd').ok === false);
  check('javascript: مرفوض', validatePublicUrl('javascript:alert(1)').ok === false);
  check('بيانات اعتماد مرفوضة', validatePublicUrl('https://user:pass@example.com/v.mp4').ok === false);
  check('localhost مرفوض', validatePublicUrl('http://localhost:3000/x').ok === false);
  check('.internal مرفوض', validatePublicUrl('http://metadata.google.internal/x').ok === false);
  check('عنوان حرفي خاص مرفوض', validatePublicUrl('http://169.254.169.254/latest/meta-data').ok === false);
  check('عنوان IPv6 داخلي مرفوض', validatePublicUrl('http://[::1]:8080/x').ok === false);
  check('رابط عام مقبول', validatePublicUrl('https://cdn.example.com/v.mp4').ok === true);

  // 4) تحليل DNS: أي عنوان داخلي يرفض الرابط.
  const publicDns = async () => ['93.184.216.34'];
  const privateDns = async () => ['10.0.0.5'];
  const mixedDns = async () => ['93.184.216.34', '127.0.0.1'];
  check('DNS عام يمرّ', (await assertPublicHttpUrl('https://cdn.example.com/v.mp4', publicDns)).ok === true);
  check('DNS داخلي يُرفض', (await assertPublicHttpUrl('https://evil.example.com/v.mp4', privateDns)).ok === false);
  check('خلط عام/داخلي يُرفض', (await assertPublicHttpUrl('https://evil.example.com/v.mp4', mixedDns)).ok === false);
  check('فشل التحليل يُرفض', (await assertPublicHttpUrl('https://nx.example.com/v.mp4', async () => { throw new Error('nx'); })).ok === false);

  // 5) الجلب: إعادة التوجيه إلى عنوان داخلي مرفوضة قبل الطلب.
  {
    const calls: string[] = [];
    const fakeFetch = (async (url: string) => {
      calls.push(String(url));
      if (String(url).includes('start.example.com')) {
        return new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/latest/meta-data' } });
      }
      return new Response(Buffer.from('video-bytes'), { status: 200, headers: { 'content-type': 'video/mp4' } });
    }) as unknown as typeof fetch;
    const r = await fetchPublicUrl('https://start.example.com/v.mp4', { fetchImpl: fakeFetch, resolveHost: publicDns });
    check('إعادة توجيه داخلية محجوبة', r.ok === false && r.code === 'URL_BLOCKED', JSON.stringify(r));
    check('لم يُطلب العنوان الداخلي إطلاقاً', !calls.some((u) => u.includes('169.254.169.254')), calls.join(','));
  }
  {
    const fakeFetch = (async () => new Response(Buffer.from('video-bytes'), { status: 200, headers: { 'content-type': 'video/mp4' } })) as unknown as typeof fetch;
    const r = await fetchPublicUrl('https://cdn.example.com/v.mp4', { fetchImpl: fakeFetch, resolveHost: publicDns });
    check('رابط عام يُجلب', r.ok === true && r.body?.toString() === 'video-bytes' && r.contentType === 'video/mp4');
  }
  {
    const fakeFetch = (async () => new Response(Buffer.alloc(64), { status: 200, headers: { 'content-length': '64' } })) as unknown as typeof fetch;
    const r = await fetchPublicUrl('https://cdn.example.com/big.mp4', { fetchImpl: fakeFetch, resolveHost: publicDns, maxBytes: 10 });
    check('الحجم الزائد يُرفض', r.ok === false && r.code === 'TOO_LARGE');
  }
  {
    const fakeFetch = (async () => { throw Object.assign(new Error('aborted'), { name: 'AbortError' }); }) as unknown as typeof fetch;
    const r = await fetchPublicUrl('https://cdn.example.com/v.mp4', { fetchImpl: fakeFetch, resolveHost: publicDns });
    check('المهلة تُعلن', r.ok === false && r.code === 'TIMEOUT');
  }

  // 6) الربط: مسار YouTube يستخدم الحارس ولا يتابع التحويلات عمياء.
  {
    const server = readFileSync(new URL('../../server.ts', import.meta.url), 'utf8');
    const fn = server.slice(server.indexOf('async function resolveYouTubeBytes'), server.indexOf('async function executePlatformPublishInner'));
    check('resolveYouTubeBytes يستخدم fetchPublicUrl', fn.includes('fetchPublicUrl(url'));
    check('لا redirect: follow في مسار التنزيل', !fn.includes('redirect: "follow"'));
  }

  console.log(`\n${passed} checks passed, ${failures.length} failed`);
  if (failures.length) { for (const f of failures) console.error('FAILED:', f); process.exit(1); }
  console.log('PASSED: url guard ssrf');
}

main().catch((e) => { console.error('FAILED: exception', e); process.exit(1); });
