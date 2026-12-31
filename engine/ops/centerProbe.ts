/**
 * الغرابي AI — رصد **مركز الاستعادة المستقل** من التطبيق الرئيسي.
 *
 * لماذا: مركز الاستعادة خدمة Render منفصلة. عطل تفويض Drive فيه (invalid_grant)
 * بقي أسبوعاً بلا رصد: المشرف الهندسي يراقب التطبيق الرئيسي وحده، والمركز يفشل
 * بصمت حتى يفتحه المالك. هذا الملف يجعل عطل المركز **حادثة** في سجل الأعطال
 * نفسه، بخطة تحقق (`verify_center`) تُغلقها بتقرير متى عاد المركز سليماً.
 *
 * قواعد صادقة:
 *  - لا يُعلن «سليم» إلا بـ`ok:true` و`service` الصحيح — لا يكفي HTTP 200.
 *  - حجب Cloudflare (403/429/503 مع cf-ray) **ليس** عطل مركز: يُعلن
 *    `challenge_blocked` (تحذير) لأن الرصد من هنا تعطّل، والمركز نفسه ينبّه المالك.
 *  - لا يوقظ المركز بلا داعٍ: الفحص الدوري مشروط بزوار حقيقيين (قاعدة الحصص المجانية).
 */

export const CENTER_PROBE_POLICY = Object.freeze({
  intervalMs: 30 * 60 * 1000,
  timeoutMs: 30_000,
  /** مهلة إضافية واحدة: مثيل Render المجاني ينام ويستيقظ في أول طلب (~30-60 ث). */
  retryDelayMs: 12_000,
  /** لا فحص بلا زوار حقيقيين خلال هذه المدة: طلب المشرف لنفسه يبقي المركز مستيقظاً. */
  selfWakeGuardMs: 10 * 60 * 1000,
  expectedService: 'gharabi-recovery-center',
  /**
   * عدد الجولات المتتالية التي ينتهي فيها الفحص بمهلة (نوم/إقلاع بارد) قبل تصعيده انقطاعاً.
   * نوم خدمة Render المجانية ليس عطلاً دائماً؛ لكن تكرار عدم الرد ساعات متتالية في نافذة العمل عطل حقيقي.
   */
  escalateSleepingRounds: 3,
  /** عمر أقصى (ساعات) لاعتماد نسخة Drive متحققة من التطبيق الرئيسي كدليل على صلاحية المفتاح نفسه. */
  ownerProofMaxAgeHours: 26,
});

/** عنوان المركز: متغيّر بيئة إن ضُبط، وإلا النشر المعروف. `DR_CENTER_PROBE=off` يوقف الرصد. */
export const CENTER_URL_ENV = 'DR_CENTER_URL';
export const CENTER_PROBE_SWITCH_ENV = 'DR_CENTER_PROBE';
export const CENTER_DEFAULT_URL = 'https://gharabi-recovery-center.onrender.com';

export function centerProbeUrl(env: Record<string, string | undefined> = process.env): string | null {
  if (String(env[CENTER_PROBE_SWITCH_ENV] || '').trim().toLowerCase() === 'off') return null;
  const raw = String(env[CENTER_URL_ENV] || '').trim() || CENTER_DEFAULT_URL;
  const s = raw.replace(/\/+$/, '');
  return /^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(s) ? s : null;
}

export function centerHost(url: string): string {
  try { return new URL(url).hostname.toLowerCase(); } catch { return ''; }
}

export type CenterVerdict =
  | 'ok'
  | 'down'
  | 'sleeping'
  | 'challenge_blocked'
  | 'wrong_service'
  | 'unhealthy'
  | 'drive_client_changed'
  | 'drive_auth_missing'
  | 'drive_not_configured'
  | 'alert_channel_missing'
  | 'unverified';

/**
 * حالة مستقلة عن «الحكم» تخدم العرض والمالك: نائم/في إقلاع بارد ليس انقطاعاً دائماً.
 * (ACTIVE/UNREACHABLE/AUTH_REQUIRED/CONFIGURATION_ERROR كما يطلب المالك.)
 */
export type CenterState =
  | 'healthy'
  | 'waking'
  | 'sleeping'
  | 'degraded'
  | 'unreachable'
  | 'auth_required'
  | 'configuration_error';

