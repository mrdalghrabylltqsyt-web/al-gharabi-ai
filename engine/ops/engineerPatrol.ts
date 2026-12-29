/**
 * دورية المهندس المشرف (2026-10-26) — منطق صافٍ قابل للاختبار.
 *
 * العنكبوت لا ينتظر العطل: يتجوّل بلا توقف على أقسام المشروع الأربعة عشر (المركز + الثلاثة
 * عشر)، يقف عند كل قسم ويفحص كل ما بُني فيه من أول يوم، ثم ينتقل للذي يليه. كل فحص:
 *   - يقرأ حقيقة واحدة من حالة الخادم (تُجمع في `PatrolFacts` من الذاكرة — بلا شبكة ولا حصة)،
 *   - يحكم: سليم / تحذير / عطل / غير متاح،
 *   - ويحمل «معرفته»: لماذا يهم، وماذا يُفعل — فيكون التقرير تشخيصاً لا رقماً.
 * ويتنبأ بالثغرات قبل أن تكبر: يقيس نمو كل مجموعة بيانات ويقدّر متى تبلغ سقفها (حيث يُقصّ
 * الأقدم بصمت عند التحميل)، ونمو الذاكرة.
 *
 * لا شيء هنا يغيّر الحالة. الإصلاح (إن وُجد له إجراء آمن) يمر عبر كتيّب المهندس.
 */
import type { EngineerModule } from './siteEngineer';

export type CheckStatus = 'ok' | 'warn' | 'fail' | 'skip';
export interface CheckResult {
  id: string;
  module: EngineerModule;
  label: string;
  status: CheckStatus;
  detail: string;
  /** المعرفة: لماذا يهم هذا الفحص. */
  why: string;
  /** المعرفة: ما العمل إن لم يكن سليماً. */
  advice: string | null;
  /** إصلاح آمن متاح في كتيّب المهندس (إن وُجد). */
  repair?: string | null;
}
export interface ModuleInspection { module: EngineerModule; at: string; status: CheckStatus; counts: { ok: number; warn: number; fail: number; skip: number }; checks: CheckResult[] }

/** ترتيب التجوال: مسار متصل يدور حول العقل (يبدأ وينتهي عند المركز). */
export const PATROL_ORDER: readonly EngineerModule[] = Object.freeze([
  'core', 'owner', 'auth', 'agents', 'platforms', 'gate', 'automation', 'backup', 'monitor', 'storage', 'memory', 'external', 'products', 'customers',
]);

/** سقوف المجموعات عند التحميل (server.ts — normalizePersistedState): ما يتجاوزها يُقصّ الأقدم بصمت. */
export const COLLECTION_CAPS: Readonly<Record<string, number>> = Object.freeze({
  socialComments: 10000, notifications: 10000, webhookEvents: 10000, providerEvents: 10000,
  socialReplies: 5000, socialEscalations: 5000, socialApprovals: 5000, publishRecords: 5000,
  performanceRecords: 20000, products: 1000, posts: 1000, conversations: 1000,
  telegramUpdateIds: 20000, facebookEventIds: 20000, instagramEventIds: 20000, youtubeCommentIds: 20000, youtubeOperationKeys: 20000,
  marketingDecisions: 2000, strategiesTested: 2000,
});
export const COLLECTION_AR: Record<string, string> = {
  socialComments: 'التعليقات والرسائل', notifications: 'الإشعارات', webhookEvents: 'أحداث webhook', providerEvents: 'أحداث المزوّد',
  socialReplies: 'الردود', socialEscalations: 'التصعيدات', socialApprovals: 'الموافقات', publishRecords: 'سجل النشر',
  performanceRecords: 'سجل الأداء', products: 'المنتجات', posts: 'المحتوى', conversations: 'المحادثات',
  telegramUpdateIds: 'معرّفات تيليغرام', facebookEventIds: 'معرّفات فيسبوك', instagramEventIds: 'معرّفات إنستغرام',
  youtubeCommentIds: 'معرّفات تعليقات يوتيوب', youtubeOperationKeys: 'مفاتيح عمليات يوتيوب', marketingDecisions: 'قرارات التسويق', strategiesTested: 'الاستراتيجيات المجرّبة',
};

export interface PatrolFacts {
  nowMs: number;
  uptimeSec: number;
  // core
  cycleHealthy: boolean | null; staleCycleNames: string[];
  legacyErpEnabled: boolean;
  unhandledRejections: number; unhandledRejectionsDelta: number;
  liveEventsBuffered: number;
  /** سجل الأعطال الحقيقية (500/استثناء/انهيار شاشة/رفض مزوّد/بطء) — المفتوح منها. */
  defectsOpen: number; defectsCritical: number; defectsTopTitle: string | null;
  /** الفحص الاستباقي للشاشات (آخر جولة) + التوقعات. */
  probeTotal: number; probeFailed: number; probeSlow: number; probeAgeMin: number | null; probeFailedLabels: string[];
  forecastsCritical: number; forecastsWarning: number; forecastTop: string | null;
  // owner
  pendingDrafts: number; oldestPendingDraftAt: string | null;
  unreadCritical: number; oldestUnreadCriticalAt: string | null;
  ownerEmailReady: boolean; ownerTelegramReady: boolean; ownerAlertsEnabled: boolean;
  // auth
  ownerAccounts: number; activeOwnerAccounts: number;
  sessionSecretSource: string;
  revokedSessions: number;
  loginEmailReady: boolean;
  // agents
  brainEnabled: boolean; brainLastStatus: string | null; brainLastError: string | null; brainLastSuccessAt: string | null; brainLastCompletedAt: string | null; brainCadenceMs: number;
  brainMemoryRecords: number; brainMemoryCap: number | null;
  // platforms
  platforms: Array<{ id: string; connected: boolean; providerVerified: boolean; expiresAt: string | null; tokenReadable: boolean | null; /** يُجدَّد آلياً بحارس الرموز (لا يحتاج المالك). */ autoRenew?: boolean }>;
  reauthUnread: number;
  publishFailed24h: number; publishOk24h: number;
  // gate
  sendModeAuto: boolean; commercialEnabled: boolean;
  expiredPendingDrafts: number;
  // automation
  schedulers: Array<{ key: string; label: string; expected: boolean; armed: boolean }>;
  jobsOverdue: number; jobsFailed24h: number;
  // backup
  driveAuthorized: boolean;
  /** Google رفض رمز التفويض المخزَّن: رمز «موجود» لكنه غير صالح — لا يصلحها التكرار. */
  driveReauthNeeded?: boolean;
  driveAuthReason?: string | null;
  backupLevel: 'ok' | 'warning' | 'critical' | null; backupConsecutiveFailures: number; backupLastError: string | null;
  // monitor
  memoryMb: number; limitMb: number; memorySlopeMbPerHour: number | null;
  loopLagMs: number; loopLagMaxMs: number;
  usageLevel: string;
  // storage
  storageReady: boolean; storageBackend: string; tls: string | null; persistFailStreak: number; writesRequested: number; writesDone: number;
  // memory (analytics)
  metricsLastRunAt: string | null; metricsIntervalMs: number;
  measured: Array<{ platform: string; ok: number; total: number; issue: string | null }>;
  // external
  geminiConfigured: boolean; geminiVerified: string | null; geminiUsed: number; geminiLimit: number;
  youtubeQuotaPercent: number | null; youtubeQuotaExhausted: boolean;
  // products
  products: number; productsBadPrice: number; productsNoName: number; installmentPlans: number;
  showroomName: boolean;
  // customers
  lastInboundAt: Record<string, string | null>;
  escalationsOpen: number; oldestOpenEscalationAt: string | null;
  // فروع إضافية (2026-10-26 #2)
  tokenKeyState: string | null;
  draftsExpiringSoon: number;
  unreadNotifications: number;
  brainPersistFailures: number; brainStaleLockRecoveries: number;
  heapMb: number;
  watcherErrors: { youtube: number; meta: number };
  lastWebhookAt: Record<string, string | null>;
  staleOpenLeads: number; openLeads: number;
  productsNoImage: number; productsStockMismatch: number;
  telegramBotReady: boolean; emailProviderReady: boolean;
  audienceKnown: Record<string, boolean>;
  performanceRecords: number;
  // ترقية المهندس 2026-10-29 (اختيارية: غيابها = «غير متاح» لا عطل)
  /** الحارس الأمني: مستوى الخطر، الحظر القائم، أحداث 24 ساعة بنوعها. */
  security?: { level: 'calm' | 'probing' | 'attack'; activeBlocks: number; last24h: Record<string, number>; forgedWebhooks1h: number; lastHourScore: number } | null;
  /** آخر جولة كناري للحرّاس. */
  guards?: { total: number; failed: number; failedLabels: string[]; ageMin: number | null } | null;
  /** آخر فحص خارجي للحافة. */
  edge?: { worst: string; details: string[]; remedy: string | null; ageMin: number | null } | null;
  /** كل حصة مجانية مع تنبؤ نهاية الشهر. */
  plans?: { status: 'ok' | 'warn' | 'fail' | 'skip'; details: string[]; worstDetail: string } | null;
  /** حجم القاعدة الحقيقي مقابل سقف الخطة. */
  storageSize?: { status: 'ok' | 'warn' | 'fail' | 'skip'; detail: string; advice: string | null } | null;
  /** ثغرات مكتبات الإنتاج التي بُنيت بها النسخة الحية (لقطة زمن البناء). */
  deps?: { ok: boolean; at: string; critical: number; high: number; moderate: number; top: string[]; error: string | null } | null;
  // capacity (حجم كل مجموعة + معدّل نموها اليومي المقيس)
  collections: Array<{ key: string; size: number; growthPerDay: number | null }>;
  /**
   * الإشارات التجارية (اختيارية): هل المال والمخزون والسعر موصولة فعلاً بالعقل؟
   * غيابها = «غير متاح» لا عطل، حتى لا يتلوّن المشروع لأجل قياس لم يبدأ.
   */
  commercial?: {
    salesMonth: number;
    netProfitStatus: 'verified' | 'incomplete';
    priceNeedsApproval: number;
    outOfStock: number;
    campaignsSpendNoSales: number;
    journeyVerdict: 'ready' | 'unverified' | 'blocked';
    journeyBlockedStages: string[];
    journeyProductName: string | null;
  } | null;
}

