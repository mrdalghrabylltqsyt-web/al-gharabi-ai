/**
 * تمرير هدف البحث بعد استقرار التخطيط (2026-12-19).
 *
 * بطاقات المنصات تُرسم ثم تتغيّر أطوالها بعد وصول بيانات المنصات، فيتحرك الهدف
 * للأسفل بعد التمرير الأول. هذا الاختبار يثبّت قرار «هل الهدف خارج العرض؟»
 * ويثبت أن المراقب يعيد التمرير عند تغيّر التخطيط ثم يتوقف بسقف زمني (لا حلقة).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as featureSearch from '../../src/components/common/featureSearch';

const ROOT = process.cwd();
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');
let passed = 0;
const failures: string[] = [];
const check = (name: string, ok: boolean, info = '') => { if (ok) passed++; else failures.push(name + (info ? ` — ${info}` : '')); };

const targetNeedsScroll = (featureSearch as any).targetNeedsScroll as
  | ((rect: { top: number; bottom: number }, viewportHeight: number, margin?: number) => boolean)
  | undefined;
const scheduleReflowRescroll = (featureSearch as any).scheduleReflowRescroll as
  | ((target: unknown, scroll: () => void, options?: any) => () => void)
  | undefined;

// 1) قرار التمرير: البطاقة أسفل العرض تحتاج تمريراً، والبطاقة في الوسط لا.
check('★ البطاقة أسفل العرض (top=1126, bottom=1873, viewport=844) تحتاج تمريراً',
  typeof targetNeedsScroll === 'function' && targetNeedsScroll({ top: 1126, bottom: 1873 }, 844) === true);
check('★ البطاقة في وسط العرض (top=48, bottom=795) لا تحتاج تمريراً',
  typeof targetNeedsScroll === 'function' && targetNeedsScroll({ top: 48, bottom: 795 }, 844) === false);
check('★ البطاقة أعلى العرض تحتاج تمريراً',
  typeof targetNeedsScroll === 'function' && targetNeedsScroll({ top: -200, bottom: 547 }, 844) === true);
check('★ بطاقة أطول من الشاشة ورأسها مخفي تحتاج تمريراً',
  typeof targetNeedsScroll === 'function' && targetNeedsScroll({ top: -250, bottom: 1095 }, 844) === true);
check('★ بطاقة أطول من الشاشة ورأسها ظاهر لا تعيد التمرير بلا نهاية',
  typeof targetNeedsScroll === 'function' && targetNeedsScroll({ top: 0, bottom: 1345 }, 844) === false);

// 2) المراقب: يعيد التمرير عند كل تغيّر تخطيط، ثم يتوقف عند السقف (لا حلقة).
check('★ مراقب إعادة التمرير مُصدَّر', typeof scheduleReflowRescroll === 'function');
if (typeof scheduleReflowRescroll === 'function') {
  let now = 0;
  let seq = 0;
  const timers = new Map<number, { due: number; fn: () => void }>();
  let onChange: (() => void) | null = null;
  let disconnected = false;
  let scrolls = 0;
  const setTimer = (fn: () => void, ms: number) => { const id = ++seq; timers.set(id, { due: now + ms, fn }); return id; };
  const clearTimer = (id: number) => { timers.delete(id); };
  const runUntil = (target: number) => {
    while (true) {
      let next: [number, { due: number; fn: () => void }] | null = null;
      for (const entry of timers.entries()) if (entry[1].due <= target && (!next || entry[1].due < next[1].due)) next = entry;
      if (!next) break;
      timers.delete(next[0]);
      now = next[1].due;
      next[1].fn();
    }
    now = target;
  };
  const stop = scheduleReflowRescroll({}, () => { scrolls++; }, {
    windowMs: 1000,
    debounceMs: 10,
    now: () => now,
    setTimer,
    clearTimer,
    observe: (cb: () => void) => { onChange = cb; return () => { disconnected = true; }; },
  });
  onChange?.();
  runUntil(10);
  check('★ تغيّر التخطيط الأول يعيد التمرير', scrolls === 1, `scrolls=${scrolls}`);
  onChange?.();
  runUntil(110);
  check('★ تغيّر ثانٍ يعيد التمرير مرة أخرى', scrolls === 2, `scrolls=${scrolls}`);
  runUntil(1200);
  onChange?.();
  runUntil(1400);
  check('★ بعد السقف الزمني لا مزيد من التمرير (لا حلقة)', scrolls === 2, `scrolls=${scrolls}`);
  stop();
  check('★ التنظيف يفصل المراقب', Boolean(disconnected));
}

// 3) التوصيل: focusFeature يستخدم المراقب، ويعيد التمرير بعد الاستقرار، ولا يترك مراقباً بلا سقف.
const src = read('src/components/common/featureSearch.ts');
check('★ focusFeature يمرّر الهدف عبر scheduleReflowRescroll',
  (src.match(/scheduleReflowRescroll\(/g) || []).length >= 2);
check('★ المراقب يستخدم ResizeObserver', src.includes('new ResizeObserver'));
check('★ المراقب له سقف زمني ويفصل نفسه', src.includes('windowMs') && src.includes('disconnect()'));

console.log('\n' + '='.repeat(60));
if (failures.length) {
  console.error(`FAILED: ${failures.length} — passed ${passed}`);
  for (const f of failures) console.error('  ✗ ' + f);
  process.exit(1);
}
console.log(`PASSED: ${passed} scroll-target reflow checks`);
