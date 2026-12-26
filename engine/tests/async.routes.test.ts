/**
 * أمان المسارات غير المتزامنة: Express 4 لا يلتقط رفض الوعود، فمعالج `async` يرمي بعد
 * `await` يترك الطلب معلّقاً بلا رد. الاختبار يثبت السلوك قبل/بعد على خادم حقيقي:
 * بلا التغليف لا يصل رد، ومعه يصل 500 من معالجة الأخطاء المركزية نفسها.
 */

import express from 'express';
import { installAsyncRouteSafety, wrapAsyncHandler, ASYNC_ROUTE_METHODS } from '../ops/asyncRoutes';

let passed = 0;
const failures: string[] = [];
function check(name: string, condition: boolean, detail = ''): void {
  if (condition) passed += 1;
  else failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
}

/** يحرس العملية أثناء الاختبار: أي رفض غير مُلتقط يعني أن الحماية لم تعمل. */
const unhandled: string[] = [];
process.on('unhandledRejection', (reason: any) => unhandled.push(String(reason?.message || reason)));

type Harness = { url: string; close: () => Promise<void>; errors: any[] };

async function startApp(build: (app: express.Express, errors: any[]) => void, protect: boolean): Promise<Harness> {
  const app = express();
  if (protect) installAsyncRouteSafety(app);
  const errors: any[] = [];
  build(app, errors);
  app.use((err: any, _req: any, res: any, _next: any) => {
    errors.push(err);
    if (res.headersSent) return;
    res.status(500).json({ caught: true, message: String(err?.message || err) });
  });
  return new Promise((resolve) => {
    const server = app.listen(0, () => {
      const port = (server.address() as any).port;
      resolve({
        url: `http://127.0.0.1:${port}`,
        errors,
        close: () => new Promise<void>((done) => server.close(() => done())),
      });
    });
  });
}

async function get(url: string, timeoutMs = 1200): Promise<{ status: number; body: string } | 'no-response'> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    return { status: res.status, body: await res.text() };
  } catch {
    return 'no-response';
  } finally {
    clearTimeout(timer);
  }
}

// ── 1) تغليف دقيق: لا يمسّ معالج الأخطاء ولا الراوتر ولا التغليف المزدوج ──
{
  const errorHandler = (err: any, _req: any, res: any, _next: any) => res.status(500).end();
  check('معالج الأخطاء (٤ وسائط) لا يُغلَّف', wrapAsyncHandler(errorHandler) === errorHandler);

  const router = express.Router() as any;
  check('الراوتر الفرعي لا يُغلَّف', wrapAsyncHandler(router) === router);

  const sync = (_req: any, res: any) => res.end('ok');
  const wrappedSync = wrapAsyncHandler(sync) as any;
  check('المعالج المتزامن يُغلَّف بلا تغيير سلوك (نوع الإرجاع نفسه)', typeof wrappedSync === 'function' && wrappedSync.length === sync.length);

  check('غير الدالة يُعاد كما هو', wrapAsyncHandler('x') === 'x' && wrapAsyncHandler(undefined) === undefined);

  const asyncHandler = async (_req: any, res: any) => res.end('ok');
  const once = wrapAsyncHandler(asyncHandler) as any;
  const twice = wrapAsyncHandler(once) as any;
  check('التغليف لا يتكرّر', once === twice && once !== asyncHandler);
  check('كل أساليب المسارات مشمولة', ASYNC_ROUTE_METHODS.join(',') === 'get,post,put,patch,delete,all');
}

// ── 2) قبل الحماية: رفض async يترك الطلب معلّقاً (إثبات الفجوة لا يُفترض) ──
{
  const bare = await startApp((app) => {
    app.get('/boom', async () => { throw new Error('async-boom'); });
  }, false);
  const before = await get(`${bare.url}/boom`);
  await bare.close();
  check('بلا الحماية: لا يصل رد أصلاً (طلب معلّق)', before === 'no-response', JSON.stringify(before));
  await new Promise((r) => setTimeout(r, 50));
  check('بلا الحماية: الرفض يظهر unhandledRejection عاماً', unhandled.length === 1 && unhandled[0].includes('async-boom'), unhandled.join(' | '));
  // هذا الرفض هو الفجوة التي نُثبتها عمداً؛ ما بعده كله يجب أن يكون نظيفاً.
  unhandled.length = 0;
}