const H = 3600000, D = 86400000;
const ageMs = (iso: string | null | undefined, now: number) => { const t = iso ? Date.parse(iso) : NaN; return Number.isFinite(t) ? now - t : null; };
const ageText = (ms: number | null) => (ms == null ? '—' : ms < H ? `${Math.max(1, Math.round(ms / 60000))} د` : ms < 2 * D ? `${Math.round(ms / H)} س` : `${Math.round(ms / D)} يوم`);
const PLATFORM_AR: Record<string, string> = { facebook: 'فيسبوك', instagram: 'إنستغرام', youtube: 'يوتيوب', threads: 'ثريدز', tiktok: 'تيك توك', telegram: 'تيليغرام', whatsapp: 'واتساب', x: 'X', snapchat: 'سناب شات', google_business: 'Google Business' };
const pa = (p: string) => PLATFORM_AR[p] || p;

type Check = (f: PatrolFacts) => Omit<CheckResult, 'module'>;
const c = (id: string, label: string, why: string, judge: (f: PatrolFacts) => { status: CheckStatus; detail: string; advice?: string | null; repair?: string | null }): Check =>
  (f) => { const r = judge(f); return { id, label, why, status: r.status, detail: r.detail, advice: r.status === 'ok' || r.status === 'skip' ? null : (r.advice ?? null), repair: r.repair ?? null }; };

