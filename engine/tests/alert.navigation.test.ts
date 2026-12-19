/**
 * حراسة «كل عنصر أحمر زر ينقل إلى شاشة الإصلاح» (2026-12-19).
 *
 * - كل تنبيه/دورة/بند حارس/بند جاهزية/منصة له وجهة = حالة عرض حقيقية في App.tsx.
 * - الضغط (goToDestination) يفتح تلك الحالة فعلاً.
 * - أي عنصر أحمر جديد بلا وجهة يُرجع معطّلاً بسبب ⇒ هذا الاختبار يفشل (حارس الأزرار الميتة).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  alertDestination,
  cycleDestination,
  patrolModuleDestination,
  platformDestination,
  readinessDestination,
  goToDestination,
  PLATFORM_DISPLAY_NAME,
  type Destination,
} from '../../src/components/common/destinations';

let passed = 0;
const failures: string[] = [];
const check = (name: string, ok: boolean, info = '') => { if (ok) passed++; else failures.push(name + (info ? ` — ${info}` : '')); };
const read = (rel: string) => readFileSync(join(process.cwd(), rel), 'utf8');

const app = read('src/App.tsx');
const server = read('server.ts');
const liveRoom = read('src/components/live/LiveBrainRoom.tsx');
const control = read('src/components/live/LiveControlCenter.tsx');
const command = read('src/components/dashboard/CommandCenterView.tsx');
const dashboard = read('src/components/dashboard/DashboardView.tsx');
const readinessUi = read('src/components/dashboard/SalesReadinessPanel.tsx');
const header = read('src/components/common/Header.tsx');
const platformUi = read('src/components/social/PlatformConnectionCenter.tsx');

const realTabs = new Set(Array.from(app.matchAll(/case '([a-z_0-9]+)':/g)).map((m) => m[1]));

// 1) المنصات العشر — كل بطاقة تفتح مركز الربط عند المنصة نفسها.
{
  const ids = Object.keys(PLATFORM_DISPLAY_NAME);
  check('المنصات العشر معرّفة', ids.length === 10, ids.join(','));
  for (const id of ids) {
    const d = platformDestination(id);
    check(`منصة ${id}: وجهة موجودة`, realTabs.has(d.tab) && !d.disabledReason, JSON.stringify(d));
    check(`منصة ${id}: تمرير إلى بطاقتها`, d.anchor === `منصة ${PLATFORM_DISPLAY_NAME[id]}` && d.anchorKind === 'panel');
  }
  check('مركز الربط يحمل aria-label لكل بطاقة منصة', platformUi.includes('aria-label={`منصة ${p.displayName}`}') && platformUi.includes('data-platform={p.platform}'));
}

// 2) تنبيهات النظام — من مصدرها الحقيقي في buildSystemAlerts (لا قائمة يدوية).
{
  const start = server.indexOf('function buildSystemAlerts');
  const end = server.indexOf('app.get("/api/system/alerts"', start);
  const block = server.slice(start, end);
  const raw = Array.from(block.matchAll(/id:\s*[`"]([^`"]+)[`"]/g)).map((m) => m[1]);
  const reps: Record<string, string> = { 'ingest-${pf}': 'ingest-facebook', 'watcher-paused-${key}': 'watcher-paused-youtube' };
  const ids = Array.from(new Set(raw.map((id) => reps[id] || id)));
  check('تنبيهات النظام مقروءة من المصدر', ids.length >= 16, `${ids.length}: ${ids.join(',')}`);
  for (const id of ids) {
    const d = alertDestination(id);
    check(`تنبيه ${id}: وجهة حقيقية`, realTabs.has(d.tab) && !d.disabledReason, JSON.stringify(d));
  }
  // كل بادئات المراقبين الثلاثة.
  for (const key of ['youtube', 'meta', 'telegram']) {
    const d = alertDestination(`watcher-paused-${key}`);
    check(`مراقب ${key}: وجهة موجودة`, realTabs.has(d.tab) && !d.disabledReason, JSON.stringify(d));
  }
  check('حارس الأزرار الميتة: تنبيه جديد بلا وجهة يُعلن معطّلاً', !!alertDestination('alert-not-mapped-yet').disabledReason);
}

// 3) الدورات 24/7 — من مصدرها في /api/live/room.
{
  const start = server.indexOf('cycles: (() => {');
  const end = server.indexOf('usage: {', start);
  const keys = Array.from(new Set(Array.from(server.slice(start, end).matchAll(/key:\s*"([a-z]+)"/g)).map((m) => m[1])));
  check('دورات 24/7 مقروءة من المصدر', keys.length >= 7, keys.join(','));
  for (const key of keys) {
    const d = cycleDestination(key);
    check(`دورة ${key}: وجهة حقيقية`, realTabs.has(d.tab) && !d.disabledReason, JSON.stringify(d));
  }
  check('حارس: دورة جديدة بلا وجهة معطّلة', !!cycleDestination('new-cycle').disabledReason);
}

// 4) بنود حارس المشروع — كل أقسام الدورية الحقيقية.
{
  const patrol = read('engine/ops/engineerPatrol.ts');
  const modules = Array.from(new Set(Array.from(patrol.matchAll(/c\('([a-zA-Z]+)\./g)).map((m) => m[1])));
  check('أقسام الدورية مقروءة من المصدر', modules.length >= 14, modules.join(','));
  for (const module of modules) {
    const d = patrolModuleDestination(module);
    check(`حارس ${module}: وجهة حقيقية`, realTabs.has(d.tab) && !d.disabledReason, JSON.stringify(d));
  }
  check('حارس: قسم جديد بلا وجهة معطّل', !!patrolModuleDestination('new-module').disabledReason);
}

// 5) بنود جاهزية البيع — من مصدرها الحقيقي.
{
  const src = read('engine/ops/salesReadiness.ts');
  const raw = Array.from(src.matchAll(/id:\s*[`']([^`']+)[`']/g)).map((m) => m[1]);
  const reps: Record<string, string> = {
    'platform-${id}': 'platform-facebook',
    'publish-${p.platform}': 'publish-youtube',
    'comments-${c.platform}': 'comments-instagram',
  };
  const ids = Array.from(new Set(raw.map((id) => reps[id] || id)));
  check('بنود الجاهزية مقروءة من المصدر', ids.length >= 12, ids.join(','));
  for (const id of ids) {
    const d = readinessDestination(id);
    check(`جاهزية ${id}: وجهة حقيقية`, !!d && realTabs.has(d.tab) && !d.disabledReason, JSON.stringify(d));
  }
  check('حارس: بند جاهزية جديد بلا وجهة يُعلن', readinessDestination('brand-new-item') === null);
}

// 6) الضغط يفتح الشاشة الصحيحة (اختبار منطق التنقل نفسه).
{
  const dests: Array<[string, Destination]> = [];
  for (const id of Object.keys(PLATFORM_DISPLAY_NAME)) dests.push([`منصة ${id}`, platformDestination(id)]);
  for (const id of ['backup-stale', 'pending-replies', 'notifications-critical', 'escalations-open', 'ingest-facebook', 'db-tls', 'storage-failing', 'owner-email', 'owner-telegram', 'jobs-failed', 'platforms', 'messages', 'inquiries-24h', 'commercial-killed', 'send-mode-auto', 'watcher-paused-youtube']) dests.push([`تنبيه ${id}`, alertDestination(id)]);
  for (const key of ['youtube', 'meta', 'telegram', 'brain', 'commercial', 'metrics', 'backup']) dests.push([`دورة ${key}`, cycleDestination(key)]);
  for (const module of ['owner', 'auth', 'monitor', 'storage', 'core', 'agents', 'platforms', 'external', 'gate', 'automation', 'backup', 'memory', 'products', 'customers']) dests.push([`حارس ${module}`, patrolModuleDestination(module)]);
  for (const id of ['customers-waiting', 'platform-snapchat', 'no-sales-channel', 'comments-instagram', 'owner-alerts', 'owner-telegram', 'commercial-brain', 'ready-jobs', 'stale-marketing-drafts', 'backup', 'publish-youtube', 'send-mode', 'gemini', 'youtube-only-mode']) {
    const d = readinessDestination(id);
    if (d) dests.push([`جاهزية ${id}`, d]);
  }
  let clicked = 0;
  for (const [name, d] of dests) {
    const calls: string[] = [];
    const ok = goToDestination(d, (t) => calls.push(t));
    if (ok && calls.length === 1 && calls[0] === d.tab) clicked++;
    else failures.push(`الضغط على ${name} لم يفتح ${d.tab}`);
  }
  check('كل زر ينفّذ فتح الشاشة الصحيحة', clicked === dests.length, `${clicked}/${dests.length}`);
  const calls: string[] = [];
  const dead = goToDestination(alertDestination('alert-not-mapped-yet'), (t) => calls.push(t));
  check('الزر بلا وجهة لا ينقل ولا يُنفّذ', dead === false && calls.length === 0);
}

// 7) الأزرار موجودة فعلاً في الواجهة (لا خريطة نظرية).
{
  check('شريط الإنذار: العنوان زر حقيقي', control.includes('lcc-linkbtn') && control.includes("onOpenControl?.(critAlerts > 0 ? 'alerts' : 'notes-critical')"));
  check('شريط الإنذار: شارتا الإشعارات والتصعيدات أزرار', control.includes("onOpenControl?.('notes')") && control.includes("onOpenControl?.('esc')"));
  check('مركز السيطرة: زر لكل تنبيه عبر alertDestination', control.includes('alertDestination(a.id, a.link)') && control.includes('<button type="button" className="lcc-btn'));
  check('مركز السيطرة: التبويبات أزرار (الحرجة/الإشعارات/التصعيدات)', control.includes(">الحرجة (") && control.includes(">الإشعارات (") && control.includes(">التصعيدات ("));
  check('الغرفة: بطاقات المنصات أزرار إلى platformDestination', liveRoom.includes('onClick={() => goto(platformDestination(p.id))}'));
  check('الغرفة: صفوف الدورات غير السليمة أزرار إلى cycleDestination', liveRoom.includes('onClick={() => goto(cycleDestination(c.key))}'));
  check('الغرفة: بنود الحارس أزرار إلى patrolModuleDestination', liveRoom.includes('onClick={() => goto(d)}') && liveRoom.includes('patrolModuleDestination(g.module)'));
  check('الغرفة: صندوق الردود المعلّقة زر', liveRoom.includes('أحدث رد بانتظار موافقتك') && liveRoom.includes("goto({ tab: 'commercial_inbox'"));
  check('مركز القيادة: «يحتاج إجراءً» أزرار إلى platformDestination', command.includes('needingAction.map') && command.includes('onClick={() => goto(platformDestination(p.platform))}') && !command.includes('role="button"'));
  check('لوحة التحكم: بطاقات المنصات أزرار إلى platformDestination', dashboard.includes('onClick={() => goToDestination(platformDestination(p.id), setActiveTab)}'));
  check('جاهزية البيع: زر لكل بند إلى readinessDestination', readinessUi.includes('readinessDestination(it.id)') && readinessUi.includes('goToDestination(dest, onNavigate)'));
  check('الترويسة: عناصر التنبيه أزرار لا div', header.includes('aria-label={`${notificationBadge.pendingReviews} منشورات تحتاج مراجعة وموافقة — افتح الاعتماد`}') && header.includes('aria-label={`${notificationBadge.unreadMessages} استفسارات عملاء جديدة — افتح الزبائن`}'));
  check('الزر بلا وجهة يظهر معطّلاً بسبب مكتوب', control.includes('disabled aria-label={`${a.title}: ${dest.disabledReason}`}') && readinessUi.includes('لا توجد شاشة مخصصة لهذا البند'));
  check('هدف اللمس ≥44px في الأزرار الجديدة', control.includes('min-height:44px') && command.includes('min-h-[44px]') && dashboard.includes('min-h-[44px]') && readinessUi.includes('min-h-[44px]') && liveRoom.includes('minHeight: 44'));
}

// 8) الأزرار التنفيذية بقيت تنفيذية (لم تُحوَّل إلى تنقّل) + تأكيد قبل التنفيذ.
{
  check('الإيقاف الطارئ الشامل ما زال إجراءً مع تأكيد', control.includes('إيقاف طارئ شامل') && control.includes('lcc-danger lcc-big') && control.includes('setConfirm('));
  check('التحويل نحو أتمتة أكثر يطلب تأكيداً', control.includes('riskyOn') && control.includes('role="dialog"'));
  check('لا OAuth تلقائي من أزرار التنقل', !liveRoom.includes('startDriveOAuth') && !dashboard.includes('oauth') && !command.includes('oauth'));
}

console.log('\n' + '='.repeat(60));
if (failures.length) {
  console.error(`FAILED: ${failures.length} — passed ${passed}`);
  for (const f of failures) console.error('  ✗ ' + f);
  process.exit(1);
}
console.log(`PASSED: ${passed} alert-navigation checks`);
