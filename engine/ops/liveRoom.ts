/**
 * غرفة العقل الحية — منطق صافٍ (2026-10-25).
 *
 * يحوّل ما يجري فعلاً داخل الخادم (أسطر السجل المنظّمة، عمليات audit، استقبال تعليق،
 * مسودة رد…) إلى «أحداث حية» مصنّفة حسب أقسام المخطط الهندسي الثلاثة عشر + العقل
 * المركزي، ويبني حالة كل قسم من أرقام الخادم الحقيقية. لا شبكة، لا ساعة (الزمن يُمرَّر)،
 * لا أسرار: أسطر السجل المقبولة محصورة بقائمة بادئات معروفة، وكل نص يُقصّ.
 */

import { cycleStaleWarning } from './cycleDeferral';

export type LiveModuleKey =
  | 'core' | 'owner' | 'auth' | 'agents' | 'platforms' | 'external' | 'gate' | 'automation'
  | 'backup' | 'monitor' | 'storage' | 'memory' | 'products' | 'customers';

export type LiveLevel = 'ok' | 'info' | 'warn' | 'error';

export interface LiveEventInput {
  module: LiveModuleKey;
  level: LiveLevel;
  title: string;
  text: string;
}

export interface LiveEvent extends LiveEventInput {
  id: number;
  at: string;
}

export const LIVE_MODULE_KEYS: readonly LiveModuleKey[] = Object.freeze([
  'owner', 'auth', 'agents', 'platforms', 'external', 'gate', 'automation',
  'backup', 'monitor', 'storage', 'memory', 'products', 'customers',
]);

const PLATFORM_AR: Record<string, string> = {
  facebook: 'فيسبوك', instagram: 'إنستغرام', youtube: 'يوتيوب', threads: 'ثريدز', tiktok: 'تيك توك',
  telegram: 'تيليغرام', whatsapp: 'واتساب', x: 'X', snapchat: 'سناب شات', google_business: 'Google Business',
};
export function platformAr(p: string): string { return PLATFORM_AR[String(p || '').toLowerCase()] || String(p || '—'); }

function clip(s: unknown, n = 160): string {
  return String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
}
function kv(line: string, key: string): string | null {
  const m = new RegExp(`(?:^|\\s)${key}=([^\\s]+)`).exec(line);
  return m ? m[1] : null;
}

/**
 * سطر سجل ⇒ حدث حي، أو null إن لم يكن من البادئات المعروفة (لا يُبث أي سطر عشوائي).
 */
export function classifyLogLine(raw: string): LiveEventInput | null {
  const line = clip(raw, 400);
  if (!line) return null;
  if (line.startsWith('[metrics]')) {
    if (kv(line, 'outcome') === 'deferred') return { module: 'memory', level: 'warn', title: 'مزامنة الأرقام مؤجّلة', text: 'بسبب ضغط استهلاك الخطة المجانية' };
    if (kv(line, 'outcome') === 'failed') return { module: 'memory', level: 'error', title: 'فشلت مزامنة الأرقام', text: clip(kv(line, 'issue') || kv(line, 'error')) };
    const p = kv(line, 'platform');
    if (!p) return null;
    const posts = Number(kv(line, 'posts') || 0), ok = Number(kv(line, 'withMetrics') || 0);
    const fol = kv(line, 'followers'); const err = kv(line, 'issue') || kv(line, 'error');
    const level: LiveLevel = posts > 0 && ok === 0 ? 'warn' : 'ok';
    const why = ok < posts ? describeMetricsIssue(err) : null;
    return { module: 'memory', level, title: `أرقام ${platformAr(p)}`, text: `قيست ${ok} من ${posts}${fol && fol !== '-' ? ` — ${fol} متابع` : ''}${why ? ` — ${why}` : ''}` };
  }
  if (line.startsWith('[comments]')) {
    const p = platformAr(kv(line, 'platform') || '');
    const o = kv(line, 'outcome');
    if (o === 'recovered') return { module: 'customers', level: 'ok', title: `عادت قراءة تعليقات ${p}`, text: 'الاستقبال يعمل من جديد' };
    if (o === 'failed' || o === 'still_failing') return { module: 'customers', level: 'error', title: `قراءة تعليقات ${p} متعثّرة`, text: `رمز ${clip(kv(line, 'code'), 20)} — ${clip(kv(line, 'streak'), 6)} دورات` };
    return null;
  }
  if (line.startsWith('[publish]')) {
    const p = platformAr(kv(line, 'platform') || '');
    const o = kv(line, 'outcome') || '';
    const ok = o === 'published' || o === 'scheduled' || o === 'ok';
    return { module: 'platforms', level: ok ? 'ok' : o === 'blocked' ? 'warn' : 'error', title: ok ? `نُشر على ${p}` : `تعذّر النشر على ${p}`, text: ok ? `بمعرّف حقيقي من المنصة` : `السبب: ${clip(kv(line, 'code'), 40)}` };
  }
  if (line.startsWith('[dr-backup]')) {
    const o = kv(line, 'outcome');
    if (o === 'ok') return { module: 'backup', level: 'ok', title: 'نسخة احتياطية جديدة', text: `نقطة ${clip(kv(line, 'recoveryPoint'), 20)} على Google Drive` };
    if (o === 'failed') return { module: 'backup', level: 'error', title: 'فشل النسخ الاحتياطي', text: clip(kv(line, 'reason') || kv(line, 'state'), 80) };
    if (o === 'deferred') return { module: 'backup', level: 'warn', title: 'النسخ الاحتياطي مؤجّل', text: 'ضغط الخطة المجانية (بحد أقصى 24 ساعة)' };
    return null;
  }
  if (line.startsWith('[storage]')) {
    if (line.includes('tls verify=ok')) return { module: 'storage', level: 'ok', title: 'اتصال قاعدة البيانات', text: 'مشفّر وموثّق الشهادة' };
    if (line.includes('tls verify=failed')) return { module: 'storage', level: 'error', title: 'شهادة قاعدة البيانات رُفضت', text: clip(kv(line, 'code'), 40) };
    if (line.includes('state_writes')) return { module: 'storage', level: Number(kv(line, 'fail_streak') || 0) > 0 ? 'warn' : 'info', title: 'حفظ الحالة', text: `كتابات ${kv(line, 'written') || 0} · مدموجة ${kv(line, 'coalesced') || 0}` };
    if (line.includes('outcome=recovered')) return { module: 'storage', level: 'ok', title: 'عاد الحفظ يعمل', text: 'بعد فشل مؤقت' };
    return null;
  }
  if (line.startsWith('Could not persist')) return { module: 'storage', level: 'error', title: 'فشل حفظ البيانات', text: clip(line.replace(/^Could not persist[^:]*:/, ''), 60) };
  if (line.startsWith('[commercial]')) {
    const n = kv(line, 'drafts_refreshed');
    if (n) return { module: 'customers', level: 'info', title: 'تحسين ردود منتظرة', text: `${n} مسودة أُعيدت صياغتها من بيانات المعرض` };
    return null;
  }
  if (line.startsWith('[youtube] token_refreshed')) return { module: 'external', level: 'info', title: 'تجديد رمز يوتيوب', text: 'تلقائي' };
  if (line.includes('Server] running on')) return { module: 'monitor', level: 'ok', title: 'الخادم يعمل', text: 'إقلاع ناجح' };
  if (line.includes('received SIGTERM')) return { module: 'monitor', level: 'info', title: 'تبديل نسخة الخادم', text: 'نشر جديد — حفظ ما تبقّى قبل الإغلاق' };
  return null;
}