export interface CenterHttpResult {
  status: number;
  ms: number;
  headers?: Record<string, string>;
  text?: string;
  payload?: any;
  error?: string | null;
}

export interface CenterProbeResult {
  at: string;
  url: string;
  host: string;
  status: number;
  ms: number;
  reachable: boolean;
  verdict: CenterVerdict;
  state: CenterState;
  /** عدد محاولات النداء في هذه الجولة (1 أو 2). */
  attempts: number;
  service: string | null;
  build: string | null;
  driveAuthStatus: string | null;
  alertChannelConfigured: boolean | null;
  detail: string;
  action: string;
}

const CHALLENGE_HINT = /too many requests|just a moment|cloudflare|attention required|access denied/i;
/**
 * أثر تحدٍّ فعلي من Cloudflare في الجسم (لا يكفي وجود `cf-ray`): Cloudflare تضع `cf-ray`
 * على **كل** استجابة تمرّ بها، بما فيها 503 من Render نفسه. كان هذا يجعل انقطاع المركز
 * الحقيقي يُقرأ «حجب Cloudflare» (تحذير) فلا يُرى العطل.
 */
const CF_CHALLENGE_BODY = /just a moment|attention required|cf_chl|cf-browser-verification|checking your browser|error code:?\s*10(15|16|20)/i;
/** رؤوس تدل على أن الرد جاء من أصل Render (فالطلب وصل للمركز — ليس حجباً على الحافة). */
const ORIGIN_HEADERS = ['x-render-origin-server', 'rndr-id', 'x-render-request-id'];

/**
 * حكم واحد على نتيجة الفحص — منطق صافٍ مختبر بلا شبكة.
 *
 * `ownerChannelReachable`: هل يملك التطبيق الرئيسي قناة تنبيه للمالك (بريد/تيليغرام)؟
 * فحينها غياب قناة المركز المستقلة ليس فجوة تغطية: المهندس في التطبيق الرئيسي يفحص
 * المركز ويُنبّه بنفسه. لا نُعلن «بلا قناة» عطلاً إلا إن غابت القناتان فعلاً.
 */
