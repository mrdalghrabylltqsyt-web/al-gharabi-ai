/**
 * الغرابي AI — ربط رمز تجديد Drive بعميل OAuth الذي صكّه.
 *
 * لماذا: رمز التجديد لا يحمل في Google أي إشارة إلى العميل الذي أصدره، والصفّ
 * المشفّر كان يحفظ الرمز وحده. فحين يرد Google `invalid_grant` كان التشخيص يكتفي
 * بـ«أعد الربط» بلا تمييز بين ثلاثة أسباب مختلفة تماماً:
 *   1) تغيّر عميل OAuth بعد التفويض (الرمز يخصّ عميلاً آخر ⇒ رفض حتمي)،
 *   2) إبطال الرمز من جهة الحساب (كلمة مرور/إزالة وصول)،
 *   3) انتهاء صلاحية الرمز في وضع «Testing» لشاشة الموافقة (7 أيام).
 *
 * الحل: عند كل تفويض ناجح نحفظ **بصمة مقصوصة** لمعرّف العميل الفعّال وتاريخ
 * التفويض وبصمة مقصوصة للرمز نفسه — ثلاث قيم غير قابلة للاستخدام كسرّ. ثم نقارن
 * البصمة المحفوظة بالعميل المستخدم الآن، فنعلن «اختلاف عميل» كحقيقة عند وجود
 * دليل، ونُبقي بقية الأسباب **فرضيات موسومة** لا حقائق.
 *
 * الضمانات: لا رمز ولا معرّف عميل ولا سرّ يُعاد أو يُسجَّل؛ بصمات SHA-256 مقصوصة
 * إلى 12 محرفاً فقط، والفرق بينها لا يكشف أياً من الطرفين.
 */

import crypto from 'node:crypto';
import { resolveDriveClientCredentials } from './drive-auth.mjs';

/** نسخة عقد الربط — تُحفظ مع كل تفويض ليُعرف تفسير الحقول لاحقاً. */
export const TOKEN_BINDING_VERSION = 1;

/** بصمة مقصوصة (12 hex) لأي قيمة — لا تُستخدم للتحقق، فقط للمقارنة والعرض. */
export function shortFingerprint(value) {
  if (typeof value !== 'string' || !value) return null;
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex').slice(0, 12);
}

/** بصمة العميل الفعّال (بعد حسم drive/google_fallback) — بلا كشف المعرّف. */
export function currentClientFingerprint(env = process.env) {
  const resolved = resolveDriveClientCredentials(env);
  return { fingerprint: shortFingerprint(resolved.clientId), source: resolved.clientIdSource || 'missing' };
}

/**
 * ما يُحفظ في صفّ التحكّم عند تفويض ناجح (كائنات صغيرة، بلا أسرار).
 *
 * @param {{ env?: Record<string, string | undefined>, plainToken?: string | null, at?: string }} [options]
 * @returns {{ version: number, clientFingerprint: string | null, clientIdSource: string, tokenFingerprint: string | null, authorizedAt: string }}
 */
export function buildTokenBinding({ env = process.env, plainToken = null, at = new Date().toISOString() } = {}) {
  const client = currentClientFingerprint(env);
  return {
    version: TOKEN_BINDING_VERSION,
    clientFingerprint: client.fingerprint,
    clientIdSource: client.source,
    tokenFingerprint: shortFingerprint(typeof plainToken === 'string' ? plainToken : ''),
    authorizedAt: typeof at === 'string' && at ? at : new Date().toISOString(),
  };
}