/** قاعدة المعرفة: كل فحوص كل قسم. */
export const PATROL_CHECKS: Readonly<Record<EngineerModule, Check[]>> = Object.freeze({
  core: [
    c('core.events', 'تدفق الأحداث الحية', 'غرفة بلا أحداث جديدة طويلاً قد تعني أن مصادر البث توقفت.', (f) => f.liveEventsBuffered > 0 ? { status: 'ok', detail: `${f.liveEventsBuffered} حدثاً منذ الإقلاع` } : f.uptimeSec > 1800 ? { status: 'warn', detail: 'لا حدث منذ الإقلاع', advice: 'تحقق أن الدورات تعمل (نبض الدورات)' } : { status: 'ok', detail: 'أقلع حديثاً' }),
    c('core.cycles', 'كل الدورات النشطة في موعدها', 'توقف دورة بصمت يعني أن جزءاً من المشروع مات دون أن يُرى.', (f) => f.cycleHealthy == null ? { status: 'skip', detail: 'غير متاح' } : f.cycleHealthy ? { status: 'ok', detail: 'لا دورة متأخرة' } : { status: 'fail', detail: `متأخرة: ${f.staleCycleNames.join('، ')}`, advice: 'المهندس يعيد تسليحها تلقائياً — إن بقيت راجع تقريره', repair: 'cycles' }),
    c('core.scope', 'عزل أسطح ERP القديمة', 'النطاق المعلن سوشيال + AI + تسويق؛ فتح الأسطح القديمة يكشف مسارات غير مختبرة.', (f) => f.legacyErpEnabled ? { status: 'warn', detail: 'GHARABI_ENABLE_LEGACY_ERP_SCOPE مفعّل', advice: 'أعده إلى false ما لم تقرّر غير ذلك صراحة' } : { status: 'ok', detail: 'معزولة (404 قبل المصادقة)' }),
    c('core.rejections', 'وعود غير معالَجة', 'خطأ غير ملتقط قد يترك عملية في حالة غير معروفة.', (f) => f.unhandledRejectionsDelta > 0 ? { status: 'warn', detail: `${f.unhandledRejectionsDelta} جديدة منذ الجولة السابقة (المجموع ${f.unhandledRejections})`, advice: 'راجع سجل Render عند هذا الوقت لمعرفة المسار' } : { status: 'ok', detail: `لا جديد (المجموع منذ الإقلاع ${f.unhandledRejections})` }),
    c('core.defects', 'أعطال حقيقية وقعت فعلاً', 'هذا ما يراه المالك والزبون: طلب فشل، شاشة انهارت، مزوّد رفض. الإعدادات السليمة لا تعني أن شيئاً لم ينكسر.', (f) => f.defectsCritical > 0 ? { status: 'fail', detail: `${f.defectsCritical} حرج من ${f.defectsOpen} مفتوحاً${f.defectsTopTitle ? ` — أخطرها: ${f.defectsTopTitle}` : ''}`, advice: 'افتح تبويب «الأعطال الحقيقية»: لكل عطل تشخيصه وعلاجه ومن يملكه' } : f.defectsOpen > 0 ? { status: 'warn', detail: `${f.defectsOpen} مفتوحاً${f.defectsTopTitle ? ` — ${f.defectsTopTitle}` : ''}`, advice: 'راجع تبويب «الأعطال الحقيقية»' } : { status: 'ok', detail: 'لا عطل حقيقي مفتوح' }),
    c('core.probes', 'شاشات المالك تفتح فعلاً', 'المهندس يفتح كل شاشة رئيسية كل 10 دقائق بالمسار الحقيقي — شاشة تفشل هنا ستفشل أمامك.', (f) => f.probeTotal === 0 ? { status: 'skip', detail: f.probeAgeMin == null ? 'أول جولة بعد 3 دقائق من الإقلاع' : '—' } : f.probeFailed ? { status: 'fail', detail: `${f.probeFailed} من ${f.probeTotal} تفشل: ${f.probeFailedLabels.join('، ')}`, advice: 'دخلت سجل الأعطال الحقيقية — المهندس يعالجها أو يحيلها لمهندس الكود' } : f.probeSlow ? { status: 'warn', detail: `${f.probeSlow} بطيئة من ${f.probeTotal}`, advice: 'راجع «الاستباقي» لمعرفة المسار البطيء' } : { status: 'ok', detail: `${f.probeTotal}/${f.probeTotal} تعمل${f.probeAgeMin != null ? ` · قبل ${f.probeAgeMin} د` : ''}` }),
    c('core.forecasts', 'ما سيقع إن لم يُفعل شيء', 'التوقعات تنذر قبل الوقوع: رمز ينتهي، حصة تنفد، ذاكرة تمتلئ، عطل يتصاعد.', (f) => f.forecastsCritical ? { status: 'fail', detail: `${f.forecastsCritical} توقع حرج${f.forecastTop ? ` — ${f.forecastTop}` : ''}`, advice: 'افتح «الاستباقي»: لكل توقع الإجراء قبل الوقوع' } : f.forecastsWarning ? { status: 'warn', detail: `${f.forecastsWarning} تحذير${f.forecastTop ? ` — ${f.forecastTop}` : ''}`, advice: 'افتح «الاستباقي»' } : { status: 'ok', detail: 'لا شيء متوقع خلال الأيام القادمة' }),
    c('core.uptime', 'استقرار العملية', 'إعادة التشغيل المتكررة تعني انهياراً أو نفاد ذاكرة.', (f) => f.uptimeSec < 300 ? { status: 'warn', detail: `أقلع منذ ${Math.round(f.uptimeSec / 60)} د`, advice: 'طبيعي بعد النشر؛ إن تكرر بلا نشر فهو انهيار — راجع سجل Render' } : { status: 'ok', detail: `يعمل منذ ${ageText(f.uptimeSec * 1000)}` }),
  ],
  owner: [
    c('owner.backlog', 'تراكم الإشعارات غير المقروءة', 'مئات الإشعارات غير المقروءة تُغرق الجديد المهم.', (f) => f.unreadNotifications > 500 ? { status: 'warn', detail: `${f.unreadNotifications} غير مقروء`, advice: '«تعليم كل الإشعارات كمقروءة» من مركز السيطرة بعد مراجعتها' } : { status: 'ok', detail: `${f.unreadNotifications} غير مقروء` }),
    c('owner.pending', 'ردود تنتظر قرارك', 'رد جاهز لا يُرسل يعني زبوناً ينتظر.', (f) => { const a = ageMs(f.oldestPendingDraftAt, f.nowMs); return f.pendingDrafts === 0 ? { status: 'ok', detail: 'لا شيء ينتظر' } : a != null && a > 48 * H ? { status: 'warn', detail: `${f.pendingDrafts} رداً، أقدمها منذ ${ageText(a)}`, advice: 'افتح «صندوق الزبائن» ووافق أو عدّل' } : { status: 'ok', detail: `${f.pendingDrafts} رداً حديثاً` }; }),
    c('owner.critical', 'تنبيهات حرجة غير مقروءة', 'تنبيه حرج قديم غير مقروء يخفي ما يستجد.', (f) => { const a = ageMs(f.oldestUnreadCriticalAt, f.nowMs); return f.unreadCritical === 0 ? { status: 'ok', detail: 'لا شيء' } : a != null && a > 7 * D ? { status: 'fail', detail: `${f.unreadCritical} منذ ${ageText(a)} — تجاوزت أسبوعاً`, advice: 'اقرأها من مركز السيطرة أو علّمها مقروءة — تنبيه حرج مهمل أسبوعاً يُعامل عطلاً' } : a != null && a > 24 * H ? { status: 'warn', detail: `${f.unreadCritical} منذ ${ageText(a)}`, advice: 'اقرأها من مركز السيطرة أو علّمها مقروءة' } : { status: 'ok', detail: `${f.unreadCritical} حديثة` }; }),
    c('owner.channel', 'قناة تنبيهك الخارجية', 'بلا قناة خارجية لن تعلم بالعطل إلا إن فتحت الشاشة.', (f) => !f.ownerAlertsEnabled ? { status: 'warn', detail: 'التنبيهات الخارجية معطّلة', advice: 'فعّلها من مركز السيطرة' } : f.ownerEmailReady || f.ownerTelegramReady ? { status: 'ok', detail: [f.ownerEmailReady ? 'بريد' : '', f.ownerTelegramReady ? 'تيليغرام' : ''].filter(Boolean).join(' + ') + (f.ownerTelegramReady ? '' : ' — الفوري غير مربوط (اربط هاتفك بنقرة من «تنبيه المالك»)') } : { status: 'fail', detail: 'لا بريد ولا تيليغرام مضبوط', advice: 'اضبط RESEND/البريد أو OWNER_TELEGRAM_CHAT_ID' }),
  ],
  auth: [
    c('auth.tokenKey', 'مفتاح تشفير رموز المنصات', 'بلا مفتاح صالح لا تُحفظ رموز المنصات ولا تُقرأ — كل ربط يفشل.', (f) => f.tokenKeyState == null ? { status: 'skip', detail: '—' } : f.tokenKeyState === 'valid' ? { status: 'ok', detail: 'صالح' } : { status: 'fail', detail: `الحالة: ${f.tokenKeyState}`, advice: 'اضبط PLATFORM_TOKEN_ENCRYPTION_KEY (32 بايت) في Render — لا تغيّره بعد الربط' }),
    c('auth.owner', 'حساب المالك', 'بلا مالك نشط لا أحد يملك القرار.', (f) => f.activeOwnerAccounts > 0 ? { status: 'ok', detail: `${f.activeOwnerAccounts} مالك نشط` } : { status: 'fail', detail: 'لا مالك نشط', advice: 'راجع المستخدمين والصلاحيات' }),
    c('auth.secret', 'سرّ توقيع الجلسات', 'سرّ مؤقت يعني خروج الجميع عند كل إعادة تشغيل.', (f) => f.sessionSecretSource === 'ephemeral' ? { status: 'fail', detail: 'سرّ مؤقت', advice: 'اضبط SESSION_SECRET في Render' } : { status: 'ok', detail: `من ${f.sessionSecretSource}` }),
    c('auth.login', 'بريد رمز الدخول', 'دخول المالك برمز يُرسل بالبريد؛ بلا بريد لا دخول.', (f) => f.loginEmailReady ? { status: 'ok', detail: 'مزوّد البريد مضبوط' } : { status: 'fail', detail: 'مزوّد البريد غير مضبوط', advice: 'اضبط مزوّد البريد قبل انتهاء جلستك' }),
    c('auth.revoked', 'سجل الجلسات الملغاة', 'السجل محدود بـ500؛ تجاوزه يُسقط الأقدم فتعود جلسات ملغاة صالحة.', (f) => f.revokedSessions >= 450 ? { status: 'warn', detail: `${f.revokedSessions} من 500`, advice: 'استخدم «إبطال كل الجلسات» بدل الإبطال الفردي' } : { status: 'ok', detail: `${f.revokedSessions} من 500` }),
    c('auth.intrusion', 'محاولات الاختراق وفحص الثغرات', 'الحارس يرى كل محاولة (/.env، wp-admin، اجتياز، حقن، سحب المصدر) ويحظر مصدرها المباشر تلقائياً.', (f) => {
      const s = f.security;
      if (!s) return { status: 'skip', detail: 'الحارس الأمني لم يبدأ' };
      const n = ['scanner', 'traversal', 'injection', 'source_probe'].reduce((a, k) => a + Number(s.last24h[k] || 0), 0);
      const tail = `${n} محاولة خلال 24 س${s.activeBlocks ? ` · ${s.activeBlocks} مصدراً محظوراً الآن` : ''}`;
      if (s.level === 'attack') return { status: 'warn', detail: `هجوم نشط يُصدّ — ${tail}`, advice: 'لا إجراء مطلوب منك: الطلبات رُفضت والمصدر حُظر مؤقتاً. التفاصيل في «الحارس الأمني» بغرفة المهندس' };
      return { status: 'ok', detail: s.level === 'probing' ? `استطلاع مرصود ومرفوض — ${tail}` : n ? `هادئ الآن — ${tail}` : 'لا محاولة اختراق' };
    }),
    c('auth.dependencies', 'ثغرات المكتبات في النسخة الحية', 'مكتبة فيها ثغرة معروفة = باب مفتوح ولو كان كودنا سليماً.', (f) => {
      const d = f.deps;
      if (!d) return { status: 'skip', detail: 'لا لقطة ثغرات لهذه النسخة (تُنشأ عند بناء Docker)' };
      if (!d.ok) return { status: 'skip', detail: `تعذّر فحص المكتبات عند البناء: ${String(d.error || '').slice(0, 80)}` };
      const tail = d.top.length ? ` — ${d.top.join('، ')}` : '';
      if (d.critical) return { status: 'fail', detail: `${d.critical} ثغرة حرجة و${d.high} عالية${tail}`, advice: 'مهندس الكود يحدّث المكتبة (طلب Dependabot الأسبوعي أو npm audit fix) ثم نشر جديد — CI يمنع دمج ثغرة حرجة' };
      if (d.high) return { status: 'warn', detail: `${d.high} ثغرة عالية${tail}`, advice: 'تُعالج في طلب Dependabot القادم؛ مراقبة الثغرات الأسبوعية تفتح تذكرة بها' };
      return { status: 'ok', detail: `لا ثغرة حرجة ولا عالية${d.moderate ? ` (${d.moderate} متوسطة)` : ''} — فحص البناء ${d.at.slice(0, 10)}` };
    }),
    c('auth.bruteforce', 'تخمين الدخول', 'تخمين رمز التحقق أو بلوغ حدّ المحاولات يعني أن أحداً يحاول الدخول كمالك.', (f) => {
      const s = f.security;
      if (!s) return { status: 'skip', detail: 'الحارس الأمني لم يبدأ' };
      const fails = Number(s.last24h.auth_fail || 0), limited = Number(s.last24h.auth_limited || 0);
      return limited ? { status: 'warn', detail: `بُلغ حدّ محاولات الدخول ${limited} مرة · ${fails} محاولة فاشلة خلال 24 س`, advice: 'إن لم تكن أنت: المحاولات رُفضت، والحدّ يمنع التخمين، ومصدرها المباشر يُحظر. لا تشارك رمز التحقق مع أحد' } : { status: 'ok', detail: fails ? `${fails} محاولة دخول فاشلة خلال 24 س (تحت الحد)` : 'لا محاولة دخول فاشلة' };
    }),
  ],
  agents: [
    c('agents.persist', 'حفظ ذاكرة العقل', 'تعلّم لا يُحفظ يضيع عند إعادة التشغيل.', (f) => f.brainPersistFailures > 0 ? { status: 'warn', detail: `${f.brainPersistFailures} فشل حفظ منذ الإقلاع`, advice: 'راجع حالة قاعدة البيانات (قسم التخزين)' } : { status: 'ok', detail: 'كل الحفظ ناجح' }),
    c('agents.locks', 'أقفال العقل العالقة', 'قفل عالق متكرر يعني دورة تتوقف في منتصفها.', (f) => f.brainStaleLockRecoveries >= 3 ? { status: 'warn', detail: `${f.brainStaleLockRecoveries} استرداد قفل عالق`, advice: 'دورة تنهار في منتصفها — راجع سجل Render' } : { status: 'ok', detail: f.brainStaleLockRecoveries ? `${f.brainStaleLockRecoveries} استرداد (مقبول)` : 'لا أقفال عالقة' }),
    c('agents.run', 'دورة العقل المركزي', 'العقل يتعلّم من البيانات كل 15 دقيقة؛ توقّفه يجمّد التوصيات.', (f) => { if (!f.brainEnabled) return { status: 'skip', detail: 'معطّل من الإعداد' }; const a = ageMs(f.brainLastCompletedAt, f.nowMs); const s = ageMs(f.brainLastSuccessAt, f.nowMs); return a == null ? { status: 'warn', detail: 'لم تكتمل دورة منذ الإقلاع بعد', advice: 'تكتمل أول دورة خلال 15 دقيقة' } : a > f.brainCadenceMs * 3 ? { status: 'fail', detail: `آخر دورة مكتملة منذ ${ageText(a)}`, advice: 'المهندس يشغّل دورة مباشرة', repair: 'cycles' } : { status: 'ok', detail: `آخر دورة منذ ${ageText(a)}${s != null ? ` · آخر تعلّم جديد منذ ${ageText(s)}` : ''}` }; }),
    c('agents.failures', 'آخر دورة للعقل', 'دورة FAILED تعني خطأ في بناء العقل من البيانات.', (f) => f.brainLastStatus === 'FAILED' ? { status: 'fail', detail: `فشلت${f.brainLastError ? `: ${f.brainLastError}` : ''}`, advice: 'المهندس يعيد التشغيل؛ إن تكرر راجع سجل Render' } : { status: 'ok', detail: `آخر حالة ${f.brainLastStatus || '—'}` }),
    c('agents.memory', 'ذاكرة العقل', 'امتلاء الذاكرة يجعل العقل ينسى الأقدم.', (f) => f.brainMemoryCap && f.brainMemoryRecords >= f.brainMemoryCap * 0.9 ? { status: 'warn', detail: `${f.brainMemoryRecords} من ${f.brainMemoryCap}`, advice: 'طبيعي أن تدور؛ تأكد أن الدروس المهمة مثبّتة' } : { status: 'ok', detail: `${f.brainMemoryRecords} سجلاً${f.brainMemoryCap ? ` من ${f.brainMemoryCap}` : ''}` }),
    c('agents.profit', 'ربح الشهر موثّق لا مقدَّر', 'العقل يجب أن يقرّر على ربح متحقق؛ رقم إيراد يُسمّى ربحاً يضلّله.', (f) => {
      const c0 = f.commercial;
      if (!c0) return { status: 'skip', detail: 'غير متاح بعد' };
      if (c0.salesMonth === 0) return { status: 'ok', detail: 'لا بيع هذا الشهر — لا ادعاء ربح' };
      return c0.netProfitStatus === 'verified'
        ? { status: 'ok', detail: `${c0.salesMonth} صفقة بربح متحقق` }
        : { status: 'warn', detail: `${c0.salesMonth} صفقة بلا دليل ربح كامل`, advice: 'أكمل تكلفة الشراء والمصروفات — حتى ذلك يبقى صافي الربح null في كل شاشة' };
    }),
  ],
  platforms: [
    c('platforms.webhook', 'وصول webhook من Meta', 'الرسائل تصل عبر webhook؛ انقطاعه يعني رسائل زبائن لا تصل.', (f) => { const stale = Object.entries(f.lastWebhookAt).filter(([, at]) => { const a = ageMs(at, f.nowMs); return a != null && a > 14 * D; }).map(([p]) => p); const none = Object.entries(f.lastWebhookAt).every(([, at]) => !at); return none ? { status: 'skip', detail: 'لم يصل webhook بعد (لا رسائل)' } : stale.length ? { status: 'warn', detail: `لا webhook منذ أسبوعين: ${stale.map(pa).join('، ')}`, advice: 'تحقق من اشتراك webhook في تطبيق Meta' } : { status: 'ok', detail: 'webhook يصل' }; }),
    c('platforms.audience', 'أرقام الجمهور', 'بلا عدد متابعين لا يُحسب معدل التفاعل.', (f) => { const miss = Object.entries(f.audienceKnown).filter(([, k]) => !k).map(([p]) => p); return miss.length ? { status: 'warn', detail: `بلا عدد متابعين: ${miss.map(pa).join('، ')}`, advice: 'تُجلب مع مزامنة الأرقام؛ إن استمر فالإذن ناقص' } : { status: 'ok', detail: 'معروفة لكل المنصات المتصلة' }; }),
    c('platforms.verified', 'المنصات المتصلة موثّقة', '«متصل» بلا تحقق من المزوّد اتصال وهمي.', (f) => { const bad = f.platforms.filter((p) => p.connected && !p.providerVerified); const n = f.platforms.filter((p) => p.connected).length; return bad.length ? { status: 'fail', detail: `بلا توثيق: ${bad.map((p) => pa(p.id)).join('، ')}`, advice: 'أعد الربط من مركز ربط المنصات' } : { status: 'ok', detail: `${n} متصلة وكلها موثّقة` }; }),
    c('platforms.token', 'رموز المنصات قابلة للفك', 'رمز مخزّن لا يُفك (تغيّر مفتاح التشفير) يعني أن المنصة «متصلة» شكلاً ومعطّلة فعلاً.', (f) => { const bad = f.platforms.filter((p) => p.connected && p.tokenReadable === false); return bad.length ? { status: 'fail', detail: `رمز غير قابل للفك: ${bad.map((p) => pa(p.id)).join('، ')}`, advice: 'تحقق من PLATFORM_TOKEN_ENCRYPTION_KEY ثم أعد ربط المنصة' } : { status: 'ok', detail: 'كل الرموز المخزّنة سليمة' }; }),
    c('platforms.expiry', 'صلاحية رموز المنصات', 'رمز ينتهي دون تجديد يوقف القراءة والنشر فجأة.', (f) => { if (!f.platforms.some((p) => p.connected && p.expiresAt)) return { status: 'skip', detail: 'المنصات لا تعلن تاريخ انتهاء (تُجدَّد تلقائياً)' }; const expd = (p: { expiresAt: string | null }) => (ageMs(p.expiresAt, f.nowMs) ?? -1) >= 0; const goneAuto = f.platforms.filter((p) => p.connected && p.expiresAt && p.autoRenew && expd(p)); const soon = f.platforms.filter((p) => p.connected && p.expiresAt && !p.autoRenew && (ageMs(p.expiresAt, f.nowMs) ?? -Infinity) > -7 * D); const gone = soon.filter(expd); if (goneAuto.length && !gone.length) return { status: 'warn', detail: `انتهى قبل التجديد الآلي: ${goneAuto.map((p) => pa(p.id)).join('، ')} — حارس الرموز يعيد التجديد`, advice: 'لا شيء منك؛ إن تكرر راجع سجل حارس الرموز' }; if (!gone.length && !soon.length) return { status: 'ok', detail: 'كل الرموز تُجدَّد آلياً قبل انتهائها أو لا تنتهي' }; return gone.length ? { status: 'fail', detail: `منتهية: ${gone.map((p) => pa(p.id)).join('، ')}`, advice: 'أعد الربط الآن' } : soon.length ? { status: 'warn', detail: `تنتهي خلال 7 أيام: ${soon.map((p) => pa(p.id)).join('، ')}`, advice: 'أعد الربط قبل الانتهاء' } : { status: 'ok', detail: 'لا رمز ينتهي قريباً' }; }),
    c('platforms.reauth', 'طلبات إعادة ربط', 'المنصة أبلغت أن الرمز لم يعد صالحاً.', (f) => f.reauthUnread ? { status: 'fail', detail: `${f.reauthUnread} طلب غير مقروء`, advice: 'افتح مركز ربط المنصات' } : { status: 'ok', detail: 'لا طلبات' }),
    c('platforms.publish', 'نجاح النشر · 24 ساعة', 'فشل النشر المتكرر يضيّع المحتوى المعتمد.', (f) => { const t = f.publishOk24h + f.publishFailed24h; return t === 0 ? { status: 'ok', detail: 'لا محاولات نشر اليوم' } : f.publishFailed24h / t > 0.3 ? { status: 'warn', detail: `${f.publishFailed24h} فشل من ${t}`, advice: 'افتح سجل النشر لمعرفة رمز الفشل' } : { status: 'ok', detail: `${f.publishOk24h} نجاح من ${t}` }; }),
    c('platforms.forgery', 'أحداث webhook مزوّرة', 'حدث بتوقيع خاطئ إما محاولة تزوير (مرفوضة) أو سرّ تطبيق لا يطابق لدى Meta فتضيع التعليقات.', (f) => {
      const s = f.security;
      if (!s) return { status: 'skip', detail: 'الحارس الأمني لم يبدأ' };
      return s.forgedWebhooks1h >= 5 ? { status: 'warn', detail: `${s.forgedWebhooks1h} حدثاً بتوقيع خاطئ في ساعة — رُفضت كلها`, advice: 'إن توقفت تعليقات فيسبوك/إنستغرام معها فـMETA_APP_SECRET في Render لا يطابق لوحة المطوّر (بيد المالك)؛ وإلا فهي محاولات تزوير مرفوضة' } : { status: 'ok', detail: (s.last24h.webhook_forged || 0) ? `${s.last24h.webhook_forged} حدثاً مزوّراً رُفض خلال 24 س` : 'كل webhook وصل بتوقيع صحيح' };
    }),
  ],
  gate: [
    c('gate.window', 'ردود تقترب نهاية نافذتها', 'رسالة الزبون على ميتا لا يُرد عليها بعد 24 ساعة؛ رد جاهز لم يُعتمد سيضيع.', (f) => f.draftsExpiringSoon ? { status: 'warn', detail: `${f.draftsExpiringSoon} رداً تنتهي نافذته خلال ساعتين`, advice: 'اعتمدها الآن من صندوق الزبائن' } : { status: 'ok', detail: 'لا ردود على وشك الانتهاء' }),
    c('gate.mode', 'وضع الإرسال', 'التلقائي يرسل بلا مراجعتك.', (f) => f.sendModeAuto ? { status: 'ok', detail: 'تلقائي — بقرارك (ليس عطلاً؛ يمكنك إعادته إلى «موافقة» من مركز السيطرة)' } : { status: 'ok', detail: 'لا إرسال بلا موافقتك' }),
    c('gate.expired', 'مسودات تجاوزت نافذة الرد', 'مسودة منتهية النافذة لا يمكن إرسالها وتضلّل العدّاد.', (f) => f.expiredPendingDrafts ? { status: 'warn', detail: `${f.expiredPendingDrafts} مسودة منتهية ما زالت «معلّقة»`, advice: 'المهندس يعلّمها منتهية (بلا حذف)', repair: 'drafts_expired' } : { status: 'ok', detail: 'لا مسودات منتهية معلّقة' }),
    c('gate.canary', 'الحرّاس يعملون فعلاً على الخادم الحي', 'اختبار حي لكل حارس (الموافقة، الادعاءات، عزل نص الزبون، حجب المصدر، سقف Gemini، كاشف الاختراق، سرّ الجلسات) بمدخلات هجومية.', (f) => {
      const g = f.guards;
      if (!g) return { status: 'skip', detail: 'أول اختبار للحرّاس بعد الإقلاع بدقيقة' };
      return g.failed ? { status: 'fail', detail: `${g.failed} من ${g.total} حرّاس لا يحمون: ${g.failedLabels.join('، ')}`, advice: 'عطل حرج أُحيل لمهندس الكود؛ المهندس يعيد الاختبار كل 30 د ويغلقه ✅ متى عاد يحمي' } : { status: 'ok', detail: `${g.total} حارساً اجتازوا الهجوم التجريبي${g.ageMin != null ? ` (قبل ${g.ageMin} د)` : ''}` };
    }),
  ],
  automation: [
    c('automation.watcherErrors', 'أخطاء المراقبين المتتالية', 'خطأ متكرر في القراءة يعني تعليقات لا تُرى.', (f) => { const w = f.watcherErrors; const worst = Math.max(w.youtube, w.meta); return worst >= 3 ? { status: worst >= 6 ? 'fail' : 'warn', detail: `يوتيوب ${w.youtube} · ميتا ${w.meta}`, advice: 'المهندس يجدد الرمز ويعيد الدورة' } : { status: 'ok', detail: `يوتيوب ${w.youtube} · ميتا ${w.meta}` }; }),
    c('automation.timers', 'مؤقّتات الدورات حيّة', 'دورة مفعّلة بلا مؤقّت لن تعمل أبداً.', (f) => { const dead = f.schedulers.filter((s) => s.expected && !s.armed); return dead.length ? { status: 'fail', detail: `بلا مؤقّت: ${dead.map((s) => s.label).join('، ')}`, advice: 'المهندس يعيد تسليحها', repair: 'cycles' } : { status: 'ok', detail: `${f.schedulers.filter((s) => s.armed).length} مؤقّتات تعمل` }; }),
    c('automation.jobs', 'مهام فات موعدها', 'مهمة معتمدة فات موعدها والنشر التلقائي مفعّل يعني أن المنفّذ لا يعمل.', (f) => f.jobsOverdue ? { status: 'warn', detail: `${f.jobsOverdue} مهمة جاهزة فات موعدها بأكثر من 30 د`, advice: 'افتح التقويم ← المهام المجدولة ونفّذها يدوياً' } : { status: 'ok', detail: 'لا مهام متأخرة' }),
    c('automation.failed', 'مهام فاشلة · 24 ساعة', 'فشل المهام يعني محتوى معتمداً لم يُنشر.', (f) => f.jobsFailed24h ? { status: 'warn', detail: `${f.jobsFailed24h} مهمة فشلت`, advice: 'أعد المحاولة من المهام المجدولة' } : { status: 'ok', detail: 'لا فشل' }),
  ],
  backup: [
    c('backup.auth', 'تفويض Google Drive', 'رمز مخزَّن لا يعني رمزاً صالحاً: Google قد يرفضه فيتوقف النسخ والاستعادة.', (f) => !f.driveAuthorized
      ? { status: 'fail', detail: 'غير مفوّض', advice: 'اربط Drive من «النسخ السحابي»' }
      : f.driveReauthNeeded
        ? { status: 'fail', detail: `رفض Google الرمز${f.driveAuthReason ? ` (${f.driveAuthReason})` : ''}`, advice: 'أعد الربط: «النسخ السحابي» ← «إعادة الربط بنقرة واحدة» — لا يصلحها التكرار' }
        : { status: 'ok', detail: 'مفوّض' }),
    c('backup.fresh', 'حداثة النسخة', 'نسخة قديمة تعني فقدان ما بعدها عند الكارثة.', (f) => (!f.driveAuthorized || f.driveReauthNeeded) ? { status: 'skip', detail: f.driveReauthNeeded ? 'التفويض مرفوض' : 'لا تفويض' } : f.backupLevel === 'ok' ? { status: 'ok', detail: 'ضمن 6 ساعات' } : { status: f.backupLevel === 'critical' ? 'fail' : 'warn', detail: f.backupLevel === 'critical' ? 'قديمة جداً' : 'متأخرة', advice: 'المهندس يشغّل دورة النسخ', repair: 'backup' }),
    c('backup.failures', 'إخفاقات النسخ المتتالية', 'تكرار الفشل يعني سبباً ثابتاً (مساحة/تفويض).', (f) => !f.driveAuthorized ? { status: 'skip', detail: 'لا تفويض — لا نسخ' } : f.backupConsecutiveFailures >= 2 ? { status: 'fail', detail: `${f.backupConsecutiveFailures} فشل متتالٍ${f.backupLastError ? ` (${f.backupLastError})` : ''}`, advice: 'راجع مساحة Drive والتفويض' } : { status: 'ok', detail: 'لا إخفاقات' }),
  ],
  monitor: [
    c('monitor.heap', 'ذاكرة JavaScript', 'نمو الكومة وحدها يشير لتراكم كائنات لا تُحرَّر.', (f) => f.heapMb > f.limitMb * 0.6 ? { status: 'warn', detail: `${f.heapMb} ميغا`, advice: 'راقب اتجاه الذاكرة' } : { status: 'ok', detail: `${f.heapMb} ميغا` }),
    c('monitor.memory', 'ذاكرة الخادم', 'تجاوز 512 ميغا ينهي العملية فوراً (خطة Render المجانية).', (f) => f.memoryMb >= f.limitMb * 0.85 ? { status: 'fail', detail: `${f.memoryMb} من ${f.limitMb} ميغا`, advice: 'راقب: إن استمر الارتفاع فهناك تسرّب' } : f.memoryMb >= f.limitMb * 0.7 ? { status: 'warn', detail: `${f.memoryMb} من ${f.limitMb} ميغا`, advice: 'قريب من الحد' } : { status: 'ok', detail: `${f.memoryMb} من ${f.limitMb} ميغا` }),
    c('monitor.leak', 'اتجاه الذاكرة (تسرّب؟)', 'نمو ثابت بلا توقف هو تسرّب سيُسقط الخادم بعد ساعات.', (f) => { if (f.memorySlopeMbPerHour == null) return { status: 'skip', detail: 'يجمع عيّنات (يحتاج 20 دقيقة)' }; const left = f.limitMb - f.memoryMb; const hrs = f.memorySlopeMbPerHour > 0 ? left / f.memorySlopeMbPerHour : Infinity; return f.memorySlopeMbPerHour > 5 && hrs < 24 ? { status: 'warn', detail: `+${f.memorySlopeMbPerHour.toFixed(1)} ميغا/ساعة — الحد بعد ~${Math.round(hrs)} س`, advice: 'إن استمر: تسرّب — راجع آخر تغيير نُشر' } : { status: 'ok', detail: `${f.memorySlopeMbPerHour >= 0 ? '+' : ''}${f.memorySlopeMbPerHour.toFixed(1)} ميغا/ساعة — مستقر` }; }),
    c('monitor.lag', 'سرعة الاستجابة', 'تأخّر حلقة الأحداث يعني عملاً متزامناً ثقيلاً يجمّد الطلبات.', (f) => f.loopLagMs >= 400 ? { status: 'fail', detail: `${f.loopLagMs}ms`, advice: 'عمل ثقيل يجمّد الخادم — راجع السجل' } : f.loopLagMaxMs >= 1500 ? { status: 'warn', detail: `ذروة ${f.loopLagMaxMs}ms (الحالي ${f.loopLagMs}ms)`, advice: 'ذروة عابرة؛ راقب تكرارها' } : { status: 'ok', detail: `${f.loopLagMs}ms` }),
    c('monitor.pressure', 'ضغط الخطة المجانية', 'الضغط الحرج يؤجّل الأعمال الثقيلة.', (f) => f.usageLevel === 'critical' ? { status: 'warn', detail: 'حرج — الأعمال الثقيلة مؤجّلة', advice: 'يعود تلقائياً بتجدد الحصة' } : { status: 'ok', detail: f.usageLevel }),
    c('monitor.edge', 'الوصول من الإنترنت (Netlify + Render + الشهادات)', 'الخادم السليم من الداخل قد لا يصل إليه الزبون: وكيل معطّل أو شهادة منتهية أو خدمة موقوفة.', (f) => {
      const e = f.edge;
      if (!e) return { status: 'skip', detail: 'أول فحص خارجي بعد دقائق من الإقلاع' };
      const stale = e.ageMin != null && e.ageMin > 60;
      if (e.worst === 'down' || e.worst === 'tls_expired') return { status: 'fail', detail: e.details.join(' · '), advice: e.remedy || 'المهندس يعيد الفحص ويحيل السبب لمالكه' };
      if (e.worst === 'tls_soon' || e.worst === 'headers' || e.worst === 'slow') return { status: 'warn', detail: e.details.join(' · '), advice: e.remedy || null };
      return { status: stale ? 'warn' : 'ok', detail: `${e.details.join(' · ')}${stale ? ` (آخر فحص قبل ${e.ageMin} د)` : ''}`, advice: stale ? 'الفحص الخارجي متوقف — يعيد المهندس تسليحه' : null };
    }),
    c('monitor.freeplans', 'كل حصة مجانية موزّعة على مدتها', 'كل حصة (Render، Neon، Drive، Gemini، YouTube…) تُستهلك على إيقاع مدتها: لا تنفد مبكراً فيتوقف المشروع، ولا تُترك غير مستعملة.', (f) => {
      const p = f.plans;
      if (!p || p.status === 'skip') return { status: 'skip', detail: 'لا قياس للحصص بعد' };
      return { status: p.status, detail: p.details.join(' · '), advice: p.status === 'ok' ? null : `الأعلى: ${p.worstDetail}. الحارس يبطئ الدورات تلقائياً حتى يعود الاستهلاك إلى خط الإيقاع (ويؤجّل الثقيل إن سبقه كثيراً) — لا إجراء مطلوب ما لم يتكرر كل مدة؛ عندها القرار للمالك: خطة أعلى أو تقليل التكرار.` };
    }),
  ],
  storage: [
    c('storage.ready', 'قاعدة البيانات جاهزة', 'بلا قاعدة لا يُحفظ شيء.', (f) => f.storageReady ? { status: 'ok', detail: f.storageBackend } : { status: 'fail', detail: 'غير جاهزة', advice: 'تحقق من Neon وDATABASE_URL' }),
    c('storage.tls', 'تشفير الاتصال بالقاعدة', 'اتصال بلا تحقق من الشهادة قابل للاعتراض.', (f) => f.storageBackend !== 'postgres' ? { status: 'skip', detail: 'تخزين ملف محلي' } : f.tls === 'verified' ? { status: 'ok', detail: 'TLS موثّق' } : { status: 'warn', detail: `TLS: ${f.tls || '—'}`, advice: 'راجع إعداد SSL لـ Neon' }),
    c('storage.persist', 'الحفظ', 'فشل الحفظ يعني ضياع كل تغيير عند إعادة التشغيل.', (f) => f.persistFailStreak ? { status: 'fail', detail: `${f.persistFailStreak} فشل متتالٍ`, advice: 'المهندس يعيد المحاولة', repair: 'persist' } : { status: 'ok', detail: `${f.writesDone} كتابة منفّذة` }),
    c('storage.coalesce', 'كفاءة الكتابة', 'دمج الكتابات يحمي حصة Neon المجانية.', (f) => f.writesRequested < 20 ? { status: 'ok', detail: 'عيّنة قليلة بعد' } : { status: 'ok', detail: `${Math.round((1 - f.writesDone / Math.max(1, f.writesRequested)) * 100)}% موفّرة` }),
    c('storage.size', 'حجم القاعدة مقابل سقف الخطة المجانية', 'Neon المجاني: 1 غيغا Postgres لكل مشروع و20 غيغا للحساب (2026-12-14)؛ عند تجاوزها تفشل الكتابة حتى تُفرَّغ مساحة.', (f) => {
      const v = f.storageSize;
      if (!v || v.status === 'skip') return { status: 'skip', detail: v?.detail || 'لم يُقس بعد' };
      return { status: v.status, detail: v.detail, advice: v.advice };
    }),
  ],
  memory: [
    c('memory.records', 'سجل الأداء', 'سجل الأداء هو ما يتعلّم منه العقل أي محتوى ينجح.', (f) => f.performanceRecords > 0 ? { status: 'ok', detail: `${f.performanceRecords} قياساً` } : { status: 'warn', detail: 'فارغ', advice: 'يمتلئ مع مزامنة الأرقام بعد النشر' }),
    c('memory.sync', 'مزامنة الأرقام', 'الأرقام القديمة تضلّل قرارات المحتوى.', (f) => { const a = ageMs(f.metricsLastRunAt, f.nowMs); return a == null ? { status: 'warn', detail: 'لم تُنفّذ بعد', advice: 'تُنفَّذ تلقائياً' } : a > f.metricsIntervalMs * 2.5 ? { status: 'fail', detail: `آخرها منذ ${ageText(a)}`, advice: 'المهندس يشغّلها', repair: 'cycles' } : { status: 'ok', detail: `آخرها منذ ${ageText(a)}` }; }),
    c('memory.measured', 'تغطية القياس', 'منشور بلا أرقام لا يُتعلّم منه.', (f) => { const zero = f.measured.filter((m) => m.total > 0 && m.ok === 0); return zero.length ? { status: 'warn', detail: zero.map((m) => `${pa(m.platform)} 0/${m.total}${m.issue && m.issue !== '-' ? ` (${m.issue})` : ''}`).join('، '), advice: 'غالباً إذن إحصاءات ناقص — أعد ربط المنصة بالأذونات الكاملة' } : { status: 'ok', detail: f.measured.map((m) => `${pa(m.platform)} ${m.ok}/${m.total}`).join(' · ') || 'لا منشورات للقياس' }; }),
  ],
  external: [
    c('external.telegram', 'بوت تيليغرام', 'تنبيهاتك الفورية تمر عبر البوت.', (f) => f.telegramBotReady ? { status: 'ok', detail: 'مضبوط' } : { status: 'skip', detail: 'غير مضبوط (اختياري)' }),
    c('external.email', 'مزوّد البريد', 'رمز دخولك وتنبيهاتك تصل بالبريد.', (f) => f.emailProviderReady ? { status: 'ok', detail: 'مضبوط' } : { status: 'fail', detail: 'غير مضبوط', advice: 'اضبط RESEND_API_KEY وعنوان المرسل' }),
    c('external.gemini', 'Gemini', 'الذكاء المساعد للمحتوى؛ النظام يعمل بدونه لكن أضعف.', (f) => !f.geminiConfigured ? { status: 'warn', detail: 'غير مضبوط (المسارات الحتمية تعمل)', advice: 'اضبط GEMINI_API_KEY' } : f.geminiVerified === 'failed' ? { status: 'fail', detail: 'المفتاح/الموديل مرفوض', advice: 'تحقق من GEMINI_API_KEY والموديل' } : { status: 'ok', detail: `مضبوط${f.geminiVerified === 'ok' ? ' وموثّق' : ''}` }),
    c('external.geminiQuota', 'حصة Gemini اليوم', 'تجاوز الحارس يوقف الذكاء حتى الغد.', (f) => f.geminiLimit <= 0 ? { status: 'skip', detail: '—' } : f.geminiUsed >= f.geminiLimit * 0.9 ? { status: 'warn', detail: `${f.geminiUsed}/${f.geminiLimit}`, advice: 'تتجدد يومياً' } : { status: 'ok', detail: `${f.geminiUsed}/${f.geminiLimit}` }),
    c('external.youtubeQuota', 'حصة YouTube API', 'نفادها يوقف القراءة والنشر على يوتيوب حتى التجدد.', (f) => f.youtubeQuotaPercent == null ? { status: 'skip', detail: '—' } : f.youtubeQuotaExhausted ? { status: 'fail', detail: 'مستنفدة', advice: 'تتجدد منتصف الليل بتوقيت المحيط الهادئ' } : f.youtubeQuotaPercent >= 80 ? { status: 'warn', detail: `${f.youtubeQuotaPercent}%` } : { status: 'ok', detail: `${f.youtubeQuotaPercent}%` }),
  ],
  products: [
    c('products.images', 'صور المنتجات', 'المحتوى والردود أقوى بصورة المنتج.', (f) => f.products && f.productsNoImage / f.products > 0.5 ? { status: 'warn', detail: `${f.productsNoImage} من ${f.products} بلا صورة`, advice: 'أضف صوراً للمنتجات الأكثر سؤالاً' } : { status: 'ok', detail: `${f.products - f.productsNoImage} بصورة` }),
    c('products.stock', 'تطابق التوفر والمخزون', '«متوفر» بكمية صفر يعِد الزبون بما لا يوجد.', (f) => f.productsStockMismatch ? { status: 'warn', detail: `${f.productsStockMismatch} «متوفر» بكمية 0`, advice: 'حدّث الكمية أو علّمه غير متوفر' } : { status: 'ok', detail: 'متطابق' }),
    c('products.count', 'مستودع المنتجات', 'بلا منتجات لا يجد العقل ما يجيب به عن السعر.', (f) => f.products ? { status: 'ok', detail: `${f.products} منتجاً` } : { status: 'fail', detail: 'فارغ', advice: 'أضف المنتجات من قاعدة بيانات المعرض' }),
    c('products.integrity', 'سلامة بيانات المنتجات', 'منتج بلا سعر أو اسم يُنتج رداً خاطئاً للزبون.', (f) => f.productsBadPrice || f.productsNoName ? { status: 'warn', detail: [f.productsBadPrice ? `${f.productsBadPrice} بلا سعر نقدي` : '', f.productsNoName ? `${f.productsNoName} بلا اسم` : ''].filter(Boolean).join('، '), advice: 'أكمل بياناتها — العقل لا يذكر سعراً غير مسجّل' } : { status: 'ok', detail: 'كل المنتجات مكتملة' }),
    c('products.showroom', 'بيانات المعرض', 'الاسم والعنوان والدوام تدخل في كل رد.', (f) => f.showroomName ? { status: 'ok', detail: 'مكتملة' } : { status: 'warn', detail: 'اسم المعرض غير مضبوط', advice: 'أكمل بيانات المعرض' }),
    c('products.pricing', 'مصدر السعر وشروط التقسيط', 'سعر مسجّل بلا شروط تقسيط معتمدة يُنتج قسطاً مخترعاً من نسبة افتراضية — أو رداً مصعّداً بلا داعٍ.', (f) => {
      const c0 = f.commercial;
      if (!c0) return { status: 'skip', detail: 'غير متاح بعد' };
      if (c0.priceNeedsApproval > 0) return { status: 'warn', detail: `${c0.priceNeedsApproval} منتجاً يحتاج اعتماد شروط السعر/التقسيط`, advice: 'اعتمد نسبة/أشهر التقسيط على المنتج من قائمة المنتجات؛ لا يُقتبس قسط من نسبة افتراضية' };
      return { status: 'ok', detail: `${c0.outOfStock} غير متوفر · شروط السعر محفوظة` };
    }),
  ],
  customers: [
    c('customers.leads', 'زبائن محتملون بلا متابعة', 'زبون سأل ولم يُتابَع أسبوعاً غالباً اشترى من غيرك.', (f) => f.staleOpenLeads ? { status: 'warn', detail: `${f.staleOpenLeads} من ${f.openLeads} بلا تفاعل منذ 7 أيام`, advice: 'راجع صندوق الزبائن — العقل التجاري يتابع ضمن نوافذ المنصة فقط' } : { status: 'ok', detail: `${f.openLeads} مفتوحاً، كلهم حديثون` }),
    c('customers.inbound', 'وصول التعليقات من المنصات', 'منصة متصلة لا يصلها شيء منذ أسبوع قد يكون استقبالها مقطوعاً.', (f) => { const quiet = Object.entries(f.lastInboundAt).filter(([, at]) => { const a = ageMs(at, f.nowMs); return a == null || a > 7 * D; }).map(([p]) => p); return quiet.length ? { status: 'warn', detail: `لا وارد منذ أسبوع: ${quiet.map(pa).join('، ')}`, advice: 'قد يكون طبيعياً (لا تفاعل)؛ وإلا تحقق من webhook/الأذونات' } : { status: 'ok', detail: 'كل المنصات المتصلة يصلها وارد' }; }),
    c('customers.escalations', 'تصعيدات مفتوحة قديمة', 'زبون صُعّد ولم يُرد عليه منذ يومين قد خسرته.', (f) => { const a = ageMs(f.oldestOpenEscalationAt, f.nowMs); return !f.escalationsOpen ? { status: 'ok', detail: 'لا تصعيدات' } : a != null && a > 7 * D ? { status: 'fail', detail: `${f.escalationsOpen} مفتوحة، أقدمها منذ ${ageText(a)} — زبائن بلا رد أكثر من أسبوع`, advice: 'ردّ يدوياً ثم «حُلّت» من مركز السيطرة، أو أغلق ما فات أوانه' } : a != null && a > 48 * H ? { status: 'warn', detail: `${f.escalationsOpen} مفتوحة، أقدمها منذ ${ageText(a)}`, advice: 'ردّ يدوياً ثم «حُلّت» من مركز السيطرة' } : { status: 'ok', detail: `${f.escalationsOpen} حديثة` }; }),
    c('customers.journey', 'ترابط الرحلة (منتج → بيع → ربح)', 'الأقسام قد تعمل منفصلة ولا تتبادل البيانات: منتج بلا كليشة، تعليق بلا عميل، بيع بلا ربح موثّق.', (f) => {
      const j = f.commercial;
      if (!j) return { status: 'skip', detail: 'غير متاح بعد' };
      if (j.salesMonth === 0) return { status: 'skip', detail: 'لا بيع مسجّل هذا الشهر — لا حكم على الربح' };
      if (j.netProfitStatus === 'incomplete') return { status: 'warn', detail: `${j.salesMonth} صفقة، الربح غير مؤكد (تكلفة/مصروف ناقص)`, advice: 'سجّل تكلفة شراء الجهاز على المنتج والمصروف الشهري؛ بدونها لا يُعلن صافي ربح' };
      if (j.journeyVerdict !== 'ready') return { status: 'warn', detail: `الرحلة غير مكتملة${j.journeyProductName ? ` على «${j.journeyProductName}»` : ''}: ${j.journeyBlockedStages.slice(0, 4).join('، ') || 'مرحلة بلا دليل'}`, advice: 'افتح «العقل المركزي» ← الرحلة التجارية لرؤية الإجراء الدقيق لكل مرحلة ناقصة' };
      return { status: 'ok', detail: 'الرحلة مكتملة بدليل مسجّل لمراحلها' };
    }),
  ],
});