const AUDIT_MAP: Record<string, { module: LiveModuleKey; level: LiveLevel; title: string }> = {
  commercial_draft_refreshed: { module: 'customers', level: 'info', title: 'مسودة رد أدق' },
  commercial_draft_skipped: { module: 'customers', level: 'info', title: 'لا حاجة لرد (ردّت الصفحة)' },
  commercial_qualification_cleanup: { module: 'customers', level: 'info', title: 'تنظيف المسودات' },
  commercial_followup_not_eligible: { module: 'customers', level: 'info', title: 'متابعة غير مستحقة (لا إرسال)' },
  commercial_followup_blocked_meta_window: { module: 'gate', level: 'info', title: 'متابعة محجوبة: خارج نافذة المراسلة' },
  commercial_send_mode_changed: { module: 'gate', level: 'warn', title: 'تغيير وضع الإرسال' },
  commercial_kill_switch: { module: 'gate', level: 'warn', title: 'مفتاح الإيقاف الطارئ' },
  owner_alert_sent: { module: 'owner', level: 'info', title: 'تنبيه أُرسل لك' },
  login_success: { module: 'auth', level: 'ok', title: 'دخول المالك' },
  logout: { module: 'auth', level: 'info', title: 'خروج' },
  product_created: { module: 'products', level: 'ok', title: 'منتج جديد في المخزن' },
  product_updated: { module: 'products', level: 'info', title: 'تحديث منتج' },
  product_deleted: { module: 'products', level: 'warn', title: 'حذف منتج' },
  showroom_updated: { module: 'products', level: 'info', title: 'تحديث بيانات المعرض' },
  post_created: { module: 'owner', level: 'info', title: 'محتوى جديد' },
  post_status_changed: { module: 'gate', level: 'info', title: 'تغيّر حالة منشور' },
  platform_connected: { module: 'platforms', level: 'ok', title: 'ربط منصة' },
  platform_disconnected: { module: 'platforms', level: 'warn', title: 'فصل منصة' },
  jobs_preflight_all: { module: 'automation', level: 'info', title: 'فحص مهام النشر' },
};

