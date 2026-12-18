/**
 * تنبيهات المالك الخارجية (B1 + Y2) — منطق صافٍ قابل للاختبار.
 *
 * الغرض: إعلام المالك خارج التطبيق (بريد Resend) عند ثلاثة أحداث تشغيلية:
 *   1) استفسار زبون جديد يُنشئ مسودة بانتظار الموافقة.
 *   2) تصعيد بشري (social_escalation).
 *   3) انقطاع رمز منصة (reauth_needed).
 *
 * القواعد الملزمة:
 *   - **تجميع**: رسالة واحدة كحد أقصى كل 30 دقيقة تجمع ما تراكم (لا إغراق).
 *   - **لا تكرار**: نفس الحدث لا يُنبَّه عنه مرتين (مفتاح منع تكرار محفوظ).
 *   - **لا يستهلك Gemini**: لا AI هنا ولا في أي مسار يستدعي هذه الوحدة.
 *   - **لا يُرسل أي شيء للزبون**: البريد للمالك وحده (OWNER_EMAIL).
 *   - **لا سرّ**: لا مفاتيح ولا توكنات في الحالة ولا في الملخّص العام.
 *
 * الوحدة لا تعرف الشبكة ولا الساعة الحقيقية: الزمن يُمرَّر صراحةً، والإرسال يقع
 * في الخادم (Resend القائم). إعادة استخدام كامل بلا نظام تنبيه ثانٍ.
 */

import { withinPlatformVerificationGrace } from '../ops/platformVerification';

export type OwnerAlertKind = 'commercial_draft' | 'social_escalation' | 'platform_reauth' | 'backup_stale' | 'ingest_failing' | 'storage_failing' | 'memory_pressure';

export const OWNER_ALERT_KIND_LABELS_AR: Readonly<Record<OwnerAlertKind, string>> = Object.freeze({
  commercial_draft: 'استفسار زبون يحتاج موافقتك',
  social_escalation: 'تصعيد يحتاج مراجعة بشرية',
  platform_reauth: 'انقطاع ربط منصة يحتاج إعادة ربط',
  backup_stale: 'النسخة الاحتياطية متوقفة',
  ingest_failing: 'قراءة التعليقات متوقفة',
  storage_failing: 'حفظ البيانات يفشل',
  memory_pressure: 'ذاكرة الخادم تقترب من الحد',
});

export type OwnerAlertSendResult = 'sent' | 'disabled' | 'no_provider' | 'empty' | 'failed';

export interface OwnerAlertItem {
  /** مفتاح منع التكرار (نوع + منصة + معرّف الحدث). */
  key: string;
  kind: OwnerAlertKind;
  platform: string | null;
  /** وصف مختصر (بلا بيانات حسّاسة زائدة). */
  title: string;
  /** أول 120 حرفاً من نص التعليق/الرسالة — يُقصّ في الخادم قبل الإدراج. */
  snippet: string;
  /** طابع الإنشاء (ISO) — يُمرَّر، لا يُقرأ من الساعة. */
  at: string;
}

export interface OwnerAlertReauthReminder {
  /** عدد التذكيرات المُرسلة بعد التنبيه الأول (0 = لم يُرسل تذكير بعد). */
  remindersSent: number;
  /** وقت آخر إرسال (تنبيه أول أو تذكير) — أساس الفاصل. */
  lastSentAt: string | null;
}

export interface OwnerAlertState {
  /** مفتاح تشغيل/إيقاف المالك — **الافتراضي مفعّل**. */
  enabled: boolean;
  /** الأحداث المتراكمة بانتظار الدفعة القادمة. */
  pending: OwnerAlertItem[];
  /** مفاتيح أُرسل بها تنبيه (لمنع تكرار نفس الحدث). */
  sentKeys: string[];
  /** حالة تذكير إعادة الربط لكل منصة (بيد المالك فقط). */
  reauthReminders: Record<string, OwnerAlertReauthReminder>;
  /** آخر وقت إرسال فعلي (ISO) — أساس نافذة الـ30 دقيقة. */
  lastSentAt: string | null;
  /** نتيجة آخر دورة إرسال (بلا سرّ). */
  lastResult: OwnerAlertSendResult | null;
  /** سبب آخر فشل مختصر (كود تقني فقط). */
  lastError: string | null;
  /** إجمالي التنبيهات المُرسلة منذ بدء القياس. */
  sentCount: number;
  /** إجمالي الأحداث التي لم تُرسل لغياب مزوّد البريد. */
  skippedNoProvider: number;
}