/** الثغرات قبل أن تكبر: سعة كل مجموعة ومتى تبلغ سقفها (حيث يُقصّ الأقدم بصمت). */
export function capacityChecks(f: PatrolFacts): CheckResult[] {
  return f.collections.filter((x) => COLLECTION_CAPS[x.key]).map((x) => {
    const cap = COLLECTION_CAPS[x.key]; const pct = Math.round((x.size / cap) * 100);
    const days = x.growthPerDay && x.growthPerDay > 0 ? (cap - x.size) / x.growthPerDay : null;
    const name = COLLECTION_AR[x.key] || x.key;
    const status: CheckStatus = pct >= 95 ? 'fail' : pct >= 80 || (days != null && days < 30) ? 'warn' : 'ok';
    return {
      id: `capacity.${x.key}`, module: 'storage', label: `سعة ${name}`, status,
      detail: `${x.size} من ${cap} (${pct}%)${days != null ? ` — السقف بعد ~${Math.max(0, Math.round(days))} يوم` : ''}`,
      why: 'عند السقف يُقصّ الأقدم بصمت عند كل تحميل — فقدان بيانات بلا إنذار.',
      advice: status === 'ok' ? null : 'قرار مالك: أرشفة الأقدم إلى جدول مستقل (B7) قبل بلوغ السقف — المهندس لا يحذف ولا ينقل بيانات',
    };
  });
}