export function judgeCenterProbe(input: {
  url: string;
  http: CenterHttpResult;
  nowMs: number;
  ownerChannelReachable?: boolean;
  /** نسخة Drive متحققة حديثاً في التطبيق الرئيسي بنفس المفتاح: تُثبت صلاحية التفويض بلا نداء Google من المركز. */
  ownerDriveProven?: boolean;
  ownerDriveProvenDetail?: string | null;
  /** كل محاولات هذه الجولة انتهت بمهلة (نوم/إقلاع بارد) لا برفض اتصال — تُقرأ «نائم» لا «منقطع». */
  allTimedOut?: boolean;
  attempts?: number;
}): CenterProbeResult {
  const { url, http, nowMs } = input;
  const host = centerHost(url);
  const headers = Object.fromEntries(Object.entries(http.headers || {}).map(([k, v]) => [k.toLowerCase(), String(v)]));
  const payload = http.payload && typeof http.payload === 'object' ? http.payload : null;
  const reachable = http.status > 0;
  const attempts = Math.max(1, Number(input.attempts) || 1);
  const base = {
    at: new Date(nowMs).toISOString(), url, host, status: http.status, ms: http.ms, reachable, attempts,
    service: payload?.service ? String(payload.service) : null,
    build: payload?.build ? String(payload.build) : null,
    driveAuthStatus: payload?.drive?.authStatus ? String(payload.drive.authStatus) : null,
    alertChannelConfigured: typeof payload?.ownerAlert?.configured === 'boolean' ? payload.ownerAlert.configured : null,
  };
  const stateFor = (verdict: CenterVerdict): CenterState => {
    switch (verdict) {
      case 'ok': return attempts > 1 ? 'waking' : 'healthy';
      case 'down': return 'unreachable';
      case 'sleeping': return 'sleeping';
      case 'unhealthy': return 'degraded';
      case 'challenge_blocked': return 'degraded';
      case 'drive_auth_missing': return 'auth_required';
      case 'unverified': return 'auth_required';
      default: return 'configuration_error';
    }
  };
  const done = (verdict: CenterVerdict, detail: string, action: string): CenterProbeResult => ({ ...base, verdict, state: stateFor(verdict), detail, action });

  if (!reachable) {
    // نوم Render المجاني: كل محاولات الجولة انتهت بمهلة (لا برفض اتصال/DNS) ⇒ نائم لا منقطع.
    if (input.allTimedOut) {
      return done('sleeping', `المركز لم يستجب ضمن المهلة (${attempts} محاولة) — يبدو نائماً أو في إقلاع بارد، لا عطلاً دائماً.`, 'لا إجراء: خدمة Render المجانية تنام بعد خمول وتستيقظ عند الطلب التالي. إن تكرّر في نافذة العمل جولاتٍ متتالية يُصعَّد انقطاعاً.');
    }
    return done('down', `المركز غير قابل للوصول: ${String(http.error || 'لا رد').slice(0, 90)}`, 'تحقق من خدمة المركز في Render (توقّف/نشر فاشل/حدّ الساعات) ثم أعد النشر.');
  }
  const originReached = ORIGIN_HEADERS.some((h) => Boolean(headers[h]));
  const challenged = (http.status === 403 || http.status === 429 || http.status === 503)
    && !originReached
    && (Boolean(headers['cf-mitigated']) || CF_CHALLENGE_BODY.test(String(http.text || '')) || Boolean(headers['cf-ray']) && CHALLENGE_HINT.test(String(http.text || '')));
  if (challenged) {
    const retryAfter = headers['retry-after'] ? ` · retry-after=${headers['retry-after'].slice(0, 12)}` : '';
    return done('challenge_blocked', `حجب Cloudflare استجابة المركز (${http.status}${retryAfter}): الرصد من خادمنا محجوب — المركز نفسه يعلن صحته وينبّه.`, 'لا إجراء على المركز؛ إن تكرر فافحص قواعد Cloudflare/الحدّ على نطاق المركز.');
  }
  if (http.status < 200 || http.status >= 400) {
    return done('down', `المركز يرجع ${http.status} — الزائر/المشرف لا يرى صحته`, 'افتح لوحة Render لخدمة المركز: نشر فاشل أو خدمة موقوفة أو نفاد ذاكرة.');
  }
  if (!payload) {
    return done('wrong_service', 'رد المركز ليس JSON صحة متوقعاً — عنوان خاطئ أو صفحة وسيطة', 'تحقّق من DR_CENTER_URL أنه يشير إلى خدمة المركز نفسها.');
  }
  if (payload.service !== CENTER_PROBE_POLICY.expectedService) {
    return done('wrong_service', `الخدمة على هذا العنوان ليست المركز (service=${String(payload.service || 'غائب')})`, 'صحّح DR_CENTER_URL ليشير إلى خدمة المركز.');
  }
  if (payload.ok !== true) {
    return done('unhealthy', 'المركز نفسه يعلن ok=false — لا يعمل بكامل حالته', 'اقرأ /api/health في المركز: السبب معلن هناك صراحةً.');
  }
  if (base.driveAuthStatus === 'client_changed') {
    return done('drive_client_changed', 'المركز يثبت أن عميل OAuth تغيّر بعد التفويض (بصمة الرمز تخالف عميل المركز) فرفض Google الرمز', 'وحّد DRIVE_OAUTH_CLIENT_ID/SECRET بين التطبيق الرئيسي وخدمة المركز — لا تُبقِ مزيجاً بين عميلين.');
  }
  if (base.driveAuthStatus === 'no_token') {
    return done('drive_auth_missing', 'المركز بلا رمز تفويض Drive مخزَّن — لا يستطيع قراءة أي نقطة استعادة', 'أعد ربط Google Drive من التطبيق الرئيسي (نفس صفّ التحكّم يقرأه المركز).');
  }
  if (payload.drive?.configured === false) {
    return done('drive_not_configured', 'المركز بلا اعتماد Drive (Client ID/Secret) — لا استعادة ممكنة', 'اضبط DRIVE_OAUTH_CLIENT_ID/SECRET في بيئة خدمة المركز (نفس العميل المستخدم في التطبيق).');
  }
  if (base.alertChannelConfigured === false && input.ownerChannelReachable !== true) {
    return done('alert_channel_missing', 'قناة تنبيه المالك غير مضبوطة في المركز — عطله يبقى صامتاً حتى يفتحه أحد', 'أضف TELEGRAM_BOT_TOKEN وOWNER_TELEGRAM_CHAT_ID إلى بيئة خدمة المركز.');
  }
  if (base.driveAuthStatus === 'unverified') {
    // التفويض سابق لتسجيل البصمة (لا بصمة عميل محفوظة) فلا يستطيع المركز وحده الجزم. لكن إن كانت
    // نسخة Drive في التطبيق الرئيسي **متحققة وحديثة بنفس المفتاح** (يقرأه المركز من نفس صفّ التحكّم)،
    // فالمفتاح مُثبت عملياً: هذه ليست فجوة تفويض تستوجب إعادة ربط، بل غياب بصمة تاريخية فقط.
    if (input.ownerDriveProven === true) {
      const proof = input.ownerDriveProvenDetail ? ` — ${input.ownerDriveProvenDetail}` : '';
      return done('ok', `المركز يعلن تفويض Drive غير مُبصم (تفويض سابق لتسجيل البصمة)، لكن التطبيق الرئيسي أنتج نسخة Drive متحققة حديثاً بالمفتاح نفسه${proof}: التفويض سليم عملياً ولا يلزم إجراء.`, 'none');
    }
    return done('unverified', 'لا دليل على صلاحية تفويض Drive في المركز (التفويض سابق لتسجيل البصمة) ولا نسخة متحققة حديثاً في التطبيق الرئيسي تُثبته', 'أعد الربط مرة واحدة من التطبيق الرئيسي لتُسجَّل بصمة العميل، فيصير الحكم قاطعاً (match أو client_changed) وتُثبت صلاحية المفتاح بنسخة متحققة.');
  }
  // قناة المركز المستقلة غير مضبوطة لكن التطبيق الرئيسي يُنبّه المالك فعلاً (بريد/تيليغرام):
  // ليست فجوة تغطية — تُذكر صراحةً في التفصيل ولا تُعلن عطلاً (كانت تُبقي صحة المشروع معلّقة للأبد).
  const channelNote = base.alertChannelConfigured === false
    ? ' · قناة المركز المستقلة غير مضبوطة (التنبيه يصل عبر التطبيق الرئيسي)'
    : '';
  return done('ok', `المركز سليم: ${http.status} خلال ${(http.ms / 1000).toFixed(1)} ث · build=${base.build || 'غير معلن'} · Drive=${base.driveAuthStatus || 'غير معلن'}${channelNote}`, 'none');
}