/** نافذة التجميع: رسالة واحدة كحد أقصى كل 30 دقيقة. */
export const OWNER_ALERT_BATCH_WINDOW_MS = 30 * 60 * 1000;

/** سقف طول مقتطف نص العميل في التنبيه (120 حرفاً كما طُلب). */
export const OWNER_ALERT_SNIPPET_MAX = 120;

/** سقوف تمنع أي نمو غير محدود في الحالة المحفوظة. */
export const OWNER_ALERT_MAX_PENDING = 200;
export const OWNER_ALERT_MAX_SENT_KEYS = 500;
export const OWNER_ALERT_MAX_REAUTH_REMINDERS = 50;

/** تذكير إعادة الربط: كل 3 أيام كحد أقصى 5 تذكيرات، ثم أسبوعياً. */
export const OWNER_ALERT_REAUTH_REMINDER_MS = 3 * 86400000;
export const OWNER_ALERT_REAUTH_REMINDER_MAX = 5;
export const OWNER_ALERT_REAUTH_WEEKLY_MS = 7 * 86400000;

/** حالة ابتدائية: مفعّل، بلا أحداث. */
export function defaultOwnerAlertState(): OwnerAlertState {
  return {
    enabled: true,
    pending: [],
    sentKeys: [],
    reauthReminders: {},
    lastSentAt: null,
    lastResult: null,
    lastError: null,
    sentCount: 0,
    skippedNoProvider: 0,
  };
}

/** يُطبّع أي لقطة محفوظة (توافق خلفي: غياب الحقل ⇒ مفعّل). */
export function normalizeOwnerAlertState(raw: unknown): OwnerAlertState {
  const base = defaultOwnerAlertState();
  if (!raw || typeof raw !== 'object') return base;
  const r = raw as Record<string, unknown>;
  const pending = Array.isArray(r.pending)
    ? (r.pending as unknown[])
        .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
        .map((x) => ({
          key: String(x.key || ''),
          kind: (['commercial_draft', 'social_escalation', 'platform_reauth', 'backup_stale', 'ingest_failing', 'storage_failing', 'memory_pressure'] as OwnerAlertKind[]).includes(x.kind as OwnerAlertKind)
            ? (x.kind as OwnerAlertKind)
            : 'social_escalation',
          platform: x.platform == null ? null : String(x.platform),
          title: String(x.title || '').slice(0, 200),
          snippet: String(x.snippet || '').slice(0, OWNER_ALERT_SNIPPET_MAX),
          at: String(x.at || ''),
        }))
        .filter((x) => x.key.length > 0)
        .slice(-OWNER_ALERT_MAX_PENDING)
    : [];
  const reauthReminders: Record<string, OwnerAlertReauthReminder> = {};
  if (r.reauthReminders && typeof r.reauthReminders === 'object') {
    for (const [platform, value] of Object.entries(r.reauthReminders as Record<string, unknown>).slice(0, OWNER_ALERT_MAX_REAUTH_REMINDERS)) {
      if (!value || typeof value !== 'object') continue;
      const v = value as Record<string, unknown>;
      reauthReminders[String(platform)] = {
        remindersSent: Number.isFinite(v.remindersSent) ? Math.max(0, Math.floor(Number(v.remindersSent))) : 0,
        lastSentAt: typeof v.lastSentAt === 'string' ? v.lastSentAt : null,
      };
    }
  }
  return {
    // الافتراضي مفعّل: أي قيمة غير false صريحة تُبقي التنبيه مفعّلاً.
    enabled: r.enabled === false ? false : true,
    pending,
    sentKeys: Array.isArray(r.sentKeys) ? (r.sentKeys as unknown[]).map((k) => String(k)).slice(-OWNER_ALERT_MAX_SENT_KEYS) : [],
    reauthReminders,
    lastSentAt: typeof r.lastSentAt === 'string' ? r.lastSentAt : null,
    lastResult: (['sent', 'disabled', 'no_provider', 'empty', 'failed'] as OwnerAlertSendResult[]).includes(r.lastResult as OwnerAlertSendResult)
      ? (r.lastResult as OwnerAlertSendResult)
      : null,
    lastError: typeof r.lastError === 'string' ? r.lastError.slice(0, 80) : null,
    sentCount: Number.isFinite(r.sentCount) ? Math.max(0, Number(r.sentCount)) : 0,
    skippedNoProvider: Number.isFinite(r.skippedNoProvider) ? Math.max(0, Number(r.skippedNoProvider)) : 0,
  };
}

