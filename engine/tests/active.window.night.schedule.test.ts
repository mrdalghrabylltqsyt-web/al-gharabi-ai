/**
 * منشور/وظيفة موعدها ليلاً (خارج نافذة العمل) لا تضيع ولا تتكرر.
 *
 * يستخدم الدوال الحقيقية:
 *  - `wallClockToEpoch` لتحويل موعد بغداد المحلي إلى لحظة UTC.
 *  - `isWithinActiveWindow` لحسم هل الدورة الدورية مسموحة.
 *  - `decideAutoExecute` + `canStartPublish`/`reconcileOnStartup` لمنع التنفيذ المزدوج.
 *  - `evaluateDueScheduledContent` لتحقق المنشور المجدول دون إعادة نشر.
 *
 * السيناريو: موعد 02:00 بغداد = 23:00 UTC (النافذة مغلقة 21:00–05:00 UTC).
 * الوظيفة تبقى approved (لا تضيع)، وتصير ready مرة واحدة عند 05:00 UTC،
 * والمنشور المجدول يبقى SCHEDULED حتى يثبت YouTube أنه public ثم يُتحقق مرة واحدة.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_ACTIVE_WINDOW, isWithinActiveWindow } from '../ops/activeWindow';
import { wallClockToEpoch } from '../../src/utils/scheduleTime';
import { decideAutoExecute } from '../social/jobAutomation';
import { canStartPublish, reconcileOnStartup, type PublishAttempt } from '../social/publishStateMachine';
import { evaluateDueScheduledContent } from '../social/contentPipeline';

const ROOT = process.cwd();
const srv = readFileSync(join(ROOT, 'server.ts'), 'utf8');
let passed = 0;
const failures: string[] = [];
function check(name: string, ok: boolean, info = ''): void { if (ok) passed += 1; else failures.push(name + (info ? ` — ${info}` : '')); }
function group(t: string): void { console.log(`\n▸ ${t}`); }
const at = (iso: string) => Date.parse(iso);

const cfg = DEFAULT_ACTIVE_WINDOW;

interface Job { id: string; status: 'approved' | 'ready' | 'executed'; scheduledFor: string; platformConnected: boolean; hasPublish: boolean; }

/** نفس شرط runSafeJobPreflight في server.ts (حالة + موعد + اتصال + قدرة). */
function preflight(job: Job, nowMs: number): boolean {
  if (!isWithinActiveWindow(nowMs, cfg)) return false;
  if (job.status !== 'approved') return false;
  const when = wallClockToEpoch(job.scheduledFor);
  if (!Number.isFinite(when) || when > nowMs) return false;
  if (!job.platformConnected || !job.hasPublish) return false;
  job.status = 'ready';
  return true;
}