/** يقرأ الحقول المسطّحة من صفّ التحكّم (قبول الشكلين: مسطّح أو كائن واحد). */
export function readRecordedBinding(controlValue) {
  const v = controlValue && typeof controlValue === 'object' ? controlValue : null;
  // ثلاثة أشكال مقبولة: كائن `driveTokenBinding`، أو الحقول المسطّحة في صفّ التحكّم،
  // أو سجلّ الربط نفسه (ناتج `buildTokenBinding`) — فلا ينكسر أي مستدعٍ.
  const nested = v && v.driveTokenBinding && typeof v.driveTokenBinding === 'object' ? v.driveTokenBinding : null;
  const clientFingerprint = (nested && nested.clientFingerprint) || v?.driveTokenClientFingerprint || v?.clientFingerprint || null;
  const authorizedAt = (nested && nested.authorizedAt) || v?.driveAuthorizedAt || v?.authorizedAt || null;
  const tokenFingerprint = (nested && nested.tokenFingerprint) || v?.driveTokenFingerprint || v?.tokenFingerprint || null;
  const clientIdSource = (nested && nested.clientIdSource) || v?.clientIdSource || null;
  const valid = typeof clientFingerprint === 'string' && /^[0-9a-f]{12}$/.test(clientFingerprint);
  return {
    recorded: valid,
    clientFingerprint: valid ? clientFingerprint : null,
    tokenFingerprint: typeof tokenFingerprint === 'string' ? tokenFingerprint : null,
    authorizedAt: typeof authorizedAt === 'string' && authorizedAt ? authorizedAt : null,
    clientIdSource: typeof clientIdSource === 'string' ? clientIdSource : null,
  };
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** عمر التفويض بالأيام (null عند غياب تاريخ صالح). */
export function authorizationAgeDays(authorizedAt, nowMs = Date.now()) {
  const t = Date.parse(String(authorizedAt || ''));
  if (!Number.isFinite(t)) return null;
  return Math.round(((nowMs - t) / DAY_MS) * 10) / 10;
}

/**
 * الحكم الوحيد على ربط الرمز بالعميل. `providerCode` يوضّح ما قاله Google فعلاً
 * (invalid_grant…) فلا تُقدَّم الفرضيات إلا عند وجود رفض حقيقي.
 *
 * درجات اليقين: `fact` لما نراه في البيانات، `hypothesis` لما نرجّحه بلا دليل.
 */
export function assessTokenBinding({
  controlValue = null,
  env = process.env,
  providerCode = null,
  nowMs = Date.now(),
} = {}) {
  const recorded = readRecordedBinding(controlValue);
  const current = currentClientFingerprint(env);
  const ageDays = authorizationAgeDays(recorded.authorizedAt, nowMs);
  const rejected = String(providerCode || '') === 'invalid_grant';
  const base = {
    recorded: recorded.recorded,
    storedClientFingerprint: recorded.clientFingerprint,
    currentClientFingerprint: current.fingerprint,
    currentClientIdSource: current.source,
    authorizedAt: recorded.authorizedAt,
    ageDays,
    tokenFingerprintRecorded: Boolean(recorded.tokenFingerprint),
    facts: [],
    hypotheses: [],
    nextAction: 'none',
    message: '',
  };

  if (!recorded.recorded) {
    return {
      ...base,
      status: 'unrecorded',
      facts: [
        'لا بصمة عميل محفوظة مع الرمز: هذا التفويض سُجِّل قبل تفعيل تسجيل الربط، فلا يمكن الجزم بالسبب من البيانات وحدها.',
        ...(current.fingerprint ? [`العميل المستخدم الآن مصدره ${current.source} (بصمة ${current.fingerprint}).`] : []),
      ],
      hypotheses: rejected
        ? [
            { code: 'client_changed', confidence: 'hypothesis', message: 'تغيّر عميل OAuth بعد التفويض (الرمز يخصّ عميلاً آخر) — يفسّر invalid_grant لكنه غير مثبت.' },
            { code: 'revoked_by_account', confidence: 'hypothesis', message: 'إبطال من جهة الحساب: تغيير كلمة المرور أو إزالة وصول التطبيق من إعدادات Google.' },
            { code: 'consent_screen_testing_ttl', confidence: 'hypothesis', message: 'شاشة الموافقة في وضع Testing تُبطل رموز التجديد بعد 7 أيام.' },
          ]
        : [],
      nextAction: rejected ? 'reauthorize_drive' : 'record_on_next_authorization',
      message: rejected
        ? 'رفض Google الرمز (invalid_grant) ولا بصمة عميل محفوظة لتمييز السبب. أعد الربط من التطبيق الرئيسي؛ سيُسجَّل العميل والتاريخ تلقائياً فيصير سبب أي رفض قادماً مسمّى.'
        : 'لا بصمة عميل محفوظة لهذا التفويض. ستُسجَّل تلقائياً عند التفويض القادم.',
    };
  }

  if (recorded.clientFingerprint === current.fingerprint) {
    return {
      ...base,
      status: 'match',
      facts: [
        `العميل المستخدم الآن هو نفسه الذي صُكّ به الرمز (بصمة ${recorded.clientFingerprint}).`,
        ...(ageDays != null ? [`عمر التفويض ${ageDays} يوماً.`] : []),
        ...(rejected ? ['Google رفض الرمز رغم تطابق العميل ⇒ السبب ليس اختلاف عميل.'] : []),
      ],
      hypotheses: rejected
        ? [
            { code: 'revoked_by_account', confidence: 'hypothesis', message: 'إبطال من جهة الحساب أو من لوحة Google (كلمة مرور/إزالة وصول/حد 100 رمز لكل عميل).' },
            { code: 'consent_screen_testing_ttl', confidence: 'hypothesis', message: 'شاشة الموافقة في وضع Testing تُبطل رموز التجديد بعد 7 أيام.' },
          ]
        : [],
      nextAction: rejected ? 'reauthorize_drive' : 'none',
      message: rejected
        ? 'العميل متطابق والرفض من Google: أعد الربط بالحساب نفسه، وتأكد أن شاشة الموافقة «In production» كي لا يتكرر الرفض كل 7 أيام.'
        : 'ربط الرمز بالعميل سليم.',
    };
  }

  return {
    ...base,
    status: 'client_changed',
    facts: [
      `الرمز صُكّ بعميل OAuth ببصمة ${recorded.clientFingerprint}، والخادم يستخدم الآن عميلاً ببصمة ${current.fingerprint}.`,
      'Google ترفض تجديد رمز صادر عن عميل آخر بـinvalid_grant — هذا سبب مثبت لا احتمال.',
      ...(ageDays != null ? [`تاريخ التفويض المحفوظ ${recorded.authorizedAt} (عمر ${ageDays} يوماً).`] : []),
    ],
    hypotheses: [],
    nextAction: 'align_oauth_client',
    message: 'عميل OAuth تغيّر بعد التفويض. إما أعد متغيّرَي العميل إلى العميل الأصلي الذي صدر به الرمز، أو أعد الربط بالعميل الحالي — ولا تُبقِ مزيجاً بينهما.',
  };
}