/** مستوى العطل وجهة إصلاحه — يستخدمه سجل الأعطال بلا تكرار منطق. */
export function centerVerdictPlan(verdict: CenterVerdict): { kind: 'config' | 'provider'; severity: 'critical' | 'warning'; owner: 'owner' | 'engineer'; title: string } {
  switch (verdict) {
    case 'down': return { kind: 'provider', severity: 'critical', owner: 'engineer', title: 'مركز الاستعادة المستقل لا يجيب' };
    case 'sleeping': return { kind: 'provider', severity: 'warning', owner: 'engineer', title: 'مركز الاستعادة نائم/في إقلاع بارد' };
    case 'unhealthy': return { kind: 'provider', severity: 'critical', owner: 'engineer', title: 'مركز الاستعادة المستقل يعلن عدم الصحة' };
    case 'wrong_service': return { kind: 'config', severity: 'critical', owner: 'owner', title: 'عنوان المركز يشير إلى خدمة أخرى' };
    case 'drive_client_changed': return { kind: 'config', severity: 'critical', owner: 'owner', title: 'مركز الاستعادة: عميل OAuth مختلف عن عميل التفويض' };
    case 'drive_auth_missing': return { kind: 'config', severity: 'critical', owner: 'owner', title: 'مركز الاستعادة بلا رمز Drive' };
    case 'drive_not_configured': return { kind: 'config', severity: 'critical', owner: 'owner', title: 'مركز الاستعادة بلا اعتماد Drive' };
    case 'alert_channel_missing': return { kind: 'config', severity: 'warning', owner: 'owner', title: 'مركز الاستعادة بلا قناة تنبيه' };
    case 'unverified': return { kind: 'config', severity: 'warning', owner: 'owner', title: 'مركز الاستعادة: تفويض Drive غير مُثبت' };
    case 'challenge_blocked': return { kind: 'config', severity: 'warning', owner: 'owner', title: 'رصد المركز محجوب من Cloudflare' };
    default: return { kind: 'provider', severity: 'warning', owner: 'engineer', title: 'مركز الاستعادة' };
  }
}