/** يقصّ مقتطف نص العميل إلى 120 حرفاً ويوحّد المسافات (بلا سرّ). */
export function truncateAlertSnippet(text: unknown): string {
  const s = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
  return s.slice(0, OWNER_ALERT_SNIPPET_MAX);
}

/** مفتاح منع التكرار لنفس الحدث. */
export function ownerAlertKey(kind: OwnerAlertKind, platform: string | null, id: string): string {
  return `${kind}:${platform || '-'}:${String(id)}`;
}

/**
 * يُدرج حدثاً جديداً في الطابور. **لا تكرار**: يُتجاهل إن كان مفتاحه قد أُرسل
 * سابقاً أو ما زال معلّقاً. يُتجاهل كلياً إن كان التنبيه معطّلاً من المالك.
 * يُعيد الحالة الجديدة (لا يُعدّل المدخل).
 */
export function enqueueOwnerAlert(state: OwnerAlertState, item: OwnerAlertItem, _nowMs?: number): OwnerAlertState {
  if (!state.enabled) return state;
  const key = String(item.key || '');
  if (!key) return state;
  if (state.sentKeys.includes(key)) return state;
  if (state.pending.some((p) => p.key === key)) return state;
  const next: OwnerAlertItem = {
    key,
    kind: item.kind,
    platform: item.platform == null ? null : String(item.platform),
    title: String(item.title || '').slice(0, 200),
    snippet: truncateAlertSnippet(item.snippet),
    at: String(item.at || ''),
  };
  const pending = [...state.pending, next].slice(-OWNER_ALERT_MAX_PENDING);
  return { ...state, pending };
}

/**
 * هل يحين إرسال دفعة؟ يلزم: مفعّل + أحداث معلّقة + مضى 30 دقيقة على آخر إرسال
 * (أو لا إرسال سابق). أول تنبيه يُرسل فوراً بلا انتظار.
 */
export function isOwnerAlertDue(state: OwnerAlertState, nowMs: number): boolean {
  if (!state.enabled) return false;
  if (state.pending.length === 0) return false;
  if (!state.lastSentAt) return true;
  const last = Date.parse(state.lastSentAt);
  if (!Number.isFinite(last)) return true;
  return nowMs - last >= OWNER_ALERT_BATCH_WINDOW_MS;
}

/** عدد المعلّق لكل نوع — يُعرض في الملخّص بلا بيانات عملاء. */
export function ownerAlertCountsByKind(state: OwnerAlertState): Record<OwnerAlertKind, number> {
  const out: Record<OwnerAlertKind, number> = { commercial_draft: 0, social_escalation: 0, platform_reauth: 0, backup_stale: 0, ingest_failing: 0, storage_failing: 0, memory_pressure: 0 };
  for (const p of state.pending) out[p.kind] += 1;
  return out;
}

/** اسم المنصة بالعربية في التنبيهات (كانت تظهر «youtube» خاماً). */
const PLATFORM_AR: Record<string, string> = { facebook: 'فيسبوك', instagram: 'إنستغرام', youtube: 'يوتيوب', threads: 'ثريدز', tiktok: 'تيك توك', telegram: 'تيليغرام', whatsapp: 'واتساب', x: 'X', snapchat: 'سناب شات', google_business: 'Google Business' };
export const platformLabelAr = (p: string | null | undefined): string => (p ? PLATFORM_AR[p] || p : '');

/** الصفحة التي يفتحها رابط التنبيه: صفحة النوع إن كانت الأحداث من نوع واحد، وإلا مركز القيادة. */
export function ownerAlertTargetTab(kinds: OwnerAlertKind[]): { tab: string; label: string } {
  const set = new Set(kinds);
  const one = set.size === 1 ? [...set][0] : null;
  if (one === 'commercial_draft' || one === 'social_escalation') return { tab: 'commercial_inbox', label: 'فتح صفحة الموافقات' };
  if (one === 'platform_reauth' || one === 'ingest_failing') return { tab: 'platform_connections', label: 'فتح مركز ربط المنصات' };
  if (one === 'backup_stale') return { tab: 'cloud_backup', label: 'فتح النسخ السحابية' };
  if (one === 'storage_failing' || one === 'memory_pressure') return { tab: 'system', label: 'فتح مراقبة النظام' };
  return { tab: 'command_center', label: 'فتح مركز القيادة' };
}

