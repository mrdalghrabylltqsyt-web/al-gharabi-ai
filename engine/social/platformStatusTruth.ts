/**
 * حقيقة حالة المنصة — مصدر واحد يفصل سبعة معانٍ كانت تُخلط في الشاشات:
 *
 *   1) جاهزية الكود      (realConnector + القدرة)      ≠
 *   2) الإعداد           (متغيّرات الاعتماد حاضرة)     ≠
 *   3) التفويض           (رمز صالح/قابل للتجديد)        ≠
 *   4) الاتصال           (status + providerVerified)    ≠
 *   5) القراءة           (آخر محاولة/نجاح استقبال)      ≠
 *   6) النشر             (آخر محاولة فعلية)             ≠
 *   7) الاستقبال         (قناة الإدخال الفعلية)
 *
 * القاعدة الحاكمة: **نتيجة نشر قديمة لا تصف الاتصال الحالي.** أي فشل نشر وقع
 * قبل `connectedAt` الحالي يُعلَّم `staleForCurrentConnection=true` ويُعرض تاريخاً
 * لا حالة راهنة — فلا تظهر شاشة «NOT_CONNECTED» على منصة متصلة الآن.
 *
 * منطق صافٍ بلا شبكة ولا أسرار: كل قيمة تُمرَّر من حالة الخادم الحقيقية.
 */

import { hasRealConnector, platformSupports } from './registry';

export type TruthDimensionState =
  | 'ready'
  | 'blocked'
  | 'failing'
  | 'never'
  | 'unavailable'
  | 'unknown';

export interface PlatformTruthInput {
  platform: string;
  name: string;
  capabilities: readonly string[];
  configured: boolean;
  missing: string[];
  authorization: {
    tokenStored: boolean;
    refreshable: boolean;
    expired: boolean;
    providerVerified: boolean;
    notApplicable?: boolean;
  };
  connection: {
    status: 'connected' | 'reauth_needed' | 'disconnected';
    providerVerified: boolean;
    accountName: string | null;
    connectedAt: string | null;
  };
  read: {
    attempted: boolean;
    ok: boolean | null;
    lastAt: string | null;
    errorCode: string | null;
    error: string | null;
  };
  publish: {
    attempted: boolean;
    ok: boolean | null;
    lastAt: string | null;
    code: string | null;
    providerPostId: string | null;
  };
  receive: {
    channel: 'webhook' | 'polling' | 'none';
    lastAt: string | null;
    /** قناة معلنة لكن اعتمادها ناقص (مثل سرّ webhook) — تُعلن محجوبة لا «لم يصل حدث». */
    configured?: boolean;
  };
  nowMs: number;
}

export interface PlatformTruthRow {
  platform: string;
  name: string;
  /** جاهزية الكود وحدها: موصل منفّذ + القدرة — لا تقول شيئاً عن الاتصال. */
  codeReady: boolean;
  configuration: { state: 'ready' | 'blocked'; missing: string[]; detailAr: string };
  authorization: { state: 'valid' | 'refreshable' | 'expired' | 'missing' | 'unavailable'; detailAr: string };
  connection: {
    state: 'connected' | 'reauth_needed' | 'disconnected';
    providerVerified: boolean;
    accountName: string | null;
    connectedAt: string | null;
    detailAr: string;
  };
  read: { state: TruthDimensionState; lastAt: string | null; errorCode: string | null; detailAr: string };
  publish: {
    state: 'verified' | 'failed' | 'failed_stale' | 'never' | 'unavailable';
    lastAt: string | null;
    code: string | null;
    providerPostId: string | null;
    /** فشل سبق الربط الحالي: تاريخ لا حالة راهنة. */
    staleForCurrentConnection: boolean;
    detailAr: string;
  };
  receive: { state: 'active' | 'idle' | 'never' | 'blocked' | 'none'; channel: 'webhook' | 'polling' | 'none'; lastAt: string | null; detailAr: string };
  ownerBlocker: { required: boolean; code: string | null; actionAr: string | null };
  overall: 'operational' | 'degraded' | 'not_connected' | 'not_configured' | 'unavailable';
  /** جملة واحدة تفسّر لماذا تختلف المؤشرات (أو لماذا لا تختلف). */
  explainAr: string;
}

const DAY_MS = 86_400_000;

function isoMs(value: string | null | undefined): number | null {
  const t = Date.parse(String(value || ''));
  return Number.isFinite(t) ? t : null;
}

/** فشل النشر قديم إذا وقع قبل بدء الاتصال الحالي (إعادة ربط تُبطل دلالته الراهنة). */
export function publishAttemptStaleForCurrentConnection(publishAt: string | null, connectedAt: string | null): boolean {
  const p = isoMs(publishAt);
  const c = isoMs(connectedAt);
  if (p == null || c == null) return false;
  return p < c;
}

