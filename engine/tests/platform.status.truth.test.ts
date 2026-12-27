/**
 * حقيقة حالة المنصة — اختبار الانحدار الذي يمنع عودة الخلط بين المعاني السبعة.
 *
 * يثبت:
 *  - «متصل» لا يُعلن بلا providerVerified (الحالة المحفوظة وحدها لا تكفي).
 *  - فشل نشر قبل الربط الحالي تاريخ (failed_stale) لا عطل راهن.
 *  - فشل نشر بعد الربط الحالي عطل راهن (failed).
 *  - النجاح يحتاج معرّف مزوّد حقيقي (providerPostId).
 *  - منصة بلا موصل منفّذ unavailable لا not_connected.
 *  - دليل القراءة/الاستقبال يسبق الحالة المحفوظة (لا «محجوبة» مع حدث وارِد فعلي).
 *  - العائق بيد المالك واحد ودقيق.
 */
import assert from 'node:assert/strict';
import { buildPlatformTruth, summarizePlatformTruth, publishAttemptStaleForCurrentConnection, type PlatformTruthInput } from '../social/platformStatusTruth';

let checks = 0;
const check = (name: string, cond: boolean, detail = '') => {
  checks += 1;
  assert.ok(cond, `${name}${detail ? ` — ${detail}` : ''}`);
};

const NOW = Date.parse('2026-12-27T00:00:00.000Z');
const before = '2026-12-20T00:00:00.000Z';
const after = '2026-12-26T00:00:00.000Z';

const base = (over: Partial<PlatformTruthInput> = {}): PlatformTruthInput => ({
  platform: 'youtube',
  name: 'YouTube',
  capabilities: ['publish', 'comments', 'comment_reply', 'analytics'],
  configured: true,
  missing: [],
  authorization: { tokenStored: true, refreshable: true, expired: false, providerVerified: true },
  connection: { status: 'connected', providerVerified: true, accountName: 'قناة الغرابي', connectedAt: after },
  read: { attempted: true, ok: true, lastAt: after, errorCode: null, error: null },
  publish: { attempted: true, ok: true, lastAt: after, code: null, providerPostId: 'yt_1' },
  receive: { channel: 'polling', lastAt: after },
  nowMs: NOW,
  ...over,
});

// ── 1) الاتصال لا يُدّعى بلا تحقق المزوّد ─────────────────────────────────
const unverified = buildPlatformTruth(base({
  connection: { status: 'connected', providerVerified: false, accountName: 'قناة', connectedAt: after },
  authorization: { tokenStored: true, refreshable: true, expired: false, providerVerified: false },
}));
check('★ «متصل» بلا providerVerified ⇒ الحالة الجامعة ليست تشغيلية', unverified.overall !== 'operational', unverified.overall);
check('★ العائق بيد المالك VERIFY لا نجاح', unverified.ownerBlocker.required === true && unverified.ownerBlocker.code === 'VERIFY', JSON.stringify(unverified.ownerBlocker));
check('تفصيل الاتصال يفضح الحالة غير المتحققة', /بلا تحقّق/.test(unverified.connection.detailAr), unverified.connection.detailAr);

const verified = buildPlatformTruth(base());
check('اتصال موثّق + قراءة/نشر ناجح ⇒ تشغيلية', verified.overall === 'operational', verified.overall);
check('النشر الناجح يحمل معرّف مزوّد', verified.publish.state === 'verified' && verified.publish.providerPostId === 'yt_1');

// ── 2) فشل النشر قبل الربط = تاريخ ──────────────────────────────────────
check('دالة القدم: نشر قبل connectedAt ⇒ قديم', publishAttemptStaleForCurrentConnection(before, after) === true);
check('دالة القدم: نشر بعد connectedAt ⇒ راهن', publishAttemptStaleForCurrentConnection(after, before) === false);
check('دالة القدم: بلا connectedAt ⇒ لا اتهام بالقدم', publishAttemptStaleForCurrentConnection(before, null) === false);