/** عملية audit ⇒ حدث حي. عمليات القراءة الروتينية (بحث/عرض) لا تُبث. */
export function auditToLiveEvent(action: string, detail?: string | null): LiveEventInput | null {
  const a = String(action || '').trim();
  if (!a || /search|_view|_read|_list|snapshot/.test(a)) return null;
  const hit = AUDIT_MAP[a];
  const text = clip(detail && !/^\s*[{[]/.test(String(detail)) ? detail : '', 100);
  if (hit) return { ...hit, text };
  const module: LiveModuleKey = a.startsWith('commercial') ? 'customers'
    : a.startsWith('youtube') || a.startsWith('watcher') ? 'automation'
    : a.startsWith('dr_') || a.includes('backup') ? 'backup'
    : a.includes('publish') || a.startsWith('post') ? 'platforms'
    : a.includes('product') || a.includes('showroom') ? 'products'
    : a.includes('user') || a.includes('session') || a.includes('auth') || a.includes('otp') ? 'auth'
    : a.includes('brain') || a.includes('agent') || a.includes('team') ? 'agents'
    : 'core';
  return { module, level: 'info', title: `عملية: ${a.replace(/_/g, ' ')}`, text };
}

/** مخزن أحداث دائري في الذاكرة (لا كتابة للقاعدة): الأحدث آخراً، مع منع تكرار فوري. */
export class LiveEventBuffer {
  private events: LiveEvent[] = [];
  private nextId = 1;
  constructor(private readonly max = 300) {}
  push(input: LiveEventInput, atIso: string): LiveEvent | null {
    const last = this.events[this.events.length - 1];
    if (last && last.title === input.title && last.text === input.text && Date.parse(atIso) - Date.parse(last.at) < 3000) return null;
    const ev: LiveEvent = { id: this.nextId++, at: atIso, module: input.module, level: input.level, title: clip(input.title, 80), text: clip(input.text, 160) };
    this.events.push(ev);
    if (this.events.length > this.max) this.events.splice(0, this.events.length - this.max);
    return ev;
  }
  /** الأحداث بعد معرّف (للتحديث التدريجي)، أو آخر `limit` عند البدء. */
  since(id: number, limit = 40): LiveEvent[] {
    const after = Number.isFinite(id) && id > 0 ? this.events.filter((e) => e.id > id) : this.events;
    return after.slice(-limit);
  }
  get lastId(): number { return this.nextId - 1; }
}

export type ModuleStatus = 'ok' | 'partial' | 'off';
export interface LiveModuleView {
  key: LiveModuleKey;
  status: ModuleStatus;
  metric: string;
  items: Array<{ name: string; value: string; status: ModuleStatus | 'neutral' }>;
}

export interface LiveRoomInput {
  nowMs: number;
  platforms: Array<{ id: string; connected: boolean; partial?: string | null; realConnector?: boolean; capabilities?: string[] }>;
  pendingReplies: number;
  inbound: number;
  inquiries24h: number;
  leadsOpen: number;
  products: number;
  productsInStock: number;
  publishedPosts: number;
  /** مجدول لدى المنصة بمعرّف — ليس منشوراً بعد. */
  scheduledPosts?: number;
  measured: Array<{ platform: string; ok: number; total: number }>;
  followers: Record<string, number | null>;
  sendModeApproval: boolean;
  commercialEnabled: boolean;
  youtubeAutoReply: boolean;
  youtubeCycles: number;
  youtubeLastPollAt: string | null;
  metaLastPollAt: string | null;
  metaFailing: string[];
  brainCycles: number;
  brainLastSuccessAt: string | null;
  /** العقل معطّل من الإعداد: «لم يعمل بعد» ليست عطلاً بل حالة متوقعة. */
  brainEnabled?: boolean;
  storageHealthy: boolean;
  tls: string | null;
  /** نوع التخزين: ملف محلي لا TLS له، فلا يُعدّ «اتصالاً بلا تحقق». */
  storageBackend?: string;
  persistFailStreak: number;
  writesCoalesced: number;
  writesDone: number;
  backupLevel: 'ok' | 'warning' | 'critical' | null;
  backupLastSuccessAt: string | null;
  memoryMb: number;
  memoryLimitMb?: number;
  loopLagMs?: number;
  uptimeSec: number;
  geminiEnabled: boolean;
  ownerTelegram: boolean;
  ownerEmailAlerts: boolean;
  /** مزوّد البريد مضبوط فعلاً — «مفعّل» بلا مزوّد لا يعني أن التنبيه يصل. */
  ownerEmailReady?: boolean;
  usagePressure: string;
  /** حقائق المصادقة الحقيقية (تُغذّى من الخادم) — بلا حقائق لا يُعلن القسم أخضر. */
  auth?: {
    sessionSecretSource: string;
    activeOwnerAccounts: number;
    loginEmailReady: boolean;
    revokedSessions: number;
    tokenKeyState: string | null;
  } | null;
  /** إيقاع دورتي المراقبة (لحكم «متأخرة» لا لمجرد وجود وقت سابق). */
  youtubeCadenceMs?: number | null;
  metaCadenceMs?: number | null;
}

function ago(iso: string | null, nowMs: number): string {
  const t = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(t)) return '—';
  const m = Math.max(0, Math.round((nowMs - t) / 60000));
  if (m < 1) return 'الآن';
  if (m < 60) return `قبل ${m} د`;
  const h = Math.round(m / 60);
  return h < 48 ? `قبل ${h} س` : `قبل ${Math.round(h / 24)} يوم`;
}

/** حالة الأقسام الثلاثة عشر من أرقام الخادم الحقيقية فقط. */
export function buildLiveModules(i: LiveRoomInput): Record<LiveModuleKey, LiveModuleView> {
  const eligiblePlatforms = i.platforms.filter((p) => p.realConnector !== false);
  const noConnectorPlatforms = i.platforms.filter((p) => p.realConnector === false);
  const connectedEligible = eligiblePlatforms.filter((p) => p.connected);
  const connectedPartial = i.platforms.filter((p) => p.connected && p.partial);
  const measuredOk = i.measured.reduce((a, m) => a + m.ok, 0);
  const measuredAll = i.measured.reduce((a, m) => a + m.total, 0);
  const memoryLimit = typeof i.memoryLimitMb === 'number' && i.memoryLimitMb > 0 ? i.memoryLimitMb : 512;
  const memoryPct = i.memoryMb / memoryLimit;
  const memoryStatus: ModuleStatus = memoryPct >= 0.95 ? 'off' : memoryPct >= 0.85 ? 'partial' : 'ok';
  const views: Record<string, LiveModuleView> = {};

  views.core = { key: 'core', status: i.brainLastSuccessAt ? 'ok' : 'partial', metric: `دورات العقل ${i.brainCycles}`, items: [] };

  const ownerEmailReady = i.ownerEmailReady ?? i.ownerEmailAlerts;
  const ownerChannelOk = (i.ownerEmailAlerts && ownerEmailReady) || i.ownerTelegram;
  views.owner = {
    key: 'owner',
    status: i.pendingReplies > 0 || !ownerChannelOk ? 'partial' : 'ok',
    metric: i.pendingReplies > 0 ? `${i.pendingReplies} ردود تنتظر قرارك` : ownerChannelOk ? 'لا شيء ينتظرك' : 'لا شيء ينتظرك — قناة التنبيه ناقصة',
    items: [
      { name: 'ردود بانتظار موافقتك', value: String(i.pendingReplies), status: i.pendingReplies ? 'partial' : 'ok' },
      {
        name: 'تنبيه البريد',
        value: !i.ownerEmailAlerts ? 'معطّل' : ownerEmailReady ? 'مفعّل' : 'مفعّل — بلا مزوّد بريد',
        status: !i.ownerEmailAlerts ? 'partial' : ownerEmailReady ? 'ok' : 'partial',
      },
      { name: 'تنبيه Telegram الفوري', value: i.ownerTelegram ? 'مفعّل' : 'ينقصه الربط', status: i.ownerTelegram ? 'ok' : 'partial' },
      { name: 'المحتوى المنشور', value: `${i.publishedPosts} بمعرّف حقيقي`, status: 'neutral' },
    ],
  };

  // المصادقة لا تُعلن «سليمة» بلا حقائق: الحقول الثابتة السابقة كانت تعرض «يعمل» حتى مع
  // غياب مزوّد البريد أو مفتاح تشفير الرموز.
  const auth = i.auth;
  if (!auth) {
    views.auth = { key: 'auth', status: 'partial', metric: 'حالة المصادقة غير متاحة لهذه اللقطة', items: [] };
  } else {
    const authItems: LiveModuleView['items'] = [
      { name: 'مفتاح تشفير رموز المنصات', value: auth.tokenKeyState == null ? 'غير متاح' : auth.tokenKeyState === 'valid' ? 'صالح' : auth.tokenKeyState, status: auth.tokenKeyState == null ? 'neutral' : auth.tokenKeyState === 'valid' ? 'ok' : 'off' },
      { name: 'حساب المالك النشط', value: String(auth.activeOwnerAccounts), status: auth.activeOwnerAccounts > 0 ? 'ok' : 'off' },
      { name: 'سرّ توقيع الجلسات', value: auth.sessionSecretSource === 'ephemeral' ? 'مؤقت — يُخرج الجميع عند إعادة التشغيل' : `من ${auth.sessionSecretSource}`, status: auth.sessionSecretSource === 'ephemeral' ? 'partial' : 'ok' },
      { name: 'بريد رمز الدخول', value: auth.loginEmailReady ? 'مزوّد البريد مضبوط' : 'غير مضبوط', status: auth.loginEmailReady ? 'ok' : 'off' },
      { name: 'سجل الجلسات الملغاة', value: `${auth.revokedSessions} من 500`, status: auth.revokedSessions >= 450 ? 'partial' : 'ok' },
    ];
    const authStatus: ModuleStatus = authItems.some((x) => x.status === 'off') ? 'off' : authItems.some((x) => x.status === 'partial') ? 'partial' : 'ok';
    views.auth = { key: 'auth', status: authStatus, metric: authStatus === 'ok' ? 'دخول برمز البريد + جلسات موقّعة' : 'المصادقة تحتاج إعداداً', items: authItems };
  }

  const brainOn = i.brainEnabled !== false;
  const brainOk = Boolean(i.brainLastSuccessAt);
  views.agents = {
    key: 'agents',
    status: brainOn ? (brainOk ? 'ok' : 'partial') : 'partial',
    metric: !brainOn ? 'العقل معطّل من الإعداد' : brainOk ? `آخر دورة ناجحة ${ago(i.brainLastSuccessAt, i.nowMs)}` : 'لم تكتمل دورة ناجحة بعد',
    items: ['الإدراك والمعرفة', 'الجمهور والطلب', 'الاستراتيجية والقرار', 'العروض والمبيعات', 'التعلّم والتوقيت', 'الناقد'].map((n) => ({
      name: n,
      value: !brainOn ? 'معطّل' : brainOk ? 'ضمن الفريق' : 'بانتظار دورة',
      status: !brainOn ? ('neutral' as const) : brainOk ? ('ok' as const) : ('neutral' as const),
    })),
  };

  const platformStatus: ModuleStatus = eligiblePlatforms.length === 0
    ? 'off'
    : connectedEligible.length === 0
      ? 'off'
      : connectedEligible.length < eligiblePlatforms.length || connectedPartial.length
        ? 'partial'
        : 'ok';
  views.platforms = {
    key: 'platforms',
    status: platformStatus,
    metric: `${connectedEligible.length} من ${eligiblePlatforms.length} قابلة للربط متصلة${noConnectorPlatforms.length ? ` · ${noConnectorPlatforms.length} بلا موصل` : ''} · ${i.publishedPosts} منشوراً${i.scheduledPosts ? ` · ${i.scheduledPosts} مجدولاً` : ''}`,
    items: i.platforms.map((p) => ({
      name: platformAr(p.id),
      value: p.connected
        ? (p.partial ? `متصل — ${p.partial}` : `متصل${typeof i.followers[p.id] === 'number' ? ` · ${i.followers[p.id]} متابع` : ''}`)
        : p.realConnector === false
          ? 'بلا موصل — غير متاح'
          : 'غير مربوط — يحتاج ربطك',
      status: p.connected ? (p.partial ? 'partial' : 'ok') : p.realConnector === false ? 'neutral' : 'partial',
    })),
  };

  const externalItems: LiveModuleView['items'] = [
    { name: 'Gemini AI', value: i.geminiEnabled ? 'مفعّل' : 'معطّل — النظام يعمل بدونه', status: i.geminiEnabled ? 'ok' : 'partial' },
    { name: 'Google Drive', value: i.backupLastSuccessAt ? 'مربوط' : i.backupLevel ? 'مربوط — بلا نسخة ناجحة' : 'غير مربوط', status: i.backupLastSuccessAt ? 'ok' : 'partial' },
    ...connectedPartial.map((p) => ({ name: platformAr(p.id), value: String(p.partial), status: 'partial' as const })),
  ];
  views.external = {
    key: 'external',
    status: externalItems.some((x) => x.status === 'partial') ? 'partial' : 'ok',
    metric: `Gemini ${i.geminiEnabled ? 'مفعّل' : 'معطّل'} · ${connectedPartial.length} تحتاج صلاحية`,
    items: externalItems,
  };

  views.gate = {
    key: 'gate',
    status: i.sendModeApproval ? 'ok' : 'partial',
    metric: i.sendModeApproval ? 'لا إرسال بلا موافقتك' : 'إرسال تلقائي مفعّل',
    items: [
      { name: 'وضع الإرسال', value: i.sendModeApproval ? 'موافقة المالك' : 'تلقائي', status: i.sendModeApproval ? 'ok' : 'partial' },
      { name: 'العقل التجاري', value: i.commercialEnabled ? 'مفعّل' : 'موقوف (طوارئ) — لا إرسال', status: i.commercialEnabled ? 'ok' : 'neutral' },
      { name: 'حارس الادعاءات', value: 'لا سعر/وعد غير مسجّل', status: 'ok' },
    ],
  };

  const connectedOf = (id: string) => i.platforms.find((p) => p.id === id)?.connected === true;
  const watcherAge = (lastAt: string | null, cadenceMs: number | null | undefined): { status: ModuleStatus | 'neutral'; value: string } => {
    if (!lastAt) return { status: 'partial', value: 'لم تبدأ بعد' };
    const t = Date.parse(lastAt);
    if (!Number.isFinite(t)) return { status: 'partial', value: 'وقت غير صالح' };
    const cadence = typeof cadenceMs === 'number' && cadenceMs > 0 ? cadenceMs : 15 * 60000;
    return i.nowMs - t > cadence * 3 ? { status: 'partial', value: `متأخرة ${ago(lastAt, i.nowMs)}` } : { status: 'ok', value: ago(lastAt, i.nowMs) };
  };
  const youtubeAge = watcherAge(i.youtubeLastPollAt, i.youtubeCadenceMs);
  const youtubeItem = connectedOf('youtube')
    ? { name: 'مراقب يوتيوب', value: `${i.youtubeCycles} دورة · ${youtubeAge.value}`, status: youtubeAge.status }
    : { name: 'مراقب يوتيوب', value: 'غير مربوط', status: 'neutral' as const };
  const metaConnected = connectedOf('facebook') || connectedOf('instagram');
  const metaAge = watcherAge(i.metaLastPollAt, i.metaCadenceMs);
  const metaItem = !metaConnected
    ? { name: 'مراقب فيسبوك/إنستغرام', value: 'غير مربوط', status: 'neutral' as const }
    : i.metaFailing.length
      ? { name: 'مراقب فيسبوك/إنستغرام', value: `متعثّرة: ${i.metaFailing.map(platformAr).join('، ')}`, status: 'partial' as const }
      : { name: 'مراقب فيسبوك/إنستغرام', value: metaAge.value, status: metaAge.status };
  const autoReplyItem = i.youtubeAutoReply
    ? { name: 'الرد الآلي', value: 'يعمل', status: 'ok' as const }
    : { name: 'الرد الآلي', value: 'موقوف بقرارك', status: 'neutral' as const };
  const pressureItem = { name: 'ضغط الاستهلاك', value: i.usagePressure, status: i.usagePressure === 'normal' ? ('ok' as const) : ('partial' as const) };
  const automationItems = [youtubeItem, metaItem, autoReplyItem, pressureItem];
  const anyWatcherConnected = connectedOf('youtube') || metaConnected;
  const automationNeedsAttention = automationItems.some((x) => x.status === 'partial');
  views.automation = {
    key: 'automation',
    status: anyWatcherConnected && !automationNeedsAttention ? 'ok' : 'partial',
    metric: !anyWatcherConnected ? 'لا مراقب مربوط — الربط مطلوب' : automationNeedsAttention ? 'دورة مراقبة تحتاج انتباهك' : i.youtubeAutoReply ? 'المراقبة تعمل والرد الآلي مفعّل' : 'المراقبة تعمل — الرد الآلي موقوف بقرارك',
    items: automationItems,
  };

  views.backup = {
    key: 'backup',
    status: i.backupLevel === 'ok' ? 'ok' : i.backupLevel ? 'partial' : 'off',
    metric: i.backupLevel ? `آخر نسخة ${ago(i.backupLastSuccessAt, i.nowMs)}` : 'النسخ غير مربوط — لا نسخة',
    items: [
      { name: 'حداثة النسخة', value: i.backupLevel === 'ok' ? 'ضمن 6 ساعات' : i.backupLevel ? 'متأخرة' : 'لا نسخ', status: i.backupLevel === 'ok' ? 'ok' : 'partial' },
      { name: 'المكان', value: 'Google Drive مشفّرة', status: i.backupLastSuccessAt ? 'ok' : 'neutral' },
    ],
  };

  const loopLag = typeof i.loopLagMs === 'number' ? i.loopLagMs : 0;
  const monitorStatus: ModuleStatus = i.persistFailStreak || memoryStatus === 'off'
    ? 'off'
    : i.metaFailing.length || memoryStatus === 'partial' || loopLag >= 400 || i.usagePressure !== 'normal'
      ? 'partial'
      : 'ok';
  views.monitor = {
    key: 'monitor',
    status: monitorStatus,
    metric: `الذاكرة ${i.memoryMb}/${memoryLimit} ميغا · يعمل منذ ${Math.round(i.uptimeSec / 60)} د${i.usagePressure !== 'normal' ? ` · ضغط ${i.usagePressure}` : ''}`,
    items: [
      { name: 'الخادم', value: `${i.memoryMb}/${memoryLimit} ميغا`, status: memoryStatus },
      ...(loopLag > 0 ? [{ name: 'تأخّر الحلقة', value: `${loopLag}ms`, status: loopLag >= 400 ? ('partial' as const) : ('ok' as const) }] : []),
      { name: 'قراءة التعليقات', value: i.metaFailing.length ? `متعثّرة: ${i.metaFailing.map(platformAr).join('، ')}` : 'سليمة', status: i.metaFailing.length ? 'partial' : 'ok' },
      { name: 'الحفظ', value: i.persistFailStreak ? `${i.persistFailStreak} فشل متتالٍ` : 'سليم', status: i.persistFailStreak ? 'off' : 'ok' },
      { name: 'ضغط الخطة', value: i.usagePressure, status: i.usagePressure === 'normal' ? 'ok' : 'partial' },
    ],
  };

  const backend = i.storageBackend || (i.tls === 'file' ? 'file' : 'postgres');
  const tlsOk = backend === 'file' || i.tls === 'verified';
  views.storage = {
    key: 'storage',
    status: !i.storageHealthy || i.persistFailStreak ? 'off' : tlsOk ? 'ok' : 'partial',
    metric: backend === 'file' ? 'تخزين ملف محلي — لا TLS' : i.tls === 'verified' ? 'مشفّر وموثّق الشهادة' : 'اتصال بلا تحقق من الشهادة',
    items: [
      { name: 'الاتصال', value: backend === 'file' ? 'تخزين ملف محلي' : i.tls === 'verified' ? 'TLS إلزامي' : String(i.tls || '—'), status: backend === 'file' ? 'neutral' : i.tls === 'verified' ? 'ok' : 'partial' },
      { name: 'كتابات منفّذة', value: String(i.writesDone), status: 'neutral' },
      { name: 'كتابات مدموجة (موفّرة)', value: String(i.writesCoalesced), status: 'ok' },
    ],
  };

  views.memory = {
    key: 'memory',
    status: measuredAll === 0 ? 'partial' : measuredOk < measuredAll ? 'partial' : 'ok',
    metric: measuredAll ? `${measuredOk} من ${measuredAll} منشوراً مقاساً` : 'لا منشورات للقياس بعد',
    items: i.measured.length
      ? i.measured.map((m) => ({ name: platformAr(m.platform), value: `${m.ok} / ${m.total}`, status: m.total === 0 ? 'neutral' : m.ok === m.total ? 'ok' : m.ok === 0 ? 'off' : 'partial' }))
      : [{ name: 'سجل الأداء', value: 'لا منشورات للقياس بعد', status: 'neutral' }],
  };

  views.products = {
    key: 'products',
    status: i.products > 0 ? 'ok' : 'off',
    metric: `${i.products} منتجاً · المتوفر ${i.productsInStock}`,
    items: [
      { name: 'المنتجات', value: String(i.products), status: i.products > 0 ? 'ok' : 'neutral' },
      { name: 'المتوفر', value: String(i.productsInStock), status: i.products > 0 ? 'ok' : 'neutral' },
    ],
  };

  views.customers = {
    key: 'customers',
    status: i.metaFailing.length ? 'partial' : 'ok',
    metric: `${i.inbound} تعليقاً ورسالة · ${i.inquiries24h} استفساراً آخر 24 ساعة`,
    items: [
      { name: 'الوارد من المنصات', value: String(i.inbound), status: 'neutral' },
      { name: 'استفسارات آخر 24 ساعة', value: String(i.inquiries24h), status: 'neutral' },
      { name: 'زبائن محتملون مفتوحون', value: String(i.leadsOpen), status: 'neutral' },
      { name: 'ردود جاهزة', value: `${i.pendingReplies} بانتظارك`, status: i.pendingReplies ? 'partial' : 'ok' },
    ],
  };
  return views as Record<LiveModuleKey, LiveModuleView>;
}

// -----------------------------------------------------------------------------
// رؤى حية (الإصدار 2): كل ما يقرؤه المشروع عن زبائنه ومنشوراته — من السجلات الحقيقية فقط.
// -----------------------------------------------------------------------------
// -----------------------------------------------------------------------------
// حقيقة المراقبة (Phase 14): تمييز «صفر حقيقي» عن «قراءة متوقفة/صلاحية ناقصة/مراقب معطّل».
// مصدر واحد صافٍ يستهلكه الخادم والاختبار، فلا يُعرض صفر مضلّل بلا سبب.
// -----------------------------------------------------------------------------
export type MonitoringState = 'healthy' | 'stale_read' | 'no_data' | 'read_permission_missing' | 'watcher_disabled' | 'disconnected';

export interface MonitoringInput {
  platform: string;
  connected: boolean;
  providerVerified: boolean;
  watcherActive: boolean;
  /** آخر قراءة ناجحة من المزوّد (ISO) — آخر دورة سحب نجحت. */
  lastReadAt: string | null;
  /** آخر وقت استُقبل فيه حدث جديد فعلاً (ISO). */
  lastNewEventAt: string | null;
  /** رمز خطأ المزوّد الأخير (190/102/10/403 = صلاحية/تفويض). */
  lastErrorCode?: string | number | null;
}

export interface MonitoringRow {
  platform: string;
  label: string;
  state: MonitoringState;
  watcherActive: boolean;
  lastReadAt: string | null;
  lastNewEventAt: string | null;
  readAgeMinutes: number | null;
  reasonAr: string;
}

/** قراءة أقدم من 30 دقيقة لا تُؤكّد المراقبة الآن (المراقبون يقرؤون كل 5 دقائق داخل النافذة). */
export const MONITORING_STALE_READ_MS = 30 * 60 * 1000;

const PERMISSION_CODES = new Set(['190', '102', '10', '403', 'OAuthException', 'ACCESS_TOKEN_EXPIRED', 'PERMISSION_DENIED']);

const hoursOrDays = (ms: number): string => {
  const h = Math.floor(ms / 3600000);
  if (h < 1) return `${Math.max(1, Math.floor(ms / 60000))} دقيقة`;
  if (h < 48) return `${h} ساعة`;
  return `${Math.floor(h / 24)} يوماً`;
};

/**
 * يحكم حالة مراقبة منصة واحدة من أدلة حقيقية فقط. الترتيب مهم: الانقطاع/التفويض قبل
 * التعطّل، والتعطّل قبل قدم القراءة، لأن السبب الأقرب للمالك يجب أن يُعلن أولاً.
 * `sleeping` يمنع اعتبار توقّف المراقبة الليلي «عطلاً» (المراقبون يُوقَفون عمداً خارج النافذة).
 */
export function deriveMonitoringState(input: MonitoringInput, nowMs: number, opts: { sleeping?: boolean } = {}): MonitoringRow {
  const label = platformAr(input.platform);
  const readMs = input.lastReadAt ? Date.parse(input.lastReadAt) : NaN;
  const readAgeMinutes = Number.isFinite(readMs) ? Math.max(0, Math.round((nowMs - readMs) / 60000)) : null;
  const newMs = input.lastNewEventAt ? Date.parse(input.lastNewEventAt) : NaN;
  const sinceNew = Number.isFinite(newMs) ? `آخر حدث جديد قبل ${hoursOrDays(nowMs - newMs)}` : 'لا حدث جديد مسجَّل بعد';
  const base = { platform: input.platform, label, watcherActive: input.watcherActive, lastReadAt: input.lastReadAt, lastNewEventAt: input.lastNewEventAt, readAgeMinutes };
  const sleeping = opts.sleeping === true;
  if (!input.connected || !input.providerVerified) {
    return { ...base, state: 'disconnected', reasonAr: `${label}: غير مربوط أو غير موثّق — لا قراءة ولا استقبال.` };
  }
  if (!input.watcherActive) {
    return { ...base, state: 'watcher_disabled', reasonAr: `${label}: المراقبة متوقفة${sleeping ? ' مؤقتاً (خارج نافذة العمل)' : ' (معطّلة)'} — لا قراءة جديدة.` };
  }
  const code = input.lastErrorCode == null ? '' : String(input.lastErrorCode);
  if (code && PERMISSION_CODES.has(code)) {
    return { ...base, state: 'read_permission_missing', reasonAr: `${label}: صلاحية القراءة مرفوضة من المزوّد (${code}) — يلزم إعادة الربط.` };
  }
  // رمز فشل غير صلاحي (آخر محاولة قراءة فشلت) ⇒ لا ندّعي قراءة سليمة حديثة.
  if (code) {
    return { ...base, state: 'stale_read', reasonAr: `${label}: آخر قراءة فشلت (${code}) — البيانات قد تكون قديمة.` };
  }
  if (!Number.isFinite(readMs)) {
    return { ...base, state: 'no_data', reasonAr: `${label}: لا قراءة ناجحة بعد — لا يمكن تأكيد وجود تفاعلات.` };
  }
  if (nowMs - readMs > MONITORING_STALE_READ_MS && !sleeping) {
    return { ...base, state: 'stale_read', reasonAr: `${label}: آخر قراءة ناجحة قبل ${hoursOrDays(nowMs - readMs)} — المراقبة غير مؤكدة الآن.` };
  }
  return { ...base, state: 'healthy', reasonAr: `${label}: القراءة سليمة${sleeping ? ' (نائم الآن، يستأنف عند الفتح)' : ''} · ${sinceNew}.` };
}

export function buildMonitoring(rows: MonitoringInput[] | undefined, nowMs: number, opts: { sleeping?: boolean } = {}): MonitoringRow[] {
  return (rows || []).filter((r) => r && r.platform).map((r) => deriveMonitoringState(r, nowMs, opts));
}

export interface LiveInsightsInput {
  nowMs: number;
  comments: Array<{ createdAt?: string; platform?: string; kind?: string; text?: string; backfill?: boolean; classification?: { intent?: string; topic?: string; isBusinessInquiry?: boolean } }>;
  leads: Array<{ interestedProductName?: string | null; archived?: boolean; stage?: string }>;
  publishRecords: Array<{ platform?: string; state?: string; simulated?: boolean; providerPostId?: string; externalVideoId?: string; createdAt?: string; publishedAt?: string }>;
  /** حالة مراقبة كل منصة (اختيارية) — تُعرض مع «0 تفاعل» لتفسير السبب بصدق. */
  monitoring?: MonitoringInput[];
  sleeping?: boolean;
}

export interface LiveInsights {
  /** تعليقات/رسائل واردة لكل ساعة من آخر 24 ساعة (الأقدم أولاً). */
  hourly24: number[];
  /** الاستفسارات التجارية لكل ساعة من آخر 24 ساعة. */
  hourlyInquiries24: number[];
  intents: Array<{ key: string; label: string; count: number }>;
  topics: Array<{ key: string; label: string; count: number }>;
  byPlatform: Array<{ platform: string; label: string; total: number; last24h: number }>;
  topProducts: Array<{ name: string; count: number }>;
  /** منشورة فعلاً بمعرّف حقيقي (فريدة لكل معرّف) · مجدولة لدى المنصة · فاشلة. */
  publish: Array<{ platform: string; label: string; published: number; scheduled: number; failed: number }>;
  latestComments: Array<{ platform: string; label: string; intent: string; text: string; at: string }>;
  /** وقت آخر تفاعل حقيقي مخزَّن (أي فترة) — يميّز «لا تفاعل اليوم» عن «الاستقبال متوقف». */
  lastInboundAt: string | null;
  /** عدد التفاعلات المخزَّنة كلها (النوايا والمواضيع تُحسب عليها، لا على 24 ساعة). */
  storedTotal: number;
  leadStages: Array<{ key: string; count: number }>;
  /** حالة مراقبة كل منصة — تفسير صادق لـ«0 تفاعل» (قراءة سليمة/متوقفة/صلاحية/منقطع). */
  monitoring: MonitoringRow[];
}

const INTENT_AR: Record<string, string> = { business_inquiry: 'استفسار تجاري', question: 'سؤال', praise: 'مدح', complaint: 'شكوى', spam: 'سبام', other: 'أخرى' };
const TOPIC_AR: Record<string, string> = { price: 'السعر', installment: 'التقسيط', installment_terms: 'شروط التقسيط', availability: 'التوفر', location: 'الموقع', hours: 'الدوام', delivery: 'التوصيل', warranty: 'الضمان', contact: 'التواصل' };

function intentOf(c: LiveInsightsInput['comments'][number]): string {
  const k = c.classification || {};
  if (k.isBusinessInquiry === true || k.intent === 'business_inquiry') return 'business_inquiry';
  return String(k.intent || 'other');
}

export function buildLiveInsights(i: LiveInsightsInput): LiveInsights {
  const hourMs = 3600000;
  const start = i.nowMs - 24 * hourMs;
  const hourly24 = new Array(24).fill(0);
  const hourlyInquiries24 = new Array(24).fill(0);
  const intents = new Map<string, number>();
  const topics = new Map<string, number>();
  const plat = new Map<string, { total: number; last24h: number }>();
  const real = (i.comments || []).filter((c) => c && !c.backfill);
  for (const c of real) {
    const t = Date.parse(String(c.createdAt || ''));
    const intent = intentOf(c);
    intents.set(intent, (intents.get(intent) || 0) + 1);
    const topic = String(c.classification?.topic || '');
    if (topic && TOPIC_AR[topic]) topics.set(topic, (topics.get(topic) || 0) + 1);
    const p = String(c.platform || 'other');
    const cur = plat.get(p) || { total: 0, last24h: 0 };
    cur.total += 1;
    if (Number.isFinite(t) && t >= start && t <= i.nowMs) {
      cur.last24h += 1;
      const idx = Math.min(23, Math.max(0, Math.floor((t - start) / hourMs)));
      hourly24[idx] += 1;
      if (intent === 'business_inquiry') hourlyInquiries24[idx] += 1;
    }
    plat.set(p, cur);
  }
  const products = new Map<string, number>();
  const stages = new Map<string, number>();
  for (const l of i.leads || []) {
    if (!l || l.archived) continue;
    const n = String(l.interestedProductName || '').trim();
    if (n) products.set(n, (products.get(n) || 0) + 1);
    const s = String(l.stage || 'NEW');
    stages.set(s, (stages.get(s) || 0) + 1);
  }
  // تدقيق 2026-10-26: «منشور فعلاً» = حالة published بمعرّف حقيقي، **فريد لكل معرّف** (لا يُعدّ
  // سجلّان للمنشور نفسه مرتين)، والمجدول لدى المنصة يُعدّ وحده — لا يُخلط بالمنشور.
  const pub = new Map<string, { published: Set<string>; scheduled: Set<string>; failed: number }>();
  for (const r of i.publishRecords || []) {
    if (!r || r.simulated) continue;
    const p = String(r.platform || 'other');
    const cur = pub.get(p) || { published: new Set<string>(), scheduled: new Set<string>(), failed: 0 };
    const id = String(r.externalVideoId || r.providerPostId || '');
    if (id && r.state === 'published') { cur.published.add(id); cur.scheduled.delete(id); }
    else if (id && r.state === 'scheduled' && !cur.published.has(id)) cur.scheduled.add(id);
    else if (r.state === 'failed') cur.failed += 1;
    pub.set(p, cur);
  }
  const sorted = <T,>(m: Map<string, T>, f: (k: string, v: T) => any, by: (x: any) => number) => [...m.entries()].map(([k, v]) => f(k, v)).sort((a, b) => by(b) - by(a));
  const latestComments = real
    .slice()
    .sort((a, b) => Date.parse(String(b.createdAt || '')) - Date.parse(String(a.createdAt || '')))
    .slice(0, 8)
    .map((c) => ({ platform: String(c.platform || ''), label: platformAr(String(c.platform || '')), intent: INTENT_AR[intentOf(c)] || 'تفاعل', text: clip(c.text, 110), at: String(c.createdAt || '') }));
  return {
    hourly24,
    hourlyInquiries24,
    intents: sorted(intents, (k, v) => ({ key: k, label: INTENT_AR[k] || k, count: v }), (x) => x.count),
    topics: sorted(topics, (k, v) => ({ key: k, label: TOPIC_AR[k] || k, count: v }), (x) => x.count).slice(0, 8),
    byPlatform: sorted(plat, (k, v) => ({ platform: k, label: platformAr(k), total: v.total, last24h: v.last24h }), (x) => x.total),
    topProducts: sorted(products, (k, v) => ({ name: clip(k, 60), count: v }), (x) => x.count).slice(0, 6),
    publish: sorted(pub, (k, v) => ({ platform: k, label: platformAr(k), published: v.published.size, scheduled: v.scheduled.size, failed: v.failed }), (x) => x.published),
    latestComments,
    lastInboundAt: latestComments[0]?.at || null,
    storedTotal: real.length,
    leadStages: sorted(stages, (k, v) => ({ key: k, count: v }), (x) => x.count),
    monitoring: buildMonitoring(i.monitoring, i.nowMs, { sleeping: i.sleeping === true }),
  };
}

// -----------------------------------------------------------------------------
// تدقيق 2026-10-26 (#3): دورات 24/7 من مصدرها الحقيقي — الإيقاع الفعلي (مع مضاعف ضغط
// الخطة)، عدد الدورات، التأجيل وسببه، والتأخّر — بدل نصوص إيقاع ثابتة في الواجهة.
// -----------------------------------------------------------------------------

export type LiveCycleStatus = 'ok' | 'late' | 'deferred' | 'paused' | 'never';
export interface LiveCycleInput {
  key: string;
  label: string;
  cadenceMs: number | null;
  lastRunAt: string | null;
  cycles?: number | null;
  active: boolean;
  deferred?: boolean;
  deferredReason?: string | null;
  /** سبب التوقف حين يكون غير نشط (قرار المالك/إعداد). */
  pausedReason?: string | null;
}
export interface LiveCycleView {
  key: string;
  label: string;
  cadenceMs: number | null;
  lastRunAt: string | null;
  nextDueAt: string | null;
  cycles: number | null;
  status: LiveCycleStatus;
  note: string | null;
}

/** حالة كل دورة: متأخرة = فاتتها أكثر من دورتين (منطق /api/health نفسه). */
export function buildLiveCycles(rows: LiveCycleInput[], nowMs: number): LiveCycleView[] {
  return rows.map((r) => {
    const cadence = typeof r.cadenceMs === 'number' && r.cadenceMs > 0 ? r.cadenceMs : null;
    const t = r.lastRunAt ? Date.parse(r.lastRunAt) : NaN;
    const nextDueAt = cadence && Number.isFinite(t) ? new Date(t + cadence).toISOString() : null;
    let status: LiveCycleStatus = 'ok';
    let note: string | null = null;
    if (!r.active) { status = 'paused'; note = r.pausedReason || 'موقوفة بقرارك'; }
    else if (r.deferred) { status = 'deferred'; note = clip(r.deferredReason || 'مؤجّلة لحماية الخطة المجانية', 120); }
    else if (!Number.isFinite(t)) { status = 'never'; note = 'لم تُنفَّذ دورة منذ الإقلاع بعد'; }
    else if (cadence) {
      const w = cycleStaleWarning(r.lastRunAt, cadence, nowMs);
      if (w.stale) { status = 'late'; note = `فاتتها ~${w.missedCycles} دورات`; }
    }
    return { key: r.key, label: r.label, cadenceMs: cadence, lastRunAt: Number.isFinite(t) ? new Date(t).toISOString() : null, nextDueAt, cycles: typeof r.cycles === 'number' ? r.cycles : null, status, note };
  });
}

/** رموز أخطاء Graph/المنصات ⇒ عربية مفهومة («10x11» = الرمز 10 على 11 منشوراً). */
const GRAPH_CODE_AR: Record<string, string> = {
  '10': 'ينقص إذن الإحصاءات', '200': 'ينقص إذن', '190': 'انتهت صلاحية الرمز — أعد الربط',
  '4': 'حد الطلبات', '17': 'حد الطلبات', '32': 'حد الطلبات', '613': 'حد الطلبات',
  '100': 'منشور محذوف أو غير متاح', '803': 'منشور غير موجود', '1': 'خطأ مؤقت من المنصة', '2': 'خطأ مؤقت من المنصة',
};
export function describeMetricsIssue(issue: string | null | undefined): string | null {
  const raw = String(issue || '').trim();
  if (!raw || raw === '-') return null;
  const parts = raw.split(',').map((x) => x.trim()).filter(Boolean).slice(0, 3).map((p) => {
    const m = /^([A-Za-z0-9_]+)(?:\/\d+)?x(\d+)$/.exec(p);
    if (!m) return clip(p, 40);
    const ar = GRAPH_CODE_AR[m[1]] || `رمز ${m[1]}`;
    return `${ar} (${m[2]} منشوراً · ${p})`;
  });
  return parts.join('، ');
}