function supportsAny(caps: readonly string[], keys: string[]): boolean {
  return keys.some((k) => caps.includes(k));
}

export function buildPlatformTruth(input: PlatformTruthInput): PlatformTruthRow {
  const codeReady = hasRealConnector(input.platform) && supportsAny(input.capabilities, ['publish', 'comments', 'comment_reply', 'messages', 'message_reply']);
  const supportsRead = supportsAny(input.capabilities, ['comments', 'messages']);
  const supportsPublish = supportsAny(input.capabilities, ['publish']);
  const connected = input.connection.status === 'connected' && input.connection.providerVerified === true;

  // 1) الإعداد — متغيّرات الاعتماد، مستقلة عن الاتصال.
  const configuration = input.configured
    ? { state: 'ready' as const, missing: [] as string[], detailAr: 'متغيّرات اعتماد المنصة مضبوطة.' }
    : { state: 'blocked' as const, missing: input.missing.slice(), detailAr: `بيانات الاعتماد ناقصة: ${input.missing.join(', ') || 'غير محددة'}.` };

  // 2) التفويض — وجود الرمز وصلاحيته، لا يعني أن المزوّد قبل الاتصال الآن.
  const auth = input.authorization;
  const authorization = auth.notApplicable
    ? { state: 'unavailable' as const, detailAr: 'لا رمز تفويض لهذه المنصة (موصل بلا OAuth).' }
    : !auth.tokenStored
      ? { state: 'missing' as const, detailAr: 'لا رمز تفويض محفوظ.' }
      : auth.expired && !auth.refreshable
        ? { state: 'expired' as const, detailAr: 'رمز الوصول منتهٍ ولا رمز تجديد صالح؛ يلزم ربط جديد.' }
        : auth.expired
          ? { state: 'refreshable' as const, detailAr: 'رمز الوصول منتهٍ لكنه قابل للتجديد تلقائياً.' }
          : { state: 'valid' as const, detailAr: 'رمز تفويض صالح.' };

  // 3) الاتصال — لا يُدّعى بلا providerVerified.
  const connectionDetail = input.connection.status === 'connected'
    ? input.connection.providerVerified
      ? `متصل ومُتحقَّق من المزوّد${input.connection.accountName ? ` (${input.connection.accountName})` : ''}.`
      : 'الحالة المحفوظة «متصل» لكن بلا تحقّق من المزوّد — لا يُعدّ اتصالاً.'
    : input.connection.status === 'reauth_needed'
      ? 'يحتاج إعادة ربط (رفض المزوّد أو انتهى التفويض).'
      : 'غير متصل.';

  // 4) القراءة — قناة قراءة حقيقية ونتيجتها.
  // الدليل يسبق الحالة المحفوظة: حدث وارِد فعلي يثبت أن القراءة تعمل حتى لو
  // كانت سجلات الاتصال ناقصة (فلا نقول «محجوبة» بينما الدليل بين أيدينا).
  const read: PlatformTruthRow['read'] = !supportsRead
    ? { state: 'unavailable', lastAt: null, errorCode: null, detailAr: 'المنصة لا تتيح قراءة التعليقات/الرسائل عبر واجهتها الرسمية.' }
    : input.read.ok === false
      ? { state: 'failing', lastAt: input.read.lastAt, errorCode: input.read.errorCode, detailAr: `آخر محاولة قراءة فشلت${input.read.errorCode ? ` (${input.read.errorCode})` : ''}${input.read.error ? `: ${input.read.error}` : ''}.` }
      : input.read.ok === true || input.read.lastAt
        ? {
            state: 'ready',
            lastAt: input.read.lastAt,
            errorCode: null,
            detailAr: input.read.lastAt
              ? (isoMs(input.read.lastAt) != null && input.nowMs - (isoMs(input.read.lastAt) as number) > 7 * DAY_MS
                ? `آخر دليل قراءة ${input.read.lastAt} (قديم؛ لا دليل حديث).`
                : `تقرأ كل دورة؛ آخر استقبال ${input.read.lastAt}.`)
              : 'تقرأ كل دورة؛ لا تعليق جديد بعد.',
          }
        : !connected
          ? { state: 'blocked', lastAt: input.read.lastAt, errorCode: input.read.errorCode, detailAr: 'القراءة متوقفة حتى يتم الاتصال الموثّق.' }
          : input.read.attempted
            ? { state: 'never', lastAt: input.read.lastAt, errorCode: input.read.errorCode, detailAr: 'جُرّبت دورة القراءة لكن لا دليل نجاح بعد.' }
            : { state: 'never', lastAt: null, errorCode: null, detailAr: 'لم تُجرَ محاولة قراءة بعد منذ الإقلاع.' };

  // 5) النشر — نتيجة آخر محاولة فعلية، مع فصل المحاولات السابقة للربط الحالي.
  const stale = publishAttemptStaleForCurrentConnection(input.publish.lastAt, input.connection.connectedAt);
  const publish: PlatformTruthRow['publish'] = !supportsPublish
    ? { state: 'unavailable', lastAt: null, code: null, providerPostId: null, staleForCurrentConnection: false, detailAr: 'المنصة لا تتيح النشر عبر واجهتها الرسمية.' }
    : !input.publish.attempted
      ? { state: 'never', lastAt: null, code: null, providerPostId: null, staleForCurrentConnection: false, detailAr: 'لم يُحاول النظام النشر على هذه المنصة بعد.' }
      : input.publish.ok === true
        ? { state: 'verified', lastAt: input.publish.lastAt, code: null, providerPostId: input.publish.providerPostId, staleForCurrentConnection: false, detailAr: `آخر نشر نجح بمعرّف مزوّد${input.publish.lastAt ? ` في ${input.publish.lastAt}` : ''}.` }
        : input.publish.ok === null
          ? { state: 'never', lastAt: input.publish.lastAt, code: input.publish.code, providerPostId: null, staleForCurrentConnection: stale, detailAr: 'آخر محاولة نشر بلا نتيجة نهائية (قيد التنفيذ أو غير محسومة) — لا تُعدّ نجاحاً ولا فشلاً.' }
          : stale
          ? { state: 'failed_stale', lastAt: input.publish.lastAt, code: input.publish.code, providerPostId: null, staleForCurrentConnection: true, detailAr: `آخر محاولة نشر فشلت${input.publish.code ? ` (${input.publish.code})` : ''} قبل الربط الحالي — تاريخ لا حالة راهنة.` }
          : { state: 'failed', lastAt: input.publish.lastAt, code: input.publish.code, providerPostId: null, staleForCurrentConnection: false, detailAr: `آخر محاولة نشر فشلت${input.publish.code ? ` (${input.publish.code})` : ''} بعد الربط الحالي.` };

  // 6) الاستقبال — القناة الفعلية وحدثها الأخير.
  const lastInboundMs = isoMs(input.receive.lastAt);
  const channelAr = input.receive.channel === 'webhook' ? 'webhook' : 'سحب دوري';
  const receive: PlatformTruthRow['receive'] = input.receive.channel === 'none'
    ? { state: 'none', channel: 'none', lastAt: null, detailAr: 'لا قناة استقبال منفّذة لهذه المنصة (لا webhook ولا سحب دوري).' }
    : input.receive.configured === false
      ? { state: 'blocked', channel: input.receive.channel, lastAt: input.receive.lastAt, detailAr: `قناة الاستقبال (${channelAr}) معلنة لكن اعتمادها ناقص — لا استقبال حتى يُضبط.` }
      : lastInboundMs != null && input.nowMs - lastInboundMs <= 7 * DAY_MS
      ? { state: 'active', channel: input.receive.channel, lastAt: input.receive.lastAt, detailAr: `تستقبل فعلاً عبر ${channelAr}؛ آخر حدث ${input.receive.lastAt}.` }
      : lastInboundMs != null
        ? { state: 'idle', channel: input.receive.channel, lastAt: input.receive.lastAt, detailAr: `القناة مهيّأة لكن لا حدث جديد منذ ${input.receive.lastAt}.` }
        : !connected
          ? { state: 'blocked', channel: input.receive.channel, lastAt: null, detailAr: `قناة الاستقبال (${channelAr}) معطّلة حتى يتم الاتصال الموثّق.` }
          : { state: 'never', channel: input.receive.channel, lastAt: null, detailAr: `القناة مهيّأة (${channelAr}) ولم يصل حدث بعد.` };

  // 7) العائق بيد المالك — إجراء واحد دقيق.
  let ownerBlocker: PlatformTruthRow['ownerBlocker'] = { required: false, code: null, actionAr: null };
  if (!input.configured) ownerBlocker = { required: true, code: 'CONFIGURE', actionAr: `اضبط متغيّرات الاعتماد: ${input.missing.join(', ') || 'المطلوبة'}.` };
  else if (!connected && input.connection.status === 'connected') ownerBlocker = { required: true, code: 'VERIFY', actionAr: `أعد التحقق من ${input.name}: الحالة المحفوظة «متصل» بلا تأكيد المزوّد.` };
  else if (!connected && input.connection.status === 'disconnected') ownerBlocker = { required: true, code: 'CONNECT', actionAr: `اربط ${input.name} من مركز ربط المنصات.` };
  else if (!connected) ownerBlocker = { required: true, code: 'REAUTH', actionAr: `أعد ربط ${input.name} (رفض المزوّد/انتهى التفويض).` };
  else if (authorization.state === 'expired') ownerBlocker = { required: true, code: 'REAUTHORIZE', actionAr: `أعد تفويض ${input.name}: الرمز منتهٍ ولا يُجدَّد تلقائياً.` };
  else if (read.state === 'failing') ownerBlocker = { required: true, code: 'READ_FIX', actionAr: `راجع صلاحية القراءة في ${input.name}${input.read.errorCode ? ` (${input.read.errorCode})` : ''} ثم أعد الربط إن لزم.` };
  else if (publish.state === 'failed') ownerBlocker = { required: true, code: 'PUBLISH_FIX', actionAr: `راجع سبب فشل النشر على ${input.name}${input.publish.code ? ` (${input.publish.code})` : ''}.` };

  // الحالة الجامعة: الاتصال لا يصير «غير متصل» لأن نشراً قديماً فشل.
  let overall: PlatformTruthRow['overall'];
  if (!hasRealConnector(input.platform)) overall = 'unavailable';
  else if (!input.configured) overall = 'not_configured';
  else if (!connected) overall = 'not_connected';
  else if (read.state === 'failing' || publish.state === 'failed' || authorization.state === 'expired') overall = 'degraded';
  else overall = 'operational';

  // تفسير صريح لكل اختلاف مرصود بين المؤشرات.
  let explainAr: string;
  if (connected && publish.state === 'failed_stale') {
    explainAr = `الاتصال الحالي سليم؛ فشل النشر المعروض${publish.code ? ` (${publish.code})` : ''} وقع قبل الربط الحالي وليس حالة راهنة.`;
  } else if (connected && read.state === 'unavailable') {
    explainAr = 'الاتصال قائم، لكن هذه المنصة لا تتيح قراءة التعليقات عبر واجهتها الرسمية — لا عطل في الاتصال.';
  } else if (connected && receive.state === 'none') {
    explainAr = 'الاتصال قائم، لكن لا قناة استقبال منفّذة لهذه المنصة؛ النشر ممكن والاستقبال غير متاح.';
  } else if (overall === 'operational') {
    explainAr = 'كل المؤشرات من المصدر نفسه: اتصال موثّق، ولا فشل قراءة/نشر راهن.';
  } else if (overall === 'not_connected') {
    explainAr = (read.state === 'ready' || receive.state === 'active')
      ? 'يوجد دليل قراءة/استقبال فعلي، لكن سجل الاتصال غير موثّق — أعد الربط ليُعلن الاتصال ويُفتح الإرسال. المؤشران لا يتناقضان: أحدهما دليل والآخر حالة تسجيل.'
      : 'السبب الأساسي هو الاتصال: لا تُقرأ ولا تُنشر البيانات حتى يتم الربط الموثّق.';
  } else if (overall === 'not_configured') {
    explainAr = 'الموصل منفّذ في الكود لكن بيانات الاعتماد ناقصة في البيئة.';
  } else if (overall === 'unavailable') {
    explainAr = 'لا موصل إرسال/استقبال منفّذ لهذه المنصة بعد؛ القدرة نفسها غير موجودة.';
  } else {
    explainAr = 'الاتصال موثّق، لكن هناك مؤشر فاشل راهن (قراءة/نشر/تفويض) يحتاج معالجة.';
  }

  return {
    platform: input.platform,
    name: input.name,
    codeReady,
    configuration,
    authorization,
    connection: {
      state: input.connection.status,
      providerVerified: input.connection.providerVerified,
      accountName: input.connection.accountName,
      connectedAt: input.connection.connectedAt,
      detailAr: connectionDetail,
    },
    read,
    publish,
    receive,
    ownerBlocker,
    overall,
    explainAr,
  };
}

export interface PlatformTruthSummary {
  total: number;
  operational: number;
  degraded: number;
  notConnected: number;
  notConfigured: number;
  unavailable: number;
  ownerBlockers: number;
  stalePublishFailures: number;
}

export function summarizePlatformTruth(rows: readonly PlatformTruthRow[]): PlatformTruthSummary {
  return {
    total: rows.length,
    operational: rows.filter((r) => r.overall === 'operational').length,
    degraded: rows.filter((r) => r.overall === 'degraded').length,
    notConnected: rows.filter((r) => r.overall === 'not_connected').length,
    notConfigured: rows.filter((r) => r.overall === 'not_configured').length,
    unavailable: rows.filter((r) => r.overall === 'unavailable').length,
    ownerBlockers: rows.filter((r) => r.ownerBlocker.required).length,
    stalePublishFailures: rows.filter((r) => r.publish.staleForCurrentConnection).length,
  };
}

/** يحوّل سجلات القدرات إلى القدرات المطلوبة للفحص (تصدير للاختبار). */
export function platformCapabilitiesFor(platform: string): string[] {
  return (['publish', 'comments', 'comment_reply', 'messages', 'message_reply', 'analytics'] as const).filter((c) => platformSupports(platform as any, c));
}