const staleFail = buildPlatformTruth(base({
  publish: { attempted: true, ok: false, lastAt: before, code: 'NOT_CONNECTED', providerPostId: null },
}));
check('★ فشل قبل الربط ⇒ failed_stale لا failed', staleFail.publish.state === 'failed_stale', staleFail.publish.state);
check('★ failed_stale معلَّم staleForCurrentConnection', staleFail.publish.staleForCurrentConnection === true);
check('★ failed_stale لا يخفض الحالة الجامعة', staleFail.overall === 'operational', staleFail.overall);
check('★ التفسير يعلن أن NOT_CONNECTED تاريخ', /قبل الربط/.test(staleFail.explainAr), staleFail.explainAr);

const freshFail = buildPlatformTruth(base({
  publish: { attempted: true, ok: false, lastAt: after, code: 'PERMISSION_DENIED', providerPostId: null },
}));
check('★ فشل بعد الربط ⇒ failed راهن', freshFail.publish.state === 'failed', freshFail.publish.state);
check('★ الفشل الراهن يخفض الحالة إلى degraded', freshFail.overall === 'degraded', freshFail.overall);
check('★ العائق PUBLISH_FIX بسبب حقيقي', freshFail.ownerBlocker.code === 'PUBLISH_FIX' && /PERMISSION_DENIED/.test(freshFail.ownerBlocker.actionAr || ''));

const successNoId = buildPlatformTruth(base({
  publish: { attempted: true, ok: null, lastAt: after, code: null, providerPostId: null },
}));
check('★ نتيجة بلا معرّف مزوّد لا تُعدّ نجاحاً', successNoId.publish.state !== 'verified', successNoId.publish.state);

// ── 3) منصة بلا موصل منفّذ: unavailable لا not_connected ─────────────────
const noConnector = buildPlatformTruth(base({
  platform: 'x', name: 'X', capabilities: [], configured: false, missing: ['X_CLIENT_ID'],
  authorization: { tokenStored: false, refreshable: false, expired: false, providerVerified: false, notApplicable: true },
  connection: { status: 'disconnected', providerVerified: false, accountName: null, connectedAt: null },
  read: { attempted: false, ok: null, lastAt: null, errorCode: null, error: null },
  publish: { attempted: false, ok: null, lastAt: null, code: null, providerPostId: null },
  receive: { channel: 'none', lastAt: null },
}));
check('★ X بلا موصل ⇒ unavailable', noConnector.overall === 'unavailable', noConnector.overall);
check('★ X codeReady=false', noConnector.codeReady === false);
check('★ X استقبال none لا blocked', noConnector.receive.state === 'none', noConnector.receive.state);

// ── 4) دليل القراءة/الاستقبال يسبق الحالة المحفوظة ──────────────────────
const telegramEvidence = buildPlatformTruth(base({
  platform: 'telegram', name: 'Telegram', capabilities: ['messages', 'message_reply'],
  connection: { status: 'disconnected', providerVerified: false, accountName: null, connectedAt: null },
  authorization: { tokenStored: false, refreshable: false, expired: false, providerVerified: false },
  read: { attempted: true, ok: true, lastAt: after, errorCode: null, error: null },
  publish: { attempted: false, ok: null, lastAt: null, code: null, providerPostId: null },
  receive: { channel: 'webhook', lastAt: after },
}));
check('★ Telegram غير متصل ⇒ overall not_connected', telegramEvidence.overall === 'not_connected', telegramEvidence.overall);
check('★ دليل استقبال فعلي ⇒ receive active لا blocked', telegramEvidence.receive.state === 'active', telegramEvidence.receive.state);
check('★ دليل قراءة فعلي ⇒ read ready لا blocked', telegramEvidence.read.state === 'ready', telegramEvidence.read.state);
check('★ التفسير يفصل الدليل عن سجل الاتصال', /دليل قراءة\/استقبال/.test(telegramEvidence.explainAr), telegramEvidence.explainAr);
check('★ لا إعلان اتصال من دليل الاستقبال', telegramEvidence.connection.state === 'disconnected');

