/**
 * فشل تحميل chunk من نسخة سابقة (2026-12-18): إعادة تحميل واحدة محمية، لا حلقة.
 *
 * يثبت أن `loadView` (المستخدم في كل شاشات App) يلتقط فشل الاستيراد قبل React.lazy:
 *  - خطأ حقيقي ⇒ يُرمى كما هو بلا إعادة تحميل.
 *  - خطأ chunk مع حارس دقيقة فعّال ⇒ لا إعادة تحميل (يمنع الحلقة).
 *  - خطأ chunk بعد انقضاء الحارس ⇒ إعادة تحميل واحدة ويبقى Suspense معلّقاً.
 */
const RELOAD_KEY = 'gharabi_stale_chunk_reload_at';
const store = new Map<string, string>();
let reloads = 0;
(globalThis as any).sessionStorage = {
  getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
  setItem: (k: string, v: string) => { store.set(k, String(v)); },
  removeItem: (k: string) => { store.delete(k); },
};
(globalThis as any).location = { reload: () => { reloads += 1; } };

let passed = 0;
const failures: string[] = [];
function check(name: string, cond: boolean, detail = ''): void {
  if (cond) passed += 1;
  else failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
}
const staleError = () => new TypeError('Failed to fetch dynamically imported module: https://x/assets/LiveBrainRoom-B16ySB8h.js');

async function run(): Promise<void> {
  const { loadView } = await import('../../src/utils/lazyView');

  // 1) خطأ حقيقي: لا إعادة تحميل ولا كتم.
  let real: unknown = null;
  try { await loadView(() => Promise.reject(new Error('boom'))); } catch (e) { real = e; }
  check('★ خطأ حقيقي يُرمى كما هو', (real as Error)?.message === 'boom');
  check('★ خطأ حقيقي لا يعيد التحميل', reloads === 0);

  // 2) حارس الدقيقة فعّال: لا إعادة تحميل (وإلا دخلت الصفحة حلقة).
  store.set(RELOAD_KEY, String(Date.now()));
  let guarded: unknown = null;
  try { await loadView(() => Promise.reject(staleError())); } catch (e) { guarded = e; }
  check('★ chunk مع حارس دقيقة لا يعيد التحميل', reloads === 0);
  check('★ الخطأ يصل لحاجز الانهيار حين يمنع الحارس الإعادة', guarded instanceof TypeError);

  // 3) بعد انقضاء الحارس: إعادة تحميل واحدة، والوعد يبقى معلّقاً حتى تغادر الصفحة.
  store.set(RELOAD_KEY, String(Date.now() - 120_000));
  const pending = loadView(() => Promise.reject(staleError()));
  const outcome = await Promise.race([
    pending.then(() => 'resolved', () => 'rejected'),
    new Promise<string>((r) => setTimeout(() => r('pending'), 80)),
  ]);
  check('★ chunk بعد الحارس يعيد التحميل مرة واحدة', reloads === 1, `reloads=${reloads}`);
  check('★ يبقى Suspense معلّقاً أثناء إعادة التحميل', outcome === 'pending', outcome);

  console.log(`\n${failures.length ? 'FAILED' : 'PASSED'}: ${passed} stale-chunk lazy checks`);
  if (failures.length) {
    for (const f of failures) console.error(`  ✗ ${f}`);
    process.exit(1);
  }
}

run().catch((e) => { console.error('stale-chunk lazy test crashed:', e); process.exit(1); });