/** فحص قسم واحد: كل فحوصه + (للتخزين) فحوص السعة. */
export function inspectModule(module: EngineerModule, f: PatrolFacts): ModuleInspection {
  const checks: CheckResult[] = (PATROL_CHECKS[module] || []).map((fn) => {
    try { return { ...fn(f), module }; } catch (e: any) { return { id: `${module}.error`, module, label: 'فحص', status: 'skip' as const, detail: `تعذّر الفحص: ${String(e?.message || e).slice(0, 80)}`, why: '', advice: null }; }
  });
  if (module === 'storage') checks.push(...capacityChecks(f));
  const counts = { ok: 0, warn: 0, fail: 0, skip: 0 };
  for (const x of checks) counts[x.status] += 1;
  const status: CheckStatus = counts.fail ? 'fail' : counts.warn ? 'warn' : counts.ok ? 'ok' : 'skip';
  return { module, at: new Date(f.nowMs).toISOString(), status, counts, checks };
}

/**
 * وزن كل فحص في الصحة الكلية (2026-10-27). المتوسط البسيط كان يساوي «سعة مجموعة» بـ«زبائن بلا رد»
 * فيُعلن 95% والمعرض يخسر زبائن. الوزن يعكس الأثر الحقيقي على العمل:
 *   3 = زبون أو بيانات تضيع الآن · 2 = المالك لا يعلم أو المحتوى/الردود أضعف · 1 = صيانة.
 */