/** يبني نص/HTML الدفعة المجمّعة (عربي RTL). لا سرّ ولا معرّف عميل زائد. */
export function buildOwnerAlertDigest(state: OwnerAlertState, appUrl: string | null): { count: number; subject: string; text: string; html: string } {
  const count = state.pending.length;
  const counts = ownerAlertCountsByKind(state);
  // 2026-10-27: كان الرابط «فتح صفحة الموافقات» حتى لتنبيه الذاكرة — صار بحسب نوع الحدث.
  const target = ownerAlertTargetTab(state.pending.map((p) => p.kind));
  const approvalsUrl = appUrl ? `${appUrl.replace(/\/$/, '')}/?tab=${target.tab}` : null;
  const subject = `تنبيه الغرابي AI — ${count} ${count === 1 ? 'حدث يحتاج انتباهك' : 'أحداث تحتاج انتباهك'}`;

  const lines: string[] = [];
  lines.push(`لديك ${count} حدثاً يحتاج انتباهك:`);
  if (counts.commercial_draft) lines.push(`- استفسارات زبائن تنتظر موافقتك: ${counts.commercial_draft}`);
  if (counts.social_escalation) lines.push(`- تصعيدات تحتاج مراجعة بشرية: ${counts.social_escalation}`);
  if (counts.platform_reauth) lines.push(`- منصات تحتاج إعادة ربط: ${counts.platform_reauth}`);
  if (counts.backup_stale) lines.push(`- تحذير: النسخة الاحتياطية متوقفة — افتح النسخ السحابية في التطبيق`);
  if (counts.storage_failing) lines.push(`- خطر: حفظ البيانات في قاعدة البيانات يفشل — التغييرات الجديدة قد تضيع عند إعادة التشغيل`);
  if (counts.memory_pressure) lines.push(`- تحذير: ذاكرة الخادم تقترب من حد الخطة المجانية — إن بلغته يُعاد تشغيل الخادم`);
  if (counts.ingest_failing) lines.push(`- تحذير: قراءة التعليقات متوقفة على ${counts.ingest_failing} منصة — تعليقات الزبائن لا تصل`);
  lines.push('');
  for (const p of state.pending) {
    lines.push(`• [${OWNER_ALERT_KIND_LABELS_AR[p.kind]}]${p.platform ? ` (${platformLabelAr(p.platform)})` : ''} — ${p.snippet || p.title}`);
  }
  if (approvalsUrl) {
    lines.push('');
    lines.push(`${target.label}: ${approvalsUrl}`);
  }

  const rowsHtml = state.pending
    .map(
      (p) => `<tr><td style="padding:8px 10px;border-bottom:1px solid #334155;font-size:12px;color:#94a3b8;white-space:nowrap;">${OWNER_ALERT_KIND_LABELS_AR[p.kind]}${p.platform ? `<br/><span style="color:#64748b;">${platformLabelAr(p.platform)}</span>` : ''}</td><td style="padding:8px 10px;border-bottom:1px solid #334155;font-size:12px;color:#e2e8f0;">${escapeHtml(p.snippet || p.title)}</td></tr>`,
    )
    .join('');
  const linkHtml = approvalsUrl
    ? `<p style="margin:20px 0 0;font-size:12px;"><a href="${escapeHtml(approvalsUrl)}" style="color:#34d399;">${target.label}</a></p>`
    : '';
  const html = `<!DOCTYPE html>
<html dir="rtl" lang="ar">
  <head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /></head>
  <body style="margin:0;padding:24px;background:#0f172a;font-family:'Segoe UI',Tahoma,Arial,sans-serif;color:#e2e8f0;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;margin:0 auto;background:#1e293b;border:1px solid #334155;border-radius:16px;">
      <tr><td style="padding:24px;">
        <h1 style="margin:0 0 6px;font-size:17px;color:#34d399;">معرض الغرابي للتقسيط</h1>
        <p style="margin:0 0 16px;font-size:13px;color:#94a3b8;">${count} ${count === 1 ? 'حدث يحتاج انتباهك' : 'أحداث تحتاج انتباهك'}</p>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rowsHtml}</table>
        ${linkHtml}
      </td></tr>
    </table>
  </body>
</html>`;

  return { count, subject, text: lines.join('\n'), html };
}

