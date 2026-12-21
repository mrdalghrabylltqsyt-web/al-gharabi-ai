/**
 * المرحلة 0-ب: آلة حالات النشر الدائمة.
 * الاختبار الحاسم: نشر نجح ثم فشل الحفظ ثم إعادة تشغيل ⇒ لا نشر ثانٍ.
 */
import {
  canStartPublish,
  reconcileOnStartup,
  classifyPublishResult,
  type PublishAttempt,
} from '../social/publishStateMachine';

let passed = 0;
const failures: string[] = [];
function check(name: string, condition: boolean, detail?: string): void {
  if (condition) { passed += 1; return; }
  failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
}

function attempt(overrides: Partial<PublishAttempt> = {}): PublishAttempt {
  const now = new Date('2026-12-19T10:00:00.000Z').toISOString();
  return {
    key: 'youtube:publish:post-1',
    platform: 'youtube',
    postId: 'post-1',
    state: 'ready',
    createdAt: now,
    updatedAt: now,
    claimedAt: null,
    publishingAt: null,
    finishedAt: null,
    providerPostId: null,
    externalVideoId: null,
    code: null,
    error: null,
    retryable: true,
    reconciledAt: null,
    reconciliationNote: null,
    ...overrides,
  };
}

// 1) التصنيف: نجاح بمعرّف مزود = published؛ انقطاع بعد الإرسال = unknown.
{
  const ok = classifyPublishResult({ ok: true, providerPostId: 'vid-1' });
  check('نجاح بمعرّف مزود => published', ok.state === 'published' && ok.retryable === false, JSON.stringify(ok));
  const noId = classifyPublishResult({ ok: true, providerPostId: null });
  check('200 بلا معرّف مزود لا يُعلن published', noId.state === 'failed', JSON.stringify(noId));
  const net = classifyPublishResult({ ok: false, failureKind: 'network_after_send', code: 'network' });
  check('انقطاع بعد الإرسال => unknown', net.state === 'unknown_needs_reconciliation' && net.retryable === false, JSON.stringify(net));
  const rejected = classifyPublishResult({ ok: false, failureKind: 'provider_rejected', code: 'CLIENT_ERROR' });
  check('رفض صريح => failed قابل لإعادة المحاولة', rejected.state === 'failed' && rejected.retryable === true, JSON.stringify(rejected));
  const quota = classifyPublishResult({ ok: false, pendingRetry: true, code: 'QUOTA_PENDING' });
  check('انتظار حصة => failed retryable', quota.state === 'failed' && quota.retryable === true, JSON.stringify(quota));
}

// 2) البوابة: publishing/unknown/published تمنع أي نداء جديد.
{
  check('ready يسمح', canStartPublish(attempt({ state: 'ready' })).allow === true);
  check('claimed يسمح (لم يُرسل شيء)', canStartPublish(attempt({ state: 'claimed' })).allow === true);
  check('failed يسمح', canStartPublish(attempt({ state: 'failed' })).allow === true);
  const pub = canStartPublish(attempt({ state: 'published' }));
  check('published يمنع', pub.allow === false && pub.code === 'IDEMPOTENT_ALREADY_COMPLETED', JSON.stringify(pub));
  const inFlight = canStartPublish(attempt({ state: 'publishing' }));
  check('publishing يمنع', inFlight.allow === false && inFlight.code === 'PUBLISH_IN_FLIGHT_ON_DISK', JSON.stringify(inFlight));
  const unknown = canStartPublish(attempt({ state: 'unknown_needs_reconciliation' }));
  check('unknown يمنع', unknown.allow === false && unknown.code === 'UNKNOWN_EXTERNAL_STATE_NEEDS_RECONCILIATION', JSON.stringify(unknown));
}

// 3) إعادة التشغيل: publishing قديم => unknown؛ publishing حديث يبقى (مهلة).
{
  const old = attempt({ state: 'publishing', publishingAt: '2026-12-19T10:00:00.000Z' });
  const reconciled = reconcileOnStartup(old, Date.parse('2026-12-19T10:05:00.000Z'));
  check('publishing قديم => unknown عند الإقلاع', reconciled.state === 'unknown_needs_reconciliation', JSON.stringify(reconciled));
  check('unknown يحمل سبباً حقيقياً', reconciled.code === 'INTERRUPTED_AFTER_SEND' && Boolean(reconciled.error));
  const fresh = reconcileOnStartup(old, Date.parse('2026-12-19T10:00:30.000Z'));
  check('publishing حديث لا يُغيّر فوراً', fresh.state === 'publishing');
}

// 4) السيناريو الإلزامي: النشر نجح ثم فشل الحفظ ثم restart ⇒ لا نشر ثانٍ.
{
  // الحالة الدائمة بقيت publishing لأن كتابة published فشلت.
  const persistedAfterCrash = attempt({ state: 'publishing', publishingAt: '2026-12-19T10:00:00.000Z', providerPostId: null });
  const afterRestart = reconcileOnStartup(persistedAfterCrash, Date.parse('2026-12-19T10:10:00.000Z'));
  check('بعد restart الحالة unknown', afterRestart.state === 'unknown_needs_reconciliation');
  check('إعادة النشر ممنوعة بعد restart', canStartPublish(afterRestart).allow === false);
  // حتى لو انتهت مدة حجز idempotency، الحالة الدائمة وحدها تمنع.
  check('منع مستقل عن TTL الحجز', canStartPublish({ ...afterRestart, code: 'ANY' }).allow === false);
}

// 5) صف published دائم يمنع النشر بعد restart.
{
  const published = attempt({ state: 'published', providerPostId: 'vid-9' });
  check('published دائم يمنع', canStartPublish(published).allow === false);
}

console.log(`\n=== publish state machine: ${passed} passed, ${failures.length} failed ===`);
if (failures.length) {
  for (const f of failures) console.error(`FAIL: ${f}`);
  process.exit(1);
}