export const CHECK_IMPACT: Readonly<Record<string, number>> = Object.freeze({
  'core.defects': 3, 'core.probes': 3, 'core.forecasts': 2, 'customers.escalations': 3, 'customers.leads': 3, 'customers.inbound': 3, 'gate.window': 3, 'owner.pending': 3,
  'platforms.reauth': 3, 'platforms.token': 3, 'storage.persist': 3, 'storage.ready': 3, 'monitor.memory': 3,
  'auth.tokenKey': 3, 'auth.owner': 3, 'auth.login': 3, 'external.email': 3, 'backup.auth': 2,
  'owner.critical': 2, 'owner.channel': 2, 'owner.backlog': 2, 'backup.fresh': 2, 'backup.failures': 2,
  'products.images': 2, 'products.showroom': 2, 'products.integrity': 2, 'products.stock': 2, 'products.count': 2,
  'platforms.expiry': 2, 'platforms.webhook': 2, 'platforms.verified': 2, 'monitor.leak': 2, 'core.cycles': 2,
  'automation.timers': 2, 'automation.watcherErrors': 2, 'auth.secret': 2, 'gate.expired': 2,
  'gate.canary': 3, 'monitor.edge': 3, 'auth.dependencies': 2, 'storage.size': 3, 'monitor.freeplans': 2, 'auth.bruteforce': 2, 'platforms.forgery': 2,
  'products.pricing': 2, 'customers.journey': 3, 'agents.profit': 2,
});
export const checkImpact = (id: string): number => CHECK_IMPACT[id] ?? (id.startsWith('capacity.') ? 2 : 1);

