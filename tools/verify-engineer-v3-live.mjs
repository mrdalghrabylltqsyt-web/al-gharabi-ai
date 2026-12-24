#!/usr/bin/env node
/**
 * تحقق حي من خدمة Render بعد النشر (قراءة فقط، بلا كتابة وبلا أسرار):
 *   1. /healthz يعمل ويعلن commit.
 *   2. /api/health جاهز والتخزين دائم وسليم.
 *   3. مسارات Engineer v3 موجودة ومحمية: بلا جلسة 401 (وليس 404).
 *   4. لا يُكشف أي سر في الحمولات العامة.
 *
 * متغيرات اختيارية:
 *   GHARABI_LIVE_BASE_URL=https://al-gharabi-ai.onrender.com
 *   GHARABI_EXPECTED_COMMIT=<sha7>   يفشل إن لم يطابق المنشور
 *   GHARABI_OWNER_TOKEN=<session>    يتحقق من الحمولات الكاملة (لا يُطبع)
 */
const base = String(process.env.GHARABI_LIVE_BASE_URL || 'https://al-gharabi-ai.onrender.com').replace(/\/+$/, '');
const expected = String(process.env.GHARABI_EXPECTED_COMMIT || '').trim();
const ownerToken = String(process.env.GHARABI_OWNER_TOKEN || '').trim();
const results = [];

async function get(path, token) {
  const started = Date.now();
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  const res = await fetch(`${base}${path}`, { headers, redirect: 'manual' });
  const ms = Date.now() - started;
  let body = null;
  try { body = await res.json(); } catch { /* قد يكون نصاً */ }
  return { status: res.status, ms, body };
}

function check(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

try {
  const healthz = await get('/healthz');
  check('healthz 200', healthz.status === 200, `status=${healthz.status} ${healthz.ms}ms`);
  const commit = String(healthz.body?.commit || '');
  check('commit معلن', /^[0-9a-f]{7,40}$/i.test(commit), commit || '(فارغ)');
  if (expected) check('commit يطابق المتوقع', commit.startsWith(expected), `live=${commit} expected=${expected}`);
  check('healthz mode=', ['ready', 'maintenance'].includes(String(healthz.body?.mode)), String(healthz.body?.mode || ''));

  const health = await get('/api/health');
  check('api/health 200', health.status === 200, `status=${health.status}`);
  check('persistence دائم وسليم', health.body?.persistence?.durable === true && health.body?.persistence?.healthy === true, `backend=${health.body?.persistence?.backend} failStreak=${health.body?.persistence?.write?.failStreak}`);
  check('لا أسرار في /api/health', !/AIzaSy|postgres(ql)?:\/\/|Bearer\s+[A-Za-z0-9._-]{20,}/.test(JSON.stringify(health.body || {})), 'فحص أنماط فقط');

  const routes = ['/api/engineer/correlation', '/api/engineer/remediation-plan', '/api/engineer/readiness'];
  for (const path of routes) {
    const r = await get(path);
    check(`${path} محمي 401`, r.status === 401, `status=${r.status}`);
  }

  if (ownerToken) {
    const correlation = await get('/api/engineer/correlation', ownerToken);
    check('correlation للمالك 200', correlation.status === 200, `status=${correlation.status}`);
    check('correlation لا تنفيذ تلقائي', correlation.body?.policy?.autoExecute === false, String(correlation.body?.policy?.autoExecute));
    const remediation = await get('/api/engineer/remediation-plan', ownerToken);
    check('remediation للمالك 200', remediation.status === 200 && Array.isArray(remediation.body?.plan?.executable), `status=${remediation.status}`);
    const readiness = await get('/api/engineer/readiness', ownerToken);
    check('readiness للمالك 200', readiness.status === 200 && typeof readiness.body?.readiness?.verdict === 'string', `status=${readiness.status} verdict=${readiness.body?.readiness?.verdict}`);
    check('readiness لا تغلق بلا دليل', readiness.body?.readiness?.canCloseDeployIncident !== true || readiness.body?.readiness?.verdict === 'ready', String(readiness.body?.readiness?.verdict));
  } else {
    console.log('SKIP  حمولات المالك الكاملة — لم يُضبط GHARABI_OWNER_TOKEN (المسارات محمية 401 وهذا متوقع).');
  }
} catch (e) {
  check('الاتصال بالخدمة الحية', false, String(e?.message || e));
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} فحصاً ناجحاً على ${base}`);
if (failed.length) { console.error(`FAILED: ${failed.map((f) => f.name).join('، ')}`); process.exit(1); }
