/**
 * تدقيق «ما يوقظ القاعدة ليلاً» — دليل ثابت لا ادعاء.
 *
 * 1) يحلل شجرة `server.ts` الفعلية ويستخرج **كل** `setInterval`، ثم يصنّف كل
 *    callback: محجوب بنافذة العمل، أو callback محقون في جدولة تُوقف عند الإغلاق،
 *    أو ذاكرة فقط (لا قاعدة). أي مؤقّت غير مصنّف = فشل.
 * 2) يحاكي 30 يوماً بساعة وهمية: خمول تام ⇒ صفر لمسة خارج النافذة، وحركة زبائن
 *    ⇒ الوحيد الذي يوقظ القاعدة ليلاً هو webhook وارد.
 * 3) يثبت أن keep-alive لا يضرب بين 21:00 و04:59 UTC.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as ts from 'typescript';
import { simulateActiveWindowMonth } from '../ops/activeWindowSim';
import { DEFAULT_ACTIVE_WINDOW } from '../ops/activeWindow';

const ROOT = process.cwd();
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');
let passed = 0;
const failures: string[] = [];
function check(name: string, ok: boolean, info = ''): void { if (ok) passed += 1; else failures.push(name + (info ? ` — ${info}` : '')); }
function group(t: string): void { console.log(`\n▸ ${t}`); }

type Kind = 'window-gated' | 'scheduler-injected' | 'memory-only' | 'budget-gated' | 'unknown';

interface IntervalInfo { file: string; line: number; arg: string; kind: Kind; why: string; }

/** خريطة الدوال المعرّفة في الملف (لتصنيف callback بالاسم). */
function functionBodies(sf: ts.SourceFile): Map<string, string> {
  const map = new Map<string, string>();
  const visit = (node: ts.Node): void => {
    if (ts.isFunctionDeclaration(node) && node.name && node.body) {
      map.set(node.name.text, node.body.getText(sf));
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return map;
}

function classify(arg: string, fnBodies: Map<string, string>): { kind: Kind; why: string } {
  const name = arg.trim();
  const body = fnBodies.get(name);
  const text = body ? `${name} ${body}` : arg;
  if (/periodicWorkAllowed\(\)|activeWindowOpen|nonCriticalDeferTick|pressureDeferTick/.test(text)) {
    return { kind: 'window-gated', why: body ? `${name}() تفحص حارس النافذة/الميزانية` : 'callback يفحص حارس النافذة/الميزانية' };
  }
  if (name === 'fn') return { kind: 'scheduler-injected', why: 'callback محقون؛ الجدولة تُوقف عند إغلاق النافذة' };
  if (/runAutoBackupCycle/.test(text)) return { kind: 'budget-gated', why: 'runAutoBackupCycle تفحص pressureDeferTick (95%)' };
  if (/cleanupRuntimeState|liveLoop|peekUpdates|ownerTelegramPairing/.test(text)) {
    return { kind: 'memory-only', why: 'ذاكرة/ربط مالك يدوي — لا يمسّ القاعدة دورياً' };
  }
  if (/^async\s*\(\)|^\(\)\s*=>|^\(.*\)\s*=>/.test(name) && /memoryUsage|liveEvents|pruneCache|revokedSessions/.test(name)) {
    return { kind: 'memory-only', why: 'callback في الذاكرة فقط' };
  }
  return { kind: 'unknown', why: 'غير مصنّف' };
}

function scanIntervals(src: string, file: string): IntervalInfo[] {
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const fnBodies = functionBodies(sf);
  const out: IntervalInfo[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const e = node.expression;
      const isSetInterval = (ts.isIdentifier(e) && e.text === 'setInterval')
        || (ts.isPropertyAccessExpression(e) && e.name.text === 'setInterval');
      if (isSetInterval && node.arguments.length > 0) {
        const argNode = node.arguments[0];
        const arg = argNode.getText(sf);
        const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
        const c = classify(arg, fnBodies);
        out.push({ file, line, arg: arg.length > 90 ? arg.slice(0, 90) + '…' : arg, ...c });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

function main(): void {
  const srv = read('server.ts');
  const drSrc = read('engine/dr/routes.ts');

  group('1) كل setInterval في server.ts وengine/dr/routes.ts مصنّف (لا مؤقّت مجهول)');
  const intervals = [...scanIntervals(srv, 'server.ts'), ...scanIntervals(drSrc, 'engine/dr/routes.ts')];
  console.log(`   عدد setInterval: ${intervals.length}`);
  for (const i of intervals.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line)) {
    console.log(`   ${i.file}:${String(i.line).padStart(5)}  ${i.kind.padEnd(19)}  ${i.arg}`);
  }
  check('★ وُجدت المؤقّتات المتوقعة (خادم + DR)', intervals.length >= 22, String(intervals.length));
  const unknown = intervals.filter((i) => i.kind === 'unknown');
  check('★ لا مؤقّت غير مصنّف', unknown.length === 0, unknown.map((u) => `${u.file}:${u.line}:${u.arg}`).join(' | '));
  check('★ مؤقّتات محجوبة بنافذة العمل/الميزانية موجودة', intervals.some((i) => i.kind === 'window-gated'));
  check('★ جدولات محقونة تُوقف عند الإغلاق', intervals.some((i) => i.kind === 'scheduler-injected'));
  check('★ نسخة DR المجدولة محجوبة بحارس الميزانية', intervals.some((i) => i.kind === 'budget-gated'));

  group('2) مؤقّتات تلمس القاعدة دورياً لا تعمل بلا حارس');
  const dbMarkers = /storageAdapter\.(write|read)|persistState\(|persistStateDurable\(|persistEngineerState\(|writeYouTubeQuotaNow\(|writeLifeHeartbeatNow\(/;
  const dbIntervals = intervals.filter((i) => dbMarkers.test(i.arg));
  const unguardedDb = dbIntervals.filter((i) => i.kind === 'unknown');
  check('★ كل مؤقّت يلمس القاعدة إمّا محجوب أو محقون في جدولة تُوقف', unguardedDb.length === 0, unguardedDb.map((i) => `L${i.line}`).join(','));

  group('3) الإغلاق يوقف كل الجدولات قبل السكون');
  const closeBlock = srv.slice(srv.indexOf('async function applyActiveWindowState'), srv.indexOf('function startActiveWindowScheduler'));
  for (const stop of ['periodicFlushScheduler.stop()', 'watcherScheduler?.stop?.()', 'metaPollingScheduler?.stop?.()', 'telegramPollingScheduler?.stop?.()', 'commercialScheduler?.stop?.()', 'stopBrainRuntime()', 'stopOwnerAlertDispatcher()']) {
    check(`★ الإغلاق يستدعي ${stop}`, closeBlock.includes(stop));
  }
  check('★ الإغلاق يفرّغ المعلّق قبل الإيقاف', closeBlock.indexOf("flushNow('window_close')") > 0 && closeBlock.indexOf("flushNow('window_close')") < closeBlock.indexOf('periodicFlushScheduler.stop()'));

  group('3ب) مؤقّتات DR لا تبدأ ليلاً ولا عند 95%');
  check('★ الإقلاع لا يبدأ DR خارج النافذة', /if \(activeWindowOpen && periodicWorkAllowed\(\)\) \{[\s\S]{0,600}drReconciliation\?\.start/.test(srv));
  check('★ فتح النافذة لا يبدأ DR عند 95%', /if \(periodicWorkAllowed\(\)\) \{\s*\n\s*try \{ \(app as any\)\.drAutoBackup\?\.start/.test(srv));
  check('★ المطابقة الساعية تُؤجَّل عند 90%+', drSrc.includes('if (deps.nonCriticalDeferTick?.()) return;'));
  check('★ النسخة المجدولة تُؤجَّل عند 95% (pressureDeferTick)', drSrc.includes('pressureDeferTick') && drSrc.includes('pressureDefer: pressure'));
  check('★ الخادم يوصل حارس 90% للمطابقة', srv.includes('nonCriticalDeferTick: () => currentUsagePressure().deferNonCritical'));

  group('4) keep-alive لا يوقظ Render ليلاً');
  const ka = read('.github/workflows/keep-alive.yml');
  check('★ cron بين 05:00 و20:59 UTC فقط', ka.includes('cron: "*/10 5-20 * * *"'));
  check('★ لا ساعة 21–04 UTC', !/cron:\s*"[^"]*\b(2[1-3]|0[0-4])\b/.test(ka));

  group('5) محاكاة 30 يوماً: ما يوقظ القاعدة ليلاً');
  const idle = simulateActiveWindowMonth({ startMs: Date.parse('2026-12-01T00:00:00Z'), days: 30, cfg: DEFAULT_ACTIVE_WINDOW, customerPerDay: 0 });
  console.log(`   idle: dbOut=${idle.dbTouchesOutsideWindow} night=${JSON.stringify(idle.nightWakeSources)} CU-h=${idle.cuHours}`);
  check('★ خمول تام: صفر لمسة قاعدة خارج النافذة', idle.dbTouchesOutsideWindow === 0 && idle.nightWakeSources.length === 0);
  const busy = simulateActiveWindowMonth({ startMs: Date.parse('2026-12-01T00:00:00Z'), days: 30, cfg: DEFAULT_ACTIVE_WINDOW, customerPerDay: 24 });
  console.log(`   busy: dbOut=${busy.dbTouchesOutsideWindow} night=${JSON.stringify(busy.nightWakeSources)} CU-h=${busy.cuHours}`);
  check('★ حركة زبائن: الوحيد ليلاً هو inbound.webhook', busy.nightWakeSources.length === 1 && busy.nightWakeSources[0].source === 'inbound.webhook', JSON.stringify(busy.nightWakeSources));
  check('★ لا مؤقّت دوري ليلي', busy.dbTouchesOutsideWindow === busy.nightWakeSources[0]?.count);
  const flood = simulateActiveWindowMonth({ startMs: Date.parse('2026-12-01T00:00:00Z'), days: 30, cfg: DEFAULT_ACTIVE_WINDOW, customerPerDay: 720 });
  check('★ حتى مع وارد كل دقيقتين: لا موقظ ليلي غير webhook', flood.nightWakeSources.every((s) => s.source === 'inbound.webhook'), JSON.stringify(flood.nightWakeSources));

  group('6) استثناء الإقلاع: تشخيص مرة واحدة موثّق (لا مؤقّت)');
  const crashFn = srv.slice(srv.indexOf('async function startCrashDetection'), srv.indexOf('let lifeShuttingDown'));
  check('★ فحص الانهيار يقرأ engineerLife ويكتب نبضة واحدة', (crashFn.match(/storageAdapter\.read/g) || []).length >= 1 && crashFn.includes('writeLifeHeartbeatNow();'));
  check('★ أساس فحص الشاشات يُقرأ مرة عند الإقلاع فقط', srv.includes('await storageAdapter.read<any>(STORAGE_KEY_PROBES)'));
  check('★ هذا الاستثناء موثّق في دليل الميزانية', read('docs/ops/NEON_LAUNCH_BUDGET.md').includes('استثناء إقلاع واحد'));

  console.log('\n' + '='.repeat(64));
  if (failures.length) { console.error(`FAILED: ${failures.length} — passed ${passed}`); for (const f of failures) console.error('  ✗ ' + f); process.exit(1); }
  console.log(`PASSED: ${passed} night-wake-audit checks`);
}

main();
