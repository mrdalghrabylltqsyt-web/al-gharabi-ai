/**
 * حدّ الطلبات العام (SEC-05). يفشل على الكود القديم: لا وسيط حدّ إطلاقاً.
 * يشغّل Express حقيقياً على منفذ عابر ويضرب الوسيط نفسه الذي يستخدمه server.ts.
 */
import express from 'express';
import type { Server } from 'node:http';
import { readFileSync } from 'node:fs';
import { FixedWindowRateLimiter, RATE_LIMIT_RULES, classifyRateLimitClass, createRateLimitMiddleware } from '../ops/requestRateLimit';

let passed = 0;
const failures: string[] = [];
function check(name: string, condition: boolean, detail = ''): void {
  if (condition) passed += 1;
  else failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
}

async function main(): Promise<void> {
  // 1) التصنيف: webhook/health معفيان.
  check('webhook مصنّف معفى', classifyRateLimitClass('POST', '/api/webhooks/facebook') === 'webhook');
  check('/healthz معفى', classifyRateLimitClass('GET', '/healthz') === 'health');
  check('/api/auth فئة أشد', classifyRateLimitClass('POST', '/api/auth/login') === 'auth');
  check('/api/health فئة api', classifyRateLimitClass('GET', '/api/health') === 'api');
  check('ملف ثابت فئة static', classifyRateLimitClass('GET', '/assets/app.js') === 'static');
  check('auth أشد من api', RATE_LIMIT_RULES.auth.max < RATE_LIMIT_RULES.api.max);

  // 2) نافذة ثابتة: تسمح حتى السقف ثم تمنع، وتُصفَّر بعد النافذة.
  {
    const limiter = new FixedWindowRateLimiter();
    const rule = { windowMs: 1000, max: 3 };
    const t = 1_000_000;
    check('أول طلب مسموح', limiter.check('k', rule, t).allowed === true);
    check('الثاني مسموح', limiter.check('k', rule, t).allowed === true);
    check('الثالث مسموح', limiter.check('k', rule, t).allowed === true);
    const blocked = limiter.check('k', rule, t);
    check('الرابع ممنوع', blocked.allowed === false && blocked.retryAfterMs === 1000, JSON.stringify(blocked));
    check('بعد النافذة يُسمح مجدداً', limiter.check('k', rule, t + 1001).allowed === true);
    check('مفتاح آخر مستقل', limiter.check('other', rule, t).allowed === true);
  }

  // 3) وسيط حقيقي عبر HTTP.
  const limiter = new FixedWindowRateLimiter();
  const app = express();
  app.use(createRateLimitMiddleware({
    limiter,
    identify: (req) => ({ ip: String(req.headers['x-test-ip'] || '203.0.113.5'), internal: req.headers['x-test-internal'] === '1' }),
  }));
  app.use((_req, res) => { res.json({ ok: true }); });
  const server: Server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const port = (server.address() as any).port;
  const base = `http://127.0.0.1:${port}`;
  const hit = (path: string, headers: Record<string, string> = {}) => fetch(`${base}${path}`, { method: 'POST', headers });
  try {
    // auth: 30 مسموح ثم 429.
    let allowed = 0;
    let limited = 0;
    let retryAfter = '';
    for (let i = 0; i < RATE_LIMIT_RULES.auth.max + 3; i += 1) {
      const r = await hit('/api/auth/request-owner-challenge');
      if (r.status === 429) { limited += 1; retryAfter = r.headers.get('retry-after') || ''; }
      else allowed += 1;
    }
    check('auth: السقف مسموح', allowed === RATE_LIMIT_RULES.auth.max, `allowed=${allowed}`);
    check('auth: ما بعده 429', limited === 3, `limited=${limited}`);
    check('429 يحمل Retry-After', Number(retryAfter) >= 1, retryAfter);
    const body = await (await hit('/api/auth/request-owner-challenge')).json().catch(() => ({}));
    check('429 يحمل code=RATE_LIMITED', (body as any).code === 'RATE_LIMITED', JSON.stringify(body));

    // webhook: لا حدّ إطلاقاً (خدمة الزبائن لا تُحجب).
    let webhookBlocked = 0;
    for (let i = 0; i < 80; i += 1) {
      const r = await hit('/api/webhooks/facebook');
      if (r.status === 429) webhookBlocked += 1;
    }
    check('webhook غير محدود', webhookBlocked === 0, `blocked=${webhookBlocked}`);

    // /healthz غير محدود.
    let healthBlocked = 0;
    for (let i = 0; i < 80; i += 1) {
      const r = await hit('/healthz');
      if (r.status === 429) healthBlocked += 1;
    }
    check('/healthz غير محدود', healthBlocked === 0, `blocked=${healthBlocked}`);

    // مصدر داخلي معفى.
    let internalBlocked = 0;
    for (let i = 0; i < 80; i += 1) {
      const r = await hit('/api/auth/login', { 'x-test-internal': '1', 'x-test-ip': '127.0.0.1' });
      if (r.status === 429) internalBlocked += 1;
    }
    check('المصدر الداخلي معفى', internalBlocked === 0, `blocked=${internalBlocked}`);

    // عنوان آخر مستقل.
    const other = await hit('/api/auth/login', { 'x-test-ip': '198.51.100.7' });
    check('عنوان آخر غير محجوب', other.status !== 429, String(other.status));

    // OPTIONS معفى.
    const pre = await fetch(`${base}/api/auth/login`, { method: 'OPTIONS' });
    check('OPTIONS معفى', pre.status !== 429, String(pre.status));
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  // 4) الخادم يستخدم الوسيط نفسه ويسجّله قبل المسارات (يفشل على الكود القديم).
  {
    const src = readFileSync(new URL('../../server.ts', import.meta.url), 'utf8');
    check('server.ts يستخدم createRateLimitMiddleware', /app\.use\(createRateLimitMiddleware\(\{/.test(src));
    check('server.ts يمرّر هوية الزائر الحقيقية', /identify: \(req\) => \(req as any\)\.__clientIdentity \|\| requestIdentity\(req\)/.test(src));
  }

  console.log(`\n${passed} checks passed, ${failures.length} failed`);
  if (failures.length) { for (const f of failures) console.error('FAILED:', f); process.exit(1); }
  console.log('PASSED: global request rate limit');
}

main().catch((e) => { console.error('FAILED: exception', e); process.exit(1); });