/** سقف الصحة حين يوجد عطل قائم: مشروع فيه عطل لا يُعلن أخضر مهما سلم الباقي. */
export const HEALTH_CAP_WITH_FAIL = 79;
/** سقفها حين يوجد تحذير عالي الأثر (زبون/بيانات): لا يُعلن «ممتاز». */
export const HEALTH_CAP_WITH_HIGH_WARN = 89;

export interface HealthBreakdown {
  score: number | null;
  /** المتوسط الموزون قبل السقوف (للشفافية). */
  weighted: number | null;
  capped: boolean;
  fails: number; warns: number; ok: number; skipped: number;
  /** أثقل الثغرات وزناً أولاً — هي ما يخفض الصحة. */
  top: Array<{ id: string; label: string; status: 'warn' | 'fail'; impact: number; detail: string }>;
}

/**
 * صحة المشروع الكلية من آخر فحص لكل قسم — متوسط موزون بالأثر (سليم=1، تحذير=0.4، عطل=0،
 * وغير المتاح مستبعد) ثم سقف صادق: أي عطل ⇒ ≤79، وأي تحذير عالي الأثر ⇒ ≤89.
 */
export function healthBreakdown(inspections: ModuleInspection[]): HealthBreakdown {
  let sum = 0, wsum = 0, fails = 0, warns = 0, ok = 0, skipped = 0, highWarn = false;
  const issues: HealthBreakdown['top'] = [];
  for (const m of inspections) for (const x of m.checks) {
    if (x.status === 'skip') { skipped += 1; continue; }
    const w = checkImpact(x.id);
    wsum += w;
    if (x.status === 'ok') { ok += 1; sum += w; continue; }
    if (x.status === 'warn') { warns += 1; sum += w * 0.4; if (w >= 3) highWarn = true; }
    else fails += 1;
    issues.push({ id: x.id, label: x.label, status: x.status, impact: w, detail: x.detail });
  }
  if (!wsum) return { score: null, weighted: null, capped: false, fails, warns, ok, skipped, top: [] };
  const weighted = Math.round((sum / wsum) * 100);
  const cap = fails ? HEALTH_CAP_WITH_FAIL : highWarn ? HEALTH_CAP_WITH_HIGH_WARN : 100;
  const score = Math.min(weighted, cap);
  issues.sort((a, b) => (a.status === b.status ? 0 : a.status === 'fail' ? -1 : 1) || b.impact - a.impact);
  return { score, weighted, capped: score < weighted, fails, warns, ok, skipped, top: issues.slice(0, 6) };
}