/** سطر السجل الذي يحوّله سجل الأعطال إلى عطل حقيقي بخطة تحقق. */
export function centerProbeFailureLine(r: CenterProbeResult): string | null {
  // «سليم» و«نائم/إقلاع بارد» ليسا عطلاً مسجّلاً: النوم ليس انقطاعاً دائماً، والتصعيد يقع في الخادم بعد تكراره.
  if (r.verdict === 'ok' || r.verdict === 'sleeping') return null;
  return `[center-probe] outcome=failed verdict=${r.verdict} host=${r.host} detail=${JSON.stringify(r.detail)}`;
}

/** نداء واحد مع مهلة؛ لا يرمي أبداً. */
export async function probeCenterOnce(input: {
  url: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  nowMs?: number;
}): Promise<CenterHttpResult> {
  const fetchImpl = input.fetchImpl || fetch;
  const timeoutMs = input.timeoutMs ?? CENTER_PROBE_POLICY.timeoutMs;
  const started = Date.now();
  const ctl = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = setTimeout(() => { try { ctl?.abort(); } catch { /* */ } }, timeoutMs);
  try {
    const res = await fetchImpl(`${input.url}/api/health`, {
      method: 'GET',
      headers: { accept: 'application/json', 'user-agent': 'gharabi-center-probe/1' },
      signal: ctl?.signal,
    });
    const text = await res.text();
    let payload: any = null;
    try { payload = JSON.parse(text); } catch { /* ليس JSON */ }
    const headers: Record<string, string> = {};
    try { res.headers.forEach((v, k) => { headers[k] = v; }); } catch { /* */ }
    return { status: res.status, ms: Date.now() - started, headers, text: text.slice(0, 400), payload, error: null };
  } catch (e: any) {
    return { status: 0, ms: Date.now() - started, error: String(e?.name === 'AbortError' ? 'timeout' : e?.code || e?.message || 'fetch_failed').slice(0, 90) };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * فحص كامل: محاولة، ثم محاولة ثانية بعد مهلة قصيرة إن لم يصل رد (نوم Render المجاني).
 * `sleep` قابل للحقن في الاختبار فلا انتظار حقيقي.
 */
export async function probeCenterHealth(input: {
  url: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  retryDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
  nowMs?: number;
  /** هل التطبيق الرئيسي يملك قناة تنبيه للمالك فعلاً؟ يمنع إعلان «بلا قناة» عطلاً كاذباً. */
  ownerChannelReachable?: boolean;
  /** نسخة Drive متحققة حديثاً في التطبيق الرئيسي بنفس المفتاح: تثبت صلاحية التفويض بلا نداء Google من المركز. */
  ownerDriveProven?: boolean;
  ownerDriveProvenDetail?: string | null;
}): Promise<CenterProbeResult> {
  const sleep = input.sleep || ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const first = await probeCenterOnce(input);
  const needsRetry = first.status === 0 || first.status >= 500;
  const retryDelay = input.retryDelayMs ?? CENTER_PROBE_POLICY.retryDelayMs;
  const retried = needsRetry && retryDelay > 0 ? (await sleep(retryDelay), await probeCenterOnce(input)) : null;
  const http = retried || first;
  const attempts = retried ? 2 : 1;
  const isTimeout = (x: CenterHttpResult) => x.status === 0 && /timeout/i.test(String(x.error || ''));
  const allTimedOut = isTimeout(first) && (!retried || isTimeout(retried));
  return judgeCenterProbe({
    url: input.url, http, nowMs: input.nowMs ?? Date.now(),
    ownerChannelReachable: input.ownerChannelReachable,
    ownerDriveProven: input.ownerDriveProven,
    ownerDriveProvenDetail: input.ownerDriveProvenDetail,
    allTimedOut, attempts,
  });
}