/** يُسجّل نتيجة الإرسال ويُفرّغ المعلّق عند النجاح فقط. */
export function markOwnerAlertSent(
  state: OwnerAlertState,
  nowMs: number,
  result: OwnerAlertSendResult,
  error: string | null = null,
): OwnerAlertState {
  const iso = new Date(nowMs).toISOString();
  if (result === 'sent') {
    const keys = [...state.sentKeys, ...state.pending.map((p) => p.key)].slice(-OWNER_ALERT_MAX_SENT_KEYS);
    const reauthReminders = { ...state.reauthReminders };
    for (const p of state.pending) {
      if (p.kind !== 'platform_reauth' || !p.platform) continue;
      const prev = reauthReminders[p.platform] || { remindersSent: 0, lastSentAt: null };
      const isReminder = /:reminder:\d+$/.test(p.key);
      reauthReminders[p.platform] = {
        remindersSent: prev.remindersSent + (isReminder ? 1 : 0),
        lastSentAt: iso,
      };
    }
    return {
      ...state,
      pending: [],
      sentKeys: keys,
      reauthReminders,
      lastSentAt: iso,
      lastResult: 'sent',
      lastError: null,
      sentCount: state.sentCount + 1,
    };
  }
  if (result === 'no_provider') {
    // لا مزوّد: لا نُفرّغ المعلّق (قد يُضبط لاحقاً) ونُعلن السبب بصراحة.
    return { ...state, lastResult: 'no_provider', lastError: 'email_provider_not_configured', skippedNoProvider: state.skippedNoProvider + 1 };
  }
  if (result === 'failed') {
    return { ...state, lastResult: 'failed', lastError: String(error || 'send_failed').slice(0, 80) };
  }
  return { ...state, lastResult: result, lastError: null };
}

/** يبدّل مفتاح التشغيل/الإيقاف (للمالك). عند الإيقاف لا تُدرج أحداث جديدة. */
export function setOwnerAlertEnabled(state: OwnerAlertState, enabled: boolean): OwnerAlertState {
  return { ...state, enabled: enabled === true };
}

/**
 * يُزامن تنبيهات انقطاع الربط مع الحالات الحيّة: يُدرج حدثاً لكل منصة حالتها
 * `reauth_needed` (أو منقطعة بلا تجديد آلي) لم يُنبَّه عنها، ويُذكّر كل 3 أيام
 * بحد أقصى 5 تذكيرات ثم أسبوعياً. **يُزيل** مفتاحها وحالة تذكيرها عند استعادة
 * الاتصال (فلو انقطع ثانيةً يُنبَّه من جديد). لا بيانات عملاء.
 */