/** صحة المشروع الكلية (رقم فقط) — انظر `healthBreakdown`. */
export function healthScore(inspections: ModuleInspection[]): number | null {
  return healthBreakdown(inspections).score;
}

/** ميل خطي (وحدة/ساعة) من عيّنات {t,v} — لكشف التسرّب والنمو. يحتاج 20 دقيقة على الأقل. */
export function slopePerHour(samples: Array<{ t: number; v: number }>): number | null {
  if (samples.length < 5) return null;
  const span = samples[samples.length - 1].t - samples[0].t;
  if (span < 20 * 60000) return null;
  const n = samples.length; const mt = samples.reduce((a, s) => a + s.t, 0) / n; const mv = samples.reduce((a, s) => a + s.v, 0) / n;
  let num = 0, den = 0;
  for (const s of samples) { num += (s.t - mt) * (s.v - mv); den += (s.t - mt) ** 2; }
  return den ? (num / den) * 3600000 : null;
}

/** معدل النمو اليومي من عيّنتين متباعدتين (أول وآخر قياس محفوظ). */
export function growthPerDay(first: { t: number; v: number } | null, last: { t: number; v: number }): number | null {
  if (!first || last.t - first.t < 6 * 3600000) return null;
  return ((last.v - first.v) / (last.t - first.t)) * 86400000;
}