const telegramNoWebhookSecret = buildPlatformTruth(base({
  platform: 'telegram', name: 'Telegram', capabilities: ['messages', 'message_reply'],
  connection: { status: 'connected', providerVerified: true, accountName: 'بوت', connectedAt: after },
  authorization: { tokenStored: true, refreshable: false, expired: false, providerVerified: true },
  read: { attempted: false, ok: null, lastAt: null, errorCode: null, error: null },
  publish: { attempted: false, ok: null, lastAt: null, code: null, providerPostId: null },
  receive: { channel: 'webhook', lastAt: null, configured: false },
}));
check('★ اتصال قائم لكن سرّ webhook مفقود ⇒ استقبال محجوب', telegramNoWebhookSecret.receive.state === 'blocked', telegramNoWebhookSecret.receive.state);
check('★ الحجب يسمّي اعتماد القناة لا «لم يصل حدث»', /اعتمادها ناقص/.test(telegramNoWebhookSecret.receive.detailAr), telegramNoWebhookSecret.receive.detailAr);

const telegramNoEvidence = buildPlatformTruth(base({
  platform: 'telegram', name: 'Telegram', capabilities: ['messages', 'message_reply'],
  connection: { status: 'disconnected', providerVerified: false, accountName: null, connectedAt: null },
  authorization: { tokenStored: false, refreshable: false, expired: false, providerVerified: false },
  read: { attempted: false, ok: null, lastAt: null, errorCode: null, error: null },
  publish: { attempted: false, ok: null, lastAt: null, code: null, providerPostId: null },
  receive: { channel: 'webhook', lastAt: null },
}));
check('بلا دليل ولا اتصال ⇒ receive blocked', telegramNoEvidence.receive.state === 'blocked', telegramNoEvidence.receive.state);
check('بلا دليل ولا اتصال ⇒ read blocked', telegramNoEvidence.read.state === 'blocked', telegramNoEvidence.read.state);

// ── 5) التفويض منفصل عن الاتصال ─────────────────────────────────────────
const expiredToken = buildPlatformTruth(base({
  authorization: { tokenStored: true, refreshable: false, expired: true, providerVerified: true },
}));
check('رمز منتهٍ غير قابل للتجديد ⇒ expired', expiredToken.authorization.state === 'expired');
check('★ expired يخفض الحالة ويطلب إعادة تفويض', expiredToken.overall === 'degraded' && expiredToken.ownerBlocker.code === 'REAUTHORIZE', JSON.stringify(expiredToken.ownerBlocker));

const refreshable = buildPlatformTruth(base({
  authorization: { tokenStored: true, refreshable: true, expired: true, providerVerified: true },
}));
check('رمز منتهٍ قابل للتجديد ⇒ refreshable لا عطل', refreshable.authorization.state === 'refreshable' && refreshable.overall === 'operational');

// ── 6) الإعداد الناقص يسبق الاتصال في التفسير ───────────────────────────
const notConfigured = buildPlatformTruth(base({ configured: false, missing: ['YOUTUBE_CLIENT_ID'], connection: { status: 'disconnected', providerVerified: false, accountName: null, connectedAt: null } }));
check('★ إعداد ناقص ⇒ not_configured', notConfigured.overall === 'not_configured', notConfigured.overall);
check('★ عائق CONFIGURE يسمّي المتغيّر', notConfigured.ownerBlocker.code === 'CONFIGURE' && /YOUTUBE_CLIENT_ID/.test(notConfigured.ownerBlocker.actionAr || ''));

// ── 7) الملخّص ──────────────────────────────────────────────────────────
const summary = summarizePlatformTruth([verified, staleFail, freshFail, telegramEvidence, noConnector]);
check('الملخّص: العدد الكلي', summary.total === 5);
check('الملخّص: التشغيلية', summary.operational === 2, JSON.stringify(summary));
check('الملخّص: degraded', summary.degraded === 1);
check('الملخّص: not_connected', summary.notConnected === 1);
check('الملخّص: unavailable', summary.unavailable === 1);
check('الملخّص: فشل نشر تاريخي معدود', summary.stalePublishFailures === 1);

console.log(`✅ platform.status.truth — ${checks} فحصاً ناجحاً`);