function main(): void {
  group('1) الموعد الليلي: 02:00 بغداد = 23:00 UTC خارج النافذة');
  const nightWall = '2026-12-22T02:00';
  const nightEpoch = wallClockToEpoch(nightWall);
  check('★ التحويل صحيح (23:00 UTC)', nightEpoch === at('2026-12-21T23:00:00Z'), new Date(nightEpoch).toISOString());
  check('★ 23:30 UTC خارج النافذة', isWithinActiveWindow(at('2026-12-21T23:30:00Z'), cfg) === false);
  check('★ 05:00 UTC داخل النافذة', isWithinActiveWindow(at('2026-12-22T05:00:00Z'), cfg) === true);

  group('2) الوظيفة: لا تضيع ليلاً وتصير ready مرة واحدة عند الفتح');
  const job: Job = { id: 'job-night', status: 'approved', scheduledFor: nightWall, platformConnected: true, hasPublish: true };
  check('ليلاً 23:30: لا ترقية (تبقى approved)', preflight(job, at('2026-12-21T23:30:00Z')) === false && job.status === 'approved');
  check('قبل الفتح 04:59: لا ترقية', preflight(job, at('2026-12-22T04:59:00Z')) === false && job.status === 'approved');
  check('★ عند الفتح 05:00: ترقية واحدة إلى ready', preflight(job, at('2026-12-22T05:00:00Z')) === true && job.status === 'ready');
  check('★ 05:01: لا ترقية ثانية', preflight(job, at('2026-12-22T05:01:00Z')) === false && job.status === 'ready');

  group('3) إعادة تشغيل ليلية: الحالة المحفوظة approved لا تُفقد');
  const restarted: Job = { id: 'job-restart', status: 'approved', scheduledFor: nightWall, platformConnected: true, hasPublish: true };
  check('إقلاع 04:00: يبقى approved', preflight(restarted, at('2026-12-22T04:00:00Z')) === false && restarted.status === 'approved');
  check('★ بعد الإقلاع 05:00: ترقية واحدة', preflight(restarted, at('2026-12-22T05:00:00Z')) === true && restarted.status === 'ready');

  group('4) لا تنفيذ مزدوج للوظيفة');
  check('★ ready + المفتاح مفعّل ⇒ تنفيذ واحد مسموح', decideAutoExecute({ status: 'ready', enabled: true, nowMs: at('2026-12-22T05:00:00Z') }).allow === true);
  check('★ executed لا يُعاد', decideAutoExecute({ status: 'executed', enabled: true, nowMs: at('2026-12-22T05:01:00Z') }).allow === false);
  check('★ failed لا يُعاد تلقائياً', decideAutoExecute({ status: 'failed', enabled: true, nowMs: at('2026-12-22T05:01:00Z') }).allow === false);
  check('★ انتظار حصة YouTube يمنع التنفيذ', decideAutoExecute({ status: 'ready', enabled: true, quotaRetryAt: '2026-12-22T08:00:00Z', nowMs: at('2026-12-22T05:00:00Z') }).code === 'QUOTA_WAIT');

  const baseAttempt: PublishAttempt = {
    key: 'k', platform: 'youtube', postId: 'p', state: 'published',
    createdAt: '2026-12-21T23:00:00Z', updatedAt: '2026-12-21T23:00:00Z', claimedAt: null, publishingAt: null,
    finishedAt: '2026-12-21T23:00:00Z', providerPostId: 'vid', externalVideoId: 'vid', code: null, error: null,
    retryable: false, reconciledAt: null, reconciliationNote: null,
  };
  check('★ منشور سابقاً ⇒ لا نشر ثانٍ', canStartPublish(baseAttempt).allow === false && canStartPublish(baseAttempt).code === 'IDEMPOTENT_ALREADY_COMPLETED');
  const publishing: PublishAttempt = { ...baseAttempt, state: 'publishing', providerPostId: null, publishingAt: '2026-12-21T23:00:00Z', finishedAt: null };
  check('★ publishing على القرص ⇒ لا نشر ثانٍ', canStartPublish(publishing).allow === false && canStartPublish(publishing).code === 'PUBLISH_IN_FLIGHT_ON_DISK');
  const reconciled = reconcileOnStartup(publishing, at('2026-12-21T23:10:00Z'));
  check('★ انقطاع بعد الإرسال ⇒ unknown لا نشر أعمى', reconciled.state === 'unknown_needs_reconciliation' && canStartPublish(reconciled).allow === false);

  group('5) المنشور المجدول ليلاً: يبقى SCHEDULED ثم يُتحقق مرة واحدة');
  const scheduledItem = { state: 'SCHEDULED' as const, externalVideoId: 'vid-night' };
  const hold = evaluateDueScheduledContent(scheduledItem, nightEpoch, 'private', at('2026-12-21T23:30:00Z'));
  check('★ ليلاً وYouTube private ⇒ يبقى SCHEDULED بلا ادعاء', hold?.action === 'hold' && hold?.state === 'SCHEDULED', JSON.stringify(hold));
  const unreadable = evaluateDueScheduledContent(scheduledItem, nightEpoch, null, at('2026-12-21T23:30:00Z'));
  check('تعذّر القراءة ⇒ يبقى SCHEDULED', unreadable?.action === 'unreadable' && unreadable?.state === 'SCHEDULED');
  const verify = evaluateDueScheduledContent(scheduledItem, nightEpoch, 'public', at('2026-12-22T05:00:00Z'));
  check('★ عند الفتح وpublic ⇒ تحقق واحد', verify?.action === 'verify' && verify?.state === 'VERIFIED', JSON.stringify(verify));
  const after = { ...scheduledItem, state: (verify?.state || 'SCHEDULED') as any };
  check('★ بعد التحقق: لا حكم ثانٍ (الحالة لم تعد SCHEDULED)', evaluateDueScheduledContent(after, nightEpoch, 'public', at('2026-12-22T05:01:00Z')) === null);
  check('قبل الموعد: لا حكم', evaluateDueScheduledContent(scheduledItem, nightEpoch, 'public', nightEpoch - 1) === null);

  group('6) الربط الفعلي في server.ts (حراسة ضد التراجع)');
  check('★ فحص المهام الآمنة محجوب خارج النافذة', /safeTimerCallback\(\(\) => \{ if \(!periodicWorkAllowed\(\)\) return; runSafeJobPreflight\(\)/.test(srv));
  check('★ التنفيذ التلقائي محجوب خارج النافذة', /if \(!periodicWorkAllowed\(\)\) return; void runJobAutoExecuteCycle/.test(srv));
  check('★ preflight يقارن الموعد بلحظة UTC حقيقية', /const when = wallClockToEpoch\(scheduledFor\);[\s\S]{0,120}when > now\) continue;/.test(srv));
  check('★ التنفيذ يحجز idempotency قبل أي نداء مزود', /beginExternalOperation\(\{ platform, operation: "job_execute", targetId: String\(job\.id \|\| ""\) \}\)/.test(srv));
  check('★ publishing يُثبَّت قبل الإرسال', srv.includes('markJobPublishing(job)') && srv.includes('JOB_STATE_NOT_PERSISTED'));
  check('★ دورة المراقبة (التي تتحقق من المجدول) محجوبة خارج النافذة', /runCycle: \(\) => \{\s*\n\s*if \(!inboundReceptionAllowed\(\)\) \{ recordYouTubeWatcherDeferral/.test(srv));
  check('★ التحقق من المجدول لا ينشر — يقرأ الحالة ويحدّثها فقط', srv.includes('async function verifyDueScheduledContent') && srv.includes('youtubeClient().getVideos(') && !/verifyDueScheduledContent[\s\S]{0,800}executePlatformPublish/.test(srv));

  console.log('\n' + '='.repeat(64));
  if (failures.length) { console.error(`FAILED: ${failures.length} — passed ${passed}`); for (const f of failures) console.error('  ✗ ' + f); process.exit(1); }
  console.log(`PASSED: ${passed} active-window-night-schedule checks`);
}

main();