// ── 3) بعد الحماية: الرفض يصل 500 عبر معالجة الأخطاء المركزية ──
{
  const app = await startApp((a) => {
    a.get('/boom', async () => { throw new Error('async-boom'); });
  }, true);
  const after = await get(`${app.url}/boom`);
  await app.close();
  check('مع الحماية: 500 لا تعليق', after !== 'no-response' && after.status === 500, JSON.stringify(after));
  check('مع الحماية: الرسالة تصل لمعالج الأخطاء', app.errors.length === 1 && String(app.errors[0]?.message) === 'async-boom', String(app.errors[0]?.message));
}

// ── 4) المسار الناجح لا يتغيّر سلوكه ──
{
  const app = await startApp((a, errors) => {
    a.get('/ok', async (_req: any, res: any) => { res.json({ ok: true }); });
    a.get('/value', async () => 'ignored');
    a.get('/middleware', (_req: any, _res: any, next: any) => next(), async (_req: any, res: any) => { res.json({ mw: true }); });
    a.get('/array', [( _req: any, _res: any, next: any) => next(), async (_req: any, res: any) => { res.json({ arr: true }); }] as any);
  }, true);
  const ok = await get(`${app.url}/ok`);
  const value = await get(`${app.url}/value`);
  const mw = await get(`${app.url}/middleware`);
  const arr = await get(`${app.url}/array`);
  await app.close();
  check('مسار async ناجح يرد كما كان', ok !== 'no-response' && ok.status === 200 && ok.body.includes('"ok":true'), JSON.stringify(ok));
  check('إرجاع قيمة بلا رد لا يُنتج خطأ', value === 'no-response' && app.errors.length === 0, JSON.stringify(value));
  check('وسائط متعددة: الرفض/النجاح يعملان كما كان', mw !== 'no-response' && mw.status === 200 && mw.body.includes('"mw":true'), JSON.stringify(mw));
  check('مصفوفة معالجات تبقى مدعومة', arr !== 'no-response' && arr.status === 200 && arr.body.includes('"arr":true'), JSON.stringify(arr));
}

// ── 5) رمي متزامن يبقى 500 (Express يلتقطه أصلاً) ──
{
  const app = await startApp((a) => {
    a.get('/sync-boom', () => { throw new Error('sync-boom'); });
  }, true);
  const res = await get(`${app.url}/sync-boom`);
  await app.close();
  check('الرمي المتزامن 500 كما قبل الحماية', res !== 'no-response' && res.status === 500, JSON.stringify(res));
}

// ── 6) ردّ أُرسل ثم رفض: لا رد ثانٍ ولا انهيار ──
{
  const app = await startApp((a) => {
    a.get('/sent-then-boom', async (_req: any, res: any) => {
      res.json({ sent: true });
      throw new Error('after-send');
    });
  }, true);
  const res = await get(`${app.url}/sent-then-boom`);
  await app.close();
  check('بعد إرسال الرد يبقى رد واحد سليم', res !== 'no-response' && res.status === 200 && res.body.includes('"sent":true'), JSON.stringify(res));
  check('الرفض اللاحق يصل للمعالجة (لا فشل صامت)', app.errors.length === 1 && String(app.errors[0]?.message) === 'after-send');
}

// ── 7) قارئ الإعدادات `app.get('env')` لم يتغيّر ──
{
  const app = express();
  installAsyncRouteSafety(app);
  check('app.get("env") ما زال قارئ إعدادات', typeof app.get('env') === 'string');
  installAsyncRouteSafety(app);
  check('التركيب مرتين آمن', (app as any).__gharabiAsyncRouteSafety === true);
}

// ── 8) لا رفض غير مُلتقط بعد كل السيناريوهات ──
check('لا unhandledRejection أثناء الاختبار', unhandled.length === 0, unhandled.join(' | '));

if (failures.length) {
  console.error(`\n✗ فشل ${failures.length} فحصاً من ${passed + failures.length}:`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log(`✓ نجحت ${passed} فحصاً في أمان المسارات غير المتزامنة (رفض → 500 عبر المعالجة المركزية، بلا تعليق ولا رفض غير مُلتقط).`);
