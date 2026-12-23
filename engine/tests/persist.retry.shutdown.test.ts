/**
 * إعادة محاولة فشل الحفظ + انتظار المصارف عند الإغلاق.
 * يفشل على الكود القديم: لا إعادة محاولة إطلاقاً، وflushNow لا ينتظر المصارف.
 */
import { readFileSync } from 'node:fs';
import { PeriodicFlushScheduler } from '../ops/periodicFlush';
import { decidePersistRetry, PERSIST_RETRY_DELAYS_MS, RECENT_TRAFFIC_WINDOW_MS } from '../ops/persistRetry';

let passed = 0;
const failures: string[] = [];
function check(name: string, condition: boolean, detail = ''): void {
  if (condition) passed += 1;
  else failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
}

async function main(): Promise<void> {
  const now = 1_800_000_000_000;

  // 1) داخل نافذة العمل: إعادة محاولة بتراجع أسّي.
  for (let attempt = 0; attempt < PERSIST_RETRY_DELAYS_MS.length; attempt += 1) {
    const d = decidePersistRetry({ attempt, storageReady: true, withinActiveWindow: true, lastExternalTrafficAt: 0, nowMs: now });
    check(`محاولة ${attempt + 1} تُجدول`, d.retry === true && d.delayMs === PERSIST_RETRY_DELAYS_MS[attempt], JSON.stringify(d));
  }
  check('التأخير يتزايد', PERSIST_RETRY_DELAYS_MS.every((v, i) => i === 0 || v > PERSIST_RETRY_DELAYS_MS[i - 1]));

  // 2) سقف المحاولات: لا حلقة لا نهائية.
  {
    const d = decidePersistRetry({ attempt: PERSIST_RETRY_DELAYS_MS.length, storageReady: true, withinActiveWindow: true, lastExternalTrafficAt: 0, nowMs: now });
    check('بعد سقف المحاولات يتوقف', d.retry === false && d.reason === 'attempts_exhausted', JSON.stringify(d));
  }

  // 3) ليلاً بلا زائر: لا استيقاظ للقاعدة.
  {
    const d = decidePersistRetry({ attempt: 0, storageReady: true, withinActiveWindow: false, lastExternalTrafficAt: 0, nowMs: now });
    check('خارج النافذة بلا زائر: لا محاولة', d.retry === false && d.reason === 'outside_window_idle', JSON.stringify(d));
  }
  // 4) ليلاً مع زائر حديث (القاعدة مستيقظة أصلاً): المحاولة مسموحة.
  {
    const d = decidePersistRetry({ attempt: 0, storageReady: true, withinActiveWindow: false, lastExternalTrafficAt: now - 60_000, nowMs: now });
    check('خارج النافذة مع زائر حديث: محاولة', d.retry === true, JSON.stringify(d));
    const stale = decidePersistRetry({ attempt: 0, storageReady: true, withinActiveWindow: false, lastExternalTrafficAt: now - RECENT_TRAFFIC_WINDOW_MS - 1, nowMs: now });
    check('زائر قديم لا يكفي', stale.retry === false, JSON.stringify(stale));
  }
  // 5) المخزن غير جاهز: لا محاولة.
  check('مخزن غير جاهز: لا محاولة', decidePersistRetry({ attempt: 0, storageReady: false, withinActiveWindow: true, lastExternalTrafficAt: 0, nowMs: now }).retry === false);

  // 6) flushAll ينتظر المصارف غير المتزامنة ويعزل الفاشل.
  {
    const seen = { asyncDone: false, fastDone: false };
    const scheduler = new PeriodicFlushScheduler({ intervalMs: 60_000, setTimer: () => ({ clear: () => {} }) });
    scheduler.register({ id: 'slow', flush: async () => { await new Promise((r) => setTimeout(r, 60)); seen.asyncDone = true; } });
    scheduler.register({ id: 'fast', flush: () => { seen.fastDone = true; } });
    scheduler.register({ id: 'broken', flush: () => { throw new Error('boom'); } });
    const result = await scheduler.flushAll('test', 1_000);
    check('flushAll ينتظر المصرف البطيء', seen.asyncDone === true);
    check('flushAll ينفّذ السريع', seen.fastDone === true);
    check('flushAll يعزل الفاشل ويسمّيه', result.failed.includes('broken') && result.flushed === 3, JSON.stringify(result));
  }
  // 7) flushAll يحترم المهلة (لا تعليق).
  {
    const scheduler = new PeriodicFlushScheduler({ intervalMs: 60_000, setTimer: () => ({ clear: () => {} }) });
    scheduler.register({ id: 'hung', flush: () => new Promise<void>(() => {}) });
    const started = Date.now();
    const result = await scheduler.flushAll('test', 150);
    check('flushAll لا يُعلّق على مصرف معلّق', Date.now() - started < 2_000, `${Date.now() - started}ms`);
    check('المصرف المعلّق يُعدّ فاشلاً (مهلة)', result.failed.includes('hung'), JSON.stringify(result));
  }

  // 8) الخادم يربط إعادة المحاولة والإغلاق (يفشل على الكود القديم).
  {
    const src = readFileSync(new URL('../../server.ts', import.meta.url), 'utf8');
    const failureFn = src.slice(src.indexOf('function notePersistFailure'), src.indexOf('function persistState()'));
    check('notePersistFailure يجدول إعادة محاولة', /schedulePersistRetry\(\)/.test(failureFn));
    check('notePersistSuccess يلغي المحاولة', /clearPersistRetry\(\)/.test(src.slice(src.indexOf('function notePersistSuccess'), src.indexOf('function notePersistFailure'))));
    check('الإغلاق ينتظر flushAll', /await periodicFlushScheduler\.flushAll\('shutdown'/.test(src));
    check('الإغلاق يمنع محاولات جديدة', /persistRetryDisabled = true/.test(src));
  }

  console.log(`\n${passed} checks passed, ${failures.length} failed`);
  if (failures.length) { for (const f of failures) console.error('FAILED:', f); process.exit(1); }
  console.log('PASSED: persist retry + shutdown drain');
}

main().catch((e) => { console.error('FAILED: exception', e); process.exit(1); });
