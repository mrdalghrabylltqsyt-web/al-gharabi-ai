/**
 * دورة اليوم: نافذة 08:00–23:00 بغداد، نوم 9 ساعات، واستئناف صباحي متحقق (Issue #246).
 *
 * يثبت بمنطق حقيقي (بلا شبكة ولا ساعة حقيقية):
 *  - الحدود الأربعة (22:59/23:00/07:59/08:00 بغداد) وفترة النوم 9 ساعات.
 *  - آلة الحالة: SLEEPING→WAKING→RECONCILING→ACTIVE، وDEGRADED/NEEDS_OWNER، وبلا قفز مراحل.
 *  - نقطة التفتيش: تطبيع تالف، صمود، وقفل استئناف دائم (لا تشغيل مزدوج، ويُستردّ بعد تعطّل).
 *  - مصالحة النشر: إيصال مزوّد، بلا موافقة، وسيط مفقود، بلا اتصال، إعادة جدولة بإجازة، وإرجاع للمالك.
 *  - التقرير الصباحي: أرقام حقيقية فقط، مدة الانقطاع، فجوات معلنة، وتغيّر شهر الحصة.
 *  - الربط الفعلي في الخادم (حراسة ضد التراجع): حجب النشر أثناء الاستئناف، checkpoint عند الإغلاق،
 *    تحميل الحالة عند الإقلاع، المسار للمالك، وغياب أي نبضة ليلية.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  buildMorningReport,
  DAILY_PHASE_LABELS_AR,
  decideMissedPublish,
  defaultDailyCheckpoint,
  isDuringLastQuiet,
  lastQuietInterval,
  MIN_OFFLINE_FOR_RECOVERY_MS,
  morningReportLinesAr,
  nextPhase,
  normalizeDailyCheckpoint,
  orderRecoveryWork,
  phaseAllowsPeriodicWork,
  recoveryAlreadyReportedFor,
  phaseBlocksPublishing,
  RECOVERY_PRIORITIES,
  RECOVERY_LIMITS,
  recoveryLeaseHeld,
  tryAcquireRecoveryLease,
  type DailyCheckpoint,
  type DailyPhase,
  type MissedPublishInput,
} from '../ops/dailyCycle';
import { DEFAULT_ACTIVE_WINDOW, isWithinActiveWindow, nextActiveWindowBoundary, describeActiveWindow } from '../ops/activeWindow';
import { acquireLease } from '../social/durableLease';
import { nextFutureWallClock } from '../social/scheduleShift';
import { wallClockToEpoch } from '../../src/utils/scheduleTime';

const ROOT = process.cwd();
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');
let passed = 0;
const failures: string[] = [];
function check(name: string, ok: boolean, info = ''): void { if (ok) passed += 1; else failures.push(name + (info ? ` — ${info}` : '')); }
function group(t: string): void { console.log(`\n▸ ${t}`); }
const at = (iso: string) => Date.parse(iso);
const cfg = DEFAULT_ACTIVE_WINDOW;

const baseInput: MissedPublishInput = {
  id: 'post-1',
  title: 'منشور',
  status: 'scheduled',
  scheduledFor: '2026-12-22T02:00',
  approved: true,
  allowRescheduleOnMiss: false,
  providerPostId: null,
  readyPlatforms: ['facebook'],
  mediaAvailable: true,
};

const ctxAt = (nowIso: string) => ({
  nowMs: at(nowIso),
  cfg,
  rescheduleWall: ({ scheduledFor, nowMs }: { scheduledFor: string | null; nowMs: number }) => nextFutureWallClock(String(scheduledFor || ''), nowMs).wall,
  wallToEpoch: (wall: string) => wallClockToEpoch(wall),
});

function main(): void {
  // -------------------------------------------------------------------------
  group('1) الحدود الأربعة: 22:59 / 23:00 / 07:59 / 08:00 بغداد');
  check('الوصف العربي 08:00–23:00 (05:00–20:00 UTC)', describeActiveWindow(cfg).includes('08:00–23:00') && describeActiveWindow(cfg).includes('05:00–20:00 UTC'), describeActiveWindow(cfg));
  check('★ 22:59 بغداد (19:59 UTC) داخل النافذة', isWithinActiveWindow(at('2026-12-22T19:59:00Z'), cfg) === true);
  check('★ 23:00 بغداد (20:00 UTC) خارج النافذة', isWithinActiveWindow(at('2026-12-22T20:00:00Z'), cfg) === false);
  check('★ 07:59 بغداد (04:59 UTC) خارج النافذة', isWithinActiveWindow(at('2026-12-22T04:59:00Z'), cfg) === false);
  check('★ 08:00 بغداد (05:00 UTC) داخل النافذة', isWithinActiveWindow(at('2026-12-22T05:00:00Z'), cfg) === true);
  const boundary = nextActiveWindowBoundary(at('2026-12-22T12:00:00Z'), cfg);
  check('★ الحد التالي إغلاق 20:00 UTC', !!boundary && boundary.opening === false && new Date(boundary.atMs).toISOString() === '2026-12-22T20:00:00.000Z');
  const open = nextActiveWindowBoundary(at('2026-12-22T22:00:00Z'), cfg);
  check('★ من الليل: الفتح التالي 05:00 UTC', !!open && open.opening === true && new Date(open.atMs).toISOString() === '2026-12-23T05:00:00.000Z');

  group('1ب) فترة النوم 9 ساعات وحدودها');
  const quiet = lastQuietInterval(at('2026-12-22T05:30:00Z'), cfg);
  check('★ النوم يبدأ 20:00 UTC', !!quiet && new Date(quiet.startMs).toISOString() === '2026-12-21T20:00:00.000Z', quiet ? new Date(quiet.startMs).toISOString() : 'null');
  check('★ النوم ينتهي 05:00 UTC', !!quiet && new Date(quiet.endMs).toISOString() === '2026-12-22T05:00:00.000Z', quiet ? new Date(quiet.endMs).toISOString() : 'null');
  check('★ مدة النوم = 9 ساعات', !!quiet && (quiet.endMs - quiet.startMs) === 9 * 3600000, quiet ? String((quiet.endMs - quiet.startMs) / 3600000) : 'null');
  check('★ منتصف الليل داخل النوم', isDuringLastQuiet(at('2026-12-21T23:00:00Z'), at('2026-12-22T05:30:00Z'), cfg) === true);
  check('★ 08:30 صباحاً ليس نوم', isDuringLastQuiet(at('2026-12-22T05:30:00Z'), at('2026-12-22T05:30:00Z'), cfg) === false);
  check('تعطيل النافذة ⇒ لا فترة نوم', lastQuietInterval(at('2026-12-22T05:30:00Z'), { ...cfg, enabled: false }) === null);

  // -------------------------------------------------------------------------
  group('2) آلة الحالة: لا قفز مراحل ولا ادعاء جاهزية');
  const step = (current: DailyPhase, over: Partial<Parameters<typeof nextPhase>[0]> = {}) => nextPhase({
    nowMs: at('2026-12-22T05:30:00Z'), current, windowOpen: true, dbReady: true, checkpointSaved: true, recoveryDone: false, unsafeForOutbound: false, ...over,
  });
  check('★ SLEEPING + نافذة مفتوحة ⇒ WAKING', step('SLEEPING').phase === 'WAKING');
  check('★ WAKING + لم يكتمل ⇒ RECONCILING', step('WAKING').phase === 'RECONCILING');
  check('★ RECONCILING + اكتمل ⇒ ACTIVE', step('RECONCILING', { recoveryDone: true }).phase === 'ACTIVE');
  check('★ QUIESCING + نافذة مفتوحة ⇒ WAKING', step('QUIESCING').phase === 'WAKING');
  check('★ WAKING لا يقفز إلى ACTIVE قبل الاسترجاع', step('WAKING', { recoveryDone: true }).phase === 'ACTIVE' && step('WAKING', { recoveryDone: false }).phase === 'RECONCILING');
  check('★ قاعدة غير متاحة ⇒ NEEDS_OWNER', step('RECONCILING', { dbReady: false }).phase === 'NEEDS_OWNER');
  check('★ استئناف غير آمن ⇒ NEEDS_OWNER', step('WAKING', { unsafeForOutbound: true }).phase === 'NEEDS_OWNER');
  check('★ خارج النافذة بلا checkpoint ⇒ QUIESCING', step('ACTIVE', { windowOpen: false, checkpointSaved: false }).phase === 'QUIESCING');
  check('★ خارج النافذة مع checkpoint ⇒ SLEEPING', step('QUIESCING', { windowOpen: false }).phase === 'SLEEPING');
  check('★ ACTIVE يبقى ACTIVE', step('ACTIVE').phase === 'ACTIVE');
  check('★ DEGRADED يبقى DEGRADED (نقص معلن)', step('DEGRADED').phase === 'DEGRADED');
  check('كل حالة لها تسمية عربية', (Object.keys(DAILY_PHASE_LABELS_AR) as DailyPhase[]).every((p) => DAILY_PHASE_LABELS_AR[p].length > 3));
  check('★ الاستئناف يحجب النشر', ['QUIESCING', 'SLEEPING', 'WAKING', 'RECONCILING', 'NEEDS_OWNER'].every((p) => phaseBlocksPublishing(p as DailyPhase)));
  check('★ ACTIVE وDEGRADED يسمحان بالعمل الدوري', phaseAllowsPeriodicWork('ACTIVE') && phaseAllowsPeriodicWork('DEGRADED'));

  // -------------------------------------------------------------------------
  group('3) نقطة التفتيش: تطبيع، صمود، وأرقام حقيقية');
  const nowIso = '2026-12-22T05:30:00.000Z';
  const fresh = defaultDailyCheckpoint(nowIso);
  check('الافتراضي ACTIVE وبلا تقرير', fresh.phase === 'ACTIVE' && fresh.recovery.lastReport === null && fresh.receipts.length === 0);
  const corrupt = normalizeDailyCheckpoint({ phase: 'NOPE', lastQuiescedAt: 'x', pending: { inquiries: '7' }, receipts: [{ postId: '' }], cursors: [{ platform: '' }], recovery: { attempt: -4, reports: 'no' } }, nowIso);
  check('★ حالة غير معروفة تُستبدل بالافتراضي', corrupt.phase === 'ACTIVE');
  check('★ تاريخ تالف ⇒ null (لا اختراع)', corrupt.lastQuiescedAt === null);
  check('★ العدّاد يُطبَّع رقماً', corrupt.pending.inquiries === 7);
  check('★ إيصال بلا معرّف يُسقط', corrupt.receipts.length === 0);
  check('★ مؤشر منصة بلا اسم يُسقط', corrupt.cursors.length === 0);
  check('★ محاولة سالبة تصير صفراً', corrupt.recovery.attempt === 0);
  const roundTrip = normalizeDailyCheckpoint(JSON.parse(JSON.stringify({
    ...fresh,
    phase: 'SLEEPING',
    lastQuiescedAt: '2026-12-21T20:00:00.000Z',
    cursors: [{ platform: 'facebook', lastSuccessfulAt: '2026-12-21T19:59:00.000Z', lastExternalId: 'c-1', retentionNoteAr: 'نافذة Meta' }],
    receipts: [{ postId: 'p1', platform: 'facebook', providerPostId: 'fb-1', at: nowIso }],
    pending: { inquiries: 3, comments: 4, approvedDrafts: 2, scheduledPosts: 1, uncertainOperations: 1 },
  })), nowIso);
  check('★ الحالة تصمد بعد إعادة التشغيل', roundTrip.phase === 'SLEEPING' && roundTrip.lastQuiescedAt === '2026-12-21T20:00:00.000Z');
  check('★ مؤشر المزامنة يُحفظ بمعرّفه', roundTrip.cursors[0]?.lastExternalId === 'c-1');
  check('★ إيصال النشر يُحفظ (منع نشر مزدوج)', roundTrip.receipts[0]?.providerPostId === 'fb-1');
  check('★ الحمل المعلّق يُحفظ كاملاً', roundTrip.pending.scheduledPosts === 1 && roundTrip.pending.uncertainOperations === 1);
  // 2027-01-01: /api/health حمل 2.5 ساعة (لقطة) و4.8 (حيّ) بالاسم نفسه. الطابع يفصلهما.
  const quotaWithStamp = normalizeDailyCheckpoint({ ...fresh, quota: { renderHoursThisMonth: 2.5, renderLimitHours: 750, renderBasis: 'estimated', noteAr: 'x', asOf: '2027-01-01T05:14:34.000Z' } }, nowIso);
  check('★ طابع لقطة الحصة يُحفظ', quotaWithStamp.quota.asOf === '2027-01-01T05:14:34.000Z');
  const quotaNoStamp = normalizeDailyCheckpoint({ ...fresh, quota: { renderHoursThisMonth: 2.5, renderLimitHours: 750, renderBasis: 'estimated', noteAr: 'x' } }, nowIso);
  check('★ لقطة قديمة بلا طابع ⇒ null (لا طابع مخترع)', quotaNoStamp.quota.asOf === null);
  check('★ طابع تالف ⇒ null', normalizeDailyCheckpoint({ ...fresh, quota: { ...fresh.quota, asOf: 'not-a-date' } }, nowIso).quota.asOf === null);

  group('3ب) قفل الاستئناف: لا تشغيل مزدوج، ويُستردّ بعد تعطّل');
  const t0 = at('2026-12-22T05:30:00Z');
  const a = tryAcquireRecoveryLease(fresh, { owner: 'instance-a', nowMs: t0 });
  check('★ النسخة الأولى تأخذ القفل', a.acquired === true && a.checkpoint.lease?.owner === 'instance-a');
  const b = tryAcquireRecoveryLease(a.checkpoint, { owner: 'instance-b', nowMs: t0 + 1000 });
  check('★ نسخة ثانية تُرفض (قفل حيّ)', b.acquired === false && b.checkpoint.lease?.owner === 'instance-a', b.reasonAr);
  check('★ القفل الحيّ يُعلن', recoveryLeaseHeld(a.checkpoint, t0 + 1000) === true);
  const afterCrash = tryAcquireRecoveryLease(a.checkpoint, { owner: 'instance-c', nowMs: t0 + RECOVERY_LIMITS.leaseTtlMs + 1000 });
  check('★ بعد تعطّل العملية: القفل المتقادم يُستردّ', afterCrash.acquired === true && afterCrash.reasonAr.includes('متقادم'));
  check('★ القفل المنتهي لا يُعلن حياً', recoveryLeaseHeld(a.checkpoint, t0 + RECOVERY_LIMITS.leaseTtlMs + 1000) === false);

  // -------------------------------------------------------------------------
  group('4) مصالحة النشر المجدول: لا اندفاع ولا نشر مزدوج');
  const sleepCtx = ctxAt('2026-12-22T05:30:00Z');
  const already = decideMissedPublish({ ...baseInput, providerPostId: 'fb-99' }, sleepCtx);
  check('★ إيصال مزوّد ⇒ منشور فعلاً (لا إعادة نشر)', already.action === 'already_published');
  const notDue = decideMissedPublish({ ...baseInput, scheduledFor: '2026-12-22T09:00' }, sleepCtx);
  check('★ موعد لاحق ⇒ لا إجراء', notDue.action === 'not_due');
  const noApproval = decideMissedPublish({ ...baseInput, approved: false }, sleepCtx);
  check('★ بلا موافقة ⇒ بيد المالك', noApproval.action === 'hold_for_owner' && noApproval.missedDuringSleep === true);
  const noMedia = decideMissedPublish({ ...baseInput, mediaAvailable: false }, sleepCtx);
  check('★ وسيط مفقود ⇒ محجوب للمالك', noMedia.action === 'blocked_media');
  const noConn = decideMissedPublish({ ...baseInput, readyPlatforms: [] }, sleepCtx);
  check('★ بلا اتصال موثّق ⇒ يبقى ولا يُعلن فشلاً', noConn.action === 'blocked_no_connection');
  const missedNoPermit = decideMissedPublish({ ...baseInput, allowRescheduleOnMiss: false }, sleepCtx);
  check('★ فات أثناء النوم بلا إجازة ⇒ بيد المالك', missedNoPermit.action === 'hold_for_owner' && missedNoPermit.missedDuringSleep === true);
  const rescheduled = decideMissedPublish({ ...baseInput, allowRescheduleOnMiss: true }, sleepCtx);
  check('★ فات أثناء النوم بإجازة ⇒ إعادة جدولة صريحة', rescheduled.action === 'reschedule' && Boolean(rescheduled.newWall), rescheduled.newWall || 'null');
  check('★ الموعد الجديد مستقبلي وبنفس الساعة المحلية', rescheduled.action === 'reschedule' && wallClockToEpoch(String(rescheduled.newWall)) > sleepCtx.nowMs && String(rescheduled.newWall).slice(11) === '02:00', String(rescheduled.newWall));
  const outsideSleepCtx = ctxAt('2026-12-22T10:00:00Z');
  const missedOutside = decideMissedPublish({ ...baseInput, scheduledFor: '2026-12-22T09:00', allowRescheduleOnMiss: true }, outsideSleepCtx);
  check('★ فات خارج النوم ⇒ يُعاد للمالك (لا نشر متأخر)', missedOutside.action === 'hold_for_owner' && missedOutside.missedDuringSleep === false);
  const noRescheduleSlot = decideMissedPublish({ ...baseInput, allowRescheduleOnMiss: true, scheduledFor: '2020-01-01T02:00' }, sleepCtx);
  check('★ بلا موعد بديل صالح ⇒ بيد المالك', noRescheduleSlot.action === 'hold_for_owner');
  check('★ كل قرار يحمل سبباً عربياً', [already, notDue, noApproval, noMedia, noConn, rescheduled].every((d) => d.reasonAr.length > 5));

  // -------------------------------------------------------------------------
  group('5) التقرير الصباحي: أرقام حقيقية فقط');
  const checkpoint: DailyCheckpoint = {
    ...fresh,
    phase: 'RECONCILING',
    lastQuiescedAt: '2026-12-21T20:00:00.000Z',
    lastWakeVerifiedAt: '2026-12-22T05:07:00.000Z',
    lastReconciledAt: '2026-12-22T05:09:00.000Z',
  };
  const report = buildMorningReport({
    nowMs: at('2026-12-22T05:10:00Z'),
    checkpoint,
    platforms: [
      { platform: 'facebook', connected: true, providerVerified: true, lastInboundAt: '2026-12-21T19:50:00.000Z', catchUp: 'ok', recoveredEvents: 4, noteAr: 'قرأ 4' },
      { platform: 'instagram', connected: true, providerVerified: true, lastInboundAt: null, catchUp: 'failed', recoveredEvents: 0, noteAr: 'فشل' },
      { platform: 'tiktok', connected: false, providerVerified: false, lastInboundAt: null, catchUp: 'skipped_not_connected', recoveredEvents: 0, noteAr: 'غير متصلة' },
    ],
    recovered: { messages: 2, comments: 4, seriousBuyers: 1, processed: 5 },
    pending: { inquiries: 3, comments: 1, scheduledPosts: 2, uncertainOperations: 1 },
    duplicatesPrevented: 6,
    publishDecisions: [rescheduled, missedNoPermit, already, notDue],
    uncertainPublishing: 1,
    unrecoverableGaps: [{ platform: 'instagram', reasonAr: 'تعذّرت القراءة' }],
    quota: { renderHoursThisMonth: 401.5, renderLimitHours: 750, renderBasis: 'estimated', noteAr: 'تقدير' },
    quotaMonthReset: true,
    ownerActions: ['راجع المنشورات'],
  });
  check('★ مدة الانقطاع = 547 دقيقة (9س 7د)', report.offlineMinutes === 547, String(report.offlineMinutes));
  check('★ جدول فات = 2 (إعادة جدولة + بيد المالك)', report.missedSchedules === 2, String(report.missedSchedules));
  check('★ أُعيدت جدولتها = 1', report.rescheduled === 1);
  check('★ بيد المالك = 1', report.heldForOwner === 1);
  check('★ المكرر المُنع = 6 (من عدّاد حقيقي)', report.duplicatesPrevented === 6);
  check('★ المنصات الثلاث معلنة بحالتها', report.platforms.length === 3 && report.platforms[2].catchUp === 'skipped_not_connected');
  check('★ فشل منصة يُعلن فجوة', report.unrecoverableGaps.some((g) => g.platform === 'instagram'));
  check('★ تغيّر شهر الحصة معلن', report.quotaResetDetected === true);
  check('★ الحصة تقديرية ومعلنة كذلك', report.quota.renderBasis === 'estimated' && report.quota.renderLimitHours === 750);
  check('★ لا ادعاء استعادة كاملة (قيود مكتوبة)', report.limitationsAr.length >= 3 && report.limitationsAr.some((l) => l.includes('حدّ الاحتفاظ')));
  const lines = morningReportLinesAr(report);
  check('★ التقرير العربي يبدأ بعنوانه', lines[0] === 'تقرير استئناف الغرابي AI الصباحي');
  check('★ التقرير يذكر الاسترجاع والمعلّق', lines.some((l) => l.includes('استُعيد')) && lines.some((l) => l.includes('معلّق')));
  check('★ التقرير يذكر الحصة لبيد المالك', lines.some((l) => l.includes('مطلوب من المالك')));
  const noGapReport = buildMorningReport({
    nowMs: at('2026-12-22T05:10:00Z'), checkpoint, platforms: [], recovered: { messages: 0, comments: 0, seriousBuyers: 0, processed: 0 },
    pending: { inquiries: 0, comments: 0, scheduledPosts: 0, uncertainOperations: 0 }, duplicatesPrevented: 0, publishDecisions: [],
    uncertainPublishing: 0, unrecoverableGaps: [], quota: { renderHoursThisMonth: null, renderLimitHours: 750, renderBasis: 'estimated', noteAr: '' },
    quotaMonthReset: false, ownerActions: [],
  });
  check('★ صفر حقيقي لا يُخفى', noGapReport.recovered.messages === 0 && noGapReport.offlineMinutes === 547);
  check('★ بلا انقطاع معلن ⇒ المدة غير معروفة لا صفر', buildMorningReport({
    nowMs: at('2026-12-22T05:10:00Z'), checkpoint: fresh, platforms: [], recovered: { messages: 0, comments: 0, seriousBuyers: 0, processed: 0 },
    pending: { inquiries: 0, comments: 0, scheduledPosts: 0, uncertainOperations: 0 }, duplicatesPrevented: 0, publishDecisions: [],
    uncertainPublishing: 0, unrecoverableGaps: [], quota: { renderHoursThisMonth: null, renderLimitHours: 750, renderBasis: 'estimated', noteAr: '' },
    quotaMonthReset: false, ownerActions: [],
  }).offlineMinutes === null);

  // Phase 10: فصل النافذة الهادئة المخطّطة عن فجوة «آخر نقطة تفتيش → الاستيقاظ».
  // السيناريو الإنتاجي: نشر أثناء النوم أعاد كتابة lastQuiescedAt عند 00:52، فصارت
  // الفجوة 247 دقيقة بينما النافذة المخطّطة 540 دقيقة — لا يجوز تقديم 247 على أنها الانقطاع كله.
  {
    const deployMidQuiet: DailyCheckpoint = {
      ...fresh,
      phase: 'RECONCILING',
      lastQuiescedAt: '2026-12-31T00:52:35.000Z', // إعادة تشغيل أثناء النوم
      lastWakeVerifiedAt: '2026-12-31T05:00:00.000Z',
      recovery: { ...fresh.recovery, startedAt: '2026-12-31T05:00:11.000Z', completedAt: '2026-12-31T05:00:12.000Z' },
    };
    const quiet = { startMs: Date.parse('2026-12-30T20:00:00.000Z'), endMs: Date.parse('2026-12-31T05:00:00.000Z'), ongoing: false };
    const r = buildMorningReport({
      nowMs: Date.parse('2026-12-31T05:00:12.000Z'),
      checkpoint: deployMidQuiet,
      platforms: [], recovered: { messages: 0, comments: 0, seriousBuyers: 0, processed: 0 },
      pending: { inquiries: 0, comments: 67, scheduledPosts: 0, uncertainOperations: 0 },
      duplicatesPrevented: 0, publishDecisions: [], uncertainPublishing: 0, unrecoverableGaps: [],
      quota: { renderHoursThisMonth: 663.7, renderLimitHours: 750, renderBasis: 'estimated', noteAr: '' },
      quotaMonthReset: false, ownerActions: [], quiet,
    });
    check('★ النافذة الهادئة المخطّطة = 540 دقيقة (9 ساعات)', r.plannedQuietMinutes === 540, String(r.plannedQuietMinutes));
    check('★ فجوة آخر نقطة تفتيش → الاستيقاظ = 247 دقيقة (منفصلة عن المخطّطة)', r.offlineMinutes === 247, String(r.offlineMinutes));
    check('★ الفترة غير المعالجة = 248 دقيقة (نقطة التفتيش → بدء الاستئناف)', r.unprocessedIntervalMinutes === 248, String(r.unprocessedIntervalMinutes));
    const l = morningReportLinesAr(r);
    check('★ التقرير يعرض النافذة المخطّطة صراحةً', l.some((x) => x.includes('النافذة الهادئة المخطّطة: 540')));
    check('★ التقرير لا يقدّم 247 على أنها كامل الانقطاع', l.some((x) => x.includes('ليست كامل النافذة الهادئة')) && !l.some((x) => x.includes('مدة الانقطاع: 247')));
    check('★ التقرير يعرض بدء/اكتمال الاستئناف والفترة غير المعالجة', l.some((x) => x.includes('بدأ الاستئناف')) && l.some((x) => x.includes('الفترة غير المعالجة')));
  }

  // -------------------------------------------------------------------------
  // 5ج) حادثة الإنتاج 2027-01-01: التقرير أعلن «اكتمل» قبل «بدأ»، ولم يفصل تأخر
  // الاستيقاظ عن النوم المخطّط، ولم يُعلن أن العملية كانت حيّة داخل النافذة الهادئة.
  // الأرقام أدناه من /api/health الحقيقي صباح ذلك اليوم.
  group('5ج) صدق تقرير الاستئناف: اكتمال مسبق + تأخر استيقاظ + تشغيل خارج الجدول');
  {
    const quiet = { startMs: Date.parse('2026-12-31T20:00:00.000Z'), endMs: Date.parse('2027-01-01T05:00:00.000Z'), ongoing: false };
    const prodCheckpoint: DailyCheckpoint = {
      ...fresh,
      phase: 'RECONCILING',
      lastQuiescedAt: '2026-12-31T20:00:00.504Z',
      lastWakeVerifiedAt: '2027-01-01T05:14:34.411Z',
      recovery: {
        ...fresh.recovery,
        attempt: 2,
        startedAt: '2027-01-01T05:14:34.356Z',
        // بقايا نوبة الأمس — هذا بالضبط ما ظهر في التقرير الإنتاجي.
        completedAt: '2026-12-31T05:00:11.931Z',
      },
    };
    const base = {
      nowMs: Date.parse('2027-01-01T05:14:43.420Z'),
      checkpoint: prodCheckpoint,
      platforms: [], recovered: { messages: 0, comments: 0, seriousBuyers: 0, processed: 0 },
      pending: { inquiries: 0, comments: 67, scheduledPosts: 0, uncertainOperations: 0 },
      duplicatesPrevented: 0, publishDecisions: [], uncertainPublishing: 0, unrecoverableGaps: [],
      quota: { renderHoursThisMonth: 2.5, renderLimitHours: 750, renderBasis: 'estimated' as const, noteAr: '' },
      quotaMonthReset: false, ownerActions: [] as string[], quiet,
    };
    const stale = buildMorningReport(base);
    check('★ اكتمال أقدم من البدء لا يُعرض كدليل (لا «اكتمل قبل أن يبدأ»)', stale.recoveryCompletedAt === null, String(stale.recoveryCompletedAt));
    check('★ النوم المخطّط 540 دقيقة يبقى منفصلاً', stale.plannedQuietMinutes === 540, String(stale.plannedQuietMinutes));
    check('★ فجوة آخر نقطة تفتيش ← الاستيقاظ = 555 دقيقة', stale.offlineMinutes === 555, String(stale.offlineMinutes));
    check('★ تأخر الاستيقاظ معلن = 15 دقيقة بعد نهاية النافذة', stale.wakeDelayMinutes === 15, String(stale.wakeDelayMinutes));
    check('★ الحكم = تأخر إيقاظ (لا نوم مخطّط ولا انهيار)', stale.verdict === 'wake_delayed', String(stale.verdict));
    check('★ الحكم يُترجم عربياً بلا ادعاء عطل', Boolean(stale.verdictAr && stale.verdictAr.includes('تأخير إيقاظ')));
    check('★ مدة الاستعادة غير معروفة بلا اكتمال (لا صفر مخترع)', stale.recoveryDurationSeconds === null);
    check('★ التأخر يُنتج إجراء مالك صريحاً', stale.ownerActions.some((a) => a.includes('تأخر الاستيقاظ 15')));
    check('★ قيود التقرير تذكر أن جدولة GitHub لا تضمن الموعد', stale.limitationsAr.some((l) => l.includes('GitHub Actions')));
    const staleLines = morningReportLinesAr(stale);
    check('★ الأسطر تعرض التأخر والحكم صراحةً', staleLines.some((l) => l.includes('تأخر الاستيقاظ بعد نهاية النافذة الهادئة: 15')) && staleLines.some((l) => l.includes('الحكم:')));
    check('★ لا سطر يدّعي اكتمالاً في تاريخ سابق', !staleLines.some((l) => l.includes('اكتمل: 2026-12-31')));

    // نفس النوبة لكن الاكتمال الحقيقي بعد البدء ⇒ مدة استعادة حقيقية.
    const done = buildMorningReport({
      ...base,
      checkpoint: { ...prodCheckpoint, recovery: { ...prodCheckpoint.recovery, completedAt: '2027-01-01T05:14:43.420Z' } },
    });
    check('★ اكتمال بعد البدء ⇒ مدة الاستعادة بالثواني', done.recoveryDurationSeconds === 9, String(done.recoveryDurationSeconds));
    check('★ الاكتمال الصحيح يُعرض كما هو', done.recoveryCompletedAt === '2027-01-01T05:14:43.420Z');

    // استيقاظ في موعده (05:00:11) ⇒ نوم مخطّط بلا تأخر.
    const onTime = buildMorningReport({
      ...base,
      checkpoint: { ...prodCheckpoint, lastWakeVerifiedAt: '2027-01-01T05:00:11.000Z', recovery: { ...prodCheckpoint.recovery, startedAt: '2027-01-01T05:00:11.000Z', completedAt: '2027-01-01T05:00:20.000Z' } },
    });
    check('★ استيقاظ في موعده ⇒ تأخر 0 وحكم نوم مخطّط', onTime.wakeDelayMinutes === 0 && onTime.verdict === 'planned_sleep', `${onTime.wakeDelayMinutes}/${onTime.verdict}`);
    check('★ لا إجراء مالك للتأخر حين لا تأخر', !onTime.ownerActions.some((a) => a.includes('تأخر الاستيقاظ')));

    // استيقاظ داخل النافذة الهادئة = غير مخطّط.
    const duringQuiet = buildMorningReport({
      ...base,
      checkpoint: { ...prodCheckpoint, lastQuiescedAt: '2026-12-31T20:00:00.000Z', lastWakeVerifiedAt: '2027-01-01T02:00:00.000Z', recovery: { ...prodCheckpoint.recovery, startedAt: '2027-01-01T02:00:00.000Z' } },
    });
    check('★ استيقاظ داخل النافذة الهادئة ⇒ حكم woke_during_quiet', duringQuiet.verdict === 'woke_during_quiet', String(duringQuiet.verdict));

    // تشغيل خارج الجدول: لقطة محفوظة تُثبت حياة العملية بعد إغلاق النافذة (إنتاج: 02:35Z).
    const offSchedule = buildMorningReport({ ...base, lastOffScheduleAliveAt: '2027-01-01T02:35:00.000Z' });
    check('★ تشغيل خارج الجدول يُعلن بالدقائق بعد بدء النوم', offSchedule.offScheduleMinutes === 395, String(offSchedule.offScheduleMinutes));
    check('★ لحظة الرصد تُعرض كما هي', offSchedule.offScheduleObservedUntil === '2027-01-01T02:35:00.000Z');
    check('★ القيود تعلن أن هذه الدقائق ليست نوماً', (offSchedule.offScheduleNoteAr || '').includes('الساعات الملاحَظة') && offSchedule.limitationsAr.some((l) => l.includes('تشغيل خارج الجدول')));
    check('★ الأسطر تعرض التشغيل خارج الجدول', morningReportLinesAr(offSchedule).some((l) => l.includes('تشغيل خارج الجدول')));
    const noEvidence = buildMorningReport({ ...base, lastOffScheduleAliveAt: '2026-12-31T20:05:00.000Z' });
    check('★ لقطة قريبة من إغلاق النافذة لا تُعدّ تشغيلاً خارج الجدول', noEvidence.offScheduleMinutes === null);
    const afterQuiet = buildMorningReport({ ...base, lastOffScheduleAliveAt: '2027-01-01T05:14:00.000Z' });
    check('★ لقطة بعد نهاية النافذة ليست تشغيلاً خارج الجدول', afterQuiet.offScheduleMinutes === null);

    // العقل المركزي: التقرير يقول ما يملكه من دليل فقط.
    const brainAfter = buildMorningReport({ ...base, brainLastCycleAt: '2027-01-01T05:29:00.000Z' });
    check('★ العقل أكمل دورة بعد الاستيقاظ ⇒ معلن بدليل', brainAfter.brainCycleAfterWake === true && morningReportLinesAr(brainAfter).some((l) => l.includes('أكمل دورة بعد الاستيقاظ')));
    const brainBefore = buildMorningReport({ ...base, brainLastCycleAt: '2026-12-31T19:45:00.000Z' });
    check('★ دورة قديمة لا تُقدَّم كاستئناف للعقل', brainBefore.brainCycleAfterWake === false && morningReportLinesAr(brainBefore).some((l) => l.includes('لم تكتمل لحظة التقرير')));
    const brainUnknown = buildMorningReport(base);
    check('★ بلا دليل دورة ⇒ غير متاح بلا ادعاء', brainUnknown.brainCycleAfterWake === null && morningReportLinesAr(brainUnknown).some((l) => l.includes('لا دليل على دورة بعد الاستيقاظ')));
    // منع تكرار الاستئناف: تقرير محفوظ لنفس نقطة التفتيش = لا نوبة ثانية.
    const withReport: DailyCheckpoint = {
      ...prodCheckpoint,
      lastReconciledAt: null,
      recovery: { ...prodCheckpoint.recovery, completedAt: '2027-01-01T05:14:43.420Z', lastReport: done, reports: [done] },
    };
    check('★ تقرير محفوظ لنفس النومة يمنع استئنافاً مكرراً', recoveryAlreadyReportedFor(withReport, withReport.lastQuiescedAt) === true);
    check('★ نومة جديدة (نقطة تفتيش أخرى) تستحق استئنافاً', recoveryAlreadyReportedFor(withReport, '2027-01-02T20:00:00.000Z') === false);
    check('★ بلا نقطة تفتيش ⇒ لا ادعاء تكرار', recoveryAlreadyReportedFor(withReport, null) === false);
    check('★ بلا تقرير محفوظ ⇒ لا تكرار', recoveryAlreadyReportedFor({ ...prodCheckpoint, recovery: { ...prodCheckpoint.recovery, lastReport: null, reports: [] } }, prodCheckpoint.lastQuiescedAt) === false);
  }

  // -------------------------------------------------------------------------
  group('6) أولويات المالك + سقوف الاستئناف');
  check('★ الزبون الجاد أولاً', RECOVERY_PRIORITIES[0].id === 'serious_buyers' && RECOVERY_PRIORITIES[1].id === 'unanswered_messages');
  check('★ التحليلات آخراً', RECOVERY_PRIORITIES[RECOVERY_PRIORITIES.length - 1].id === 'analytics');
  const ordered = orderRecoveryWork([{ id: 'b', priority: 3 }, { id: 'a', priority: 1 }, { id: 'c', priority: 1 }]);
  check('★ الترتيب حتمي بالأولوية ثم المعرّف', ordered.map((x) => x.id).join(',') === 'a,c,b');
  check('★ سقف الاسترجاع دورة واحدة لكل منصة', RECOVERY_LIMITS.catchUpCyclesPerPlatform === 1);
  check('★ سقف المصالحة محدود', RECOVERY_LIMITS.maxPublishReconciliations > 0 && RECOVERY_LIMITS.maxPublishReconciliations <= 50);
  check('★ أقل انقطاع يستحق استئنافاً = ساعة', MIN_OFFLINE_FOR_RECOVERY_MS === 3600000);

  // -------------------------------------------------------------------------
  group('7) الربط الفعلي في الخادم (حراسة ضد التراجع)');
  const srv = read('server.ts');
  check('★ النشر المجدول محجوب أثناء الاستئناف', /if \(dailyCycleBlocksPublishing\(\)\) return \{ published: 0, failed: 0, skipped: 0, reason: "daily_recovery" \}/.test(srv));
  check('★ checkpoint عند إغلاق النافذة', srv.includes('onDailyWindowClosed(reason)') && srv.includes("await setDailyPhase('SLEEPING'"));
  check('★ استئناف عند فتح النافذة', srv.includes('onDailyWindowOpened(reason)'));
  check('★ تحميل الحالة عند الإقلاع', srv.includes("initializeDailyCycle('boot')"));
  check('★ قفل دائم يمنع استئنافين', srv.includes('tryAcquireRecoveryLease(dailyCycleState') && srv.includes('releaseLease(dailyCycleState.lease'));
  check('★ حجب النشر عند قاعدة غير متاحة', srv.includes("setDailyPhase('NEEDS_OWNER'") && srv.includes('DATABASE_NOT_READY'));
  check('★ إشعار المالك من نفس الطابور القائم', srv.includes("kind: 'morning_report'") && srv.includes('recordOwnerAlert({'));
  check('★ مسار المالك للتقرير والاستئناف', srv.includes('app.get("/api/owner/daily-cycle"') && srv.includes('app.post("/api/owner/daily-cycle/recover"'));
  check('★ /api/health يعلن الحالة والنافذة', srv.includes('dailyCycle: (() => {') && srv.includes('activeWindow: activeWindowSnapshot(Date.now(), ACTIVE_WINDOW)'));
  check('★ المسار مضاف لفحص الشاشات', read('engine/ops/engineerProactive.ts').includes("path: '/api/owner/daily-cycle'"));
  check('★ لا نشر بلا موافقة في المصالحة', srv.includes("post.scheduledPublishApproved = false") && srv.includes('SCHEDULED_DURING_SLEEP_NEEDS_OWNER'));
  // 2027-01-01: التقرير الإنتاجي حمل «اكتمل» من نوبة الأمس. الحارس: تصفير الاكتمال مع كل نوبة.
  check('★ completedAt يُصفَّر مع كل نوبة استئناف', /startedAt: new Date\(\)\.toISOString\(\), completedAt: null/.test(srv));
  check('★ وقت الاكتمال يُثبَّت قبل بناء التقرير (مدة استعادة حقيقية)', srv.includes('const completedAtIso = new Date(nowMs).toISOString();') && srv.indexOf('const completedAtIso') < srv.indexOf('const report = buildMorningReport({'));
  check('★ نوبة واحدة لكل نومة (لا تقرير مكرر بعد إعادة تشغيل)', srv.includes('recoveryAlreadyReportedFor(dailyCycleState, dailyCycleState.lastQuiescedAt)') && srv.includes("res.error === 'ALREADY_REPORTED'"));
  check('★ دليل التشغيل خارج الجدول يُمرَّر من لقطة الحصة المحفوظة', srv.includes('lastOffScheduleAliveAt: lastObservedAliveBeforeBoot') && srv.includes('lastObservedAliveBeforeBoot = migratedRu.lastAccruedAt'));
  check('★ /api/health يعلن تأخر الاستيقاظ والحكم', srv.includes('wakeDelayMinutes: view.lastReport.wakeDelayMinutes') && srv.includes('verdict: view.lastReport.verdict'));
  check('★ التقرير يأخذ وقت دورة العقل من حالته الحقيقية', srv.includes('brainLastCycleAt: brainRuntimeState.lastCycleCompletedAt || null'));
  check('★ اللوحة تعرض الأرقام الأربعة منفصلة', read('src/components/live/DailyCyclePanel.tsx').includes('تأخر الاستيقاظ') && read('src/components/live/DailyCyclePanel.tsx').includes('الحكم:'));
  const ka = read('.github/workflows/keep-alive.yml');
  check('★ لا نبضة ليلية في keep-alive', !ka.includes('*/10 5-20') && !ka.includes('*/10 0-23') && ka.includes('cron: "*/10 5-19 * * *"'));
  // 2027-01-01: GitHub أسقط كل التشغيلات المجدولة فلم يستيقظ الموظف في 08:00.
  // لا ضمان من cron المجاني — لكن ثلاث محاولات ترفع الفرصة، والإيقاظ المبكر ممنوع
  // لأنه يوقظ الخدمة ثم تنام قبل فتح النافذة.
  check('★ ثلاث محاولات استيقاظ صباحي (لا نقطة فشل واحدة)', ['45 4 * * *', '5 5 * * *', '25 5 * * *'].every((c) => ka.includes(`cron: "${c}"`)));
  check('★ لا إيقاظ قبل فتح النافذة (ينتهي بتحذير بلا طلب)', ka.includes('لا إيقاظ مبكر') && /waited.*-ge 80/.test(ka));
  check('★ التشغيل اليدوي يبقى قادراً على الإيقاظ', ka.includes("github.event.schedule != '*/10 5-19 * * *'"));
  check('★ كل جداول النبضة داخل 04..19 UTC', [...ka.matchAll(/cron:\s*"([^"]+)"/g)].map((m) => m[1]).every((c) => {
    const hour = c.split(/\s+/)[1];
    return hour.split(',').every((part) => {
      const range = /^(\d+)-(\d+)$/.exec(part);
      if (range) return Number(range[1]) >= 4 && Number(range[2]) <= 19;
      const n = Number(part);
      return Number.isFinite(n) && n >= 4 && n <= 19;
    });
  }));
  const drift = read('.github/workflows/deploy-drift-watchdog.yml');
  check('★ حارس الانحراف لا يوقظ ليلاً', drift.includes('cron: "*/30 5-19 * * *"') && !drift.includes('5-20'));
  // 2027-01-01: نفس /api/health حمل 2.5 ساعة في لقطة الدورة و4.8 في المؤشر الحيّ.
  check('★ لقطة حصة الدورة تحمل طابعها (لا رقمان بلا تمييز)', read('engine/ops/dailyCycle.ts').includes('asOf?: string | null') && srv.includes('quotaAsOf: view.quota?.asOf ?? null') && srv.includes('asOf: new Date().toISOString(),'));
  check('★ التطبيع يحفظ طابع اللقطة', read('engine/ops/dailyCycle.ts').includes('asOf: isIso(r.quota.asOf) ? r.quota.asOf : null'));

  console.log('\n' + '='.repeat(64));
  if (failures.length) { console.error(`FAILED: ${failures.length} — passed ${passed}`); for (const f of failures) console.error('  ✗ ' + f); process.exit(1); }
  console.log(`PASSED: ${passed} daily-cycle checks`);
}

main();