export function syncReauthAlerts(
  state: OwnerAlertState,
  connections: Array<{ platform: string; status?: string; reason?: string | null; reauthRequired?: boolean; disconnectedSince?: string | null; providerVerified?: boolean; connectedAt?: string | null }>,
  nowIso: string,
): OwnerAlertState {
  if (!state.enabled) return state;
  let next = state;
  const nowMs = Date.parse(nowIso);
  const now = Number.isFinite(nowMs) ? nowMs : Date.now();
  // لا إغلاق بمجرد كلمة connected: يلزم إثبات المزوّد (providerVerified) وإلا بقي التنبيه.
  // استثناء: ربط جديد داخل فترة السماح يُغلق التنبيه القديم، ثم يعود بعد 30 دقيقة إن لم يُثبت.
  const verified = new Set(connections.filter((c) => c.status === 'connected' && c.providerVerified !== false).map((c) => c.platform));
  const freshUnverified = new Set(connections
    .filter((c) => c.status === 'connected' && c.providerVerified === false && withinPlatformVerificationGrace(c.connectedAt, now))
    .map((c) => c.platform));
  const connected = new Set([...verified, ...freshUnverified]);
  // استعادة الاتصال ⇒ إزالة مفتاح التنبيه وحالة التذكير لهذه المنصة، وأي تذكير معلّق لم يُرسل.
  const staleKeys = next.sentKeys.filter((k) => {
    if (!k.startsWith('platform_reauth:')) return false;
    const platform = k.split(':')[1];
    return connected.has(platform);
  });
  if (staleKeys.length) next = { ...next, sentKeys: next.sentKeys.filter((k) => !staleKeys.includes(k)) };
  const pending = next.pending.filter((p) => !(p.kind === 'platform_reauth' && p.platform && connected.has(p.platform)));
  if (pending.length !== next.pending.length) next = { ...next, pending };
  const reminders = next.reauthReminders || {};
  const staleReminders = Object.keys(reminders).filter((p) => connected.has(p));
  if (staleReminders.length) {
    const kept = { ...reminders };
    for (const p of staleReminders) delete kept[p];
    next = { ...next, reauthReminders: kept };
  }
  for (const c of connections) {
    const platform = String(c.platform || '');
    if (!platform || connected.has(platform)) continue;
    const unverified = c.status === 'connected' && c.providerVerified === false;
    // ربط جديد لم يكتمل إثباته بعد: لا تنبيه في أول 30 دقيقة.
    if (unverified && withinPlatformVerificationGrace(c.connectedAt, now)) continue;
    const reauth = c.status === 'reauth_needed' || c.reauthRequired === true || unverified;
    if (!reauth) continue;
    const label = platformLabelAr(platform);
    const sinceDays = c.disconnectedSince ? Math.floor((now - Date.parse(c.disconnectedSince)) / 86400000) : NaN;
    const sinceText = Number.isFinite(sinceDays) && sinceDays >= 0 ? ` — منقطعة منذ ${sinceDays} يوماً` : '';
    const baseKey = ownerAlertKey('platform_reauth', platform, 'reauth');
    if (next.pending.some((p) => p.kind === 'platform_reauth' && p.platform === platform)) continue;
    if (!next.sentKeys.includes(baseKey)) {
      next = enqueueOwnerAlert(next, {
        key: baseKey,
        kind: 'platform_reauth',
        platform,
        title: `إعادة ربط ${label} مطلوبة`,
        snippet: truncateAlertSnippet(`${c.reason || `انقطع رمز ${label}؛ أعد الربط من مركز ربط المنصات.`}${sinceText}`),
        at: nowIso,
      });
      continue;
    }
    const reminder = (next.reauthReminders || {})[platform];
    if (!reminder) {
      // توافق خلفي: تنبيه أُرسل قبل إضافة التذكيرات — نبدأ العد من الآن بلا تكرار فوري.
      next = { ...next, reauthReminders: { ...(next.reauthReminders || {}), [platform]: { remindersSent: 0, lastSentAt: nowIso } } };
      continue;
    }
    const last = Date.parse(reminder.lastSentAt || '');
    const interval = reminder.remindersSent < OWNER_ALERT_REAUTH_REMINDER_MAX ? OWNER_ALERT_REAUTH_REMINDER_MS : OWNER_ALERT_REAUTH_WEEKLY_MS;
    if (!Number.isFinite(last) || now - last < interval) continue;
    const n = reminder.remindersSent + 1;
    next = enqueueOwnerAlert(next, {
      key: ownerAlertKey('platform_reauth', platform, `reminder:${n}`),
      kind: 'platform_reauth',
      platform,
      title: n <= OWNER_ALERT_REAUTH_REMINDER_MAX ? `تذكير ${n}/${OWNER_ALERT_REAUTH_REMINDER_MAX}: إعادة ربط ${label} مطلوبة` : `تذكير أسبوعي: إعادة ربط ${label} مطلوبة`,
      snippet: truncateAlertSnippet(`${c.reason || `ما زالت ${label} منقطعة؛ أعد الربط من مركز ربط المنصات.`}${sinceText}`),
      at: nowIso,
    });
  }
  return next;
}

/** كتلة عرض عامة (بلا سرّ ولا بيانات عملاء) للحالة/الجاهزية. */
export function ownerAlertPublicBlock(state: OwnerAlertState, emailProviderConfigured: boolean) {
  const counts = ownerAlertCountsByKind(state);
  return {
    enabled: state.enabled,
    emailProviderConfigured,
    batching: true,
    windowMinutes: Math.round(OWNER_ALERT_BATCH_WINDOW_MS / 60000),
    pending: state.pending.length,
    pendingByKind: counts,
    lastSentAt: state.lastSentAt,
    lastResult: state.lastResult,
    lastError: state.lastError,
    sentCount: state.sentCount,
    skippedNoProvider: state.skippedNoProvider,
    note: 'تنبيه خارجي للمالك عبر Resend؛ بلا Gemini وبلا أي رسالة للزبون. غياب إعداد البريد = تعطيل صامت معلن.',
  };
}

function escapeHtml(s: string): string {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
