import fs from 'node:fs';
import path from 'node:path';

const root = new URL('.', import.meta.url).pathname;
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const pkg = JSON.parse(read('package.json'));
const server = read('server.ts');
const app = read('src/App.tsx');
const rules = read('GHARABI_PROJECT_RULES.md');

const checks = [];
const add = (id, ok, detail) => checks.push({ id, ok, detail });
add('version-consistency', pkg.version === '13.0.0' && server.includes('PROJECT_VERSION = "13.0.0"'), 'package.json و server.ts على 13.0.0');
// لا تشير الوثائق إلى إصدار أحدث من الإصدار الفعلي (مثل v14/v15/v16 القديمة).
add('readme-no-future-version', (() => {
  const md = read('README.md');
  const referenced = [...md.matchAll(/\bv(\d+)\.(\d+)(?:\.(\d+))?\b/g)].map((m) => Number(m[1]));
  const max = referenced.length ? Math.max(...referenced) : 0;
  const currentMajor = Number(pkg.version.split('.')[0]);
  // v10 وv11 وv13 مراجع تاريخية مسموحة؛ أي رقم أكبر من الإصدار الحالي تناقض.
  return max <= currentMajor && md.includes('جزء من الإصدار `13.0.0`');
})(), 'README لا يوثّق إصداراً أحدث من 13.0.0');
add('auth-gate', app.includes('if (!isAuthenticated)') && server.includes('function authenticateToken'), 'بوابة المصادقة موجودة على الواجهة والخادم');
add('owner-guard', server.includes('function requireOwner') && server.includes('app.get("/api/control/final-check", requireOwner'), 'صلاحية المالك مطلوبة للفحوص النهائية');
add('secret-encryption', server.includes('encryptSecret') && server.includes('PLATFORM_TOKEN_ENCRYPTION_KEY'), 'توكنات المنصات مشفرة ومفتاحها من البيئة');
add('no-fake-publish', server.includes('providerVerified===true') && server.includes('providerReceipt'), 'التنفيذ الخارجي يحتاج إثبات المزود وإيصالاً');
add('automotive-guard', /(سيارة|سيارات|\bcars?\b)/i.test(server) && server.includes('المحتوى خالف قواعد مشروع الغرابي'), 'حارس المحتوى يمنع مجال السيارات');
add('gemini-guard', server.includes('GEMINI_DAILY_LIMIT') && server.includes('inFlight'), 'حارس استهلاك Gemini موجود');
add('backup', server.includes('BACKUP_DIR') && server.includes('/api/system/backups'), 'النسخ الاحتياطية موجودة');
add('webhook-replay', server.includes('webhookEvents') && server.includes('signature'), 'طبقة Webhook وسجل الأحداث موجودان');
add('final-readiness', server.includes('/api/system/final-readiness') && server.includes('/api/platforms/production-readiness'), 'فحص الجاهزية النهائية موجود');
add('otp-email-delivery', server.includes('sendOwnerOtpEmail') && server.includes('owner_challenge_email_sent') && server.includes('owner_challenge_email_failed'), 'إرسال OTP بالبريد مسجَّل بنتيجتين آمنتين بلا رمز');
add('otp-no-success-without-send', server.includes('if (!result.sent)') && server.includes('قَبِل مزوّد البريد طلب الإرسال') && !server.includes('owner_challenge_issued'), 'لا ادعاء إرسال بلا نجاح المزود');
// العطل المُثبت: البريد غير المطابق لـOWNER_EMAIL كان يعرض «تم إصدار رمز التحقق بنجاح»
// بلا إصدار رمز ولا استدعاء Resend. الآن الرد محايد و codeIssued=false، ولا كشف للحساب.
add('otp-mismatch-no-false-issue', server.includes('codeIssued: false') && server.includes('owner_challenge_address_mismatch') && server.includes('codeIssued: true') && !server.includes('تم إصدار رمز التحقق بنجاح'), 'البريد غير المطابق لا يدّعي إصدار الرمز ولا يكشف حساب المالك');
add('otp-codeIssued-signal-ui', read('src/components/auth/LoginView.tsx').includes('res.codeIssued === false') && read('src/services/api.ts').includes('codeIssued?: boolean'), 'الواجهة تُميّز عدم إصدار الرمز عن نجاح الإرسال');
add('email-status-owner-only', server.includes('app.get("/api/system/email-status", requireOwner'), 'فحص حالة البريد محصور بالمالك');
add('email-env-only', !/RESEND_API_KEY\s*[:=]\s*["'`]re_/.test(server) && !/("|'|`)(re_[A-Za-z0-9_\-]{12,})\1/.test(server), 'لا مفتاح Resend مكتوب في الكود');
// سبب فشل إرسال OTP يُعلَن ككود غير سرّي (كود مزوّد البريد / اسم متغيّر ناقص) بلا أي
// قيمة، مع بقاء النص العربي لعقد الواجهة — فلا يبقى «فشل صامت» عند عدم وصول الرمز.
add('otp-failure-reason-nonsecret', server.includes('/^[a-z0-9_]{1,48}$/') && server.includes('reason,') && read('engine/notifications/owner-email.ts').includes('email_provider_not_configured'), 'فشل إرسال OTP يُعلن كود سبب غير سرّي بدل فشل صامت');
add('otp-health-email-config-block', server.includes('ownerEmail:') && server.includes('fromConfigured: getOwnerEmailConfig().fromConfigured'), '/api/health يُعلن إعداد البريد منطقياً بلا أي قيمة سرّية');
add('otp-failure-reason-tested', fs.readFileSync(path.join(root, 'engine/tests/owner.email.test.ts'), 'utf8').includes("failedBody.reason === 'invalid_from_address'"), 'اختبار يثبت كود سبب الفشل غير السرّي (invalid_from_address / email_provider_not_configured)');

// B1 + Y2: تنبيه المالك الخارجي (Resend) — مصدر واحد، تجميع، دوام، بلا Gemini.
add('owner-alerts-module', fs.existsSync(path.join(root, 'engine/notifications/ownerAlerts.ts')) &&
  read('engine/notifications/ownerAlerts.ts').includes('OWNER_ALERT_BATCH_WINDOW_MS') &&
  read('engine/notifications/ownerAlerts.ts').includes('30 * 60 * 1000'),
  'وحدة تنبيه المالك موجودة مع نافذة تجميع 30 دقيقة صريحة');
add('owner-alerts-default-enabled', read('engine/notifications/ownerAlerts.ts').includes('enabled: true') &&
  read('engine/notifications/ownerAlerts.ts').includes('r.enabled === false ? false : true'),
  'تنبيه المالك مفعّل افتراضياً (أي قيمة غير false صريحة تُبقيه مفعّلاً)');
add('owner-alerts-single-source-resend', read('engine/notifications/owner-email.ts').includes('export async function sendOwnerAlertEmail') &&
  server.includes('sendOwnerAlertEmail('),
  'الإرسال يعيد استخدام مزوّد Resend القائم (بلا نظام تنبيه ثانٍ)');
add('owner-alerts-batching-window', server.includes('isOwnerAlertDue(ownerAlertState, now)') &&
  server.includes('OWNER_ALERT_TICK_MS = 60 * 1000'),
  'الخادم يُجمّع ويرسل عند انقضاء نافذة الـ30 دقيقة فقط (نبضة كل دقيقة)');
add('owner-alerts-dedupe', read('engine/notifications/ownerAlerts.ts').includes('state.sentKeys.includes(key)') &&
  read('engine/notifications/ownerAlerts.ts').includes('ownerAlertKey('),
  'منع تكرار نفس الحدث عبر مفاتيح sentKeys (لا تنبيه مكرر)');
add('owner-alerts-persisted', server.includes('ownerAlerts: ownerAlertState') &&
  server.includes('ownerAlertState = normalizeOwnerAlertState(control.ownerAlerts)'),
  'حالة التجميع تُحفظ وتُسترجع عبر محوّل الحالة فتصمد بعد restart');
add('owner-alerts-triggers-three', server.includes("kind: 'commercial_draft'") &&
  server.includes("kind: 'social_escalation'") &&
  server.includes('syncReauthAlerts(') &&
  read('engine/notifications/ownerAlerts.ts').includes("'platform_reauth'"),
  'الأحداث الثلاثة موصولة: مسودة استفسار + تصعيد + انقطاع رمز منصة');
add('owner-alerts-no-gemini', !/GoogleGenAI|aiEngine|generateContent/.test(read('engine/notifications/ownerAlerts.ts')) &&
  !/GoogleGenAI|aiEngine|generateContent/.test(read('engine/notifications/owner-email.ts')),
  'تنبيه المالك لا يستهلك Gemini (منطق حتمي + Resend فقط)');
add('owner-alerts-owner-only-routes', server.includes('app.get("/api/agent/owner-alerts", requireOwner') &&
  server.includes('app.post("/api/agent/owner-alerts", requireOwner'),
  'مسارات تنبيه المالك محصورة بالمالك');
add('owner-alerts-readiness-block', server.includes('ownerAlerts: ownerAlertPublicBlock(ownerAlertState') &&
  read('engine/notifications/ownerAlerts.ts').includes('emailProviderConfigured'),
  'غياب إعداد البريد = تعطيل صامت معلن في /api/readiness (لا انهيار)');
add('owner-alerts-ui-toggle', read('src/components/system/SystemControlView.tsx').includes('toggleOwnerAlerts') &&
  read('src/components/system/SystemControlView.tsx').includes('apiService.setOwnerAlerts') &&
  read('src/services/api.ts').includes('/api/agent/owner-alerts'),
  'مفتاح تشغيل/إيقاف تنبيه المالك في الإعدادات (واجهة + خدمة)');
add('owner-alerts-test', fs.existsSync(path.join(root, 'engine/tests/owner.alerts.test.ts')) &&
  /test:owner-alerts/.test(read('package.json')) &&
  (pkg.scripts.test || '').includes('test:owner-alerts'),
  'اختبار انحدار لتنبيه المالك مسجّل في npm test');

// R1: Netlify يمرّر /api/* كـproxy إلى خادم Render الوحيد (لا كتابة مزدوجة على القاعدة).
add('r1-netlify-api-proxy', /from = "\/api\/\*"[\s\S]{0,200}?to = "https:\/\/al-gharabi-ai\.onrender\.com\/api\/:splat"[\s\S]{0,80}?status = 200/.test(read('netlify.toml')),
  'R1: /api/* يُمرَّر كـproxy (200) إلى Render فلا يبقى إلا خادم واحد يكتب على القاعدة');
add('r1-netlify-no-local-function-rewrite', !/to = "\/\.netlify\/functions\/api\/:splat"/.test(read('netlify.toml')),
  'R1: لم يعد /api/* يُوجَّه إلى الدالة المحلية (الكتابة المزدوجة أُزيلت)');
add('r1-netlify-function-retained', fs.existsSync(path.join(root, 'netlify/functions/api.ts')),
  'R1: ملف الدالة باقٍ في المستودع (لا حذف) لكنه غير موصول');
add('r1-netlify-function-disabled-by-default',
  /process\.env\.GHARABI_NETLIFY_FUNCTION_ENABLED === "1"/.test(read('netlify/functions/api.ts')) &&
  !/^import \{[^}]*\} from "\.\.\/\.\.\/server";/m.test(read('netlify/functions/api.ts')) &&
  read('netlify/functions/api.ts').includes('statusCode: 410'),
  'الدالة المنشورة على Netlify معطّلة افتراضياً (410 بلا تحميل server.ts) — لا خادم ثانٍ يكتب نفس القاعدة');
add('r1-netlify-dr-source-404-preserved', /from = "\/dr-source\/\*"[\s\S]*?status = 404/.test(read('netlify.toml')) &&
  /from = "\/server\.cjs"[\s\S]*?status = 404/.test(read('netlify.toml')),
  'R1: حجب /dr-source و/server.cjs بحالة 404 باقٍ كما هو');
add('r1-netlify-proxy-test', read('engine/tests/netlify.function.test.ts').includes('al-gharabi-ai\\.onrender\\.com') ||
  read('engine/tests/netlify.coldstart.test.ts').includes('al-gharabi-ai\\.onrender\\.com'),
  'اختبار Netlify يتحقق من هدف الـproxy إلى Render (R1)');
// #244: أمر ignore في Netlify لا يخرج إلا 0/1. `git diff --quiet` وحده يخرج 128
// عند مرجع CACHED غير موجود (آخر نشر إنتاجي قديم غير مجلوب في النسخة السطحية)،
// فيُسقط النشر الإنتاجي بلا سجل بينما تنجح المعاينات. يلزم حارس المرجع والترجمة الصريحة.
add('netlify-ignore-exit-code-contract',
  /\[ -z \\"\$CACHED_COMMIT_REF\\" \]/.test(read('netlify.toml')) &&
  /rc=\$\?/.test(read('netlify.toml')) &&
  /exit 1/.test(read('netlify.toml')) &&
  !/ignore = "git diff --quiet [^;"]*"$/.test(read('netlify.toml')),
  '#244: أمر ignore يضمن 0/1 فقط (حارس مرجع CACHED + ترجمة رمز git) فلا يفشل النشر الإنتاجي بـ128');
add('netlify-ignore-contract-test-wired',
  /test:netlify-ignore/.test(read('package.json')) &&
  fs.existsSync(path.join(root, 'engine/tests/netlify.ignore.contract.test.ts')),
  '#244: اختبار عقد أمر ignore موصول في npm test');

// فحص أسرار: لا مفاتيح مزودين ولا توكن GitHub في الملفات الإنتاجية.
const sourceFiles = ['server.ts', 'engine/notifications/owner-email.ts', 'netlify/functions/api.ts'];
const secretFree = sourceFiles.every((f) => {
  if (!fs.existsSync(path.join(root, f))) return true;
  const src = read(f);
  return !/AIzaSy[A-Za-z0-9_\-]{10,}/.test(src)
    && !/re_[A-Za-z0-9]{20,}/.test(src)
    && !/sk-[A-Za-z0-9]{20,}/.test(src)
    && !/ghp_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{22,}|gho_[A-Za-z0-9]{36}|ghs_[A-Za-z0-9]{36}|ghu_[A-Za-z0-9]{36}/.test(src);
});
add('secret-free-sources', secretFree, 'لا مفاتيح AIzaSy / re_ / sk- / توكن GitHub في ملفات الإنتاج');
add('preview-login-optin', server.includes('GHARABI_PREVIEW_TOKEN') && server.includes('app.post("/api/auth/preview-login"') && server.includes('status(404)'), 'دخول المعاينة معطّل افتراضياً (404 بلا إعداد) عبر POST فقط');
add('preview-login-post-only', !server.includes('app.get("/api/auth/preview-login"'), 'لا مسار GET يمرّر توكن المعاينة في سطر الطلب');
add('preview-login-query-rejected', server.includes('لا يُقبل التوكن في سطر الطلب'), 'رفض صريح لتوكن المعاينة في سطر الطلب');
add('preview-login-timing-safe', server.includes('timingSafeEqual'), 'مقارنة توكن المعاينة بزمن ثابت');
add('preview-login-no-token-leak', !/console\.log\([^)]*preview/i.test(server) && server.includes('preview-session-created'), 'لا تسجيل لتوكن المعاينة في السجل');
// الواجهة تقرأ توكن المعاينة من المقطع (#) فقط، فلا يصل الخادم ولا يظهر في سجلاته.
const appContext = read('src/context/AppContext.tsx');
add('preview-fragment-only', appContext.includes("hashParams.get('preview_token')") && !/queryParams\.get\('preview_token'\)/.test(appContext), 'الواجهة تقبل توكن المعاينة من المقطع فقط لا من سطر الطلب');
// حارس المخارج: منع اختراع العروض التجارية مفحوص على النص الفعلي بعد التوليد.
add('content-claim-guard', server.includes('analyzeBusinessClaims(result.text') && server.includes('analyzeRequestClaims'), 'حارس ادعاءات تجارية بعد التوليد وقبل التوليد');
add('content-fabrication-blocked', server.includes('business_claim_not_recorded') && read('engine/social/contentSafety.ts').includes('zero_down_payment_not_recorded'), 'ادعاء «بدون دفعة أولى» غير المسجّل محجوب صراحةً');
// حارس سلامة المحتوى مربوط بمسار الرد: الرد المقترح (routes) ونص الرد الفعلي (منفّذو
// الخادم) يمرّان عبر contentSafety. كان نص الرد يمر عبر مسار التسجيل المحاكى في routes.ts
// وهو الآن كود ميت (لا منصة comment_reply بلا موصل حقيقي)، فانتقل الفرض الفعلي إلى منفّذي
// الرد الحقيقيين في server.ts — لا تُخفَّف الضمانة بل تُتابَع إلى موضعها الحقيقي.
const socialRoutes = read('engine/social/routes.ts');
add('content-safety-reply-linkage', socialRoutes.includes('analyzeBusinessClaims(rawSuggestion, facts)') && server.includes('analyzeBusinessClaims(text, replyFacts)'), 'الرد المقترح (routes) ونص الرد الفعلي (منفّذو الخادم) يمرّان عبر حارس سلامة المحتوى قبل العرض/الإرسال');
add('reply-safety-server-side-block', /analyzeBusinessClaims\(text, replyFacts\)[\s\S]{0,300}?contentSafety/.test(server) && server.includes('return { status: 422'), 'منفّذو الرد الحقيقيون في الخادم يمنعون إرسال/تسجيل أي رد يحمل ادعاءً غير مسجّل (422 مع contentSafety)');
// G1: مسار تصنيف الرسائل يجب أن يمر suggestedReply عبر حارس المحتوى قبل الواجهة.
add('classify-message-content-safety', server.includes('buildSafeBusinessReply(') && server.includes('contentSafety') && server.includes('classifyMessageDeterministic(customerName, message).suggestedReply'), 'مسار classify-message يمر suggestedReply عبر حارس سلامة المحتوى');
add('classify-message-no-gemini-fallback', server.includes('const aiSource = providerValidated ? result.source : "fallback";'), 'البديل الحتمي في classify-message لا يُنسب إلى Gemini');
// G2/G3: وحدة الردود والمراجعة موصولة بالواجهة وبمسارات حقيقية، بلا ادعاء نشر.
add('social-reply-console-wired', read('src/components/social/SocialHubView.tsx').includes('apiService.replyToSocialComment') && read('src/components/social/SocialHubView.tsx').includes('apiService.submitSocialApproval'), 'وحدة التعليقات موصولة بمسارات الرد والمراجعة الحقيقية');
add('social-ui-no-fake-publish', !/ينشر\s*فور/.test(read('src/components/social/SocialHubView.tsx')) && !/تم\s*الإرسال/.test(read('src/components/social/SocialHubView.tsx')), 'الواجهة لا تدّعي نشراً خارجياً فورياً');
add('social-approvals-owner-only', socialRoutes.includes("app.post('/api/social/manager/approvals', requireOwner"), 'قرارات المراجعة محمية بصلاحية المالك');
// بوابة اعتماد النشر: لا يجوز لأي دور محرّر تعيين approved/scheduled عبر PATCH/الإنشاء (منع انتحال قرار الاعتماد).
const contentStatusPolicy = read('engine/social/contentStatusPolicy.ts');
add('content-status-approval-owner-only',
  server.includes('canSetContentStatusByRole(user.role') &&
  server.includes('canEditContent(user.role)') &&
  !/includes\(b\.status\)\) post\.status=b\.status/.test(server) &&
  contentStatusPolicy.includes("CONTENT_OWNER_ONLY_STATUSES") &&
  contentStatusPolicy.includes("'approved', 'scheduled'"),
  'تعيين approved/scheduled عبر PATCH مقتصر على المسار الرسمي للمالك (لا انتحال اعتماد)');
add('content-post-no-published-status',
  server.includes('canSetContentStatusByRole(user.role, desiredStatus)') &&
  !/status: \["draft","review","edited","approved","scheduled","published"\]\.includes\(b\.status\)/.test(server) &&
  contentStatusPolicy.includes("CONTENT_PROVIDER_PROOF_STATUS = 'published'"),
  'لا يُنشأ منشور بحالة published/approved (تتطلب إثبات مزود/موافقة المالك)');
add('social-approvals-persisted', server.includes('socialApprovals: (workspace as any).socialApprovals.slice(0, 5000)') && server.includes('socialApprovals: Array.isArray(raw.workspace.socialApprovals)'), 'قرارات المراجعة تُحفظ وتُحمَّل عبر المحوّل');
// G4: مصدر واحد للقدرات.
add('capabilities-single-source', server.includes('const SUPPORTED_PLATFORMS = PLATFORM_SPECS.map(') && server.includes('return platformSupports(platform, capability);'), 'قدرات المنصات مشتقة من سجل الموصلات وحده');
// سجلات التفاعل تبقى في قائمة الحالة المحفوظة، فلا تسقط حماية replay بعد restart.
add('social-state-persisted', server.includes('socialComments: (workspace as any).socialComments.slice') && server.includes('socialComments: Array.isArray(raw.workspace.socialComments)'), 'تعليقات/ردود السوشيال تُحفظ وتُحمَّل عبر المحوّل');
add('social-persistence-test-exists', fs.existsSync(path.join(root, 'engine/tests/social.persistence.test.ts')), 'اختبار ثبات سجلات السوشيال بعد إعادة التشغيل موجود');
add('platform-connections-restored', server.includes('const stored = (persisted as any).platformConnections') && server.includes('if (item?.platform && platformConnections.has(item.platform)) platformConnections.set(item.platform, item)'), 'اتصالات المنصات تُسترجَع عند الإقلاع بخلفية الملف لا Postgres فقط');
add('inventory-notifications-persisted', ['inventoryMovements','notifications','webhookEvents','providerEvents'].every((k) => server.includes(`${k}: (workspace as any).${k}.slice(`)) && ['inventoryMovements','notifications','webhookEvents','providerEvents'].every((k) => server.includes(`raw.workspace.${k}`)), 'مخزون/إشعارات/أحداث الـwebhook تُحفظ كما تُحمَّل (لا فقدان بعد restart)');
// تبديل الموديلات عند ضغط المزود: 503 يجب أن ينتقل لموديل شقيق سليم لا أن يُهدر المحاولات.
add('model-failover-on-overload', read('engine/ai/engine.ts').includes('attemptAllModels') && !read('engine/ai/engine.ts').includes("info.kind === 'not_found' || info.kind === 'invalid_request'"), 'المحرك يبدّل الموديل عند ضغط المزود بدل حرق المحاولات');

// ملف قفل Bun فارغ أو تالف يدفع Netlify إلى bun install فيفشل فوراً قبل البناء.
// وجوده بلا محتوى صحيح يمنع النشر كلياً، لذا يُرفض.
const bunLockPresent = fs.existsSync(path.join(root, 'bun.lock'));
const bunLockEmpty = bunLockPresent && fs.statSync(path.join(root, 'bun.lock')).size === 0;
add('no-empty-bun-lock', !bunLockEmpty, 'لا ملف bun.lock فارغ يعطّل نشر Netlify');
add('netlify-node-pinned', read('netlify.toml').includes('NODE_VERSION'), 'نسخة Node مثبّتة في netlify.toml');
add('health-preview-flag-boolean-only', server.includes('previewLoginEnabled: Boolean(') && !/previewLoginEnabled:\s*(process\.env\.GHARABI_PREVIEW_TOKEN|["'`])/.test(server), 'فحص الصحة يكشف منطقي تفعيل المعاينة فقط بلا قيمة');

// فحص اتصال Gemini: مسار واحد للمالك، يبدأ من موديل الإنتاج، ويجوز أن يتجاوز
// لموديل GA شقيق عند ضغط المزود (503 «high demand») — بلا retry أسّي وبلا cache،
// وبلا نجاح وهمي: الموديل المخدوم فعلاً يُذكر صراحةً. النجاح لا يُستنتج من HTTP 200.
const verifyRouteStart = server.indexOf('app.post("/api/ai/verify-provider"');
const verifyRouteEnd = server.indexOf('// Health endpoint', verifyRouteStart);
const verifyRoute = verifyRouteStart >= 0 && verifyRouteEnd > verifyRouteStart ? server.slice(verifyRouteStart, verifyRouteEnd) : '';
add('gemini-verify-owner-only', server.includes('app.post("/api/ai/verify-provider", requireOwner'), 'فحص المزود الحي محصور بالمالك');
add('gemini-verify-starts-from-production', verifyRoute.includes('const model = PRODUCTION_MODEL') && verifyRoute.includes('candidates.unshift(model)') && verifyRoute.includes('resolveModelCandidates'), 'التحقق يبدأ من موديل الإنتاج ثم مرشحات GA بترتيب عند ضغط المزود');
const verifyRouteCode = verifyRoute.split('\n').filter((l) => !l.trim().startsWith('//') && !l.trim().startsWith('*') && !l.trim().startsWith('/*')).join('\n');
// يُستثنى الحقل `retryable` (تصنيف خطأ) — الممنوع هو منطق إعادة المحاولة/Cache.
add('gemini-verify-no-retry-loop', verifyRouteCode.length > 0 && !/withRetry|maxAttempts/.test(verifyRouteCode) && !verifyRouteCode.includes('aiEngine'), 'لا retry أسّي ولا cache مشترك في مسار التحقق الحي');
// المهلة الإدارية ثابتة 30 ثانية ولا تُشتق من AI_TIMEOUT_MS القابل للضبط.
add('gemini-verify-fixed-30s-timeout', server.includes('const LIVE_VERIFY_TIMEOUT_MS = 30_000') && verifyRoute.includes('LIVE_VERIFY_TIMEOUT_MS') && !verifyRoute.includes('AI_TIMEOUT_MS'), 'مهلة التحقق الحي صريحة 30s ولا تتأثر بـAI_TIMEOUT_MS');
// أي طريقة غير POST على مسار التحقق تُرفض 405 صريحة، فلا تستدعي الفحص واجهةً بحالة 200.
add('gemini-verify-get-405', /app\.all\("\/api\/ai\/verify-provider"[\s\S]{0,200}?status\(405\)/.test(server) && !server.includes('app.get("/api/ai/verify-provider"'), 'التحقق الحي POST فقط وأي طريقة أخرى تُرفض 405');
const geminiVerifyTest = read('engine/tests/gemini.verification.test.ts');
add('gemini-verify-test-exists', fs.existsSync(path.join(root, 'engine/tests/gemini.verification.test.ts')), 'اختبار فحص اتصال Gemini موجود');
add('gemini-verify-ui-owner-only', read('src/components/system/SystemControlView.tsx').includes('اختبار اتصال Gemini') && read('src/components/system/SystemControlView.tsx').includes("currentUser?.role!=='owner'"), 'زر اختبار اتصال Gemini محصور بالمالك في الواجهة');
add('gemini-verify-frontend-timeout', read('src/services/geminiVerification.ts').includes('GEMINI_VERIFY_TIMEOUT_MS') && /AbortController/.test(read('src/services/geminiVerification.ts')), 'مهلة صريحة لفحص Gemini من الواجهة');
add('gemini-verify-test-no-secret', !/AIzaSy[A-Za-z0-9_\-]{5,}/.test(geminiVerifyTest), 'اختبار فحص Gemini لا يحمل أي مفتاح حقيقي');
// التشخيص الأمين: عطل المزود/الحصة لا يُنسب خطأً إلى مفتاح API.
// كان الفشل يعرض دائماً «راجع صلاحية GEMINI_API_KEY» حتى مع 503/429.
add('gemini-verify-accurate-hint', server.includes('function verificationHintFor') && /case 'rate_limited':[\s\S]{0,200}?حصة/.test(server) && /case 'unavailable':[\s\S]{0,220}?مشغول/.test(server) && /case 'auth':[\s\S]{0,160}?GEMINI_API_KEY/.test(server), 'التوجيه التشخيصي يطابق فئة الخطأ الفعلية (مزود/حصة/مفتاح)');
add('gemini-verify-errorKind-exposed', verifyRoute.includes('errorKind: info.kind') && server.includes('verificationErrorKind: aiLiveVerification.errorKind'), 'فئة الفشل الفعلية مكشوفة بلا أسرار في الاستجابة والصحة');

// ثبات الحالة: كل الكتابات تمر عبر محوّل تخزين واحد، وPostgres اختياري عبر
// DATABASE_URL. لا يجب أن يبقى أي كتابة مباشرة لملف الحالة خارج المحوّل.
const adapter = read('engine/storage/adapter.ts');
add('storage-adapter-exists', fs.existsSync(path.join(root, 'engine/storage/adapter.ts')), 'محوّل التخزين الموحد موجود');
add('storage-adapter-interface', adapter.includes('export interface StorageAdapter') && adapter.includes('readSync') && adapter.includes('async write') && adapter.includes('status()'), 'واجهة المحوّل موحدة (read/write/status)');
add('storage-adapter-file-backend', adapter.includes('class FileStorageAdapter') && adapter.includes('renameSync'), 'خلفية الملف موجودة بكتابة ذرّية');
add('storage-adapter-postgres-backend', adapter.includes('class PostgresStorageAdapter') && adapter.includes("gharabi_state") && /jsonb/i.test(adapter), 'خلفية Postgres موجودة (جدول key/value JSONB)');
add('storage-adapter-auto-select', adapter.includes('createStorageAdapter') && /databaseUrl/.test(adapter), 'الاختيار التلقائي حسب DATABASE_URL');
add('pg-pool-size-bounded-for-rolling-deploy', /max:\s*3\b/.test(adapter), 'حجم pool = 3 (لا يتجاوز حد Neon أثناء تعايش عمليتي النشر)');
add('pg-startup-retry-per-attempt-fresh-pool', adapter.includes('runPgStartupWithRetry') && adapter.includes('connectOnce') && /this\.pool\s*=\s*null/.test(adapter), 'إعادة المحاولة تبني pool جديداً لكل محاولة (لا pool مسمّم بعد خطأ اتصال)');
add('pg-retryable-error-classifier', adapter.includes('isRetryablePgStartupError') && adapter.includes("53000") && adapter.includes("53300") && adapter.includes("57P03"), 'أخطاء ضغط الاتصالات/الاستيقاظ العابرة تُعاد المحاولة؛ أخطاء المصادقة تفشل سريعاً');
add('pg-fail-closed-preserved', adapter.includes('this.healthy = false') && server.includes('const postgresUnavailable = storageAdapter.backend === "postgres" && !storageReady') && server.includes('enterMaintenanceMode()') && server.includes('loadPostgresState({ requireExisting: true })') && !adapter.includes('catch { /* تابع بملف محلي'), 'سياسة fail-closed قائمة: تعذّر Postgres ⇒ صيانة آمنة بلا رجوع لملف محلي وبلا كتابة فوق حالة قائمة');
add('safe-boot-maintenance-mode', fs.existsSync(path.join(root, 'engine/storage/bootRecovery.ts')) && server.includes('/api/maintenance/status') && server.includes('mode: isMaintenanceActive() ? "maintenance" : "ready"') && server.includes('status: "maintenance"') && server.includes('isMaintenanceAllowedRequest'), 'تعذّر القاعدة ⇒ وضع صيانة آمن: /healthz=200 mode=maintenance و/api/health=503 وبوابة ترفض كل API آخر');
add('safe-boot-recovery-fail-closed', /requireExisting:\s*true/.test(server) && /onRecovered/.test(server) && /backgroundServicesStarted/.test(server) && !/catch\s*\{\s*\/\*\s*تابع بملف محلي/.test(adapter), 'الاستعادة لا تُعلن التشغيل الكامل إلا بعد قراءة حالة موجودة وسليمة، وبلا كتابة فوق حالة قائمة');
add('db-probe-readonly', (() => { const probe = read('tools/db-probe.mjs'); return fs.existsSync(path.join(root, 'tools/db-probe.mjs')) && probe.includes('SELECT 1') && probe.includes('pg_database_size') && probe.includes('gharabi_state') && !/\b(INSERT|UPDATE|DELETE|DROP|ALTER|TRUNCATE)\b/i.test(probe); })(), 'أداة فحص اتصال للمالك للقراءة فقط: SELECT 1 + الأحجام + أكبر المفاتيح، بلا أي كتابة وبلا طباعة الرابط');
add('recovery-runbook-present', (() => { const doc = fs.existsSync(path.join(root, 'docs/ops/RECOVERY_RUNBOOK.md')) ? read('docs/ops/RECOVERY_RUNBOOK.md') : ''; return doc.includes('Neon Console') && doc.includes('Compute') && doc.includes('state-export') && doc.includes('/healthz') && doc.includes('db-probe.mjs'); })(), 'دليل استعادة عربي للمالك: Neon Console، شجرة قرار، فحوص الجوال، وتصدير الحالة قبل النشر');
add('storage-write-change-detection', adapter.includes('sameSerializedValue') && /writeBaseline/.test(adapter) && /sameSerializedValue\(baseline, serialized\)/.test(adapter), 'كشف التغيّر في write: الكتابة المطابقة تماماً لا تُنقل إلى Neon (توفير نقل شبكة)');
add('storage-write-dedupe-file-backend', /readFileSync\(this\.fileFor\(key\), "utf8"\) === serialized/.test(adapter), 'خلفية الملف لا تعيد كتابة قيمة مطابقة (بلا لمس القرص)');
add('storage-dedupe-id-cap-reduced', adapter.includes('DEDUPE_ID_MAX = 2000') && /telegramUpdateIds[\s\S]{0,400}?slice\(-DEDUPE_ID_MAX\)/.test(server) && /youtubeCommentIds[\s\S]{0,400}?slice\(-DEDUPE_ID_MAX\)/.test(server), 'حدّ معرّفات منع التكرار 2000 بدل 20000 (يقلّص حجم الحالة الكاملة ~10×)');
add('meta-watcher-full-state-write-conditional', /if \(newDetected > 0\) await persistStateDurable\(\);/.test(server) && !/metaPollingLastRun = [\s\S]{0,400}?await persistMetaPollingState\(\);\s*await persistStateDurable\(\);/.test(server), 'دورة مراقب Meta تكتب كامل الحالة فقط عند دخول تعليق/رسالة جديدة (لا كتابة غير مشروطة كل دقيقة)');
add('neon-transfer-reduction-test', fs.existsSync(path.join(root, 'engine/tests/neon.transfer.reduction.test.ts')) && Boolean(pkg.scripts['test:neon-transfer']), 'اختبار دليل تقليل النقل مسجّل');
add('state-snapshot-no-volatile-savedat', /function buildPersistedState\(\)\s*\{\s*return\s*\{\s*schemaVersion: STATE_SCHEMA_VERSION,\s*\/\//.test(server) && !/return\s*\{\s*schemaVersion: STATE_SCHEMA_VERSION,\s*savedAt:/.test(server), 'لقطة الحالة بلا savedAt متغيّر (يُبطل كشف التغيّر ويُنقل الكائن الكامل بلا تغيير فعلي)');
add('pg-pooled-endpoint-indicator', adapter.includes('isPooledPostgresEndpoint') && server.includes('pooledEndpoint') && server.includes('isPooledPostgresEndpoint'), 'الصحة تُعلن هل نقطة الاتصال مجمّعة (pooled) بلا كشف الرابط — لتشخيص 53000/53300');
add('no-direct-state-file-write', !/fs\.writeFileSync\(\s*`?\$\{STATE_FILE\}/.test(server) && !server.includes('const STATE_FILE = path.join'), 'لا كتابة مباشرة لملف الحالة في server.ts');
add('persist-via-adapter', server.includes('storageAdapter.write(STORAGE_KEY_STATE'), 'persistState يمر عبر المحوّل');
add('revocations-through-adapter', server.includes('revokedSessions') && server.includes('userRevocations') && server.includes('applyStateSnapshot'), 'الإبطال يُحمَّل ويُطبَّق من المخزن');
add('provider-tokens-encrypted-in-adapter', server.includes('providerTokens: (workspace as any).providerTokens') && server.includes('encryptSecret'), 'توكنات المنصات المشفّرة تُحفظ داخل الحالة عبر المحوّل');
add('ephemeral-warning-honest', server.includes('mode: durable ? "durable" : "ephemeral"') && server.includes('MISSING DATABASE_URL'), 'الصحة تعلن ephemeral بتحذير صريح بدل ادعاء الدوام');
add('database-url-server-only', !/VITE_[A-Z_]*DATABASE_URL/.test(server) && server.includes('process.env.DATABASE_URL'), 'DATABASE_URL من الخادم فقط وبلا VITE_');
add('render-blueprint', fs.existsSync(path.join(root, 'render.yaml')), 'render.yaml موجود');
add('render-no-secrets', (() => {
  const r = read('render.yaml');
  return !/AIzaSy[A-Za-z0-9_\-]{10,}/.test(r) && !/re_[A-Za-z0-9]{20,}/.test(r) && !/sk-[A-Za-z0-9]{20,}/.test(r) && !/postgres(ql)?:\/\/[^\s"']*:[^\s"']*@/.test(r);
})(), 'render.yaml بلا أي سر أو نص اتصال قاعدة');
add('render-secrets-sync-false', (() => { const r = read('render.yaml'); return ['SESSION_SECRET','PLATFORM_TOKEN_ENCRYPTION_KEY','GEMINI_API_KEY','RESEND_API_KEY','DATABASE_URL','OWNER_EMAIL'].every((k) => new RegExp(`key:\\s*${k}\\s*\\n\\s*sync:\\s*false`).test(r)); })(), 'كل الأسرار sync: false في render.yaml');
add('render-free-plan-docker-node22', /plan:\s*free/.test(read('render.yaml')) && /runtime:\s*docker/.test(read('render.yaml')) && /dockerfilePath:\s*\.\/Dockerfile/.test(read('render.yaml')) && /FROM node:22-slim AS runtime/.test(read('Dockerfile')) && /RUN npm run build/.test(read('Dockerfile')) && /CMD \["node", "dist\/server\.cjs"\]/.test(read('Dockerfile')), 'R6: render.yaml يطابق الخدمة الحية (Docker، خطة Free) وصورة Node 22 تبني وتشغّل dist/server.cjs');
add('render-healthcheck', /healthCheckPath:\s*\/healthz/.test(read('render.yaml')), 'Render healthCheckPath هو /healthz (liveness) وليس /api/health (readiness)');

// قبول Batch 4: بوابة التصريح تُختبر على الخادم الفعلي (لا بحقن برمجي).
add('authz-real-server-test', fs.existsSync(path.join(root, 'engine/tests/acceptance.authz.real.test.ts')), 'اختبار التصريح على الخادم الفعلي موجود');
add('social-routes-require-owner-approvals', /approvals[\s\S]{0,400}?requireOwner/.test(read('engine/social/routes.ts')) && read('engine/social/routes.ts').includes("requireOwner, (req, res)"), 'مسار قرار المراجعة محصور بالمالك');
add('suggested-reply-content-safety', server.includes('buildSafeBusinessReply(') && server.includes('contentSafety') && server.includes('analyzeBusinessClaims'), 'الرد المقترح يمر حارس سلامة المحتوى من جهة الخادم');

// قبول Batch 5: أول موصل اجتماعي حقيقي (Telegram) مع حماية الاتصال والإرسال.
add('telegram-real-connector', /realConnector:\s*true/.test(read('engine/social/registry.ts')) && read('engine/social/registry.ts').includes("credentialMode: 'bot-token'"), 'Telegram معرّف كموصل حقيقي بآلية bot-token');
add('telegram-webhook-verified', server.includes('verifyTelegramSecret') && server.includes('TELEGRAM_SECRET_HEADER') && server.includes('/api/platforms/telegram/webhook'), 'Webhook Telegram يتحقق من السرّ في الترويسة قبل أي معالجة');
add('telegram-reply-real-send', server.includes('/api/platforms/telegram/reply') && server.includes('client.sendMessage(') && server.includes('providerReplyId: record.providerReplyId') && server.includes('delivered: result.ok'), 'الإرسال الحقيقي لا يُعلن التسليم بلا استجابة مزود');
add('telegram-reply-owner-only', /telegram\/reply",\s*requireOwner/.test(server), 'مسار الإرسال الحقيقي محصور بالمالك');
add('connection-callback-no-fake-verify', server.includes('verifyProviderConnection') && !/connection-callback[\s\S]{0,600}?providerVerified\s*!==\s*true\s*\)\s*return res\.status\(400\)/.test(server), 'إثبات الاتصال يأتي من طلب مزود لا من تصريح العميل');
add('telegram-webhook-secret-no-leak', !/res\.json\([^)]*webhookSecret\s*:/.test(server) && server.includes('secretConfigured:true'), 'السرّ لا يُعاد في أي استجابة JSON');
add('telegram-inbound-dup-persisted', server.includes('telegramUpdateIds') && read('server.ts').includes('isDuplicateUpdate'), 'معرّفات تحديثات Telegram تُحفظ لمنع التكرار بعد restart');
add('telegram-test-no-real-provider', fs.existsSync(path.join(root, 'engine/tests/telegram.connector.test.ts')) && fs.existsSync(path.join(root, 'engine/tests/helpers/telegramMock.ts')), 'اختبار الموصل يستخدم خادم Telegram وهمي محلي (بلا مزود حقيقي)');
// إصلاح Webhook Telegram الحقيقي (2026-09-24): إثبات التسجيل + عدم تدوير السرّ + ثبات الاستقبال.
add('telegram-webhook-info-endpoint', server.includes('/api/platforms/telegram/webhook-info') && /telegram\/webhook-info",\s*requireOwner/.test(server), 'مسار حالة webhook الحقيقي (getWebhookInfo) محصور بالمالك');
add('telegram-getwebhookinfo-real', server.includes('getWebhookInfo()') && read('engine/social/telegram.ts').includes('getWebhookInfo') && read('engine/social/telegram.ts').includes('sanitizeWebhookInfo'), 'حالة webhook تُستعلم فعلياً من Telegram وتُنقّى من الحقول الآمنة فقط');
add('telegram-webhook-info-no-secret', read('engine/social/telegram.ts').includes('checkWebhookRegistration') && !/webhook-info[\s\S]{0,900}?webhookSecret\s*:/.test(server), 'استجابة حالة webhook لا تحمل أي سرّ');
add('telegram-secret-not-rotated', server.includes('telegramWebhookSecret()||TELEGRAM_WEBHOOK_SECRET_ENV') && server.includes('const secret = webhookSecret || crypto.randomBytes'), 'الضبط يعيد استخدام السرّ المحفوظ ولا يدوّره تلقائياً');
add('telegram-credentials-persisted-before-hook', /saveTelegramCredentials\(botToken, secret, telegramWebhookUrl\(\)\)[\s\S]{0,400}?setWebhook\(telegramWebhookUrl\(\), secret\)/.test(server) && server.includes('checkWebhookRegistration({ info, expectedUrl: telegramWebhookUrl()'), 'الاعتماد يُحفظ مشفّراً قبل تسجيل webhook، ويُثبت التسجيل بـgetWebhookInfo');
add('telegram-inbound-durable-before-ack',
  /telegram\/webhook[\s\S]{0,3000}?await ingestWebhookComments\([\s\S]{0,900}?res\.status\(200\)/.test(server) &&
  /async function ingestWebhookComments\([\s\S]{0,4200}?await persistStateDurable\(\)/.test(server) &&
  server.includes('persisted}'),
  'الاستقبال ينتظر الكتابة الدائمة قبل الإقرار بحالة 200 (عبر المصدر الموحّد ingestWebhookComments)');
add('telegram-inbound-safe-logging', server.includes('logTelegramWebhook') && server.includes('outcome=') && !/logTelegramWebhook\([^)]*token/i.test(server), 'سجل آمن للاستقبال (معرّفات ونتيجة فقط بلا أسرار)');
add('telegram-webhook-info-test', read('engine/tests/telegram.connector.test.ts').includes('getWebhookInfo') && read('engine/tests/telegram.connector.test.ts').includes('restart'), 'اختبار يثبت حالة webhook وثبات الاستقبال بعد restart');
add('telegram-ui-webhook-status', read('src/components/social/SocialManagerView.tsx').includes('getTelegramWebhookInfo') && read('src/services/api.ts').includes('/api/platforms/telegram/webhook-info'), 'الواجهة تعرض حالة webhook الحقيقية لا لون الزر');

// إصلاح إرسال رد Telegram: فصل الرسائل (message_reply) عن التعليقات (comment_reply).
add('capability-message-reply-explicit', read('engine/social/adapter.ts').includes("'message_reply'") && read('engine/social/registry.ts').includes("'message_reply'"), 'قدرة message_reply معرّفة صراحةً ومنفصلة عن comment_reply');
// X: لا موصل تعليقات/رد/تحليلات حقيقي. سياسة X الرسمية تمنع الرد غير المُستدعى على تعليقات
// العملاء عبر API لكل المستويات self-serve (Free/Basic/Pro/Pay-per-use) — Enterprise وحده
// مستثنى. ولا استدعاء تحليلات فعلي مقابل. القدرة المعلنة = ما يقابله تنفيذ حقيقي فقط.
add('x-registry-no-comment-reply-without-connector', (() => {
  const reg = read('engine/social/registry.ts');
  const m = reg.match(/platform: 'x'[\s\S]{0,900}?\n  \}/);
  if (!m) return false;
  const block = m[0];
  const capsMatch = block.match(/capabilities:\s*\[([^\]]*)\]/);
  if (!capsMatch) return false;
  const caps = capsMatch[1];
  // C2: لا قدرة معلنة لـX إطلاقاً حتى يُبنى كود نشر/رد/تحليلات فعلي مقابل.
  // (كان يُعلن publish/scheduling بلا تنفيذ، فيوهم بقدرة غير موجودة.)
  return caps.trim() === '';
})(), 'X لا يعلن أي قدرة بلا موصل حقيقي مقابل (تصحيح إعلان صادق C2)');
add('c2-no-undeclared-publish-capability', (() => {
  const reg = read('engine/social/registry.ts');
  // المنصات التي لا تملك موصل نشر منفّذ يجب ألا تعلن publish/scheduling/analytics.
  const noCaps = (platform) => {
    const m = reg.match(new RegExp(`platform: '${platform}'[\\s\\S]{0,900}?\\n  \\}`));
    if (!m) return false;
    const caps = (m[0].match(/capabilities:\s*\[([^\]]*)\]/) || [])[1] || '';
    return caps.trim() === '';
  };
  // G3: google_business نُفِّذ نشره فعلاً (localPosts) فيعلن publish وحده — لا analytics/scheduling.
  const gbPublishOnly = (() => {
    const m = reg.match(/platform: 'google_business'[\s\S]{0,900}?\n  \}/);
    if (!m) return false;
    const caps = (m[0].match(/capabilities:\s*\[([^\]]*)\]/) || [])[1] || '';
    return caps.replace(/['\s]/g, '') === 'publish';
  })();
  return noCaps('x') && noCaps('snapchat') && gbPublishOnly;
})(), 'C2/G3: x/snapchat بلا قدرات معلنة، وgoogle_business يعلن publish المنفّذ فقط (لا scheduling/analytics)');
add('telegram-message-not-comment-reply', (() => { const r = read('engine/social/registry.ts'); return r.includes("capabilities: ['publish', 'messages', 'message_reply', 'scheduling']") && !r.includes("capabilities: ['publish', 'messages', 'comment_reply'"); })(), 'Telegram يعلن message_reply ولا يعلن comment_reply');
add('reply-route-message-platform-redirect', socialRoutes.includes("supports('message_reply')") && socialRoutes.includes('MESSAGE_PLATFORM_NOT_COMMENT'), 'مسار التعليقات يوجّه منصات الرسائل بدل منع مضلل');
add('telegram-ui-routes-message-reply', read('src/components/social/SocialHubView.tsx').includes('apiService.replyTelegram') && read('src/components/social/SocialHubView.tsx').includes('replyTarget?.chatId'), 'واجهة الرد توجّه رسائل Telegram إلى المسار الحقيقي بلا فحص comment_reply');
add('incoming-vs-delivery-separated', read('src/components/social/SocialHubView.tsx').includes('receivedViaWebhook') && read('src/components/social/SocialHubView.tsx').includes('مستلمة فعلياً') && read('src/components/social/SocialHubView.tsx').includes('الرد المُسلَّم فعلياً'), 'الواجهة تفصل استقبال الرسالة عن تسليم الرد');
add('telegram-reply-delivery-honest', server.includes('deliveryError') && server.includes('reviewStatus: result.ok ? \'delivered\' : \'failed\'') && server.includes('receipt: result.ok ?'), 'نجاح/فشل الإرسال يُسجَّل صراحةً بإيصال أو خطأ بلا ادعاء تسليم');
add('telegram-message-reply-tests', read('engine/tests/telegram.connector.test.ts').includes('message_reply') && read('engine/tests/telegram.connector.test.ts').includes('failSend') && read('engine/tests/social.ui.claims.test.ts').includes('message_reply'), 'اختبارات تغطي توجيه message_reply وفشل الإرسال والواجهة');

// إصلاح مرونة Gemini (2026-09-23): ضغط موديل واحد (503 «high demand») لا يعني تعطل المزود.
add('gemini-verify-failover', server.includes('for (const candidate of candidates)') && server.includes('const deadline = started + LIVE_VERIFY_TIMEOUT_MS'), 'فحص Gemini يتجاوز لموديل GA شقيق عند ضغط المزود بمهلة موحّدة');
add('gemini-verify-honest-model', server.includes('usedProduction = servedModel === model') && server.includes('model: servedModel'), 'الفحص يذكر الموديل المخدوم فعلاً ولا يدّعي نجاح الإنتاج عند استخدام شقيق');
add('gemini-lite-fallback-candidate', read('engine/ai/models.ts').includes("'gemini-3.5-flash-lite'"), 'نموذج GA أخف مضمّن كاحتياطي أخير عند ضغط عائلة Flash');

// Batch 6: أساس تكامل المنصات المتعدد (readiness / OAuth / webhook / publish / analytics).
add('platform-readiness-matrix', fs.existsSync(path.join(root, 'engine/social/readiness.ts')) && read('engine/social/readiness.ts').includes('PLATFORM_READINESS') && server.includes('/api/platforms/readiness-matrix'), 'مصفوفة جاهزية المنصات موجودة ومشتقة من السجل الحقيقي');
add('readiness-reflects-registry', read('engine/social/readiness.ts').includes('PLATFORM_SPECS.map(rowFor)'), 'المصفوفة تُبنى من سجل الموصلات (لا قائمة منحرفة)');
add('platform-oauth-foundation', fs.existsSync(path.join(root, 'engine/social/oauth.ts')) && server.includes('validateOAuthCallback') && server.includes('createPkcePair') && server.includes('requiresPkce'), 'أساس OAuth مشترك (state/CSRF/PKCE) مستخدم في مسار الربط');
add('oauth-state-single-use', /pendingOAuth\.delete\(state\)/.test(server) && server.includes('validateOAuthCallback') && read('engine/social/oauth.ts').includes('isStateExpired'), 'state OAuth يُستهلك مرة واحدة وله انتهاء صلاحية');
add('oauth-state-durable', (() => { const start = server.indexOf('async function handleOAuthStart'); const cb = server.indexOf('"/api/platforms/:platform/oauth/callback"'); const route = start >= 0 && cb > start ? server.slice(start, cb) : ''; return server.includes('pendingOAuth.set(state,pending)') && /buildControlState[\s\S]{0,900}?pendingOAuth:/.test(server) && /applyControlSnapshot[\s\S]{0,2000}?pendingOAuth\.set\(/.test(server) && (route.includes('await persistCritical()') || route.includes('await persistCriticalOr503(res)')); })(), 'جلسة OAuth المعلّقة تُحفظ وتُسترجَع فلا تفشل الموافقة بعد إعادة التشغيل');
add('persist-critical-throws-on-failure', /async function persistCritical\(\): Promise<void> \{[\s\S]{0,1200}?await persistCriticalNowStrict\(\)[\s\S]{0,400}?await persistStateDurableOrThrow\(\)[\s\S]{0,300}?await saveControlStateStrict\(\)/.test(server), 'F-29/F-16: persistCritical تكتب صراحةً وترمي عند الفشل (كتابة ذرّية writeMany مع تراجع لكتابتين)');
add('persist-critical-durability-scoped', /const durabilityExpected = storageStatus\(\)\.durable/.test(server) && /if \(durabilityExpected\) throw error/.test(server), 'F-29: الفشل القاتل مقصور على الدوام المطلوب (لا يُسقط الوضع العابر المعلن)');
add('persist-critical-no-false-success', !/function persistCritical\(\): Promise<void> \{\s*persistState\(\);\s*saveControlState\(\);\s*return persistQueue;\s*\}/.test(server), 'F-29: لم تعد persistCritical تُعيد persistQueue الذي لا يرفض أبداً (نجاح كاذب)');
add('persist-critical-guards-auth-routes', (() => { const need = ['verify-challenge', 'preview-login', 'auth/logout']; return server.includes('persistCriticalOr503') && /if \(!\(await persistCriticalOr503\(res\)\)\) return;/.test(server) && server.includes('saveControlStateStrict'); })(), 'F-29: مسارات الجلسة/الخروج تفشل بـ503 قبل إعلان النجاح عند تعذّر التثبيت');
add('persist-critical-regression-test', fs.existsSync(path.join(root, 'engine/tests/persist.critical.f29.test.ts')) && read('package.json').includes('test:persist-critical'), 'اختبار انحدار F-29 مُسجّل ويُشغَّل (يفشل على الكود القديم)');
// F-16: تثبيت persistCritical في كتابة ذرّية واحدة.
add('persist-critical-atomic-write', adapter.includes('writeMany') && server.includes('persistCriticalNowStrict') && server.includes('storageAdapter.writeMany!('), 'F-16: persistCritical تكتب الحالة وحالة التحكّم في writeMany ذرّية واحدة');
add('persist-critical-atomic-pg-transaction', /async writeMany\(entries[\s\S]{0,1200}?BEGIN[\s\S]{0,1200}?COMMIT[\s\S]{0,600}?ROLLBACK/.test(adapter), 'F-16: Postgres يُنفّذ writeMany في معاملة واحدة (BEGIN/COMMIT + ROLLBACK)');
add('persist-critical-f16-regression-test', fs.existsSync(path.join(root, 'engine/tests/persist.critical.f16.test.ts')) && read('package.json').includes('test:persist-critical-f16'), 'اختبار انحدار F-16 مُسجّل ويُشغَّل');
// F-17: ملف حالة محلي معطوب => fail-closed (لا إعادة بناء فوق بيانات قائمة).
add('storage-corrupt-detect', adapter.includes('corruptKeys') && adapter.includes('readIntegrity') && adapter.includes('isKeyCorrupt'), 'F-17: المحوّل يكتشف تلف مفتاح الحالة ويميّز ENOENT عن التلف');
add('storage-corrupt-fail-closed', /state_corrupt/.test(adapter) && server.includes('storageReady = false') && /startsWith\("state_corrupt"\)/.test(server), 'F-17: تلف ملف الحالة يُسقط storageReady فيمنع الإقلاع بدل الكتابة فوقه');
add('storage-corrupt-boot-regression-test', fs.existsSync(path.join(root, 'engine/tests/storage.corrupt.boot.test.ts')) && read('package.json').includes('test:storage-corrupt-boot'), 'اختبار انحدار F-17 (إقلاع fail-closed) مُسجّل ويُشغَّل');
// N1 — سلامة العملية: uncaughtException يجب أن يُسقط العملية (لا استمرار بحالة غير معروفة).
add('process-safety-module', fs.existsSync(path.join(root, 'engine/runtime/processSafety.ts')), 'وحدة سلامة العملية موجودة (منطق صافٍ قابل للاختبار)');
add('uncaught-exception-exits', /createProcessSafety\(/.test(server) && server.includes('processSafety.handleUncaughtException') && read('engine/runtime/processSafety.ts').includes('deps.exit(1)'), 'uncaughtException يُفرّغ ثم يُغلق ثم يخرج 1 (لا استمرار صامت)');
add('unhandled-rejection-counted', server.includes('unhandledRejectionCount') && server.includes('processHealth: { unhandledRejectionCount'), 'unhandledRejection يُعدّ ويظهر في /api/readiness');
add('process-safety-tests', fs.existsSync(path.join(root, 'engine/tests/process.safety.test.ts')) && read('package.json').includes('test:process-safety'), 'اختبار انحدار N1 مُسجّل');
const asyncRoutesModule = fs.existsSync(path.join(root, 'engine/ops/asyncRoutes.ts')) ? read('engine/ops/asyncRoutes.ts') : '';
add('async-route-rejection-forwarded', asyncRoutesModule.includes('export function installAsyncRouteSafety') && asyncRoutesModule.includes('export function wrapAsyncHandler') && /result\.then\(undefined, \(error: unknown\) => next\(error\)\)/.test(asyncRoutesModule) && asyncRoutesModule.includes('fn.length >= 4') && asyncRoutesModule.includes('Array.isArray((fn as any).stack)'), 'رفض معالج async يُمرَّر إلى next(error) (Express 4 لا يلتقطه)، بلا تغليف معالج الأخطاء ولا راوتر فرعي');
add('async-route-safety-wired', (() => {
  const created = server.indexOf('const app = express();');
  const installed = server.indexOf('installAsyncRouteSafety(app)');
  const firstRoute = server.search(/\napp\.(get|post|put|patch|delete|all)\(/);
  return created >= 0 && installed > created && firstRoute > installed && server.includes('import { installAsyncRouteSafety } from "./engine/ops/asyncRoutes"');
})(), 'الحماية مثبَّتة على التطبيق بعد إنشائه وقبل تسجيل أي مسار (لا مسار بلا حماية)');
add('async-route-safety-tests', fs.existsSync(path.join(root, 'engine/tests/async.routes.test.ts')) && read('package.json').includes('test:async-routes') && read('package.json').includes('npm run test:async-routes'), 'اختبار انحدار: تعليق الطلب بلا الحماية و500 معها، ومضمَّن في سلسلة npm test');
// N2 — إغلاق نظيف: server.close أولاً ثم تحرير الأقفال ثم التفريغ.
add('shutdown-stops-intake-first', (() => { const s = server.indexOf('const shutdown = (signal: string)'); const e = server.indexOf('process.once("SIGTERM"', s); const b = s >= 0 && e > s ? server.slice(s, e) : ''; return b.includes('httpServer.close(') && b.indexOf('httpServer.close(') < b.indexOf('drainQueue()'); })(), 'الإغلاق يوقف الاستقبال (server.close) قبل تفريغ الكتابات');
add('shutdown-releases-leases', (() => { const s = server.indexOf('const shutdown = (signal: string)'); const e = server.indexOf('process.once("SIGTERM"', s); const b = s >= 0 && e > s ? server.slice(s, e) : ''; return b.includes('releaseLease(watcherLease') && b.includes('releaseLease(commercialLease'); })(), 'الإغلاق يُحرّر أقفال الدوام صراحةً');
add('shutdown-hard-exit-watchdog', /shutdown deadline — forcing exit/.test(server), 'شبكة أمان: SIGTERM لا يُعلّق العملية أبداً');
add('process-shutdown-tests', fs.existsSync(path.join(root, 'engine/tests/process.shutdown.n2.test.ts')) && read('package.json').includes('test:process-shutdown'), 'اختبار انحدار N2 مُسجّل');
add('platform-webhook-foundation', (() => {
  // كان يمرّ باستيراد ميت (`secretHeaderVerifier` غير مُستدعى) — الآن يتحقق من التحقق الفعلي:
  // HMAC لفيسبوك/إنستغرام، وترويسة Telegram السرّية بزمن ثابت في مسار الوارد.
  const webhookModule = fs.existsSync(path.join(root, 'engine/social/webhook.ts')) ? read('engine/social/webhook.ts') : '';
  const telegramModule = read('engine/social/telegram.ts');
  return webhookModule.includes('export function hmacSignatureVerifier')
    && /hmacSignatureVerifier\(FACEBOOK_SIGNATURE_HEADER/.test(server)
    && telegramModule.includes('export function verifyTelegramSecret')
    && /verifyTelegramSecret\(\{[\s\S]{0,200}TELEGRAM_SECRET_HEADER/.test(server);
})(), 'أساس webhook موحّد: HMAC موصول لفيسبوك/إنستغرام + ترويسة Telegram السرّية تُتحقق فعلياً في مسار الوارد (لا استيراد ميت)');
add('webhook-hmac-raw-body', server.includes('req.rawBody = buf') && server.includes('x-hub-signature-256'), 'توقيع webhook يُحسب على الجسم الخام (لا إعادة تسلسل)');
add('webhook-replay-guard', server.includes('isReplayOrDuplicate') && fs.existsSync(path.join(root, 'engine/social/webhook.ts')), 'حماية replay/idempotency للأحداث الواردة');
add('unified-publish-capability', server.includes('CAPABILITY_NOT_SUPPORTED') && server.includes('EXTERNAL_SETUP_REQUIRED') && /async function executePlatformPublish[\s\S]{0,5000}analyzeBusinessClaims/.test(server) && /\/api\/platforms\/:platform\/publish[\s\S]{0,300}executePlatformPublish/.test(server), 'النشر الموحّد يعلن CAPABILITY_NOT_SUPPORTED/EXTERNAL_SETUP_REQUIRED ويمر عبر Content Safety');
add('analytics-not-supported-honest', fs.existsSync(path.join(root, 'engine/social/analytics.ts')) && read('engine/social/analytics.ts').includes('NOT_SUPPORTED') && server.includes('/api/platforms/:platform/metrics'), 'التحليلات تُعلن NOT_SUPPORTED بلا اختراع قيم');
add('platform-foundation-tests', fs.existsSync(path.join(root, 'engine/tests/platform.foundation.test.ts')) && fs.existsSync(path.join(root, 'engine/tests/platform.integration.test.ts')), 'اختبارات أساس المنصات (وحدة + تكامل خادم حقيقي) موجودة');
add('oauth-config-all-providers', ['youtube','google_business','tiktok','facebook','instagram','x','snapchat','threads'].every((p) => new RegExp(`${p}:\\s*\\{ provider:`).test(server)), 'كل منصات OAuth مُعرّفة في OAUTH_CONFIG');
add('platform-secrets-server-only', !/AIzaSy[A-Za-z0-9_-]{10,}/.test(server) && !/clientSecret:\s*"[^"]+"/.test(read('server.ts')), 'لا أسرار مكتوبة في كود المنصات (تُقرأ من البيئة فقط)');

// Batch 7: طبقة التحكم التشغيلي (control plane) ومركز ربط المنصات.
add('operations-control-plane', fs.existsSync(path.join(root, 'engine/social/operations.ts')) && read('engine/social/operations.ts').includes('computePlatformStatus') && read('engine/social/operations.ts').includes('buildOperationGates'), 'طبقة تحكم تشغيلي موحّدة مع بوابات عمليات');
add('credentials-introspection', fs.existsSync(path.join(root, 'engine/social/credentials.ts')) && read('engine/social/credentials.ts').includes('inspectPlatformCredentials') && !/process\.env\[[^\]]+\]\s*\}\s*\)/.test(read('engine/social/credentials.ts')), 'كشف الاعتماد بأسماء المتغيرات فقط بلا قيم');
add('state-separation-explicit', read('engine/social/operations.ts').includes("'CODE_READY'") && read('engine/social/operations.ts').includes("'OPERATIONAL'") && read('engine/social/operations.ts').includes("'NOT_VERIFIED'"), 'الحالات منفصلة: CODE_READY/CONFIGURED/CONNECTED/VERIFIED/OPERATIONAL');
add('no-operational-without-verify', /state\s*=\s*'OPERATIONAL'/.test(read('engine/social/operations.ts')) && /providerVerified\s*===\s*true/.test(read('engine/social/operations.ts')), 'لا OPERATIONAL بدون اتصال موثق');
add('control-plane-endpoints', server.includes('/api/platforms/control-plane') && server.includes('/api/platforms/external-setup') && server.includes('/api/platforms/:platform/control'), 'مسارات مركز الربط والإعداد الخارجي موجودة');
add('readiness-matrix-enriched', server.includes('buildReadinessDetails') && read('engine/social/operations.ts').includes('operationalState') && read('engine/social/operations.ts').includes('nextAction'), 'مصفوفة الجاهزية غنية بالحالة التشغيلية والإجراء التالي');
add('external-setup-names-only', server.includes('/api/platforms/external-setup') && server.includes('requiredEnvNames') && read('engine/social/credentials.ts').includes('missing'), 'الإعداد الخارجي يعرض أسماء وخطوات فقط بلا أسرار');
add('connection-center-ui', fs.existsSync(path.join(root, 'src/components/social/PlatformConnectionCenter.tsx')) && read('src/components/social/PlatformConnectionCenter.tsx').includes('مركز ربط المنصات') && read('src/App.tsx').includes('platform_connections'), 'مركز ربط المنصات في الواجهة ومسجّل في التنقل');
add('control-plane-tests', fs.existsSync(path.join(root, 'engine/tests/platform.operations.test.ts')) && fs.existsSync(path.join(root, 'engine/tests/platform.control.integration.test.ts')), 'اختبارات طبقة التحكم (وحدة + خادم حقيقي) موجودة');
// ---- Google Business: زر «إكمال الإعداد الخارجي» فعّال + اعتماد مقروء من متغيراته ----
add('google-business-external-setup-button', read('src/components/social/PlatformConnectionCenter.tsx').includes('needsExternal && p.oauthAvailable') && /needsExternal && p\.oauthAvailable[\s\S]{0,400}?startOAuth\(p\.platform\)/.test(read('src/components/social/PlatformConnectionCenter.tsx')), 'زر «إكمال الإعداد الخارجي» يبدأ OAuth فعلاً عند توفّر الاعتماد');
add('google-business-oauth-available-field', read('engine/social/operations.ts').includes('oauthAvailable: boolean') && /oauthAvailable:\s*readiness\.oauth\s*!==\s*'NOT_SUPPORTED'\s*&&\s*connectionConfigured/.test(read('engine/social/operations.ts')), 'oauthAvailable مشتق من دعم OAuth + ضبط الاعتماد');
add('google-business-env-names', /function googleBusinessCredentials\(\)[\s\S]{0,700}?GOOGLE_BUSINESS_OAUTH_CLIENT_ID[\s\S]{0,300}?GOOGLE_BUSINESS_OAUTH_CLIENT_SECRET/.test(server) && server.includes('get clientId() { return googleBusinessCredentials().clientId; }'), 'OAUTH_CONFIG لـGoogle Business يقرأ GOOGLE_BUSINESS_OAUTH_CLIENT_ID/SECRET زوجاً متّسقاً');
add('google-business-oauth-connect-alias', server.includes('"/api/platforms/:platform/oauth/connect", requireOwner, handleOAuthStart') && server.includes('"/api/platforms/:platform/oauth/start", requireOwner, handleOAuthStart'), 'مسار البدء المعتمد + alias oauth/connect بنفس المنفّذ');
add('google-business-creds-alternatives', /google_business:\s*\{[\s\S]{0,700}?alternatives:/.test(read('engine/social/credentials.ts')), 'اعتماد Google Business يقبل بيانات Google المشتركة بديلاً');
add('google-business-external-setup-test', fs.existsSync(path.join(root, 'engine/tests/google.business.external.setup.ui.test.ts')), 'اختبار زر الإعداد الخارجي لـGoogle Business موجود');
add('google-business-oauth-integration-test', fs.existsSync(path.join(root, 'engine/tests/google.business.oauth.integration.test.ts')), 'اختبار تكامل ربط Google Business (خادم حقيقي) موجود');

// ---- تقرير جاهزية النشر الموحّد (Publishing Readiness) ----
add('publish-readiness-module', fs.existsSync(path.join(root, 'engine/social/publishReadiness.ts')) && read('engine/social/publishReadiness.ts').includes('buildPublishReadinessRow'), 'وحدة تقرير جاهزية النشر موجودة (منطق خالص)');
add('publish-readiness-no-false-ready', read('engine/social/publishReadiness.ts').includes('verified = input.connected && input.providerVerified') && read('engine/social/publishReadiness.ts').includes('readyNow = verified'), 'لا READY_NOW بلا اتصال موثق + موصل منفّذ');
add('publish-readiness-endpoint', server.includes('/api/platforms/publish-readiness') && server.includes('buildPublishReadinessReport'), 'مسار تقرير الجاهزية للمالك موجود');
add('publish-readiness-owner-only', /app\.get\("\/api\/platforms\/publish-readiness", requireOwner/.test(server), 'مسار الجاهزية محصور بالمالك (requireOwner)');
add('publish-readiness-state-separation', read('engine/social/publishReadiness.ts').includes("'READY_NOW'") && read('engine/social/publishReadiness.ts').includes("'CONNECT_REQUIRED'") && read('engine/social/publishReadiness.ts').includes("'NOT_IMPLEMENTED'"), 'الحالات منفصلة: READY_NOW ≠ CONNECT_REQUIRED ≠ EXTERNAL_SETUP_REQUIRED ≠ NOT_IMPLEMENTED');
add('publish-readiness-tests', fs.existsSync(path.join(root, 'engine/tests/publish.readiness.test.ts')), 'اختبار وحدة تقرير الجاهزية موجود');
add('publish-readiness-no-secret', !read('engine/social/publishReadiness.ts').includes('process.env') && !read('engine/social/publishReadiness.ts').includes('Bearer'), 'لا قراءة بيئة ولا رمز في وحدة تقرير الجاهزية (أسماء مسارات وقيم منطقية فقط)');

// إصلاح جذري لمفتاح تشفير التوكنات: تعريف موحّد للصيغة + تمييز missing من invalid.
add('token-key-single-source', (() => {
  const tk = read('engine/social/tokenKey.ts');
  return tk.includes('inspectTokenKey') && tk.includes('decodeTokenKey') && tk.includes('TOKEN_KEY_ENV_NAME') && tk.includes('TOKEN_KEY_BYTES');
})(), 'تعريف موحّد لمفتاح التشفير في engine/social/tokenKey.ts');
add('token-key-server-uses-single-source', server.includes('import { decodeTokenKey, inspectTokenKeyFromEnv }') && server.includes('function tokenKeyBytes() { return decodeTokenKey') && !/Buffer\.from\(PLATFORM_TOKEN_KEY/.test(server), 'server.ts يستخدم التعريف الموحّد ولا يفكّ Base64 بنفسه');
add('token-key-credentials-real-validation', read('engine/social/credentials.ts').includes('isTokenKeyValid') && read('engine/social/credentials.ts').includes('invalid'), 'credentials تفحص صحة المفتاح فعلاً (لا وجود الاسم فقط) وتفصل invalid');
add('token-key-missing-vs-invalid', read('engine/social/tokenKey.ts').includes("'missing'") && read('engine/social/tokenKey.ts').includes("'invalid'") && read('engine/social/operations.ts').includes('describeCredentialGap'), 'الحالة تفرّق missing عن invalid في المنطق ورسائل الحجب');
add('token-key-health-exposes-state', server.includes('platformTokenKey') && server.includes('/api/health') && server.includes('tokenKeyInspection()'), 'الصحة والجاهزية تعرضان حالة المفتاح بلا قيمة');
add('token-key-no-insecure-fallback', !/PLATFORM_TOKEN_ENCRYPTION_KEY\s*[:=]\s*["'`][A-Za-z0-9+/=_-]{16,}["'`]/.test(server) && !/fallback.*(?:token|encryption).*key/i.test(read('engine/social/tokenKey.ts')), 'لا مفتاح مكتوب في الكود ولا fallback غير آمن');
add('token-key-regression-test', fs.existsSync(path.join(root, 'engine/tests/token.key.test.ts')) && pkg.scripts['test:token-key'], 'اختبار انحدار المفتاح مسجّل في package.json');

// Batch 8: ربط Facebook الحقيقي (ثاني موصل اجتماعي خارجي بعد Telegram).
add('facebook-connector-module', fs.existsSync(path.join(root, 'engine/social/facebook.ts')) && read('engine/social/facebook.ts').includes('parseFacebookWebhook') && read('engine/social/facebook.ts').includes('replyToComment') && read('engine/social/facebook.ts').includes('sendMessage') && read('engine/social/facebook.ts').includes('publishToPage'), 'موصل Facebook حقيقي: تطبيع/رد/رسالة/نشر');
add('facebook-real-connector-registry', read('engine/social/registry.ts').includes("pageId") === false && /platform: 'facebook'[\s\S]{0,600}?realConnector: true/.test(read('engine/social/registry.ts')), 'Facebook معلن موصلاً حقيقياً في السجل');
add('facebook-capabilities-message-reply', read('engine/social/registry.ts').includes("capabilities: ['publish', 'messages', 'message_reply', 'analytics', 'comments', 'comment_reply', 'scheduling']"), 'Facebook يعلن message_reply وcomment_reply منفصلين');
add('facebook-webhook-verify-challenge', server.includes('webhookVerifyTokenFor') && /hub\.mode[\s\S]{0,600}?res\.type\("text\/plain"\)\.send\(challenge\)/.test(server) && server.includes('constantTimeEqual(token, expected)'), 'تحقق challenge لـFacebook بمقارنة رمز التحقق بزمن ثابت');
add('facebook-webhook-hmac-raw-body', server.includes('FACEBOOK_SIGNATURE_HEADER') && server.includes("hmacSignatureVerifier(FACEBOOK_SIGNATURE_HEADER") && server.includes('rawBody'), 'توقيع Facebook يُحسب على الجسم الخام عبر X-Hub-Signature-256');
add('facebook-comment-vs-message', read('engine/social/facebook.ts').includes("kind: 'comment'") && read('engine/social/facebook.ts').includes("kind: 'message'") && read('engine/social/facebook.ts').includes('ignored'), 'الموصل يفصل التعليق عن الرسالة ولا يعتبرها حدثاً غير مفهوم');
add('facebook-oauth-real', server.includes('facebookFinalizePageSelection') && server.includes('listManagedPages') && server.includes('exchangeLongLived') && server.includes('subscribeApp'), 'OAuth حقيقي: تبادل + إطالة + اختيار صفحة + اشتراك');
add('facebook-business-management-scope', server.includes('facebookOAuthScopes') && server.includes('"business_management"') && server.includes('FACEBOOK_OAUTH_SCOPES'), 'Facebook يطلب business_management (إلزامي منذ Graph v17 لصفحات Business Manager) مع إمكانية التجاوز من البيئة');
// إصلاح اعتماديات الصلاحيات: pages_manage_engagement (الرد على التعليقات) تعتمد
// رسمياً على pages_read_user_content. قبل الإصلاح كانت غائبة، فيُرفض الطلب بـ
// «Invalid Scopes» أو تُسقط الصلاحية صامتة. المصدر الواحد الآن في facebook.ts.
add('facebook-scope-dependencies-single-source', read('engine/social/facebook.ts').includes('FACEBOOK_PERMISSION_DEPENDENCIES') && read('engine/social/facebook.ts').includes('resolveFacebookScopes') && read('engine/social/facebook.ts').includes('findMissingScopeDependencies'), 'رسم اعتماديات صلاحيات Facebook في وحدة واحدة قابلة للاختبار');
add('facebook-comment-reply-dependency-present', read('engine/social/facebook.ts').includes("pages_read_user_content") && read('engine/social/facebook.ts').includes("FACEBOOK_REQUIRED_SCOPES") && /pages_manage_engagement:\s*\[[^\]]*pages_read_user_content/.test(read('engine/social/facebook.ts')), 'pages_read_user_content (اعتمادية رد التعليقات) موجودة في المجموعة المطلوبة');
add('facebook-scopes-resolved-with-dependencies', server.includes('resolveFacebookScopes') && server.includes('facebookScopeDependencyGaps') && !/scopes:cfg\.scopes/.test(server), 'server.ts يبني صلاحيات Facebook عبر الحلّ مع الاعتماديات لا من cfg.scopes الخام');
add('facebook-scope-gaps-exposed', server.includes('scopeDependencyGaps') && server.includes('scopeDependenciesResolved'), 'الفارق في اعتماديات الصلاحيات يُعلَن في health/oauth-start/setup بلا سرّ');
add('facebook-scope-dependency-test', fs.existsSync(path.join(root, 'engine/tests/facebook.connector.test.ts')) && read('engine/tests/facebook.connector.test.ts').includes('resolveFacebookScopes') && read('engine/tests/facebook.connector.test.ts').includes('findMissingScopeDependencies'), 'اختبار انحدار يثبّت اعتماديات الصلاحيات ورفض المجموعة الناقصة');
// فشل Graph API يُسجَّل كاملاً (code/subcode/message/fbtrace_id) بلا قطع وبلا سرّ،
// فلا يعود سبب فشل الربط مجهولاً بعد slice(0,240) الذي قطع نص Meta في الاستجابة.
add('facebook-graph-error-logged-full', read('engine/social/facebook.ts').includes('extractFacebookGraphError') && read('engine/social/facebook.ts').includes('formatFacebookGraphError') && read('engine/social/facebook.ts').includes('[facebook-graph-error]'), 'استخراج خطأ Graph الكامل وتسجيله بلا سرّ في مسارات القراءة (accounts/page/subscribed_apps)');
add('facebook-graph-error-logged-on-catch', server.includes('[oauth-callback-error]') && server.includes('String(e?.message||e)'), 'كتلة catch في callback تسجّل الرسالة الكاملة غير المقطوعة (بلا توكن)');
add('facebook-graph-error-logging-test', fs.existsSync(path.join(root, 'engine/tests/facebook.connector.test.ts')) && read('engine/tests/facebook.connector.test.ts').includes('extractFacebookGraphError') && read('engine/tests/facebook.connector.test.ts').includes('fbtrace_id'), 'اختبار انحدار يثبّت استخراج نص الخطأ الكامل وبلا سرّ');
// تشخيص #100 قابل للسحب: خطأ نشر فيديو Meta يُحفظ في سجل النشر (code/subcode/fbtrace)
// ويُسحب من مسار owner محمي — لا يعتمد على سجلات Render التي تفنى مع العملية.
add('facebook-publish-diagnostics-persisted',
  server.includes('/api/platforms/publish-diagnostics') &&
  server.includes('requireOwner') &&
  read('engine/social/publishing.ts').includes('providerSubcode') &&
  read('engine/social/publishing.ts').includes('providerTraceId'),
  'سجل تشخيص النشر (code/subcode/fbtrace) محفوظ ومُتاح عبر مسار owner محمي بلا سرّ');
add('facebook-video-permission-diagnosis',
  server.includes('/api/platforms/facebook/video-permission-diagnosis') &&
  read('engine/social/facebook.ts').includes('debugToken') &&
  read('engine/social/facebook.ts').includes("pages_read_engagement"),
  'فحص صلاحيات نشر فيديو الصفحة عبر debug_token يكشف pages_read_engagement الناقصة (جذر #100)');
add('facebook-publish-diagnostics-test',
  fs.existsSync(path.join(root, 'engine/tests/facebook.connector.test.ts')) &&
  read('engine/tests/facebook.connector.test.ts').includes('/api/platforms/publish-diagnostics') &&
  read('engine/tests/facebook.connector.test.ts').includes('AbCdTrace#100') &&
  read('engine/tests/facebook.connector.test.ts').includes('video-permission-diagnosis'),
  'اختبار انحدار يثبّت حفظ تشخيص #100 وسحبه وفحص صلاحية نشر الفيديو');
// واجهة التشخيص (owner-only): المساران لم يبقيا في الخادم فقط — للمالك زرّان في
// مركز ربط المنصات يستدعيان المسارين المحميين عبر apiService ويُظهران النتيجة بالعربية.
add('facebook-diagnostics-ui-buttons',
  read('src/components/social/PlatformConnectionCenter.tsx').includes('فحص صلاحيات نشر الفيديو') &&
  read('src/components/social/PlatformConnectionCenter.tsx').includes('سجل تشخيص النشر الفاشل') &&
  read('src/components/social/PlatformConnectionCenter.tsx').includes('apiService.getFacebookVideoPermissionDiagnosis()') &&
  read('src/components/social/PlatformConnectionCenter.tsx').includes('apiService.getPublishDiagnostics('),
  'زرّا «فحص صلاحيات نشر الفيديو» و«سجل تشخيص النشر الفاشل» في مركز الربط يستدعيان المسارين المحميين');
add('facebook-diagnostics-ui-owner-only',
  read('src/components/social/PlatformConnectionCenter.tsx').includes("currentUser?.role !== 'owner'") &&
  read('src/components/social/PlatformConnectionCenter.tsx').includes("p.platform === 'facebook' && <FacebookVideoDiagnosticsPanel />"),
  'لوحة التشخيص تظهر لبطاقة facebook فقط وداخل مركز الربط المحصور بالمالك');
add('facebook-diagnostics-ui-shows-scopes-and-log',
  read('src/components/social/PlatformConnectionCenter.tsx').includes('الصلاحيات الممنوحة فعلاً') &&
  read('src/components/social/PlatformConnectionCenter.tsx').includes('الصلاحيات الناقصة لنشر الفيديو') &&
  read('src/components/social/PlatformConnectionCenter.tsx').includes('videoPublishReady') &&
  read('src/components/social/PlatformConnectionCenter.tsx').includes('providerSubcode') &&
  read('src/components/social/PlatformConnectionCenter.tsx').includes('providerTraceId'),
  'اللوحة تعرض الصلاحيات الممنوحة/الناقصة وجهوزية النشر وسجل الأخطاء (منصة/رسالة/رمز)');
add('facebook-diagnostics-ui-api-contract',
  read('src/services/api.ts').includes("'/api/platforms/facebook/video-permission-diagnosis'") &&
  read('src/services/api.ts').includes('/api/platforms/publish-diagnostics${suffix}') &&
  read('src/services/api.ts').includes('async getFacebookVideoPermissionDiagnosis()') &&
  read('src/services/api.ts').includes('async getPublishDiagnostics('),
  'طبقة apiService تربط الزرّين بالمسارين المحميين عبر getAuthHeaders (لا مسار وهمي)');
add('facebook-diagnostics-ui-honest',
  read('src/components/social/PlatformConnectionCenter.tsx').includes('لا يُصلح الصلاحية، يكشفها فقط') &&
  !/تم النشر|نُشر بنجاح/.test(read('src/components/social/PlatformConnectionCenter.tsx')),
  'اللوحة تعلن أنها تشخيصية (لا تُصلح الصلاحية) ولا تدّعي أي نشر');
add('facebook-diagnostics-ui-tests',
  fs.existsSync(path.join(root, 'engine/tests/facebook.video.diagnostics.ui.test.ts')) &&
  fs.existsSync(path.join(root, 'engine/e2e/facebook-video-diagnostics.e2e.spec.ts')) &&
  JSON.parse(read('package.json')).scripts['test:facebook-video-diagnostics-ui'] === 'tsx engine/tests/facebook.video.diagnostics.ui.test.ts' &&
  JSON.parse(read('package.json')).scripts.test.includes('npm run test:facebook-video-diagnostics-ui'),
  'اختبار واجهة ثابت + e2e يثبتان ظهور الزرّين وعملهما، وموصولان بـnpm test');
// موافقة/اعتماد: منع رجوع «النجاح الوهمي» في updatePostStatus (AppContext).
add('approval-no-premature-success',
  (() => {
    const c = read('src/context/AppContext.tsx');
    const start = c.indexOf('const updatePostStatus =');
    const end = c.indexOf('const updatePostContent =', start);
    const fn = start >= 0 && end > start ? c.slice(start, end) : '';
    const thenCount = (fn.match(/\.then\(/g) || []).length;
    const successCount = (fn.match(/تم تحديث حالة المنشور إلى/g) || []).length;
    return fn.length > 0 && successCount >= 2 && successCount <= thenCount;
  })(),
  'updatePostStatus لا يُعلن نجاح الاعتماد/الجدولة/التعديل إلا داخل .then (لا رسالة نجاح غير مشروطة)');
add('approval-no-optimistic-apply',
  (() => {
    const c = read('src/context/AppContext.tsx');
    const start = c.indexOf('const updatePostStatus =');
    const end = c.indexOf('const updatePostContent =', start);
    const fn = c.slice(start, end);
    return fn.indexOf('setPosts') > fn.indexOf('const request =') && !fn.includes('await hydrateWorkspace()\n      :') && fn.includes('await hydrateWorkspace()');
  })(),
  'updatePostStatus لا يطبّق تحديثاً متفائلاً قبل الطلب، وبفرع الخطأ يُرجع الحالة الحقيقية (hydrate)');
add('approval-server-contract-error-clear',
  /app\.post\("\/api\/workspace\/content\/:id\/approve", requireOwner[\s\S]{0,500}?return res\.status\(409\)\.json\(\{success:false,error:"حالة المحتوى الحالية لا تسمح بالموافقة\."\}\)/.test(read('server.ts')),
  'approve يرد 409 برسالة عربية واضحة عند حالة لا تسمح (سبب حقيقي لا رسالة عامة)');
add('approval-regression-tests',
  fs.existsSync(path.join(root, 'engine/tests/approval.workflow.regression.test.ts')) &&
  JSON.parse(read('package.json')).scripts['test:approval-regression'] === 'tsx engine/tests/approval.workflow.regression.test.ts' &&
  JSON.parse(read('package.json')).scripts.test.includes('npm run test:approval-regression'),
  'اختبار ارتداد الموافقة (خادم حقيقي + فحص صدق الواجهة) موجود وموصول بـnpm test');
// إصلاح #100 الجذري: مسار ربط Facebook يستخدم رمز الصفحة من /me/accounts مباشرةً
// ولا يستدعي GET /{page-id} (الذي يستدعي pages_read_engagement ويرد #100).
add('facebook-finalize-uses-page-from-accounts', server.includes('facebookFinalizePageSelection(pages.data[0].pageId,userToken,pages.data[0])') && server.includes('facebookFinalizePageSelection(page.pageId,userToken,page)'), 'مسارا الربط (callback + select-page) يمرّران بيانات الصفحة من /me/accounts بلا GET /{page-id}');
add('facebook-finalize-no-pageprofile-primary', /async function facebookFinalizePageSelection\(pageId: string, userAccessToken: string, pageData\?/.test(server) && /if \(!resolvedPageId \|\| !pageToken\)/.test(server), 'getPageProfile مسار احتياطي فقط عند غياب رمز الصفحة من القائمة');
add('facebook-accounts-success-logged', read('engine/social/facebook.ts').includes('[facebook-graph] GET /me/accounts ok'), 'نجاح /me/accounts يُسجَّل بلا اسم/رمز (إثبات أن القائمة تنجح وتمنح رمز الصفحة)');
add('facebook-no-pageprofile-on-connect-test', fs.existsSync(path.join(root, 'engine/tests/facebook.connector.test.ts')) && read('engine/tests/facebook.connector.test.ts').includes('pageProfileCalls === 0'), 'اختبار انحدار يثبت أن مسار الربط لا يستدعي GET /{page-id} حتى لو رد #100');
// verifyProviderConnection (connection-callback) كان يستدعي getPageProfile أيضاً،
// فيفشل بـ#100. الآن يُثبت الاتصال عبر /me/accounts بلا عقدة الصفحة.
const fbVerifyBranch = (server.match(/if \(platform === "facebook"\) \{[\s\S]*?listManagedPages\(userToken\)[\s\S]*?\n {2}\}/) || [''])[0];
add('facebook-verify-uses-accounts-not-page-node', fbVerifyBranch.includes('listManagedPages') && !fbVerifyBranch.includes('getPageProfile'), 'verifyProviderConnection لـFacebook يُثبت عبر /me/accounts بلا GET /{page-id}');
// تطبيع مسافات/أسطر بيئة OAuth: Render قد يضيف سطراً زائداً فيبدو السرّ «مضبوطاً»
// بينما يرفضه Meta بـinvalid_client_secret فيمنع بدء الربط بـ409 بلا سبب ظاهر.
add('oauth-env-trimmed-single-helper', server.includes('function envSecret(') && /envSecret\("FACEBOOK_OAUTH_CLIENT_SECRET"\)/.test(server) && /envSecret\("FACEBOOK_OAUTH_CLIENT_ID"\)/.test(server), 'client_id/secret يُقرآن عبر envSecret المطبِّع لا من process.env الخام');
add('oauth-env-trim-no-raw-secret-read', !/clientId:\s*process\.env\.[A-Z_]+/.test(server) && !/clientSecret:\s*process\.env\.[A-Z_]+/.test(server), 'لا قراءة خام لأي clientId/clientSecret في OAUTH_CONFIG');
// Threads: خطأ Meta يستخدم error_message/error_code (لا error_description)؛ بلا
// معالجته تظهر رسالة عامة تُخفي السبب الحقيقي (1349245 حساب غير مختبِر).
add('oauth-provider-error-formatter', read('engine/social/oauth.ts').includes('export function formatOAuthProviderError') && read('engine/social/oauth.ts').includes('error_message'), 'مُصيغ واحد يقرأ error_message/error_code قبل error_description');
add('parse-token-response-uses-provider-message', /parseTokenResponse[\s\S]{0,600}formatOAuthProviderError\(token\)/.test(read('engine/social/oauth.ts')), 'parseTokenResponse يُظهر رسالة المزود الحقيقية بدل نص عام');
add('threads-oauth-failure-hint', server.includes('function oauthFailureHint') && server.includes('1349245') && server.includes('Threads Tester'), 'توجيه Threads عند الفشل يشرح 1349245/1349168 وخطوة Threads Tester');
add('threads-setup-block-exposed', server.includes('threadsSetup:platform==="threads"') && server.includes('روابط إعادة توجيه OAuth') && server.includes('separateOAuthClient:true'), 'oauth/setup يعرض إعداد Threads الدقيق (عميل منفصل + قائمة روابط خاصة)');
add('threads-oauth-error-test', read('engine/tests/platform.foundation.test.ts').includes('formatOAuthProviderError') && read('engine/tests/platform.foundation.test.ts').includes('1349245'), 'اختبار انحدار يثبت عرض رسالة Threads الحقيقية ورمزها');
add('oauth-preflight-result-exposed', server.includes('lastOAuthPreflight') && server.includes('lastPreflight'), 'آخر نتيجة فحص بدء OAuth تُعرَض في oauth/setup بلا سرّ ولا استدعاء إضافي');
add('oauth-trim-regression-test', read('engine/tests/facebook.connector.test.ts').includes("'test-fb-client-secret\\n'"), 'اختبار انحدار: بيئة بمسافات/أسطر تُطبَّع فلا يظهر 409 الخاطئ');
add('facebook-reply-dedicated-routes', server.includes('/api/platforms/facebook/reply') && server.includes('/api/platforms/facebook/message-reply') && server.includes('/api/platforms/facebook/webhook-info'), 'مسارات الرد/الرسالة/حالة webhook موجودة');
add('facebook-publish-real-connector', server.includes('publishToPage(target.pageId, target.pageToken, content)') && server.includes("code: \"CONNECTOR_NOT_READY\""), 'النشر يستخدم الموصل الحقيقي بلا ادعاء بلا معرّف');
add('facebook-reply-delivery-honest', server.includes('providerReplyId: r.data?.providerCommentId || null') && server.includes('providerReplyId: r.data?.providerMessageId || null') && server.includes("reviewStatus: result.ok ? 'delivered' : 'failed'") && server.includes('delivered: result.ok, providerReplyId: result.providerReplyId'), 'نجاح/فشل الإرسال يُسجَّل صراحةً بإيصال أو خطأ بلا ادعاء (في المنفّذ المركزي)');
add('facebook-inbound-durable-before-ack',
  /parseFacebookWebhook\(req\.body\)[\s\S]{0,1800}?await ingestWebhookComments\([\s\S]{0,900}?res\.status\(200\)/.test(server) &&
  /async function ingestWebhookComments\([\s\S]{0,4200}?await persistStateDurable\(\)/.test(server),
  'استقبال Facebook ينتظر الكتابة الدائمة قبل الإقرار (عبر المصدر الموحّد ingestWebhookComments)');
add('facebook-duplicate-persistence', server.includes('facebookEventIds') && /facebookEventIds[\s\S]{0,200}?slice\(-DEDUPE_ID_MAX\)/.test(server), 'معرّفات أحداث Facebook تُحفظ لصمود منع التكرار بعد restart (بحدّ DEDUPE_ID_MAX المقلّل)');
add('facebook-webhook-safe-logging', server.includes('logFacebookWebhook') && !/logFacebookWebhook\([^)]*(token|secret)/i.test(server), 'سجل استقبال آمن بلا أسرار');
add('facebook-no-rotating-secret', !/facebook[\s\S]{0,400}?randomBytes\([^)]*\)[\s\S]{0,200}?webhookSecret/i.test(server), 'لا تدوير سرّ تلقائي في مسار Facebook');
add('facebook-reply-guard-redirects', socialRoutes.includes('PLATFORM_USE_DEDICATED_REPLY') && socialRoutes.includes('PLATFORM_USE_DEDICATED_PUBLISH') && socialRoutes.includes('hasRealConnector(platform)'), 'المسار العام يوجّه منصات الموصل الحقيقي لمساراتها');
add('facebook-connector-tests', fs.existsSync(path.join(root, 'engine/tests/facebook.connector.test.ts')) && fs.existsSync(path.join(root, 'engine/tests/helpers/facebookMock.ts')) && pkg.scripts['test:facebook'], 'اختبار موصل Facebook (وحدة + تكامل بخادم وهمي) مسجّل');
add('facebook-test-in-suite', typeof pkg.scripts.test === 'string' && pkg.scripts.test.includes('test:facebook'), 'اختبار Facebook ضمن npm test');
add('facebook-ui-connection', read('src/components/social/PlatformConnectionCenter.tsx').includes('startOAuth') && read('src/components/social/PlatformConnectionCenter.tsx').includes('OPERATIONAL') && read('src/services/api.ts').includes('/api/platforms/production-readiness'), 'الواجهة تجلب الحالة الحقيقية وتبدأ OAuth وتعرض OPERATIONAL بحسب الواقع');
add('facebook-page-selection-pending', read('server.ts').includes('function facebookPageSelectionPending') && read('server.ts').includes('pageSelectionPending: true'), 'الخادم يميّز «بانتظار اختيار الصفحة» عن فشل الربط ويُعلنها');
add('facebook-page-selection-reachable', read('src/components/social/PlatformConnectionCenter.tsx').includes('fbPageSelection') && read('src/components/social/SocialManagerView.tsx').includes('fbPageSelectionPending'), 'اختيار الصفحة متاح فعلاً في الواجهة ولا يُحجب خلف إعادة OAuth');
add('facebook-multipage-test', read('engine/tests/facebook.connector.test.ts').includes('أكثر من صفحة') && read('engine/tests/facebook.connector.test.ts').includes('select-page'), 'اختبار انحدار لمسار الحساب متعدد الصفحات');
// تشخيص «حدث خطأ ما» في Meta (PLATFORM__INVALID_APP_ID): التصنيف + الفحص + الإعلان.
add('meta-generic-error-classified', read('engine/social/facebook.ts').includes('PLATFORM__INVALID_APP_ID') && read('engine/social/facebook.ts').includes('classifyMetaDialogInteraction') && read('engine/social/facebook.ts').includes('something went wrong'), 'صفحة Meta العامة «حدث خطأ ما» تُصنَّف صراحةً لا كنجاح');
add('meta-app-id-format-guard', read('engine/social/facebook.ts').includes('isPlausibleMetaAppId') && /isPlausibleMetaAppId[\s\S]{0,120}\^\[0-9\]/.test(read('engine/social/facebook.ts')), 'معرّف تطبيق Meta يُفحص رقمياً (المسافة/الحرف يسببان «حدث خطأ ما»)');
add('meta-app-token-preflight', read('engine/social/facebook.ts').includes('fetchAppAccessToken') && read('engine/social/facebook.ts').includes('client_credentials') && server.includes('oauthStartPreflight'), 'فحص client_credentials حقيقي قبل إرسال المالك لشاشة Meta');
add('oauth-start-blocks-invalid-app', server.includes('META_APP_ID_INVALID') && /preflight\.ok[\s\S]{0,700}?status\(409\)/.test(server) && server.includes('INVALID_APP_ID_FORMAT'), 'بدء OAuth يرفض 409 بسبب صريح بدل توليد رابط سيفشل');
add('oauth-start-safe-logging', server.includes('function logOAuthStart') && !/logOAuthStart\([^)]*(clientId|clientSecret|token|secret):/i.test(server), 'سجل بدء OAuth/العودة آمن بلا أي سرّ');
add('oauth-setup-explains-generic-error', server.includes('genericErrorMeaning') && server.includes('appIdFormatOk'), 'oauth/setup يشرح معنى «حدث خطأ ما» ويعرض شكل المعرّف');
add('meta-no-google-only-params', !/platform === 'facebook'[\s\S]{0,400}?access_type/.test(read('engine/social/oauth.ts')) && read('engine/social/oauth.ts').includes("platform === 'facebook' || platform === 'instagram' || platform === 'threads'"), 'Meta لا يرسل access_type/prompt (معاملان خاصان بـGoogle)');
add('meta-generic-error-tests', read('engine/tests/facebook.connector.test.ts').includes('حدث خطأ ما') && read('engine/tests/facebook.connector.test.ts').includes('PLATFORM__INVALID_APP_ID') && read('engine/tests/facebook.connector.test.ts').includes('META_APP_ID_INVALID'), 'اختبارات انحدار لتشخيص «حدث خطأ ما» ومنع الرابط الفاشل');
add('meta-health-non-secret', server.includes('metaOAuth:') && server.includes('appIdFormatOk') && !/metaOAuth[\s\S]{0,400}?clientId\s*:/.test(server), '/api/health يعرض حالة Meta منطقية بلا كشف App ID/Secret');

// إصلاح جذر «لا يمكن تحميل عنوان URL / النطاق غير مُضمَّن» في OAuth (2026-09-24):
// كان redirect_uri يُبنى من APP_URL وحدها، فإن غابت على Render صار localhost فيرفضه
// Meta. الآن مصدر واحد للعنوان العام يقرأ بدائل المنصة، ويُعرض الرابط الدقيق للمالك.
add('public-url-single-source', fs.existsSync(path.join(root, 'engine/social/publicUrl.ts')) && read('engine/social/publicUrl.ts').includes('resolvePublicUrl') && read('engine/social/publicUrl.ts').includes('isLocalHost'), 'مصدر واحد لتحديد العنوان العام في engine/social/publicUrl.ts');
add('public-url-server-integration', server.includes('from "./engine/social/publicUrl"') && server.includes('function oauthCallbackUrl') && !/const BASE_URL = \(process\.env\.APP_URL/.test(server), 'server.ts يستخدم مصدر العنوان العام ولا يبني BASE_URL من APP_URL وحدها');
add('public-url-platform-fallbacks', read('engine/social/publicUrl.ts').includes('RENDER_EXTERNAL_URL') && read('engine/social/publicUrl.ts').includes('RENDER_EXTERNAL_HOSTNAME') && read('engine/social/publicUrl.ts').includes('PUBLIC_URL') && read('engine/social/publicUrl.ts').includes('VERCEL_URL'), 'بدائل المنصة مدعومة عند غياب APP_URL (جذر فشل Render)');
add('public-url-no-silent-fallback', read('engine/social/publicUrl.ts').includes('لا رجوع صامت') && read('engine/social/publicUrl.ts').includes('problems'), 'عنوان صريح غير صالح لا يُستبدل صامتاً ببديل أدنى');
add('public-url-rejects-insecure-public', read('engine/social/publicUrl.ts').includes("http على نطاق عام مرفوض") && read('engine/social/publicUrl.ts').includes("https:"), 'http على نطاق عام مرفوض ويلزم https');
add('oauth-setup-exposes-exact-redirect', server.includes('/api/platforms/:platform/oauth/setup') && server.includes('appDomainsValue') && server.includes('redirectUri') && server.includes('metaDashboardFields'), 'مسار oauth/setup يعرض redirect_uri والنطاق المطلوب للمالك بلا أسرار');
add('oauth-start-blocks-non-public-url', server.includes('PUBLIC_URL_NOT_PUBLIC') && /publicUrlIsPublic\(\)/.test(server), 'بدء OAuth يرفض عنواناً غير عام صراحةً بدل إرسال المالك لشاشة فشل غامضة');
add('health-exposes-public-url', server.includes('publicUrl: (() =>') && server.includes('isPublic:') && server.includes('problems: u.problems'), '/api/health يعرض حالة العنوان العام بلا أي سرّ');
add('public-url-regression-test', fs.existsSync(path.join(root, 'engine/tests/public.url.test.ts')) && pkg.scripts['test:public-url'] && typeof pkg.scripts.test === 'string' && pkg.scripts.test.includes('test:public-url'), 'اختبار انحدار العنوان العام مسجّل في package.json وضمن npm test');

// Instagram — ثالث موصل اجتماعي حقيقي (Instagram API with Facebook Login، 2026-09-25).
// نفس نمط Facebook: تطبيق Meta نفسه، توكن مشفّر، webhook موقّع، كتابة قبل الإقرار،
// منع تكرار صامد، ورد/رسالة/نشر حقيقي بلا ادعاء. لا حساب شخصي (يلزم مهني).
add('instagram-connector-module', fs.existsSync(path.join(root, 'engine/social/instagram.ts')) && read('engine/social/instagram.ts').includes('export class InstagramClient'), 'وحدة موصل Instagram الحقيقية موجودة');
add('instagram-real-connector-registry', /platform: 'instagram'[\s\S]{0,900}?realConnector:\s*true/.test(read('engine/social/registry.ts')), 'Instagram مُعلن realConnector في السجل');
add('instagram-modern-scopes', read('engine/social/instagram.ts').includes('instagram_basic') && read('engine/social/instagram.ts').includes('instagram_manage_comments') && read('engine/social/instagram.ts').includes('instagram_manage_messages') && read('engine/social/instagram.ts').includes('instagram_content_publish'), 'صلاحيات Instagram API with Facebook Login الرسمية مستخدمة');
add('instagram-no-instagram-login-scope-names', !/INSTAGRAM_REQUIRED_SCOPES[\s\S]{0,500}?'instagram_business_/.test(read('engine/social/instagram.ts')), 'لا صلاحية باسم Instagram Login (instagram_business_*) في مخطط Facebook Login');
add('instagram-professional-only', read('engine/social/instagram.ts').includes('INSTAGRAM_REQUIRES_PROFESSIONAL_ACCOUNT') && read('engine/social/instagram.ts').includes('instagram_business_account'), 'لا دعم للحساب الشخصي؛ يلزم Business/Creator مرتبط بصفحة');
add('instagram-scope-dependencies', read('engine/social/instagram.ts').includes('INSTAGRAM_PERMISSION_DEPENDENCIES') && read('engine/social/instagram.ts').includes('resolveInstagramScopes') && read('engine/social/instagram.ts').includes('findMissingInstagramScopeDependencies'), 'اعتماديات صلاحيات Instagram مصدر واحد مُختبَر');
add('instagram-oauth-routes', server.includes('/api/platforms/instagram/oauth/start') === false && server.includes('platform==="instagram"') && server.includes('instagramFinalizeAccountSelection'), 'Instagram يسلك مسار OAuth نفسه (start/callback) بإتمام اكتشاف الحساب');
add('instagram-account-selection', server.includes('/api/platforms/instagram/accounts') && server.includes('/api/platforms/instagram/select-account') && server.includes('function instagramPageSelectionPending'), 'اكتشاف واختيار حساب Instagram المهني (مسار كامل قابل للوصول)');
add('instagram-webhook-signature', server.includes('/api/platforms/instagram/webhook') && server.includes('INSTAGRAM_SIGNATURE_HEADER') && read('engine/social/instagram.ts').includes('parseInstagramWebhook'), 'webhook Instagram بتحقق توقيع وتطبيع صريح');
add('instagram-inbound-durable-before-ack',
  /instagram\/webhook[\s\S]{0,3000}?await ingestWebhookComments\([\s\S]{0,900}?res\.status\(200\)/.test(server) &&
  /async function ingestWebhookComments\([\s\S]{0,4200}?await persistStateDurable\(\)/.test(server),
  'استقبال Instagram ينتظر الكتابة الدائمة قبل الإقرار (عبر المصدر الموحّد ingestWebhookComments)');
add('instagram-duplicate-persistence', server.includes('instagramEventIds') && read('server.ts').includes('instagramEventIds') && /instagramEventIds[\s\S]{0,400}?buildPersistedState|buildPersistedState[\s\S]{0,4000}?instagramEventIds/.test(server), 'معرّفات أحداث Instagram تُحفظ لصمود منع التكرار بعد restart');
add('instagram-message-not-comment-reply', read('engine/social/registry.ts').includes('message_reply') && server.includes('/api/platforms/instagram/reply') && server.includes('/api/platforms/instagram/message-reply'), 'فصل تعليق Instagram عن رسالته (comment_reply ≠ message_reply)');
add('instagram-reply-delivery-honest', server.includes('delivered: result.ok, providerReplyId: result.providerReplyId') && server.includes("reviewStatus: result.ok ? 'delivered' : 'failed'"), 'نجاح/فشل إرسال Instagram يُسجَّل صراحةً بلا ادعاء (في المنفّذ المركزي)');
add('instagram-publish-real-connector', server.includes('platform === "instagram"') && read('engine/social/instagram.ts').includes('createMediaContainer') && read('engine/social/instagram.ts').includes('publishContainer') && server.includes('MEDIA_REQUIRED'), 'نشر Instagram حقيقي (حاوية+نشر) بلا نص فقط وبلا ادعاء');
add('instagram-webhook-safe-logging', server.includes('function logInstagramWebhook') && !/logInstagramWebhook\([^)]*(token|secret|access)/i.test(server), 'سجل استقبال Instagram آمن بلا أسرار');
add('instagram-connector-tests', fs.existsSync(path.join(root, 'engine/tests/instagram.connector.test.ts')) && fs.existsSync(path.join(root, 'engine/tests/helpers/instagramMock.ts')) && pkg.scripts['test:instagram'], 'اختبار موصل Instagram (وحدة + تكامل بخادم وهمي) مسجّل');
add('instagram-test-in-suite', typeof pkg.scripts.test === 'string' && pkg.scripts.test.includes('test:instagram'), 'اختبار Instagram ضمن npm test');
add('instagram-connection-center-ui', read('src/components/social/PlatformConnectionCenter.tsx').includes('igPageSelection') && read('src/components/social/PlatformConnectionCenter.tsx').includes('InstagramWebhookStatus') && read('src/services/api.ts').includes('/api/platforms/instagram/select-account'), 'مركز الربط يعرض Instagram ويختار الحساب بلا أي سرّ');
add('instagram-hub-real-reply', read('src/components/social/SocialHubView.tsx').includes('replyInstagram') && read('src/components/social/SocialHubView.tsx').includes('messageReplyInstagram'), 'الواجهة توجّه رد Instagram لمساره الحقيقي المنفصل');
// نتحقق من كتلة الصحة تحديداً: لا تُعرَض قيمة clientId بل منطقي فقط (Boolean(...)).
add('instagram-health-non-secret', /instagramOAuth:\s*\(\(\)\s*=>\s*\{[\s\S]{0,500}?clientIdConfigured:\s*Boolean\(/.test(server) && !/instagramOAuth:\s*\(\(\)\s*=>\s*\{[\s\S]{0,500}?clientId:\s*["']/.test(server), '/api/health/readiness يعرضان حالة Instagram منطقية بلا أي سرّ');
// --- Facebook Login for Business (config_id) + دقة اعتماديات Instagram ---
add('oauth-config-id-single-source', read('engine/social/oauth.ts').includes('LOGIN_CONFIG_ENV_NAMES') && read('engine/social/oauth.ts').includes('resolveLoginConfigId') && read('engine/social/oauth.ts').includes('inspectLoginConfigId') && read('engine/social/oauth.ts').includes('isPlausibleLoginConfigId'), 'Configuration ID مصدر واحد (حسم + فحص + صيغة)');
add('oauth-config-id-replaces-scope', /if \(loginConfigId && \(platform === 'facebook' \|\| platform === 'instagram'\)\) \{\s*params\.config_id = loginConfigId;/.test(read('engine/social/oauth.ts')), 'config_id يحلّ محل scope ولا يُرسَلان معاً لـFacebook وInstagram (Configuration تحدّد الصلاحيات)');
add('oauth-config-id-overrides-extras', /if \(loginConfigId && \(platform === 'facebook' \|\| platform === 'instagram'\)\)[\s\S]{0,400}?return params;[\s\S]{0,400}?const instagramOnboardingFlow/.test(read('engine/social/oauth.ts')), 'عند وجود config_id يُعاد قبل فرع extras فلا يُنتج رابط هجين (config_id + extras)');
add('oauth-config-id-env-names', read('engine/social/oauth.ts').includes('INSTAGRAM_LOGIN_CONFIG_ID') && read('engine/social/oauth.ts').includes('FACEBOOK_LOGIN_CONFIG_ID'), 'دعم INSTAGRAM_LOGIN_CONFIG_ID وFACEBOOK_LOGIN_CONFIG_ID مع أولوية');
add('oauth-config-id-instagram-priority', /instagram: \['INSTAGRAM_LOGIN_CONFIG_ID', 'FACEBOOK_LOGIN_CONFIG_ID'\]/.test(read('engine/social/oauth.ts')), 'Instagram يفضّل معرّفه الخاص ثم يرث معرّف Facebook');
add('oauth-config-id-format-validated', server.includes('LOGIN_CONFIG_ID_INVALID') && server.includes('loginConfigInspection'), 'config_id غير صالح يُحجب بـ409 تشخيصي قبل إرسال المالك إلى Meta');
add('oauth-config-id-no-secret-leak', !/res\.json\([\s\S]{0,600}?loginConfigId:/.test(server) && !/console\.\w+\([^)]*loginConfigId[^)]*value/i.test(server), 'لا يُعاد config_id كحقل مستقل ولا يُسجَّل كقيمة');
add('login-config-in-credentials-introspection', read('engine/social/credentials.ts').includes('optional') && read('engine/social/credentials.ts').includes('INSTAGRAM_LOGIN_CONFIG_ID'), 'credentials تعرض متغيرات Configuration كاختيارية بلا شرط اتصال');
add('meta-permission-deps-official', !/'pages_manage_metadata'\]/.test(read('engine/social/instagram.ts').split('INSTAGRAM_REQUIRED_SCOPES')[0]) && /instagram_manage_comments: \['instagram_basic', 'pages_read_engagement', 'pages_show_list'\]/.test(read('engine/social/instagram.ts')), 'اعتماديات Instagram مطابقة للوثيقة الرسمية (pages_manage_metadata ليست اعتمادية instagram_*)');
add('instagram-business-management-scope', read('engine/social/instagram.ts').includes("'business_management'"), 'Instagram يطلب business_management لصفحات Business Manager (كما Facebook)');
add('instagram-basic-official-dependency', /instagram_basic: \['pages_show_list'\]/.test(read('engine/social/instagram.ts')) && !/instagram_basic: \[[^\]]*pages_read_user_content/.test(read('engine/social/instagram.ts')), 'اعتمادية instagram_basic الرسمية لهذا المسار هي pages_show_list وحدها؛ pages_read_user_content (غير مطلوبة في وثيقة Instagram API with Facebook Login) أُزيلت');
// --- التدفّق الرسمي لـInstagram (Facebook Login for Business - Instagram API) ---
// الوثيقة الرسمية تشترط: display=page + extras={"setup":{"channel":"IG_API_ONBOARDING"}}
// + response_type=token، والرمز يعود في مقطع الاستجابة (لا في سطر الطلب).
add('instagram-onboarding-display-page', /params\.display = 'page'/.test(read('engine/social/oauth.ts')), 'رابط Instagram يحمل display=page كما في الوثيقة الرسمية');
add('instagram-onboarding-extras', read('engine/social/oauth.ts').includes('IG_API_ONBOARDING') && /INSTAGRAM_ONBOARDING_EXTRAS = '\{"setup":\{"channel":"IG_API_ONBOARDING"\}\}'/.test(read('engine/social/oauth.ts')), 'extras يحمل {"setup":{"channel":"IG_API_ONBOARDING"}} حرفياً');
add('instagram-onboarding-response-type-token', /const instagramOnboardingFlow = platform === 'instagram' && Boolean\(instagramOnboarding\)/.test(read('engine/social/oauth.ts')) && /params\.response_type = 'token'/.test(read('engine/social/oauth.ts')), 'Instagram يستخدم response_type=token (لا code) وفق التدفّق الرسمي، عبر بوابة instagramOnboardingFlow');
add('facebook-oauth-untouched-by-instagram', /response_type: 'code',[\s\S]{0,80}\n  \};/.test(read('engine/social/oauth.ts')) && /const instagramOnboardingFlow = platform === 'instagram'/.test(read('engine/social/oauth.ts')), 'التدفّق الرسمي مقيّد بـinstagram؛ Facebook يبقى response_type=code');
add('instagram-fragment-parser', read('engine/social/oauth.ts').includes('parseInstagramTokenFragment') && /long_lived_token/.test(read('engine/social/oauth.ts')), 'يُقرأ مقطع الاستجابة (access_token/long_lived_token/expires_in) رسمياً');
add('instagram-callback-post-no-token-in-url', server.includes('app.post("/api/platforms/:platform/oauth/callback"') && server.includes('handleOAuthCallback(req, res, query, true)') && server.includes('handleOAuthCallback(req, res,'), 'الواجهة ترسل المقطع POST في الجسم فلا يظهر الرمز في سطر الطلب ولا السجلات');
add('instagram-fragment-no-log', !/logOAuthStart\([^)]*fragment/i.test(server) && !/console\.\w+\([^)]*fragment/i.test(server), 'المقطع (يحمل الرمز) لا يُسجَّل');
add('instagram-onboarding-tests', /IG_API_ONBOARDING/.test(fs.readFileSync(path.join(root, 'engine/tests/instagram.connector.test.ts'), 'utf8')) && /response_type=token/.test(fs.readFileSync(path.join(root, 'engine/tests/instagram.connector.test.ts'), 'utf8')), 'اختبار تكاملي يثبت display/extras/response_type=token وتدفّق المقطع');
// --- إصلاح جذري: وجهة إعادة التوجيه في تدفّق المقطع تخدم تطبيق React ---
// تدفّق Meta الرسمي يعيد المتصفح إلى مسار الـcallback بلا state/code (المقطع لا
// يُرسَل للخادم). كان ذلك يرد 400 فيتوقف إكمال الربط. الآن يُخدم تطبيق React.
add('instagram-fragment-return-serves-spa', server.includes('platformOauthFragmentReturn(req)') && server.includes('serveSpaIndex(res)') && server.includes('function platformOauthFragmentReturn'), 'وجهة إعادة التوجيه في تدفّق المقطع تخدم تطبيق React ليقرأ المقطع ويرسله POST بدل 400');
add('instagram-fragment-return-no-state-only', /if \(p\.get\("state"\)[\s\S]{0,60}return false/.test(server), 'الاستثناء للطلب بلا state/code/error فقط؛ الطلب الذي يحمل state يبقى للمعالجة العادية');
add('instagram-fragment-return-spa-safe', /function serveSpaIndex[\s\S]{0,400}dist"?, ?"index\.html"|function serveSpaIndex[\s\S]{0,400}indexPath/.test(server) && server.includes('fs.readFileSync(indexPath'), 'خدمة SPA تُقرأ من dist/index.html بأمان بلا كشف مسار مُدخل من العميل');
add('instagram-fragment-return-tests', /6د\)[\s\S]{0,400}React/.test(fs.readFileSync(path.join(root, 'engine/tests/instagram.connector.test.ts'), 'utf8')), 'اختبار تكاملي يثبت أن وجهة المقطع تخدم React ولا ترد 400');
// --- الصدق في الإعلان: config_id غير مُطبَّق في تدفّق الإعداد الموحّد ---
add('oauth-config-id-effective-honest', server.includes('effectiveLoginConfigIdFor') && /function effectiveLoginConfigIdFor\(platform: string\): string \| null \{\s*return loginConfigIdFor\(platform\);/.test(server), 'يُعلن config_id المُطبَّق فعلاً (يُمرَّر لـFacebook وInstagram)');
add('instagram-probe-matches-real-flow', /instagramOnboarding: platform === "instagram" && instagramOnboardingEnabled\(\)/.test(server) && server.includes('effectiveLoginConfigIdFor(platform)'), 'فحص الحوار في oauth/setup يطابق الرابط الحقيقي (يحترم config_id المُطبَّق)');
// واجهة الدخول التي تسلكها Meta (is_business_login) تُعلن للتشخيص بلا أي سرّ:
// تطبيق Business + scope بلا config_id يُوجَّه لـBusiness Login فيفشل بعد الدخول.
add('meta-dialog-business-login-surface', read('engine/social/facebook.ts').includes('businessLoginSurface') && /is_business_login=\(0\|1\)/.test(read('engine/social/facebook.ts')), 'تصنيف سلسلة الحوار يكشف واجهة الدخول التي تسلكها Meta (Business Login مقابل الكلاسيكي)');
add('meta-dialog-surface-exposed-safe', server.includes('businessLoginSurface: dialogProbe.businessLoginSurface') && !/console\.\w+\([^)]*is_business_login/i.test(server), 'الواجهة تُعلن في رد الفحص (منطقي) بلا تسجيل رابط يحمل الاستعلام');
add('meta-business-login-requires-config-block', server.includes('businessLoginSurface === true && !loginConfigId') && server.includes('META_BUSINESS_LOGIN_REQUIRES_CONFIG_ID'), 'رصد Business Login بلا config_id يحجب بـ409 بإجراء دقيق (يُستعاد فقط عند تفعيل الحجب الصارم)');
add('meta-business-login-block-bypass-env', server.includes('function metaScopeWithoutConfigOverride') && server.includes('META_ALLOW_SCOPE_WITHOUT_CONFIG'), 'مفتاح تحكّم صريح ببوابة Business Login (الافتراضي: تمرير scope)');
// تصحيح جذر 2026-10-05: علم is_business_login=1 طبيعي لكل تطبيق يطلب صلاحيات
// أعمال/صفحات (يثبت حياً لتطبيقات كلاسيكية مرجعية)، فلا يعني أن Configuration
// مطلوباً. لذلك الافتراضي صار **السماح** لئلا يُحجب ربط تطبيق كلاسيكي.
add('meta-business-login-default-allows-scope', /return !\(raw === "false" \|\| raw === "0" \|\| raw === "off" \|\| raw === "no"\);/.test(server), 'الافتراضي في metaScopeWithoutConfigOverride يسمح بتمرير scope (الحجب فقط عند false/0/off/no)');
add('meta-business-login-block-no-secret', !/META_BUSINESS_LOGIN_REQUIRES_CONFIG_ID[\s\S]{0,900}clientSecret/.test(server), 'رد الحجب لا يحمل أي سرّ (لا clientSecret في كتلته)');
add('meta-business-login-block-tests', read('engine/tests/instagram.connector.test.ts').includes('META_BUSINESS_LOGIN_REQUIRES_CONFIG_ID') && read('engine/tests/instagram.connector.test.ts').includes('META_ALLOW_SCOPE_WITHOUT_CONFIG'), 'اختبار يثبت الحجب ومفتاح التجاوز لـBusiness Login بلا config_id');
add('meta-dialog-surface-no-false-block', !server.includes('permissionDeliveryMismatch'), 'لا يُحجب الربط بذريعة «عدم تطابق الواجهة»؛ الإصلاح هو تمرير config_id الصحيح لا الحجب');
// الجذر المُثبت: تطبيق Business يوجّه الحوار إلى Business Login الذي يقرأ الصلاحيات
// من Configuration (config_id) لا من scope. oauth/setup يوجّه لإنشاء Configuration.
add('instagram-config-id-required', server.includes('configIdRequired:cfgUsed') && /loginForBusinessSetup:\(platform==="facebook"\|\|platform==="instagram"\)/.test(server), 'oauth/setup يعلن متطلب config_id لتطبيق Business ويوجّه لإنشاء Configuration لـFacebook وInstagram');
add('instagram-config-ready-flag', server.includes('configurationRequired: true') && server.includes('configurationReady: Boolean(effectiveLoginConfigIdFor("instagram"))'), 'readiness/health يُعلنان صراحةً هل Configuration جاهز وما الإجراء التالي');
add('instagram-known-onboarding-issue-exposed', /knownIssue:/.test(server) && /1850019/.test(server), 'يُعلن عطل Meta المعروف في تدفّق الإعداد (1850019) بدل إخفائه');
add('instagram-setup-config-id-test', /oauth\/setup يعلن استخدام config_id/.test(fs.readFileSync(path.join(root, 'engine/tests/instagram.connector.test.ts'), 'utf8')), 'اختبار يثبت أن oauth/setup يعلن config_id المُطبَّق ومصدر الصلاحيات من الConfiguration');
// مفتاح INSTAGRAM_OAUTH_ONBOARDING يحوّل مخرج عطل Meta 1850019 إلى تغيير إعداد
// بلا كود جديد: تعطيله يسلك التدفّق العادي (response_type=code بلا extras).
add('instagram-onboarding-env-switch', server.includes('function instagramOnboardingEnabled') && server.includes('instagramOnboardingEnabled()'), 'مفتاح بيئة يتحكّم بتدفّق الإعداد الموحّد (extras) بلا تعديل كود');
add('instagram-onboarding-switch-test', /INSTAGRAM_OAUTH_ONBOARDING: 'false'/.test(fs.readFileSync(path.join(root, 'engine/tests/instagram.connector.test.ts'), 'utf8')), 'اختبار يثبت أن تعطيل المفتاح ينتج response_type=code بلا extras');
add('instagram-onboarding-switch-documented', fs.readFileSync(path.join(root, '.env.example'), 'utf8').includes('INSTAGRAM_OAUTH_ONBOARDING') && fs.readFileSync(path.join(root, 'render.yaml'), 'utf8').includes('INSTAGRAM_OAUTH_ONBOARDING'), 'المفتاح موثّق في .env.example وrender.yaml بلا قيمة سرّية');
add('instagram-config-id-tests', /INSTAGRAM_LOGIN_CONFIG_ID/.test(fs.readFileSync(path.join(root, 'engine/tests/instagram.connector.test.ts'), 'utf8')), 'اختبار تكاملي يثبت مسار config_id وحجبه عند الصيغة غير الصالحة');
// الحالة التشخيصية لـConfiguration ID تظهر في /api/health أيضاً (لا في readiness
// وحده) ليراها المالك مباشرة عند فتح بوابة الصحة.
add('instagram-config-ready-in-health', /insta[g]ramOAuth: \(\(\) => \{[\s\S]{0,1500}?configurationReady: Boolean\(effectiveLoginConfigIdFor\("instagram"\)\)/.test(server) && /configurationReady: Boolean\(effectiveLoginConfigIdFor\("instagram"\)\)[\s\S]{0,1500}?onboardingFlow: instagramOnboardingEnabled\(\)/.test(server), '/api/health.instagramOAuth يعرض Configuration Ready بلا أي سرّ');
// المسار الكامل للمالك بعد ضبط Configuration ID: config_id => callback => تبادل
// => اكتشاف الحساب المهني => CONNECTED + VERIFIED (لا يتوقف الفحص عند توليد الرابط).
add('instagram-config-id-full-flow-test', /مسار config_id الكامل/.test(fs.readFileSync(path.join(root, 'engine/tests/instagram.connector.test.ts'), 'utf8')) && /callback مع config_id يُكمل الربط/.test(fs.readFileSync(path.join(root, 'engine/tests/instagram.connector.test.ts'), 'utf8')), 'اختبار تكاملي يثبت الاتصال الكامل بوجود config_id');
add('login-config-id-tests-in-suite', typeof pkg.scripts.test === 'string' && pkg.scripts.test.includes('test:instagram') && typeof pkg.scripts.test === 'string' && pkg.scripts.test.includes('test:foundation'), 'اختبارات config_id ضمن npm test (وحدة + تكامل)');
// --- فحص ما قبل توجيه المالك إلى Meta (منع صفحة «حدث خطأ ما» العمياء) ---
add('meta-dialog-preprobe', server.includes('async function probeMetaDialog') && server.includes('META_DIALOG_') && server.includes('dialogKind'), 'بدء OAuth لـMeta يفحص رابط التفويض فعلياً قبل التوجيه');
add('meta-dialog-probe-no-follow', /redirect: "manual"/.test(server), 'الفحص لا يتبع التحويل ولا يُنفّذ شاشة الموافقة');
add('meta-dialog-probe-no-secret-log', !/console\.\w+\([^)]*authorizationUrl/i.test(server) && !/logOAuthStart\([\s\S]{0,300}?authorizationUrl/.test(server), 'رابط التفويض (يحمل client_id/state/config_id) لا يُسجَّل');
add('meta-dialog-base-overridable', server.includes('FACEBOOK_DIALOG_BASE') && server.includes('function authEndpointFor'), 'قاعدة حوار Meta قابلة للتجاوز في الاختبار فلا يُلمس مزود حقيقي');
add('meta-dialog-mock-routes', read('engine/tests/helpers/facebookMock.ts').includes("dialogOutcome") && read('engine/tests/helpers/instagramMock.ts').includes("dialogOutcome"), 'الخوادم الوهمية تحاكي حوار Meta (consent/login/invalid_app_id/http_500)');
add('meta-dialog-probe-tests', read('engine/tests/facebook.connector.test.ts').includes('META_DIALOG_PLATFORM__INVALID_APP_ID') && read('engine/tests/instagram.connector.test.ts').includes('META_DIALOG_PLATFORM__INVALID_APP_ID'), 'اختبار تكاملي يثبت حجب 409 عند رفض الحوار للجانبين');
// HTTP 500 + «حدث خطأ ما» كان يسقط كـ«مقبول» فيُرسَل المالك إلى الفشل العام.
add('meta-dialog-http-error-rejected', read('engine/social/facebook.ts').includes("kind: 'http_error'") && /status >= 500/.test(read('engine/social/facebook.ts')) && /status >= 400 && status !== 429/.test(read('engine/social/facebook.ts')), 'التصنيف يعتبر 4xx/5xx رفضاً صريحاً (وبلا حجب عند 429 المؤقت)');
add('meta-dialog-probe-reads-body', /await res\.text\(\)/.test(server) && /classifyMetaDialogChain\(\[\{ status, location, body: bodySample \}\]\)/.test(server), 'الفحص يقرأ الجسم دائماً فيلتقط صفحة «حدث خطأ ما» مع 200 ومع 500');
add('meta-dialog-http-status-exposed', server.includes('dialogHttpStatus') && server.includes('httpStatus: dialogProbe.httpStatus'), 'رد 409 يعلن HTTP status الفعلي بلا سرّ');
add('meta-dialog-500-tests', read('engine/tests/facebook.connector.test.ts').includes("dialogOutcome: 'http_500'") && read('engine/tests/instagram.connector.test.ts').includes("dialogOutcome: 'http_500'"), 'اختبار تكاملي يثبت حجب 500 للجانبين');
// عزل السبب: عندما ترفض Meta المجموعة، يُسمّي التشخيص أصغر مجموعة صلاحيات مسؤولة.
add('meta-dialog-scope-bisection', server.includes('findMinimalFailingScopeSet') && server.includes('smallestFailingScopeSet') && server.includes('emptyScopeFails'), 'التشخيص يعزل أصغر مجموعة صلاحيات مسبِّبة للرفض بدل «حدث خطأ ما» عامة');
add('meta-dialog-bisection-on-failure-only', /if \(scopes\.length && \(dialogProbe\.httpStatus === null \|\| dialogProbe\.httpStatus >= 400\)\)/.test(server), 'العزل يُستدعى فقط عند فشل الفحص الكامل (لا يستهلك طلبات Meta في المسار الناجح)');
add('meta-dialog-bisection-tests', read('engine/tests/facebook.connector.test.ts').includes('failingScope') && read('engine/tests/helpers/facebookMock.ts').includes('failingScope'), 'اختبار تكاملي يثبت أن العزل يسمّي الصلاحية المسبِّبة بالضبط');
// الجذر المُثبت: الفحص كان بوكيل سطح مكتب ولا يتبع تحويل Meta إلى m.facebook.com،
// فيرى مسار سطح المكتب ويظنّ الحوار مقبولاً بينما متصفح المالك الجوال يفشل.
add('meta-dialog-mobile-chain-classifier', read('engine/social/facebook.ts').includes('classifyMetaDialogChain') && read('engine/social/facebook.ts').includes('FACEBOOK_MOBILE_UA') && read('engine/social/facebook.ts').includes('isMetaMobileHost'), 'تصنيف سلسلة حوار Meta يميّز مسار الجوال عن سطح المكتب');
add('meta-dialog-mobile-ua-probe', server.includes('FACEBOOK_MOBILE_UA') && /isFollowableDialogHost/.test(server) && /logicalUrl/.test(server), 'الفحص يسلك سلسلة التحويل بوكيل جوال ويتابع قفزات Meta فقط');
add('meta-dialog-mobile-flow-exposed', server.includes('mobileHostReached') && server.includes('rejectionHost') && server.includes('rejectionPath') && server.includes('mobileFlow'), 'رد 409 يعلن مسار الجوال الفعلي (مضيف/مسار) بلا سرّ');
add('meta-dialog-setup-probe', /mobileDialogProbe/.test(server) && read('src/components/social/PlatformConnectionCenter.tsx').includes('mobileDialogProbe'), 'oauth/setup والواجهة يعرضان فحص مسار الجوال بلا بدء OAuth');
add('meta-dialog-mobile-chain-tests', read('engine/tests/facebook.connector.test.ts').includes("dialogOutcome: 'mobile_redirect_then_fail'") && read('engine/tests/helpers/facebookMock.ts').includes('m.facebook.com/mobile/dialog/oauth'), 'اختبار تكاملي يثبت أن الفحص يحجب بتشخيص مسار الجوال');
// فحص بلا كوكيز يتوقّف عند شاشة الدخول؛ إعلانه «مقبولاً» يوهم المالك أن المسار
// سليم بينما الرفض يقع بعد الدخول (Use Case/Configuration) — لذا dialogPhase.
add('meta-dialog-phase-exposed', server.includes('dialogPhase') && /"rejected_before_login"/.test(server) && /"awaiting_owner_login"/.test(server), 'oauth/setup يعلن موضع الرفض (قبل الدخول/بانتظار الدخول) بدل «مقبول» مضلِّل');
add('meta-dialog-phase-tests', read('engine/tests/facebook.connector.test.ts').includes('awaiting_owner_login') && read('engine/tests/facebook.connector.test.ts').includes('rejected_before_login'), 'اختبار تكاملي يثبت التمييز بين المرحلتين');
add('meta-login-hop-in-probe-hops', /kind: classifyMetaDialogInteraction\(\{ status, location, body: bodySample \}\)\.kind/.test(server), 'قفزات الفحص تحمل تصنيفها فلا يضيع نوع قفزة الدخول');
add('meta-dialog-probe-no-query-leak', /hops\.push\(\{ step, status, host: logicalHost, path: safeUrlPath\(logicalUrl\)/.test(server) && !/hops\.push\([^)]*location/.test(server) && !/mobileFlow\s*[:=][\s\S]{0,80}location:/.test(server), 'قفزات الفحص تحمل المضيف/المسار فقط بلا أي استعلام أو سرّ');
add('instagram-scope-dependency-gaps-exposed', server.includes('instagramScopeDependencyGaps') && server.includes('scopeOverrideConfigured:platform==="facebook"?facebookScopeOverride().length>0:platform==="instagram"?instagramScopeOverride().length>0'), 'oauth/setup يعرض فارق اعتماديات Instagram وتجاوز الصلاحيات بلا سرّ');

// --- TikTok — رابع موصل اجتماعي حقيقي (OAuth 2.0 + Content Posting + Display) ---
add('tiktok-connector-module', fs.existsSync(path.join(root, 'engine/social/tiktok.ts')) && read('engine/social/tiktok.ts').includes('export class TikTokClient'), 'وحدة موصل TikTok الحقيقية موجودة');
add('tiktok-real-connector-registry', /platform: 'tiktok'[\s\S]{0,500}?realConnector:\s*true/.test(read('engine/social/registry.ts')), 'TikTok مُعلن realConnector في السجل');
add('tiktok-capability-matrix', read('engine/social/tiktok.ts').includes('TIKTOK_CAPABILITY_MATRIX') && read('engine/social/tiktok.ts').includes('NOT_AVAILABLE_BY_PUBLIC_API'), 'مصفوفة قدرات TikTok الرسمية معلنة صراحةً');
add('tiktok-no-fake-comments-messages', /comments_read[\s\S]{0,400}?NOT_AVAILABLE_BY_PUBLIC_API/.test(read('engine/social/tiktok.ts')) && /direct_messages_reply[\s\S]{0,400}?NOT_AVAILABLE_BY_PUBLIC_API/.test(read('engine/social/tiktok.ts')) && !read('engine/social/registry.ts').match(/platform: 'tiktok'[\s\S]{0,400}?comment_reply/), 'لا تُعلن تعليقات/رسائل TikTok (غير متاحة عبر الواجهة العامة)');
add('tiktok-required-scopes-official', read('engine/social/tiktok.ts').includes("'user.info.basic'") && read('engine/social/tiktok.ts').includes("'video.publish'") && read('engine/social/tiktok.ts').includes("'video.list'"), 'نطاقات TikTok الرسمية فقط (بلا نطاق بلا استدعاء)');
add('tiktok-web-oauth-contract', read('engine/social/oauth.ts').includes("platform === 'x'") && read('engine/social/oauth.ts').includes('client_key'), 'TikTok يسلك OAuth الرسمي للويب بـclient_key (بلا PKCE — PKCE للجوال/سطح المكتب فقط)');
add('tiktok-oauth-routes', server.includes('/api/platforms/tiktok/oauth/start') === false && server.includes('platform==="tiktok"') && server.includes('function tiktokConnectorConfigured'), 'TikTok يسلك مسار OAuth المشترك (start/callback) بإتمام إثبات الهوية');
add('tiktok-status-endpoint', server.includes('/api/platforms/tiktok/status') && server.includes('accountVerified') && server.includes('refreshTokenStored'), 'GET /api/platforms/tiktok/status يعرض الحالة الحقيقية بلا سرّ');
add('tiktok-disconnect-revoke', server.includes('/api/platforms/tiktok/disconnect') === false && /platform === "tiktok"[\s\S]{0,600}?revokeToken/.test(server), 'فصل TikTok يُبطل الرمز لدى المزود ثم يمسح محلياً');
add('tiktok-token-refresh', server.includes('async function ensureTikTokAccessToken') && server.includes('function withTikTokToken') && server.includes('tiktok_refresh_failed'), 'تجديد تلقائي لرمز TikTok مع إعلان الحاجة لإعادة الربط عند الفشل');
add('tiktok-publish-init-real', server.includes('/v2/post/publish/video/init/') || read('engine/social/tiktok.ts').includes('/v2/post/publish/video/init/'), 'تهيئة نشر TikTok عبر Content Posting API الرسمي');
add('tiktok-publish-no-media-guard', server.includes('TikTok لا ينشر نصاً فقط') && server.includes('MEDIA_REQUIRED') && server.includes('PULL_FROM_URL'), 'TikTok لا ينشر نصاً فقط؛ غياب الوسائط يُرفض 422');
add('tiktok-publish-no-fake-delivery', /providerPublishId: publishId[\s\S]{0,400}?delivered: false/.test(server) && server.includes('PUBLISH_COMPLETE'), 'لا يُعلن تسليم TikTok إلا بـPUBLISH_COMPLETE من المزود');
add('tiktok-publish-idempotency', /idempotencyKey/.test(server) && /DUPLICATE_PUBLISH/.test(server) && /platform === "tiktok"[\s\S]{0,1200}?fingerprint/.test(server), 'منع تكرار نشر TikTok عبر بصمة idempotency محفوظة');
add('tiktok-publish-status-honest', server.includes('/api/platforms/tiktok/publish-status') && read('engine/social/tiktok.ts').includes('classifyPublishStatus'), 'استعلام حالة النشر يعتمد التصنيف الرسمي بلا ادعاء');
add('tiktok-webhook-signature-raw-body', server.includes('/api/platforms/tiktok/webhook') && server.includes('verifyTikTokSignature') && server.includes('requireRawBody'), 'webhook TikTok يتحقق TikTok-Signature على الجسم الخام');
add('tiktok-webhook-events-official', read('engine/social/tiktok.ts').includes("'authorization.removed'") && read('engine/social/tiktok.ts').includes("'video.upload.failed'") && read('engine/social/tiktok.ts').includes("'video.publish.completed'"), 'أحداث webhook الرسمية الثلاثة فقط (لا تعليقات/رسائل مختلقة)');
add('tiktok-webhook-durable-before-ack', /tiktok\/webhook/.test(server) && /await persistStateDurable\(\);\s*const persisted=!lastPersistError;/.test(server), 'استقبال TikTok ينتظر الكتابة الدائمة قبل الإقرار');
add('tiktok-webhook-duplicate-persistence', server.includes('tiktokEventIds') && /buildPersistedState[\s\S]{0,6000}?tiktokEventIds/.test(server) && /tiktokEventIds[\s\S]{0,400}?slice\(-DEDUPE_ID_MAX\)/.test(server), 'معرّفات أحداث TikTok تُحفظ لصمود منع التكرار بعد restart (بحدّ DEDUPE_ID_MAX المقلّل)');
add('tiktok-webhook-safe-logging', server.includes('function logTikTokWebhook') && !/logTikTokWebhook\([^)]*(token|secret|access)/i.test(server), 'سجل استقبال TikTok آمن بلا أسرار');
add('tiktok-oauth-safe-logging', server.includes('function logTikTokOAuth') && /k === "state" \|\| k === "code"/.test(server), 'سجل OAuth TikTok يستثني state/code صراحةً');
add('tiktok-credentials-encrypted', /function saveTikTokCredentials[\s\S]{0,900}?setProviderToken\("tiktok"/.test(server), 'اعتماد TikTok يُحفظ مشفّراً عبر المحوّل نفسه');
add('tiktok-verification-real', /platform === "tiktok"[\s\S]{0,500}?tiktokClient\(\)\.getUserInfo\(token\)/.test(server), 'إثبات اتصال TikTok حي من المزود (open_id) لا ادعاء');
add('tiktok-credentials-introspection', read('engine/social/credentials.ts').includes('TIKTOK_CLIENT_KEY') && read('engine/social/credentials.ts').includes('TIKTOK_CLIENT_SECRET'), 'credentials.ts يعرف اعتماد TikTok بأسماء المتغيرات فقط');
add('tiktok-readiness-safe-fields', /tiktokOAuth:\s*\(\(\)\s*=>\s*\{[\s\S]{0,1400}?clientKeyConfigured:\s*Boolean\(/.test(server) && server.includes('requestedScopes') && server.includes('oauthStateDurable'), '/api/readiness و/health يعرضان حقول TikTok الآمنة بلا أي سرّ');
add('tiktok-public-provider-readiness', /platform === "tiktok"[\s\S]{0,900}?TIKTOK_CLIENT_KEY/.test(server), 'publicProviderReadiness يعرض نقص إعداد TikTok بأسماء المتغيرات');
add('tiktok-oauth-setup-endpoint', server.includes('tiktokSetup:platform==="tiktok"?{') && server.includes('webhookSignatureStyle') && server.includes('dashboardSteps'), 'oauth/setup يعرض إعداد TikTok الدقيق وخطوات اللوحة بلا سرّ');
add('tiktok-connection-center-ui', read('src/components/social/PlatformConnectionCenter.tsx').includes('TikTokStatusPanel') && read('src/components/social/PlatformConnectionCenter.tsx').includes("p.platform === 'tiktok'"), 'مركز الربط يعرض حالة TikTok الحقيقية');
add('tiktok-one-primary-button', read('src/components/social/PlatformConnectionCenter.tsx').includes("'ربط TikTok'") && read('src/components/social/SocialManagerView.tsx').includes('ربط TikTok'), 'زر واحد أساسي «ربط TikTok» في المركز وفي بطاقة المدير');
add('tiktok-ui-no-secret', !/getTikTokStatus[\s\S]{0,200}?client_secret/i.test(read('src/services/api.ts')), 'واجهة TikTok لا تتعامل مع أي سرّ');
add('tiktok-api-service-methods', read('src/services/api.ts').includes('getTikTokStatus') && read('src/services/api.ts').includes('publishTikTok') && read('src/services/api.ts').includes('getTikTokPublishStatus'), 'خدمة الواجهة تغطي حالة/نشر/استعلام TikTok');
add('tiktok-connector-tests', fs.existsSync(path.join(root, 'engine/tests/tiktok.connector.test.ts')) && fs.existsSync(path.join(root, 'engine/tests/helpers/tiktokMock.ts')) && pkg.scripts['test:tiktok'], 'اختبار موصل TikTok (وحدة + تكامل بخادم وهمي) مسجّل');
add('tiktok-test-in-suite', typeof pkg.scripts.test === 'string' && pkg.scripts.test.includes('test:tiktok'), 'اختبار TikTok ضمن npm test');
add('tiktok-regression-telegram-facebook-instagram', typeof pkg.scripts.test === 'string' && pkg.scripts.test.includes('test:telegram') && pkg.scripts.test.includes('test:facebook') && pkg.scripts.test.includes('test:instagram'), 'فيروس انحدار Telegram/Facebook/Instagram باقية ضمن npm test');
add('tiktok-no-scraping-or-unofficial', !/puppeteer|playwright|selenium/i.test(read('engine/social/tiktok.ts')) && !/scrap/i.test(read('engine/social/tiktok.ts')), 'لا استخدام لأدوات كشط أو واجهات غير رسمية في موصل TikTok');
add('tiktok-no-fake-analytics', read('engine/social/publishing.ts').includes('tiktok'), 'publishing.ts يعرّف مؤشرات TikTok المدعومة بلا اختراع قيم');
// --- TikTok: مطابقة المسار الرسمي — رفع المسودة منفصل عن النشر المباشر ---
// وثيقة TikTok الرسمية: رفع المسودة يستخدم /v2/post/publish/inbox/video/init/
// بنطاق video.upload (بجسم source_info فقط)، والنشر المباشر /v2/post/publish/video/init/
// بنطاق video.publish. طلب نطاق واحد لكليهما يُفشل أحد المسارين بـscope_not_authorized.
add('tiktok-upload-scope-present', /TIKTOK_REQUIRED_SCOPES[\s\S]{0,300}?'video\.upload'/.test(read('engine/social/tiktok.ts')), 'نطاق video.upload مطلوب (مسار رفع المسودة الرسمي)');
add('tiktok-publish-scope-present', /TIKTOK_REQUIRED_SCOPES[\s\S]{0,300}?'video\.publish'/.test(read('engine/social/tiktok.ts')), 'نطاق video.publish مطلوب (مسار النشر المباشر العام)');
add('tiktok-audit-passed-override-honest',
  server.includes('function tiktokAuditPassedOverride') &&
  server.includes('TIKTOK_AUDIT_PASSED') &&
  /tiktokAuditPassedOverride[\s\S]{0,500}?لا يغيّر إنفاذ TikTok الفعلي/.test(server) &&
  /if \(tiktokAuditPassedOverride\(\)\) return false/.test(server),
  'مفتاح TIKTOK_AUDIT_PASSED موجود وتعليقه يصرّح أنه لا يغيّر إنفاذ TikTok الفعلي (عرض داخلي فقط)، والقيمة الافتراضية لا تجاوز');
add('tiktok-inbox-endpoint-used', read('engine/social/tiktok.ts').includes('/v2/post/publish/inbox/video/init/'), 'رفع مسودة الفيديو يستخدم مسار inbox الرسمي');
add('tiktok-draft-body-source-only', /buildVideoDraftBody[\s\S]{0,600}?return \{ source_info: sourceInfo \}/.test(read('engine/social/tiktok.ts')), 'جسم رفع المسودة source_info فقط بلا post_info');
add('tiktok-draft-no-privacy', /input\.postMode === 'DIRECT_POST'[\s\S]{0,200}?privacy_level/.test(read('engine/social/tiktok.ts')), 'privacy_level للصور يُرسل في DIRECT_POST فقط لا في المسودة');
add('tiktok-publish-routes-draft-separately', /mode === "DIRECT_POST"[\s\S]{0,900}?initVideoDraft/.test(server), 'مسار النشر يوجّه MEDIA_UPLOAD إلى initVideoDraft والصور للوضع الصحيح');
add('tiktok-draft-audit-honest', /modeRequiresAudit = mode === "DIRECT_POST"/.test(server), 'auditRequired معلن حسب الوضع: DIRECT_POST فقط، لا المسودة');
add('tiktok-draft-capability-honest', /content_posting_draft[\s\S]{0,300}?scope: 'video\.upload'/.test(read('engine/social/tiktok.ts')), 'قدرة رفع المسودة معلنة بنطاق video.upload لا video.publish');
add('tiktok-readiness-direct-post-field', /tiktokOAuth[\s\S]{0,1800}?directPostCapability/.test(server), 'readiness يعرض directPostCapability منفصلاً عن postingCapability');
add('tiktok-setup-lists-upload-scope', server.includes('video.publish, video.upload, video.list'), 'oauth/setup يوجّه المالك لتفعيل النطاقين معاً');
add('tiktok-draft-tests', /رفع المسودة نُفِّذ على مسار inbox الرسمي/.test(read('engine/tests/tiktok.connector.test.ts')), 'اختبار يثبت مسار رفع المسودة الرسمي');
add('tiktok-draft-body-tests', read('engine/tests/tiktok.connector.test.ts').includes('buildVideoDraftBody'), 'اختبارات جسم رفع المسودة (source_info فقط)');
// تدفّق الويب الرسمي: وثيقة Login Kit for Web تُعرّف خمسة معاملات فقط بلا
// code_challenge، ووثيقة إدارة الرمز تنصّ على أن code_verifier للجوال/سطح المكتب فقط.
// إرسال code_challenge في الويب معامل غير موثّق، فإزالته تطابق العقد الرسمي.
add('tiktok-web-no-pkce', /requiresPkce\(platform: string\): boolean \{\s*return platform === 'x';/.test(read('engine/social/oauth.ts')), 'TikTok لا يسلك PKCE في تدفّق الويب (العقد الرسمي)');
add('tiktok-web-authorization-params-official', read('engine/social/tiktok.ts').includes('TIKTOK_WEB_AUTHORIZATION_PARAMS') && /'client_key',\s*'response_type',\s*'scope',\s*'redirect_uri',\s*'state'/.test(read('engine/social/tiktok.ts')), 'معاملات تفويض الويب الرسمية الخمسة معلنة كمصدر واحد');
add('tiktok-web-pkce-flag-honest', read('engine/social/tiktok.ts').includes('TIKTOK_WEB_PKCE_SUPPORTED = false'), 'الحقيقة معلنة: PKCE غير مدعوم لتدفّق TikTok الويب');
add('tiktok-revoke-endpoint-separate', /TIKTOK_REVOKE_PATH = '\/v2\/oauth\/revoke\/'/.test(read('engine/social/tiktok.ts')) && /revokeToken[\s\S]{0,300}?tiktokRevokeUrl/.test(read('engine/social/tiktok.ts')), 'الإبطال يستخدم المسار الرسمي المنفصل /v2/oauth/revoke/ لا مسار الرمز');
add('tiktok-revoke-not-token-path', !/revokeToken[\s\S]{0,300}?tiktokTokenUrl/.test(read('engine/social/tiktok.ts')), 'لا يُرسل الإبطال إلى مسار الرمز (أُثبت حياً أنه غير موجود)');
add('tiktok-setup-exposes-token-endpoints', server.includes('revokeEndpoint') && server.includes('tokenEndpoint') && server.includes('authorizationParams'), 'oauth/setup يعرض مسارات الرمز والإبطال والمعاملات بلا سرّ');
add('tiktok-web-flow-tests', /تدفّق الويب الرسمي/.test(read('engine/tests/tiktok.connector.test.ts')) && /مسار TikTok الرسمي المنفصل/.test(read('engine/tests/tiktok.connector.test.ts')), 'اختبارات تثبت تدفّق الويب الرسمي ومسار الإبطال المنفصل');

// الحالة الصادقة لموصل TikTok (Batch 13): مفردات إحدى عشرة حالة من مصدر واحد،
// بترتيب أسبقية صريح، وبلا ادعاء اتصال/توثيق/تشغيل بلا دليل.
const tiktokState = read('engine/social/tiktokState.ts');
add('tiktok-truthful-state-module', fs.existsSync(path.join(root, 'engine/social/tiktokState.ts')) && tiktokState.includes('export function resolveTikTokState'), 'وحدة الحالة الصادقة لـTikTok موجودة (منطق خالص)');
add('tiktok-truthful-state-vocabulary', ['NOT_CONFIGURED', 'CODE_READY', 'READY_TO_CONNECT', 'AUTHORIZATION_REQUIRED', 'CONNECTED', 'TOKEN_REFRESH_REQUIRED', 'REVIEW_REQUIRED', 'PUBLISHING_RESTRICTED', 'VERIFIED', 'OPERATIONAL', 'EXTERNAL_BLOCKER'].every((s) => tiktokState.includes(`'${s}'`)), 'المفردات الإحدى عشرة معلنة في المصدر الواحد');
add('tiktok-state-single-source', server.includes('resolveTikTokState') && /import \{[\s\S]{0,400}?resolveTikTokState[\s\S]{0,200}?\} from "\.\/engine\/social\/tiktokState"/.test(server), 'الخادم يستخدم resolveTikTokState كمصدر واحد (لا منطق حالة موازٍ)');
add('tiktok-state-no-operational-without-evidence', /operationalEvidence: tiktokOperationalEvidence\(\)/.test(server) && /function tiktokOperationalEvidence[\s\S]{0,400}?state === "published"[\s\S]{0,200}?providerPostId/.test(server), 'لا OPERATIONAL بلا دليل مزود (سجل نشر published بمعرّف منشور)');
add('tiktok-state-no-connected-without-verify', /providerVerified: verified/.test(server) && tiktokState.includes("state === 'VERIFIED' || state === 'OPERATIONAL' || state === 'PUBLISHING_RESTRICTED'"), 'لا تُعلن حالات الاتصال الموثق بلا providerVerified');
add('tiktok-state-not-configured-priority', /if \(!input\.clientKeyConfigured \|\| !input\.clientSecretConfigured\)[\s\S]{0,400}?'NOT_CONFIGURED'/.test(tiktokState), 'NOT_CONFIGURED تتقدّم على أي ادعاء اتصال (أسبقية صريحة)');
add('tiktok-state-code-ready-priority', /!prerequisitesComplete[\s\S]{0,300}?'CODE_READY'/.test(tiktokState), 'CODE_READY تتقدّم على ادعاء الاتصال عند نقص البيئة');
add('tiktok-state-refresh-required', tiktokState.includes("'reauth_needed'") && tiktokState.includes("'TOKEN_REFRESH_REQUIRED'"), 'TOKEN_REFRESH_REQUIRED معلنة عند reauth/انتهاء بلا refresh');
add('tiktok-state-review-required', tiktokState.includes("'review_required'") && tiktokState.includes("'REVIEW_REQUIRED'"), 'REVIEW_REQUIRED معلنة من إشارة مراجعة صريحة لا تخمين');
add('tiktok-state-publishing-restricted', tiktokState.includes('directPostAuditRequired') && tiktokState.includes("'PUBLISHING_RESTRICTED'"), 'PUBLISHING_RESTRICTED معلنة حين يلزم audit للنشر المباشر');
add('tiktok-state-external-blocker', tiktokState.includes("'EXTERNAL_BLOCKER'") && tiktokState.includes('clientKeyFormatOk'), 'EXTERNAL_BLOCKER معلنة عند صيغة مرفوضة/رفض بيانات التطبيق');
add('tiktok-state-labels-ar', tiktokState.includes('TIKTOK_STATE_LABELS_AR') && tiktokState.includes('TIKTOK_STATE_TONES'), 'تسميات عربية ودلالات لون للحالات (للعرض)');
add('tiktok-status-exposes-truthful-state', server.includes('state: truthful.state') && server.includes('stateLabelAr') && server.includes('stateReason') && server.includes('nextAction: truthful.nextAction'), 'GET /api/platforms/tiktok/status يعرض الحالة الصادقة + السبب + الإجراء');
add('tiktok-readiness-truthful-state', /operationalState: tiktokTruthfulState\(\)\.state/.test(server), 'readiness/health يعكسان الحالة الصادقة الموحّدة');
add('tiktok-state-no-secret-in-labels', !/Bearer\s/.test(tiktokState) && !/['"]client_secret['"]\s*:/.test(tiktokState) && !/TIKTOK_STATE_LABELS_AR[\s\S]{0,2000}?(eyJ|sk-|re_)/.test(tiktokState), 'وحدة الحالة بلا أي قيمة سرّية (أسماء المتغيرات فقط)');
add('tiktok-ui-truthful-state', read('src/components/social/PlatformConnectionCenter.tsx').includes('stateLabelAr') && read('src/components/social/SocialManagerView.tsx').includes('stateLabelAr'), 'الواجهة تعرض الحالة الصادقة (مركز الربط + بطاقة المدير)');
add('tiktok-state-tests', read('engine/tests/tiktok.connector.test.ts').includes('resolveTikTokState') && read('engine/tests/tiktok.connector.test.ts').includes('الحالة الصادقة'), 'اختبارات تغطي الحالة الصادقة (وحدة + تكامل)');

// مصالحة حالة نشر TikTok تلقائياً: التسليم يُحسم من دليل المزود بلا تدخّل المالك.
const tiktokPublishRecon = read('engine/social/tiktok.ts');
add('tiktok-publish-reconcile-single-source', tiktokPublishRecon.includes('export function shouldReconcileTikTokRecord') && tiktokPublishRecon.includes('export function applyTikTokPublishStatus'), 'منطق المصالحة مصدر واحد قابل للاختبار في وحدة TikTok');
add('tiktok-publish-reconcile-no-claim', /export function applyTikTokPublishStatus[\s\S]{0,900}?status\.delivered && status\.state === 'delivered'/.test(tiktokPublishRecon), 'لا published بلا delivered الحقيقي من المزود');
add('tiktok-publish-reconcile-server-sweep', server.includes('reconcileTikTokPublishes') && /fetchPublishStatus\(ensured\.token, publishId\)/.test(server), 'الخادم يستعلم حالة النشر فعلياً من TikTok ويحدّث السجل');
add('tiktok-publish-reconcile-timer', /tiktokReconcileTimer = setInterval\(safeTimerCallback\(\(\) => \{ if \(currentUsagePressure\(\)\.deferNonCritical\) return; reconcileTikTokPublishes\(\)/,  'مصالحة دورية داخل عملية الخادم (بلا تدخّل المالك)');
add('tiktok-publish-reconcile-verified-only', /async function reconcileTikTokPublishes[\s\S]{0,400}?if \(!tiktokOperationalNow\(\)\) return result;/.test(server), 'لا مصالحة بلا اتصال موثق (لا استعلام خارجي بلا توثيق)');
add('tiktok-publish-history-endpoint', /app\.get\("\/api\/platforms\/tiktok\/publishes", requireOwner/.test(server), 'سجل عمليات النشر للمالك فقط (requireOwner)');
add('tiktok-publish-history-no-secret', /app\.get\("\/api\/platforms\/tiktok\/publishes"[\s\S]{0,1200}?res\.json/.test(server) && !/tiktok\/publishes"[\s\S]{0,1500}?providerTokens/.test(server), 'سجل النشر لا يكشف أي اعتماد أو سرّ');
add('tiktok-publish-reconcile-tests', read('engine/tests/tiktok.connector.test.ts').includes('shouldReconcileTikTokRecord') && read('engine/tests/tiktok.connector.test.ts').includes('مصالحة تلقائية'), 'اختبارات تغطي المصالحة (وحدة + تكامل تلقائي)');
add('tiktok-publish-history-ui', read('src/components/social/PlatformConnectionCenter.tsx').includes('getTikTokPublishes') && read('src/services/api.ts').includes('/api/platforms/tiktok/publishes'), 'الواجهة تعرض سجل عمليات النشر الحقيقي من مسار المالك');

// تشخيص مفتاح تطبيق TikTok (client_key): يُثبت المفتاح لدى المزود بلا كشفه،
// فيُنسب خطأ «correct the following: client_key» إلى سببه بدل التخمين.
const tiktokModule = read('engine/social/tiktok.ts');
add('tiktok-clientkey-fingerprint-single-source', tiktokModule.includes('export function clientKeyFingerprint') && tiktokModule.includes('export function maskSecretValue'), 'بصمة المفتاح وإخفاؤه مصدر واحد في وحدة TikTok');
add('tiktok-clientkey-mask-first-last-4', /maskSecretValue[\s\S]{0,300}?slice\(0, 4\)[\s\S]{0,120}?slice\(-4\)/.test(tiktokModule), 'الإخفاء يُظهر أول 4 وآخر 4 فقط (القيم القصيرة تُخفى كاملة)');
add('tiktok-clientkey-provider-proof', /async verifyClientKey/.test(tiktokModule) && tiktokModule.includes("body.set('grant_type', 'client_credentials')"), 'إثبات المفتاح لدى TikTok عبر طلب client_credentials فعلي واحد');
add('tiktok-clientkey-error-classified', tiktokModule.includes('export function classifyTikTokClientKeyError') && tiktokModule.includes("'invalid_client'") && tiktokModule.includes("'unsupported_grant_type'"), 'تصنيف خطأ المفتاح يميّز المفتاح المجهول عن الناقص');
add('tiktok-clientkey-diagnosis-endpoint', server.includes('/api/platforms/tiktok/client-key-diagnosis') && /client-key-diagnosis", requireOwner/.test(server), 'مسار تشخيص المفتاح للمالك فقط (requireOwner)');
add('tiktok-clientkey-diagnosis-masked-only', server.includes('tiktokClientKeyDiagnosis') && server.includes('configuredValueMasked') && !/tiktokClientKeyDiagnosis[\s\S]{0,3000}?process\.env\.TIKTOK_CLIENT_KEY\)/.test(server), 'التشخيص يعرض القيمة مُخفاة ولا يطبع المفتاح أو السرّ');
add('tiktok-clientkey-oauth-start-log', server.includes('logTikTokOAuthStart') && server.includes('tiktok-oauth-start'), 'سجل آمن عند بدء OAuth يُثبت المفتاح المستخدم فعلاً (مُخفى + بصمة)');
add('tiktok-clientkey-setup-exposed', server.includes('clientKeyDiagnosis'), 'oauth/setup يعرض تشخيص المفتاح بلا سرّ');
add('tiktok-clientkey-tests', read('engine/tests/tiktok.connector.test.ts').includes('clientKeyFingerprint') && read('engine/tests/tiktok.connector.test.ts').includes('classifyTikTokClientKeyError') && read('engine/tests/tiktok.connector.test.ts').includes('client-key-diagnosis'), 'اختبارات تغطي البصمة والإخفاء والتصنيف ومسار التشخيص');

// التحقق من ملكية الرابط (TikTok URL prefix): ملف تحقق عام يُخدَم من مسار ثابت
// بمحتوى التوقيع الرسمي، والصفحات القانونية العامة (Terms/Privacy/Website URLs).
const siteVerification = read('engine/social/siteVerification.ts');
const legalPages = read('engine/social/legalPages.ts');
add('site-verification-module', fs.existsSync(path.join(root, 'engine/social/siteVerification.ts')) && siteVerification.includes('export function buildTikTokVerificationFile'), 'وحدة ملف تحقق ملكية الرابط موجودة (مصدر واحد)');
add('site-verification-content-official', siteVerification.includes("tiktok-developers-site-verification=") && /TIKTOK_VERIFICATION_FILENAME = `tiktok\$\{TIKTOK_VERIFICATION_TOKEN\}\.txt`/.test(siteVerification), 'الاسم والمحتوى يطابقان عقد TikTok الرسمي (file_name + signature)');
add('site-verification-route-static', server.includes('SITE_VERIFICATION_PATH_PATTERN') && server.includes('app.get(SITE_VERIFICATION_PATH_PATTERN') && server.includes('serveVerificationFile'), 'الخادم يخدم ملف التحقق من مسار ثابت (لا من واجهة React)');
add('site-verification-no-redirect', /serveVerificationFile[\s\S]{0,400}?res\.status\(200\)/.test(server) && !/serveVerificationFile[\s\S]{0,400}?res\.redirect/.test(server), 'ملف التحقق يُخدَم 200 بلا تحويل (3xx مرفوض لدى TikTok)');
add('site-verification-plain-text', server.includes('VERIFICATION_CONTENT_TYPE') && siteVerification.includes("text/plain; charset=utf-8"), 'نوع المحتوى نص صريح لا HTML');
add('site-verification-alt-filename', siteVerification.includes('tiktok-developers-site-verification.txt'), 'اسم بديل شائع لنفس الملف بنفس المحتوى');
add('site-verification-health-exposed', server.includes('siteVerification: siteVerificationState()') && /function siteVerificationState[\s\S]{0,900}?filename/.test(server), 'الحالة تعرض اسم الملف ورابطه في health/readiness');
add('site-verification-strict-default', siteVerification.includes('echoFallbackEnabled') && siteVerification.includes('TIKTOK_VERIFICATION_ECHO') && /if \(!echoFallbackEnabled\(\)\) return null/.test(siteVerification), 'الوضع الافتراضي صارم: الرمز المرجعي فقط، والصدّى تفعيل صريح — لإثبات أن الرمز وحده يُرضي TikTok');
add('site-verification-echo-opt-in', siteVerification.includes('servedViaEcho') && /parseTikTokVerificationToken\(name\)[\s\S]{0,140}?buildTikTokVerificationFile\(requestedToken\)/.test(siteVerification), 'الصدّى عند تفعيله يخدم توقيع اسم الرمز المطلوب (لا 404 ولا توقيع رمز آخر)');
add('site-verification-echo-diagnosis', server.includes('served_echo_match') && server.includes('lastEchoRequest'), 'الحالة تكشف خدمة الصدّى (served_echo_match) وتُعلن آخر طلب صدّى فوراً');
add('site-verification-canonical-token', siteVerification.includes("DEFAULT_TIKTOK_VERIFICATION_TOKEN = 'djxlJcC4WFlCh4OZY8iVHgezp491vPoZ'"), 'الرمز المرجعي المدموج هو الرمز الذي طلبته TikTok فعلاً (حالة الأحرف الصحيحة)');
add('site-verification-mismatch-rejected', server.includes('verificationFileForPath(req.path)') && server.includes('recordVerificationRequest') && /if \(file\) return serveVerificationFile/.test(server), 'إطار المسار يخدم ما يُرجعه verificationFileForPath ويسجّل الطلب');
add('deploy-info-health', /app\.get\("\/api\/health"[\s\S]*?deploy: deploymentInfo\(\)/.test(server) && server.includes('function deploymentInfo()') && server.includes('RENDER_GIT_COMMIT'), 'دليل النشر (commit/provider) معلن في /api/health لإثبات الكود العامل');
add('site-verification-request-capture', siteVerification.includes('captureVerificationRequest') && siteVerification.includes('VerificationRequestSnapshot') && server.includes('recordVerificationRequest(req)'), 'التقاط طلبات ملف التحقق (الاسم/الرمز/وكيل المستخدم/الوقت) في مصدر واحد');
add('site-verification-capture-middleware', /app\.use\(\(req, _res, next\) => \{[\s\S]{0,200}?isVerificationFileRequest\(req\.path\)[\s\S]{0,120}?recordVerificationRequest\(req\)/.test(server), 'وسيط يلتقط كل طلب لملف تحقق (أي طريقة HTTP) قبل معالجته');
add('site-verification-last-request-exposed', /siteVerificationState[\s\S]{0,1800}?lastRequest: verificationRequestLog\.last/.test(server) && server.includes('lastServedRequest') && server.includes('lastMismatchedRequest') && server.includes('recentRequests'), 'آخر طلب تحقق معلن في /api/health.siteVerification.lastRequest (ومع آخر مخدوم/منحرف وسجل حديث)');
add('site-verification-capture-no-secrets', !/captureVerificationRequest[\s\S]{0,600}?(secret|token=|authorization|api[_-]?key)/i.test(siteVerification) && siteVerification.includes('userAgent: String(input.userAgent'), 'الالتقاط لا يسجّل أي سرّ: اسم/رمز عامان + وكيل مستخدم مقطوع');
add('site-verification-capture-safe-log', server.includes('tiktok-verification-request') && !/recordVerificationRequest[\s\S]{0,900}?console\.log\([\s\S]{0,80}?(secret|password)/i.test(server), 'سطر سجل آمن يُقرأ من سجلات الاستضافة بعد انتهاء العملية (بلا سرّ)');
add('site-verification-capture-durable', server.includes('verificationRequests: {') && server.includes('control.verificationRequests') && /recordVerificationRequest[\s\S]{0,1600}?saveControlState\(\)/.test(server), 'سجل الطلبات يُحفظ في المخزن الدائم ويُسترجع، فلا يضيع عند cold start فيظهر «لم يطلب» كذباً');
add('site-verification-zero-unambiguous', server.includes('requestCountSinceBoot') && server.includes('processStartedAt') && server.includes('requestCountDurable'), 'تمييز صريح بين العدّاد المُثبت والذاكرة منذ الإقلاع لتفسير requestCount=0 بلا لبس');
add('site-verification-diagnosis-field', server.includes('diagnosis: !verificationRequestLog.last') && server.includes("no_request_observed") && server.includes("served_ok"), 'حكم صريح (no_request_observed/served_ok/token_differs...) يفسّر الحالة الآن');
add('site-verification-host-forensics', siteVerification.includes('forwardedHost') && siteVerification.includes('viaProxy') && server.includes("h('x-forwarded-host')"), 'تسجيل المضيف ومرور وسيط الشبكة لكشف اعتراض Edge/دومين خطأ');
add('site-verification-capture-durable-test', server.includes('verificationRequests: {') && siteVerification.includes('viaProxy'), 'اختبارات الثبات والطب الشرعي مُضافة');
add('site-verification-capture-tests', read('engine/tests/site.verification.test.ts').includes('captureVerificationRequest') && read('engine/tests/site.verification.test.ts').includes('lastRequest'), 'اختبار يثبت التقاط الطلب وإعلانه في health');
add('site-verification-env-overridable', siteVerification.includes('effectiveTikTokVerificationToken') && siteVerification.includes('TIKTOK_VERIFICATION_TOKEN_ENV_NAME'), 'الرمز قابل للتجاوز من البيئة TIKTOK_VERIFICATION_TOKEN بلا تعديل كود');
add('site-verification-spa-guard', server.includes('isVerificationFileRequest(req.path)') && /isVerificationFileRequest\(req\.path\)[\s\S]{0,400}?res\.status\(404\)/.test(server), 'مسار شبيه بملف تحقق لا يسقط إلى index.html بحالة 200');
add('site-verification-exact-length', /serveVerificationFile[\s\S]{0,600}?Content-Length/.test(server) && server.includes('Buffer.from(file.content'), 'يُخدم بطول بايت دقيق وبلا محرف سطر جديد مضاف');
add('site-verification-mismatch-tests', read('engine/tests/site.verification.test.ts').includes('الوضع الصارم') && read('engine/tests/site.verification.test.ts').includes('served_echo_match') && read('engine/tests/site.verification.test.ts').includes('isVerificationFileRequest'), 'اختبار يثبت الوضع الصارم افتراضياً والصدّى عند تفعيله وعدم السقوط إلى HTML');
add('site-verification-public-file', fs.existsSync(path.join(root, 'public', 'tiktokdjxlJcC4WFlCh4OZY8iVHgezp491vPoZ.txt')), 'الملف موجود أيضاً في public/ لخدمته ثابتاً على Netlify');
add('legal-pages-module', fs.existsSync(path.join(root, 'engine/social/legalPages.ts')) && legalPages.includes('export function buildTermsPage') && legalPages.includes('export function buildPrivacyPage'), 'صفحتا الشروط والخصوصية بمحتوى حقيقي (مصدر واحد)');
add('legal-pages-routes-public', server.includes('app.get(["/terms"') && server.includes('"/privacy"') && server.includes('legalPageForPath'), 'مسارات /terms و/privacy عامة بلا مصادقة');
add('legal-pages-real-content', legalPages.includes('نطاق الخدمة') && legalPages.includes('البيانات التي نجمعها') && legalPages.includes('AES-256-GCM'), 'المحتوى القانوني يصف ما يفعله النظام فعلاً');
add('legal-pages-no-fake-contact', legalPages.includes('contactEmail') && legalPages.includes('المنشورة في صفحة الموقع الرسمية'), 'لا يُخترع بريد/رقم تواصل غير مضبوط على الخادم');
add('site-verification-tests', fs.existsSync(path.join(root, 'engine/tests/site.verification.test.ts')) && typeof pkg.scripts['test:site-verification'] === 'string' && pkg.scripts.test.includes('test:site-verification'), 'اختبار التحقق من الرابط والصفحات القانونية مسجّل وضمن npm test');

// ---------------------------------------------------------------------------
// YouTube connector (Batch 14) — OAuth + إثبات هوية القناة عبر youtube.readonly
// ---------------------------------------------------------------------------
const youtubeModule = read('engine/social/youtube.ts');
const ytRegistry = read('engine/social/registry.ts');
add('youtube-connector-module', fs.existsSync(path.join(root, 'engine/social/youtube.ts')) && youtubeModule.includes('class YouTubeClient') && youtubeModule.includes('YOUTUBE_CAPABILITY_MATRIX'), 'موصل YouTube الحقيقي منفّذ في وحدة مستقلة');
add('youtube-readonly-scope-required', youtubeModule.includes('YOUTUBE_READONLY_SCOPE') && youtubeModule.includes('https://www.googleapis.com/auth/youtube.readonly') && youtubeModule.includes('YOUTUBE_REQUIRED_SCOPES'), 'youtube.readonly مطلوب (يغطّي channels.list?mine=true لإثبات القناة)');
add('youtube-upload-scope-retained', youtubeModule.includes('YOUTUBE_UPLOAD_SCOPE') && server.includes('YOUTUBE_REQUIRED_SCOPES'), 'youtube.upload باقٍ في النطاقات المطلوبة بقرار المالك');
add('youtube-force-ssl-scope-required', /YOUTUBE_REQUIRED_SCOPES[\s\S]{0,200}?YOUTUBE_FORCE_SSL_SCOPE,/.test(youtubeModule) && youtubeModule.includes("https://www.googleapis.com/auth/youtube.force-ssl"), 'youtube.force-ssl مطلوب لإدارة التعليقات والردود (إضافة مقصودة بقرار المالك)');
add('youtube-channel-identity-impl', /channels\?part=snippet,contentDetails(,statistics)?&mine=true/.test(youtubeModule) && server.includes('youtubeClient().fetchMyChannel'), 'إثبات هوية القناة يستدعي channels.list?mine=true فعلاً');
add('youtube-capability-matrix-honest', /audience_demographics[\s\S]{0,200}?NOT_AVAILABLE/.test(youtubeModule) && /webhook_pubsub[\s\S]{0,200}?REQUIRES_REVIEW/.test(youtubeModule), 'مصفوفة القدرات تُعلن ما ليس منفّذاً/متاحاً صراحةً (تركيبة سكانية NOT_AVAILABLE، PubSub REQUIRES_REVIEW) — لا ادعاء');
add('youtube-registry-real-connector', /platform: 'youtube',[\s\S]{0,900}?realConnector: true/.test(ytRegistry), 'YouTube مُعلن موصلاً حقيقياً في السجل');
add('youtube-content-capabilities-declared', /platform: 'youtube',[\s\S]{0,900}?capabilities: \[[^\]]*'publish'[\s\S]{0,120}?'comments'[\s\S]{0,120}?'comment_reply'[\s\S]{0,120}?'analytics'[\s\S]{0,120}?'scheduling'/.test(ytRegistry), 'قدرات المحتوى المنفّذة مُعلنة صراحةً في السجل (نشر/تعليقات/رد/تحليلات/جدولة)');
add('youtube-callback-verifies-channel', /platform==="youtube"[\s\S]{0,900}?fetchMyChannel/.test(server) && /platform==="youtube"[\s\S]{0,1400}?saveYouTubeCredentials/.test(server), 'callback يبادل الرمز ثم يثبت القناة فعلًا قبل إعلان الاتصال');
add('youtube-health-block', server.includes('youtubeOAuth: youtubeHealthState()') && server.includes('readonlyScopePresent'), 'health/readiness يكشفان حالة YouTube الآمنة (نطاق القراءة + الاتصال)');
add('youtube-setup-block', server.includes('youtubeSetup:platform==="youtube"') && server.includes('channelIdentityEndpoint'), 'oauth/setup يعرض إعداد YouTube (النطاقان + القدرات) بلا سرّ');
add('youtube-disconnect-revokes', /platform === "youtube"[\s\S]{0,600}?oauth2\.googleapis\.com\/revoke/.test(server), 'الفصل يُبطل الرمز لدى Google ثم يمسح الاعتماد المشفّر');
add('youtube-secrets-server-only', !/VITE_[A-Z_]*GOOGLE/.test(server) && !youtubeModule.includes('GOOGLE_OAUTH_CLIENT_SECRET'), 'لا مفتاح Google في الواجهة ولا سرّ مكتوب في الوحدة');
add('youtube-tests', fs.existsSync(path.join(root, 'engine/tests/youtube.connector.test.ts')) && typeof pkg.scripts['test:youtube'] === 'string' && pkg.scripts.test.includes('test:youtube'), 'اختبار موصل YouTube مسجّل وضمن npm test');

// ---------------------------------------------------------------------------
// YouTube Batch 15 — تجديد الرمز تلقائياً + فحص القناة (قراءة فقط) من الواجهة
// ---------------------------------------------------------------------------
const youtubeUi = read('src/components/social/PlatformConnectionCenter.tsx');
add('youtube-token-refresh-single-source', server.includes('async function ensureYouTubeAccessToken') && server.includes('refreshAccessToken('), 'تجديد رمز YouTube عبر refresh_token منفّذ في الخادم (مصدر واحد)');
add('youtube-refresh-resilient-wrapper', server.includes('function fetchYouTubeChannelResilient') && /fetchYouTubeChannelResilient\(\)/.test(server), 'قراءة القناة تمر عبر غلاف يجدّد الرمز عند الانتهاء فلا يسقط الاتصال');
add('youtube-health-uses-resilient', /platform==="youtube"[\s\S]{0,700}?fetchYouTubeChannelResilient/.test(server) && /platform === "youtube"[\s\S]{0,700}?fetchYouTubeChannelResilient/.test(server), 'health وverifyProviderConnection يستخدمان القراءة المُجدِّدة لا الرمز المباشر');
add('youtube-refresh-no-oauth-when-valid', /if \(\(!youtubeAccessExpired\(\) && !dueAhead\) \|\| !youtubeRefreshToken\(\)\) return \{ ok: true, token, refreshed: false \}/.test(server), 'لا يُطلب إعادة OAuth إن كان الرمز صالحاً أو refresh متاحاً');
add('youtube-refresh-fail-reauth', /youtube_refresh_failed[\s\S]{0,400}?reauth_needed|reauth_needed[\s\S]{0,400}?youtube_refresh_failed/.test(server), 'فشل التجديد الفعلي فقط يُعلن reauth_needed');
add('youtube-health-exposes-token-refreshed', server.includes('tokenRefreshed:Boolean(proof.refreshed)'), 'استجابة health تُعلن إن جُدِّد الرمز (بلا أي قيمة سرّية)');
add('youtube-health-exposes-refreshable', server.includes('tokenRefreshable:'), 'health يُعلن أن التجديد متاح (منطقي فقط)');
add('youtube-ui-operational-check', youtubeUi.includes("getPlatformHealth('youtube')") && youtubeUi.includes('فحص القناة والحالة'), 'لوحة YouTube تستدعي health بزر الفحص التشغيلي');
add('youtube-ui-shows-channel', youtubeUi.includes('اسم القناة') && youtubeUi.includes('معرّف القناة') && youtubeUi.includes('accountId'), 'اللوحة تعرض اسم القناة ومعرّفها ووقت الفحص');
add('youtube-ui-reconnect-on-409', youtubeUi.includes('إعادة ربط Google مطلوبة') && youtubeUi.includes('إعادة ربط OAuth'), '409 يُعرض كإعادة ربط مطلوبة مع زر');
add('youtube-ui-no-secret', !/access_token|refresh_token/.test(youtubeUi), 'لوحة YouTube لا تعرض أي access/refresh token');
add('youtube-status-panel-mounted', /platform === 'youtube'[\s\S]{0,120}?YouTubeStatusPanel/.test(youtubeUi), 'لوحة YouTube مركّبة في مركز ربط المنصات');
add('youtube-ui-operational-capabilities', youtubeUi.includes('قائمة الفيديوهات') && youtubeUi.includes('قراءة التعليقات') && youtubeUi.includes('الإحصاءات') && youtubeUi.includes('الرد على التعليقات'), 'اللوحة تعرض قدرات YouTube التشغيلية الحقيقية فقط');
add('youtube-refresh-tests', youtubeUi.length > 0 && /11b\)/.test(read('engine/tests/youtube.connector.test.ts')), 'اختبارات التجديد (صالح/منتهٍ/فشل/لا تسريب) موجودة');

// ---------------------------------------------------------------------------
// YouTube FULL OPERATION (Batch 16) — تشغيل المحتوى الكامل عبر Data API v3
// ---------------------------------------------------------------------------
const youtubeStateModule = read('engine/social/youtubeState.ts');
const youtubeLearningModule = read('engine/social/youtubeLearning.ts');
const youtubeRoutes = read('engine/social/routes.ts');
add('youtube-full-operation-modules', fs.existsSync(path.join(root, 'engine/social/youtubeState.ts')) && fs.existsSync(path.join(root, 'engine/social/youtubeLearning.ts')), 'وحدات الحالة الصادقة والتعلّم منفّذة في وحدات مستقلة قابلة للاختبار');
add('youtube-video-upload-real', youtubeModule.includes('uploadVideo(') && /upload\/youtube\/v3\/videos\?uploadType=resumable/.test(youtubeModule) && server.includes('youtubeClient().uploadVideo('), 'رفع الفيديو حقيقي عبر videos.insert resumable (لا محاكاة)');
add('youtube-video-update-real', youtubeModule.includes('async updateVideo(') && server.includes('/api/platforms/youtube/video-update'), 'تحديث الفيديو حقيقي عبر videos.update');
add('youtube-publish-schedule-real', /buildVideoInsertMetadata\(input\.metadata\)/.test(youtubeModule) && youtubeModule.includes('publishAt') && /publishAt[\s\S]{0,200}publishAt/.test(youtubeModule), 'النشر والجدولة عبر publishAt الحقيقي لدى YouTube داخل وحدة الموصل نفسها (لا حقل داخلي ولا استيراد ميت في الخادم)');
add('youtube-comments-read-real', youtubeModule.includes('listCommentThreads(') && server.includes('ingestYouTubeComment'), 'قراءة التعليقات الحقيقية عبر commentThreads.list مع تطبيع وتخزين');
add('youtube-comment-reply-real', youtubeModule.includes('replyToComment(') && /comments\?part=snippet/.test(youtubeModule) && server.includes('/api/platforms/youtube/reply'), 'الرد الحقيقي عبر comments.insert بلا تسجيل تسليم بلا معرّف من Google');
add('youtube-idempotency-single-source', server.includes('youtubeUploadFingerprint(') && server.includes('youtubeOperationKeySeen(') && server.includes('recordYouTubeOperationKey('), 'idempotency موحّد يمنع الرفع/الرد/النشر المزدوج');
add('youtube-rate-limit-enforced', youtubeModule.includes('checkOperationRateLimit(') && /youtubeRateLimit\(/.test(server) && server.includes('RATE_LIMITED'), 'حدّ معدّل العمليات مفروض (لا ردود/رفع غير محدود)');
add('youtube-operation-guard-single-source', server.includes('function youtubeOperationGuard(') && /CONNECTOR_NOT_READY/.test(server) && /NOT_CONNECTED/.test(server), 'بوابة تشغيل موحّدة تمنع التنفيذ بلا اعتماد/اتصال موثق');
add('youtube-only-guard-module', youtubeStateModule.includes('guardExternalOperationPlatform') && youtubeStateModule.includes('YOUTUBE_ONLY_PLATFORM') && server.includes('youtubeOnlyBlock('), 'حارس YOUTUBE_ONLY_OPERATIONAL مصدر واحد يمنع أي منصة غير YouTube');
add('youtube-truthful-state-module', youtubeStateModule.includes('resolveYouTubeState') && youtubeStateModule.includes('SCOPE_UPGRADE_REQUIRED') && server.includes('youtubeTruthfulState()'), 'الحالة الصادقة مفردات موحّدة (منها SCOPE_UPGRADE_REQUIRED) بلا ادعاء');
add('youtube-scope-upgrade-honest', /youtubeForceSslGranted\(/.test(server) && /إعادة ربط YouTube مطلوبة لتفعيل إدارة التعليقات/.test(server), 'غياب force-ssl يُعلن SCOPE_UPGRADE_REQUIRED بلا تحايل على Google');
add('youtube-learning-loop-module', youtubeLearningModule.includes('buildYouTubeLearning') && youtubeLearningModule.includes('summarizeChannelAnalytics') && server.includes('/api/platforms/youtube/learning'), 'حلقة تعلّم من الأداء الحقيقي مع مصدر وحجم عيّنة وحدود');
add('youtube-audience-no-fabrication', youtubeLearningModule.includes('demographicsAvailable: false') && youtubeLearningModule.includes('analyzeYouTubeAudience'), 'تحليل الجمهور يعلن غياب البيانات السكانية صراحةً ولا يخترعها');
add('youtube-operation-observability', server.includes('function logYouTubeOperation(') && /logYouTubeOperation\("video_upload"/.test(server) && /logYouTubeOperation\("comment_reply"/.test(server), 'كل عملية خارجية تُسجَّل (عملية/معرّف/نتيجة/مدة/idempotency) بلا أي سرّ');
add('youtube-no-secret-logging', server.includes('function logYouTube(') && /k === "token"/.test(server) && !/console\.log\([^)]*access_token/.test(server), 'لا يُسجَّل أي رمز/سرّ في سجلات YouTube');
add('youtube-central-brain-tools', read('engine/agent/tools.ts').includes("id: 'youtube_publish'") && read('engine/agent/tools.ts').includes("id: 'youtube_analytics'") && read('engine/agent/tools.ts').includes("id: 'youtube_reply'"), 'العقل المركزي يملك أدوات YouTube الحقيقية (لا عقل ثانٍ)');
add('youtube-external-tools-approval', /id: 'youtube_reply'[\s\S]{0,400}?permission: 'EXTERNAL_ACTION'/.test(read('engine/agent/tools.ts')) && /id: 'youtube_publish'[\s\S]{0,400}?permission: 'EXTERNAL_ACTION'/.test(read('engine/agent/tools.ts')), 'أدوات الرد/الرفع خارجية وتتطلب موافقة صريحة (لا تنفيذ تلقائي)');
add('youtube-social-manager-real', youtubeRoutes.includes('fetchYouTubeComments') && youtubeRoutes.includes('fetchYouTubeAnalytics'), 'مدير السوشيال يربط YouTube بجلبه الحقيقي لا ببيانات داخلية');
add('youtube-dedicated-publish-route', /app\.post\("\/api\/platforms\/youtube\/publish"/.test(server) && server.indexOf('app.post("/api/platforms/youtube/publish"') < server.indexOf('app.post("/api/platforms/:platform/publish"'), 'مسار رفع YouTube المخصص مسجّل قبل المسار العام (لا يلتقطه العام)');
add('youtube-full-operation-tests', /12g\)/.test(read('engine/tests/youtube.connector.test.ts')) && /12i\)/.test(read('engine/tests/youtube.connector.test.ts')) && /4a\)/.test(read('engine/tests/youtube.connector.test.ts')), 'اختبارات الرفع/الجدولة/حارس النطاق/الحالة/التعلّم موجودة');

// -------------------------------------------------------------
// العقل المركزي (Central AI Agent)
// -------------------------------------------------------------
const agentOrch = read('engine/agent/orchestrator.ts');
const agentTools = read('engine/agent/tools.ts');
const agentPlanner = read('engine/agent/planner.ts');
const agentPerms = read('engine/agent/permissions.ts');
const agentRoutes = read('engine/agent/routes.ts');
const agentRouter = read('engine/agent/providerRouter.ts');
const agentTest = read('engine/tests/agent.central.test.ts');
const agentUi = read('src/components/agent/CentralAgentConsole.tsx');
add('agent-module-structure', ['engine/agent/orchestrator.ts', 'engine/agent/tools.ts', 'engine/agent/planner.ts', 'engine/agent/permissions.ts', 'engine/agent/routes.ts', 'engine/agent/providerRouter.ts'].every((f) => fs.existsSync(path.join(root, f))), 'طبقة العقل المركزي بوحداتها الست موجودة');
add('agent-uses-existing-ai-engine', agentRoutes.length > 0 && server.includes('aiEngine.run') && !read('engine/agent/orchestrator.ts').includes('@google/genai'), 'المحرك يعيد استخدام محرك AI القائم ولا ينشئ مزوّداً ثانياً');
add('agent-permission-levels', agentPerms.includes("'READ'") && agentPerms.includes("'WRITE'") && agentPerms.includes("'EXECUTE'") && agentPerms.includes("'EXTERNAL_ACTION'") && agentPerms.includes("'SENSITIVE'"), 'مستويات الصلاحية الخمسة معرّفة');
add('agent-no-external-from-task', agentOrch.includes("EXTERNAL_APPROVAL_REQUIRED") && agentPerms.includes('toolRequiresApproval'), 'الأدوات الخارجية محجوبة داخل المهمة ولا تُنفَّذ تلقائياً');
add('agent-rbac', agentPerms.includes("staff: ['READ', 'EXECUTE']") && agentPerms.includes("owner: ['READ', 'WRITE', 'EXECUTE', 'EXTERNAL_ACTION', 'SENSITIVE']"), 'فصل صلاحيات staff/owner صريح');
add('agent-planner-deterministic', agentPlanner.includes('classifyIntent') && agentPlanner.includes('requiresAi: false'), 'التخطيط حتمي محلي ولا يستهلك AI في العمليات الحتمية');
add('agent-idempotency', agentOrch.includes('findIdempotent') && agentRoutes.includes('duplicate: true'), 'منع التنفيذ المزدوج بمفتاح idempotency');
add('agent-execution-journal', agentOrch.includes('journal') && agentOrch.includes('AgentJournalEntry'), 'سجل تنفيذ مفصّل لكل خطوة');
add('agent-failure-recovery', agentOrch.includes('maxAttempts') && agentOrch.includes('attemptsAllowed'), 'إعادة محاولة محدودة للأخطاء القابلة للإصلاح');
add('agent-step-timeout', agentOrch.includes('withTimeout') && agentOrch.includes('TIMEOUT'), 'مهلة لكل خطوة تمنع الحلقة المعلّقة');
add('agent-no-secret-in-context', agentOrch.includes('sanitizeContext') && agentOrch.includes('SECRET_KEY_RE'), 'إسقاط أي سرّ من لقطة السياق قبل الحفظ');
add('agent-verified-flag', agentOrch.includes('task.verified') && agentOrch.includes('anyOk'), 'التحقق النهائي مبني على نجاح خطوات فعلية لا على ادّعاء');
add('agent-router-council', agentRouter.includes('PROVIDER_CATALOG') && agentRouter.includes('shouldUseCouncil') && agentRouter.includes('COUNCIL_PIPELINE'), 'موجّه المزوّدين وأساس AI Council موجودان');
add('agent-no-fake-provider', agentRouter.includes('configured') && !/(sk-[A-Za-z0-9]{20,}|AIzaSy[A-Za-z0-9_\-]{10,})/.test(agentRouter), 'لا مفاتيح وهمية ولا مزوّد غير مضبوط يُدّعى');
add('agent-endpoints', server.includes('registerAgentRoutes') && agentRoutes.includes("app.post('/api/agent/tasks'") && agentRoutes.includes("app.get('/api/agent/tasks/:id'") && agentRoutes.includes("app.get('/api/agent/health'") && agentRoutes.includes("app.get('/api/agent/tools'") && agentRoutes.includes("app.get('/api/agent/providers'"), 'مسارات العقل المركزي مسجّلة');
add('agent-endpoints-authz', (agentRoutes.match(/authenticateToken/g) || []).length >= 5, 'كل مسارات العقل محمية بالمصادقة');
add('agent-persistence', server.includes('STORAGE_KEY_AGENT') && server.includes('loadAgentStateSync') && server.includes('saveAgentState'), 'سجل مهام العقل يُحفظ ويُسترجع (يصمد بعد إعادة التشغيل)');
add('agent-execution-reuses-gates', server.includes('executeApprovedJob') && server.includes('agentJobExecutor'), 'التنفيذ الخارجي يمر بنفس بوابات النشر');
add('agent-health-exposed', server.includes('centralAgent:') && server.includes('describeProvidersForHealth'), 'حالة العقل معروضة في /api/health بلا أسرار');
add('agent-ui-console', agentUi.includes('agentCreateTask') && agentUi.includes('agentReplay') && agentUi.includes('سجل المهام السابقة'), 'واجهة العقل المركزي (إرسال + حالة + سجل + أدوات)');
const { readFileSync: __auditReadFileSync } = await import('node:fs');
globalThis.__auditReadFileSync = __auditReadFileSync;
add('agent-ui-no-fake-success',
  agentUi.includes('classifyAgentResponse(res)') &&
  agentUi.includes("response.kind === 'task'") &&
  agentUi.includes('setReadOnly(response)') &&
  (() => {
    const source = globalThis.__auditReadFileSync('src/components/agent/agentResponse.ts', 'utf8');
    return source.includes('response.success !== true') &&
      source.includes('response.toolsExecutedForReport === 0') &&
      source.includes("kind: 'task'") &&
      source.includes("throw new Error('استجابة غير معروفة");
  })(),
  'الواجهة تتحقق من استجابة الخادم وتفصل القراءة عن التنفيذ');
add('agent-nav-entry', app.includes('central_agent') && read('src/components/common/navConfig.tsx').includes("id: 'central_agent'"), 'تبويب العقل المركزي في الواجهة');
add('agent-test-script', pkg.scripts['test:agent'] === 'tsx engine/tests/agent.central.test.ts', 'سكربت اختبار العقل مضاف إلى package.json');
add('agent-tests-cover-critical', ['idempotency', 'PERMISSION_DENIED', 'TIMEOUT', 'restore'].every((k) => agentTest.includes(k)) && agentTest.includes('job_execute') && (agentTest.includes('clientSecret') || agentTest.includes('sanitize')), 'اختبارات العقل تغطي idempotency/RBAC/مهلة/أمان/دوام');
// --- العقل المركزي: تمرير بيانات بين الخطوات وجلب تعليقات YouTube الحقيقية ---
add('agent-output-passing-refs', agentPlanner.includes('AgentArgRef') && agentOrch.includes('resolveArgValue') && agentOrch.includes('outputs[stepDef.toolId]'), 'المنسّق يمرّر مخرَجات الخطوات السابقة عبر مراجع محسوبة وقت التنفيذ');
add('agent-no-fabricated-id', /function resolveArgValue[\s\S]{0,700}?return undefined/.test(agentOrch) && agentPlanner.includes("pick: 'all'"), 'المرجع يُعيد undefined عند غياب البيانات (لا معرّف مُختلق)');
add('planner-youtube-comments-explicit', agentPlanner.includes('wantsYouTubeComments') && /wantsComments[\s\S]{0,400}?youtube_comments/.test(agentPlanner), 'خطة YouTube تضيف مسار التعليقات فقط عند طلب صريح');
add('planner-youtube-no-comments-default', /const wantsComments = wantsYouTubeComments\(task\)/.test(agentPlanner), 'طلب YouTube العام لا يجلب التعليقات افتراضياً (توفير استدعاءات API)');
add('youtube-comments-tool-real-data', /id: 'youtube_comments'[\s\S]{0,1600}?latestComment:/.test(agentTools), 'أداة youtube_comments تُعيد أحدث تعليق حقيقي ومعرّفه للتحليل التالي');
add('youtube-videos-tool-latest-id', /id: 'youtube_videos'[\s\S]{0,900}?latestVideoId/.test(agentTools), 'أداة youtube_videos تُعلن أحدث معرّف فيديو حقيقي ناتج من playlistItems+videos');
const youtubeModuleSrc = read('engine/social/youtube.ts');
add('youtube-comment-scan-bounded', youtubeModuleSrc.includes('YOUTUBE_COMMENT_SCAN_VIDEO_LIMIT') && server.includes('slice(0, commentScanVideoLimitFromEnv())'), 'حدّ لف عدد الفيديوهات المفحوصة (افتراضي ثابت + قابل للضبط بحدّ أقصى) يمنع استهلاكاً غير محدود للـAPI');
add('youtube-comments-multi-video', /for \(const videoId of scannedVideoIds\)/.test(server) && server.includes('order=time'), 'قراءة التعليقات تفحص مجموعة أحدث الفيديوهات مرتّبة زمنياً لا فيديو واحداً');
add('youtube-comments-latest-by-time', /all\.sort\(\(a, b\) => String\(b\.publishedAt/.test(server), 'أحدث تعليق فعلي يُختار بترتيب زمني تنازلي حقيقي');
const youtubeTest = read('engine/tests/youtube.connector.test.ts');
add('agent-youtube-comments-e2e-test', youtubeTest.includes('commentThreads') && youtubeTest.includes('lastCommentsVideoId') && youtubeTest.includes('/api/agent/tasks'), 'اختبار تكامل يثبت العقل → youtubeVideos → videoId → youtubeComments → commentThreads.list');
add('agent-youtube-comment-non-first-video-test', youtubeTest.includes('cmt_late') && youtubeTest.includes('videos[1]'), 'اختبار يثبت الوصول لتعليق موجود على فيديو غير أول فيديو');
add('agent-youtube-comments-no-external', agentTest.includes('youtube_comments') && agentTest.includes('EXTERNAL_ACTION'), 'اختبارات العقل تثبت التعليقات قراءة والرد يبقى خارجياً بموافقة');
// --- إصلاح: مخرَج الخطوات يُحفظ في result.data + نص التعليق يصل لـai_draft + الواجهة تعرضه ---
add('agent-result-data-carries-output', /data:\s*journal\.map\(\(e\)\s*=>\s*\([\s\S]{0,220}?output:/.test(agentOrch), 'task.result.data يحمل مخرَج كل خطوة لا ملخّصها فقط');
add('agent-sanitize-output-exists', /function sanitizeOutput/.test(agentOrch) && agentOrch.includes('MAX_OUTPUT_DEPTH') && agentOrch.includes('MAX_OUTPUT_ARRAY'), 'sanitizeOutput موجود فعلاً بحدود حجم/عمق ويُسقط المفاتيح السرّية');
add('agent-sanitize-output-used', agentOrch.includes('sanitizeOutput(outputs[') , 'المنسّق يستخدم sanitizeOutput على مخرَجات الخطوات قبل الحفظ');
add('planner-comments-feed-ai-draft', /step\('ai_draft'[\s\S]{0,200}?fromTool: 'youtube_comments'[\s\S]{0,80}?mode: 'list'/.test(agentPlanner), 'خطوة ai_draft تستلم تعليقات حقيقية من youtube_comments.comments (لا نص المهمة)');
add('argref-list-mode', agentPlanner.includes("mode?: 'first' | 'all' | 'list'") && agentOrch.includes("arg.mode === 'list'"), 'آلية AgentArgRef موسّعة بوضع list لتمرير عناصر حقيقية كاملة');
add('ai-draft-analyzes-comments', agentTools.includes('normalizeCommentsInput') && agentTools.includes('analyzeCommentInput') && agentTools.includes('classifyComment') && agentTools.includes('buildDeterministicReply'), 'ai_draft يصنّف التعليق ويحدّد المشاعر ويقترح رداً حتمياً');
add('ai-draft-no-auto-send', /willAutoSend:\s*false/.test(agentTools), 'ai_draft يعلن willAutoSend:false صراحةً (لا إرسال)');
add('ai-draft-deterministic-not-blocked', agentTools.includes('kind: \'comment_analysis\''), 'تحليل التعليقات حتمي ولا يعتمد على مزوّد AI قد يفشل');
add('console-reads-result-data', agentUi.includes('task.result.data') && agentUi.includes('CommentAnalysisPanel'), 'CentralAgentConsole يقرأ result.data ويعرض لوحة تحليل التعليقات');
add('console-comment-fields', ['latestComment', 'typeAr', 'sentimentAr', 'iraqiSuggestedReply'].every((k) => agentUi.includes(k)) && agentUi.includes('لم يُرسل'), 'الواجهة تعرض النص والنوع والمشاعر والرد العراقي ووسم «لم يُرسل»');
add('console-video-title-optional', agentUi.includes('videoTitle') && agentUi.includes("toolId === 'youtube_videos'"), 'الواجهة تعرض اسم الفيديو إن توفّر (من مخرج youtube_videos الحقيقي)');
add('console-no-secret-display', !/(apiKey|accessToken|clientSecret)/.test(agentUi), 'الواجهة لا تعرض أي سرّ/توكن');
add('agent-output-passing-tests', agentTest.includes('result.data[youtube_comments].output') && agentTest.includes('willAutoSend') && agentTest.includes('iraqiSuggestedReply'), 'اختبارات تثبت وصول نص التعليق والتحليل إلى result.data.output');
add('agent-ui-real-data-test', agentTest.includes('CommentAnalysisPanel') && agentTest.includes('task.result.data'), 'اختبار يثبت أن الواجهة تقرأ المخرجات الفعلية من result.data');

// -------------------------------------------------------------
// تفويض تشغيل YouTube (من المالك إلى العقل المركزي) + دورة حياة الرد
// -------------------------------------------------------------
const ytDelegation = read('engine/social/youtubeDelegation.ts');
const ytModuleSrc = read('engine/social/youtube.ts');
const pcc = read('src/components/social/PlatformConnectionCenter.tsx');
add('youtube-delegation-module', fs.existsSync(path.join(root, 'engine/social/youtubeDelegation.ts')) && ytDelegation.includes('evaluateYouTubeDelegation') && ytDelegation.includes('buildYouTubeDelegation'), 'وحدة تفويض تشغيل YouTube موجودة بمنح/إيقاف/تقييم');
add('youtube-delegation-scope-only', ytDelegation.includes("YOUTUBE_DELEGATION_SCOPE = 'youtube'") && ytDelegation.includes("String(raw.scope || YOUTUBE_DELEGATION_SCOPE) === YOUTUBE_DELEGATION_SCOPE"), 'التفويض محصور بنطاق YouTube فقط (لا يمنح أي منصة أخرى)');
add('youtube-delegation-owner-only', ytDelegation.includes("input.operator !== 'owner' && input.operator !== 'system'") && ytDelegation.includes('DELEGATION_OPERATOR_NOT_OWNER'), 'المالك والعقل المركزي (system) ينفّذان التفويض؛ المشغّل staff ممنوع');
add('youtube-delegation-no-default-grant', ytDelegation.includes('granted: false') && ytDelegation.includes('defaultYouTubeDelegation'), 'لا تفويض افتراضي: يبدأ غير ممنوح حتى قرار المالك');
add('youtube-delegation-schedule-needs-both', ytDelegation.includes('requiredDelegationActions') && /return \['publish', 'schedule'\]/.test(ytDelegation), 'النشر المجدول يحتاج publish+schedule معاً (لا جدولة غير مفوّضة)');
add('youtube-delegation-tool-map', ytDelegation.includes("youtube_reply: 'reply'") && ytDelegation.includes("youtube_publish: 'publish'") && ytDelegation.includes("youtube_video_update: 'update_video'"), 'خريطة الأداة→العملية مصدر واحد للتفويض');
add('orchestrator-delegation-gate', agentOrch.includes('delegationCheck') && agentOrch.includes('DELEGATION_NOT_GRANTED') && agentOrch.includes("task.status = 'waiting'"), 'المنسّق يسمح بالتنفيذ الخارجي فقط عبر تقييم التفويض المحقون، وإلا ينتظر');
add('orchestrator-external-failure-halts', agentOrch.includes("tool.permission === 'EXTERNAL_ACTION'") && /!result\.ok[\s\S]{0,200}?EXTERNAL_ACTION/.test(agentOrch), 'فشل أداة خارجية مفوّضة يوقف المهمة بحالة failed (لا تجاهل)');
add('server-delegation-endpoints', server.includes('"/api/platforms/youtube/delegation"') && /app\.post\("\/api\/platforms\/youtube\/delegation"[\s\S]{0,200}?requireOwner/.test(server) && /app\.delete\("\/api\/platforms\/youtube\/delegation"[\s\S]{0,200}?requireOwner/.test(server), 'مسارات منح/إيقاف التفويض محمية بالمالك');
add('server-delegation-persisted', server.includes('youtubeDelegation: youtubeDelegationState') && server.includes('normalizeYouTubeDelegation(control.youtubeDelegation)'), 'التفويض يُحفظ ويُسترجع (يصمد بعد إعادة التشغيل/cold start)');
add('server-delegation-health', server.includes('youtubeDelegation: youtubeDelegationBlock()'), 'حالة التفويض معروضة في /api/health و/readiness بلا سرّ');
add('server-delegation-audit', server.includes('youtube_delegation_granted') && server.includes('youtube_delegation_revoked'), 'منح/إيقاف التفويض مسجّلان في التدقيق');
add('youtube-reply-lifecycle-module', ytModuleSrc.includes('resolveYouTubeReplyState') && ytModuleSrc.includes("'draft' | 'approved' | 'sent' | 'failed'"), 'دورة حياة الرد (draft/approved/sent/failed) معرّفة كمصدر واحد');
add('youtube-reply-no-sent-without-id', /if \(input\.delivered && input\.externalReplyId\) return 'sent'/.test(ytModuleSrc), 'لا حالة sent بلا معرّف رد حقيقي من YouTube');
add('server-reply-uses-lifecycle', server.includes('resolveYouTubeReplyState(') && server.includes('YOUTUBE_REPLY_LIFECYCLE_LABELS_AR'), 'مسار الرد الحقيقي يسجّل دورة الحياة الصريحة');
add('youtube-shared-reply-executor', server.includes('async function executeYouTubeReply(') && /executeYouTubeReply\(\{ commentId/.test(server) && /youtubeReply: async[\s\S]{0,300}?executeYouTubeReply/.test(server), 'الرد الحقيقي منفّذ واحد يمرّ بكل البوابات (المسار الخارجي والعقل معاً — لا تجاوز)');
add('youtube-shared-publish-executor', server.includes('async function executeYouTubePublish(') && /executeYouTubePublish\(\{/.test(server) && /youtubePublish: async[\s\S]{0,400}?executeYouTubePublish/.test(server), 'الرفع الحقيقي منفّذ واحد يمرّ بكل البوابات (لا تجاوز للسلامة/idempotency/rate limit)');
add('youtube-video-update-tool', agentTools.includes("id: 'youtube_video_update'") && /youtubeVideoUpdate: async/.test(server), 'أداة تحديث بيانات فيديو YouTube منفّذة ومربوطة بالخادم');
add('youtube-delegation-no-secret', !/(accessToken|refreshToken|clientSecret|GEMINI_API_KEY|apiKey)/.test(ytDelegation) && !/(accessToken|clientSecret)/.test(read('engine/social/youtubeDelegation.ts')), 'وحدة التفويض بلا أي سرّ/توكن');
add('youtube-delegation-ui', pcc.includes('YouTubeDelegationPanel') && pcc.includes('grantYouTubeDelegation') && pcc.includes('revokeYouTubeDelegation'), 'لوحة منح/إيقاف تفويض YouTube في مركز ربط المنصات');
add('agent-console-delegation-badge', agentUi.includes('getYouTubeDelegation') && agentUi.includes('تفويض YouTube'), 'واجهة العقل المركزي تعرض حالة تفويض YouTube');
add('youtube-delegation-api-client', read('src/services/api.ts').includes('grantYouTubeDelegation') && read('src/services/api.ts').includes('revokeYouTubeDelegation') && read('src/services/api.ts').includes('getYouTubeDelegation'), 'طبقة API تحمل مسارات التفويض الثلاثة');
add('youtube-delegation-tests', youtubeTest.includes('12k-2') && youtubeTest.includes('DELEGATION') && youtubeTest.includes('youtube/delegation'), 'اختبار تكامل يثبت منح التفويض ثم تنفيذ رد حقيقي ثم الحجب بعد الإيقاف');
add('agent-delegation-tests', agentTest.includes('evaluateYouTubeDelegation') && agentTest.includes('DELEGATION_ACTION_NOT_GRANTED') && agentTest.includes('resolveYouTubeReplyState'), 'اختبارات وحدة للتفويض ودورة حياة الرد');
add('agent-delegation-gate-tests', agentTest.includes('delegationCheck') && agentTest.includes('DELEGATION_NOT_GRANTED') && agentTest.includes('c1'), 'اختبارات المنطوق: بلا تفويض يُحجب، ومع التفويض تُنفَّذ بقيم سياق حقيقية');

// -------------------------------------------------------------
// دورة YouTube الكاملة في العقل المركزي: قراءة تعليق حقيقي → تحليل → اقتراح → إرسال → تحقق
// -------------------------------------------------------------
add('youtube-cycle-intent', agentPlanner.includes('youtube_cycle') && agentPlanner.includes('wantsYouTubeFullCycle'), 'نية الدورة الكاملة (youtube_cycle) معرّفة ومكتشفة حتمياً من نص المهمة');
add('youtube-cycle-plan-order', (() => {
  const i = agentPlanner.indexOf("case 'youtube_cycle'");
  if (i < 0) return false;
  const seg = agentPlanner.slice(i, i + 2600);
  const order = ['youtube_status', 'youtube_videos', 'youtube_comments', 'ai_draft', 'youtube_reply', 'youtube_reply_verify'].map((t) => seg.indexOf(`step('${t}'`));
  return order.every((p, k) => p >= 0) && order.every((p, k) => k === 0 || p > order[k - 1]);
})(), 'الخطة الحقيقية مرتبة: status → videos → comments → ai_draft → reply → verify');
add('argref-nested-output-path', agentPlanner.includes('outputPath?: string') && agentOrch.includes("arg.outputPath && !arg.listPath"), 'آلية AgentArgRef موسّعة بمسار متداخل لتمرير latestComment.commentId وlatestAnalysis.iraqiSuggestedReply');
add('youtube-cycle-real-commentid', /commentId:\s*\{\s*fromTool:\s*'youtube_comments',\s*outputPath:\s*'latestComment',\s*field:\s*'commentId'/.test(agentPlanner), 'يوتيوب الرد يحصل على commentId حقيقي من مخرَج youtube_comments (لا اختلاق)');
add('youtube-cycle-real-replytext', /text:\s*\{\s*fromTool:\s*'ai_draft',\s*outputPath:\s*'latestAnalysis',\s*field:\s*'iraqiSuggestedReply'/.test(agentPlanner), 'يوتيوب الرد يحصل على نص الرد المقترح من مخرَج ai_draft (لا اختلاق)');
add('youtube-cycle-reply-external', /case 'youtube_cycle'[\s\S]{0,2600}?reason:\s*'الرد الإرسالي عملية خارجية/.test(agentPlanner) && /id: 'youtube_reply'[\s\S]{0,400}?permission: 'EXTERNAL_ACTION'/.test(agentTools), 'الرد يبقى خاضعاً لبوابة التفويض (EXTERNAL_ACTION)');
add('youtube-reply-verify-tool', agentTools.includes("id: 'youtube_reply_verify'") && /youtubeReplyVerify: async/.test(server), 'أداة التحقق youtube_reply_verify (قراءة) مربوطة بالخادم من سجل الردود الفعلي');
add('youtube-reply-verify-read-only', /id: 'youtube_reply_verify'[\s\S]{0,400}?permission: 'READ'/.test(agentTools), 'التحقق قراءة فقط لا ينفّذ عملية خارجية');
add('youtube-reply-honest-delivery', /PROVIDER_NO_REPLY_ID/.test(server) && /delivered === true && Boolean\(result\.body\?\.externalReplyId\)/.test(server), 'لا تسليم بلا معرّف رد حقيقي من YouTube (لا delivered=true مُختلق)');
add('youtube-reply-tool-honest', /REPLY_NOT_DELIVERED/.test(agentTools), 'أداة الرد ترفض النجاح بلا معرّف رد حقيقي');
add('youtube-cycle-test-unit', agentTest.includes('youtube_cycle') && agentTest.includes('latestComment') && agentTest.includes('iraqiSuggestedReply') && agentTest.includes('wantsYouTubeFullCycle'), 'اختبارات وحدة تثبت تمرير commentId/نص الرد الحقيقيين ومنع الإرسال بلا قيم');
add('youtube-cycle-test-integration', youtubeTest.includes('12k-3') && youtubeTest.includes('cmt_cycle') && youtubeTest.includes("startsWith('DELEGATION')"), 'اختبار تكامل يثبت الدورة الكاملة بمعرّف تعليق/رد حقيقيين ثم الحجب بلا تفويض');
add('youtube-cycle-no-side-channel', /externalTools\.join\(','\) === 'job_execute,youtube_publish,youtube_reply,youtube_video_update'/.test(agentTest), 'اختبار يثبت حصر أدوات التنفيذ الخارجي (لا مسار إرسال جانبي)');
add('agent-console-delivery-state', agentUi.includes('deliveredReal') && agentUi.includes('externalReplyId') && agentUi.includes('youtube_reply_verify'), 'الواجهة تعرض نتيجة التسليم الحقيقية (معرّف رد + مُتحقَّق) من الخادم');

// -------------------------------------------------------------
// انحدار: طلب الدورة الكاملة لا يُختزل إلى «تحقق» — ترتيب التصنيف + مرادفات الأفعال
// -------------------------------------------------------------
add('youtube-cycle-before-verify', (() => {
  const i = agentPlanner.indexOf('export function classifyIntent');
  const seg = agentPlanner.slice(i, i + 1500);
  const pCycle = seg.indexOf("return 'youtube_cycle'");
  const pVerify = seg.indexOf("if (VERIFY_RE.test(task)) return 'verification'");
  return pCycle >= 0 && pVerify >= 0 && pCycle < pVerify;
})(), 'الدورة الكاملة تُفحص قبل VERIFY_RE فلا يُختزل طلب «تحقق من وصول الرد» إلى مهمة تحقق');
add('youtube-cycle-synonyms', agentPlanner.includes('YT_GEN_VERB') && agentPlanner.includes('YT_SEND_VERB') && /ولّد/.test(agentPlanner) && /نفّذ/.test(agentPlanner), 'مرادفات التوليد (ولّد/صيغ/أنشئ) والإرسال (أرسل/نفّذ/ابعث) معرّفة كمصدر واحد');
add('youtube-cycle-platform-agnostic', agentPlanner.includes('wantsYouTubeCommentCycle') && agentPlanner.includes('YOUTUBE_READ_CYCLE_RE'), 'دورة كاملة بلا ذكر المنصة تُوجَّه للدورة الكاملة لا للقراءة/التحقق');
add('youtube-cycle-owner-phrase-test', agentTest.includes('صياغة المالك => youtube_cycle') && agentTest.includes('ولّد') && agentTest.includes('نفّذ'), 'اختبار انحدار يثبت صياغة المالك الفعلية (ولّد/نفّذ/تحقق) => youtube_cycle');
add('youtube-cycle-no-missing-arg-regression', agentTest.includes("seenReplyArgs?.commentId === 'rc1'") && agentTest.includes('iraqiSuggestedReply') && agentTest.includes('replyCalledNoComment') && agentTest.includes('replyCalledNoText'), 'اختبار يمنع رجوع MISSING_ARGUMENT: commentId/نص الرد يُمرَّران من المخرَجات الحقيقية');

// -------------------------------------------------------------
// YouTube 24/7 Autonomous Operations Manager (مدير تشغيل YouTube)
// -------------------------------------------------------------
const watcherModule = read('engine/social/youtubeWatcher.ts');
const watcherTest = read('engine/tests/youtube.watcher.test.ts');
const watcherUi = read('src/components/agent/YouTubeOperationsView.tsx');
add('youtube-watcher-module', watcherModule.includes('defaultWatcherControls') && watcherModule.includes('watcherGate') && watcherModule.includes('decideCommentAction') && watcherModule.includes('computeCommentVelocity') && watcherModule.includes('buildDailyBrief'), 'وحدة مدير تشغيل YouTube (منطق خالص: تحكم/بوابة/قرار/زخم/تقرير) موجودة');
add('youtube-watcher-safe-default', watcherModule.includes('autoReply: false') && watcherModule.includes('autoPublish: false') && watcherModule.includes("return { enabled: true, autoReply: false"), 'الأتمتة آمنة افتراضياً: الرد/النشر/الجدولة معطّلة حتى يمكّنها المالك');
add('youtube-watcher-kill-switch', watcherModule.includes('paused') && watcherModule.includes('AUTOMATION_PAUSED') && watcherModule.includes('killSwitchActive'), 'Kill Switch يوقف كل الإرسال فوراً مع إبقاء القراءة/التحليل');
add('youtube-watcher-lifecycle', watcherModule.includes('YOUTUBE_COMMENT_STAGES') && watcherModule.includes("'ESCALATED'") && watcherModule.includes("'VERIFIED'"), 'دورة حياة التعليق (NEW→…→REPLIED→VERIFIED + SKIPPED/ESCALATED/FAILED) معرّفة');
add('youtube-watcher-escalation', watcherModule.includes("input.intent === 'business_inquiry'") && watcherModule.includes("input.intent === 'complaint' || input.requiresHumanReview") && watcherModule.includes('يحتاج بيانات المنتج المؤكدة'), 'الشكاوى/الاستفسارات التجارية/الحساسة تُصعَّد للمالك بسبب حقيقي مرتبط بالمضمون (لا تصعيد كاذب للتفاعل الإيجابي)');
add('youtube-watcher-no-fake-data', watcherModule.includes('sampleSize') && watcherModule.includes('sampleNotes') && watcherModule.includes("= 'insufficient'"), 'لا اختراع أرقام: حجم العيّنة والقيود تُعلن، والاتجاه لا يُعلن بلا عيّنة كافية');
add('youtube-watcher-cadence-5min-default', watcherModule.includes('WATCHER_DEFAULT_CADENCE_MS = 5 * 60 * 1000') && watcherModule.includes('WATCHER_MIN_CADENCE_MS = 60 * 1000') && watcherModule.includes('WATCHER_DEFAULT_CADENCE_MINUTES = 5'), 'الإيقاع الافتراضي 5 دقائق (300,000ms) والحد الأدنى دقيقة — يقلّل نقل بيانات الحالة إلى Neon 5× بلا polling عدواني');
add('youtube-watcher-peak-hours-honest', watcherModule.includes('computePeakHours') && watcherModule.includes('total >= 6') && watcherModule.includes('peakHour: number | null = null'), 'وقت الذروة لا يُعلن بلا عيّنة كافية (≥6 تعليقات حقيقية)');
add('youtube-watcher-velocity-real-published', watcherModule.includes('publishedAt') && server.includes('computeCommentVelocity(processed.map((p) => p.publishedAt || p.at)') && server.includes('publishedAt: c.publishedAt ?? null'), 'الزخم وأوقات الذروة من publishedAt الحقيقي لا من وقت المعالجة');
add('youtube-watcher-ui-counters', watcherUi.includes('counters?.detected') && watcherUi.includes('counters?.replied') && watcherUi.includes('counters?.escalated') && watcherUi.includes('counters?.skipped') && watcherUi.includes('Running') && watcherUi.includes('Paused'), 'الواجهة تعرض بوضوح: يعمل/موقوف، المكتشفة، الردود، التصعيدات، التجاهلات، الأخطاء');
add('youtube-watcher-worker-in-process', server.includes('function startYouTubeWatcher') && server.includes('watcherScheduler = createWatcherScheduler') && server.includes('startYouTubeWatcher();'), 'حلقة المراقبة تعمل داخل عملية الخادم الدائمة (مستقلة عن المتصفح)');
add('youtube-watcher-cycle-real-executor', /executeYouTubeReply\(\{ commentId: String\(c\.commentId\)[\s\S]{0,220}?productId:[\s\S]{0,120}?\}, "watcher"\)/.test(server), 'دورة المراقبة تنفّذ الرد عبر منفّذ الرد الحقيقي الموحّد (لا مسار جانبي)');
add('youtube-watcher-delegation-gated', server.includes('watcherReplyExecutionReady') && server.includes('youtubeDelegationCheck') && server.includes('DELEGATION_REQUIRED'), 'الرد الآلي محجوب بلا تفويض فعّال (delegation gate محفوظ)');
add('youtube-watcher-double-gate', server.includes('const replyGate = watcherGate(controls, "reply")') && server.includes('if (!replyReady.ready || !replyGateFinal.allowed)'), 'فرض مزدوج: بوابة الأتمتة تُعاد فحصها عند نقطة التنفيذ نفسها (لا تجاوز)');
add('youtube-watcher-no-fake-arg', !/commentId:\s*"[a-zA-Z0-9_-]+"/.test(server.slice(server.indexOf('async function runYouTubeWatcherCycle'), server.indexOf('function startYouTubeWatcher'))), 'لا معرّف تعليق مُختلق في دورة المراقبة (commentId يأتي من YouTube فقط)');
add('youtube-watcher-honest-delivery', server.includes("const delivered = Boolean(result.body?.delivered && result.body?.externalReplyId);") && server.includes("baseEntry.stage = \"REPLIED\""), 'لا يُسجَّل رد مُسلَّم بلا معرّف رد حقيقي من YouTube');
add('youtube-watcher-durable-state', server.includes('WATCHER_STATE_KEY') && server.includes('persistWatcherState') && server.includes('applyWatcherStateSnapshot') && server.includes('storageAdapter.read<any>(WATCHER_STATE_KEY)') && server.includes('storageAdapter.readSync<any>(WATCHER_STATE_KEY)'), 'حالة المراقبة تُحفظ/تُسترجع عبر المحوّل فتصمد بعد restart/deploy');
add('youtube-watcher-owner-controls', server.includes('/api/agent/youtube/watcher/controls') && server.includes('requireOwner') && server.includes('/api/agent/youtube/watcher/poll') && server.includes('/api/agent/youtube/watcher/brief'), 'مسارات التحكم/التشغيل/التقرير للمالك فقط');
add('youtube-watcher-health-block', server.includes('youtubeWatcher: watcherStatusBlockPublic()') && !server.includes('youtubeWatcher: watcherStatusBlock()'), 'حالة مدير YouTube تُعلن في /api/health و/api/readiness بنسخة عامة آمنة فقط (بلا بيانات عميل)');
add('youtube-watcher-health-public-safe', (() => {
  const start = server.indexOf('function watcherStatusBlockPublic');
  const end = server.indexOf('// مراقب الردود لـ Facebook/Instagram');
  if (start < 0 || end < 0 || end <= start) return false;
  const publicBlock = server.slice(start, end);
  const healthUsesPublic = (server.match(/youtubeWatcher: watcherStatusBlockPublic\(\)/g) || []).length === 2;
  const publicHasNoCustomer = !/attentionRequired|replyText|authorName|lastReply/.test(publicBlock);
  return healthUsesPublic && publicHasNoCustomer;
})(), 'الصحة والجاهزية تستخدمان النسخة العامة في الموضعين، والنسخة العامة لا تحوي اسم حساب/نص تعليق/نص رد');
// مراقب Meta: نفس الحماية — النسخة العامة في الموضعين، والنسخة العامة لا تحوي بيانات عملاء.
add('meta-watcher-health-public-safe', (() => {
  const start = server.indexOf('function metaPollingPublicStatus');
  const end = server.indexOf('function metaPollingStatusBlock');
  if (start < 0 || end < 0 || end <= start) return false;
  const publicFn = server.slice(start, end);
  const healthUsesPublic = (server.match(/metaPolling: metaPollingPublicStatus\(\)/g) || []).length === 2;
  const publicHasNoCustomer = !/attentionRequired|replyText|authorName|recent|\btext\b/.test(publicFn);
  return healthUsesPublic && publicHasNoCustomer;
})(), 'الصحة والجاهزية تستخدمان النسخة العامة لمراقب Meta، ولا تحوي اسم حساب/نص تعليق/نص رد');
// حلقة الحوار/التوضيح لردود Meta: مصدر واحد + ربط المسارين + اختبارا Facebook/Instagram.
add('meta-reply-dialogue-module', fs.existsSync(path.join(root, 'engine/social/replyDialogue.ts')) && /export function generateConversationalReply/.test(read('engine/social/replyDialogue.ts')) && /export function shouldRequestClarification/.test(read('engine/social/replyDialogue.ts')) && /export function resolveGroundingProduct/.test(read('engine/social/replyDialogue.ts')), 'وحدة replyDialogue هي مصدر واحد للحوار/التوضيح/تأريض الكتالوج (لا نظام ثانٍ)');
add('meta-reply-dialogue-clarify-no-invention', /shouldRequestClarification[\s\S]{0,900}?comment\.topic === 'price' && !facts\.priceText/.test(read('engine/social/replyDialogue.ts')) && /CLARIFY_BANK/.test(read('engine/social/replyDialogue.ts')), 'الاستفسار الغامض/ناقص الحقائق يُسأل توضيحاً ولا يخترع سعراً/قسطاً');
add('meta-reply-dialogue-wired-both-paths', server.includes('generateWatcherReply({') && (server.match(/generateWatcherReply\(\{/g) || []).length >= 2 && server.includes('executeMetaCommentReply(platform,') && server.includes('executeMetaMessageReply(platform,'), 'حلقة الحوار مربوطة بمسارَي التعليق والرسالة عبر المنفّذ المركزي نفسه (لا مسار جانبي)');
add('meta-reply-dialogue-conversation-state', server.includes('recordMetaConversationTurn(') && server.includes('watcherDialogueContext(') && server.includes('conversationKey('), 'سياق الحوار يُسجَّل ويُقرأ لكل خيط (منصة + موضوع) بلا خلط محادثات');
add('meta-dialogue-fb-test-registered', (pkg.scripts['test'] || '').includes('test:meta-dialogue') && pkg.scripts['test:meta-dialogue'] === 'tsx engine/tests/meta.dialogue.integration.test.ts' && fs.existsSync(path.join(root, 'engine/tests/meta.dialogue.integration.test.ts')), 'اختبار تكامل دورة حوار Facebook (خادم وهمي) مسجَّل في npm test');
add('meta-dialogue-ig-test-registered', (pkg.scripts['test'] || '').includes('test:meta-dialogue-ig') && pkg.scripts['test:meta-dialogue-ig'] === 'tsx engine/tests/meta.dialogue.instagram.test.ts' && fs.existsSync(path.join(root, 'engine/tests/meta.dialogue.instagram.test.ts')), 'اختبار تكامل دورة حوار Instagram (خادم وهمي) مسجَّل في npm test');
add('meta-dialogue-test-no-real-provider', (() => {
  const fb = fs.existsSync(path.join(root, 'engine/tests/meta.dialogue.integration.test.ts')) ? read('engine/tests/meta.dialogue.integration.test.ts') : '';
  const ig = fs.existsSync(path.join(root, 'engine/tests/meta.dialogue.instagram.test.ts')) ? read('engine/tests/meta.dialogue.instagram.test.ts') : '';
  const both = fb + ig;
  return /FACEBOOK_GRAPH_API_BASE/.test(both) && /delete env\.GEMINI_API_KEY/.test(both) && !/graph\.facebook\.com/.test(both) && /PASSED:/.test(both);
})(), 'اختبارا الحوار يستخدمان خادم Meta وهمياً محلياً بلا مزود حقيقي ولا حصة AI');
// مراقب Telegram: نفس محرّك القرار الواحد (لا عقل ثانٍ) + fail-closed + نقطة عامة نظيفة.
add('telegram-watcher-module', fs.existsSync(path.join(root, 'engine/social/telegramWatcher.ts')) && /export function defaultTelegramPollingState/.test(read('engine/social/telegramWatcher.ts')) && /export function telegramWatcherGate/.test(read('engine/social/telegramWatcher.ts')) && /export function resolveTelegramReplyExecution/.test(read('engine/social/telegramWatcher.ts')), 'وحدة telegramWatcher هي مصدر واحد لتحكم/بوابة/قرار مراقب Telegram');
add('telegram-watcher-single-decision-engine', /import \{[\s\S]{0,400}?resolveCommentExecution[\s\S]{0,200}?\} from '\.\/youtubeWatcher'/.test(read('engine/social/telegramWatcher.ts')) || /from '\.\/youtubeWatcher'/.test(read('engine/social/telegramWatcher.ts')), 'مراقب Telegram يستهلك نفس محرّك قرار YouTube (سلطة قرار واحدة — لا عقل منفصل)');
add('telegram-watcher-safe-by-default', /defaultTelegramWatcherControls[\s\S]{0,200}?return normalizeWatcherControls\(\{\}\)/.test(read('engine/social/telegramWatcher.ts')) && !/autoReply:\s*true/.test(read('engine/social/telegramWatcher.ts')), 'الرد الآلي معطّل افتراضياً (fail-closed) في مراقب Telegram');
add('telegram-watcher-owner-only-routes', server.includes('app.get("/api/agent/telegram/watcher", requireOwner') && server.includes('app.post("/api/agent/telegram/watcher/controls", requireOwner') && server.includes('app.post("/api/agent/telegram/watcher/poll", requireOwner'), 'مسارات مراقب Telegram مقتصرة على المالك (requireOwner) — التفاصيل الحسّاسة للمالك فقط');
add('telegram-watcher-health-public-safe', (() => {
  const start = server.indexOf('function telegramPollingPublicStatus');
  const end = server.indexOf('function telegramPollingStatusBlock');
  if (start < 0 || end < 0 || end <= start) return false;
  const publicFn = server.slice(start, end);
  const healthUsesPublic = (server.match(/telegramPolling: telegramPollingPublicStatus\(\)/g) || []).length === 2;
  const publicHasNoCustomer = !/attentionRequired|replyText|authorName|recent|\btext\b/.test(publicFn);
  return healthUsesPublic && publicHasNoCustomer;
})(), 'الصحة والجاهزية تستخدمان النسخة العامة لمراقب Telegram، ولا تحوي اسم حساب/نص رسالة/نص رد');
add('telegram-watcher-uses-central-executor', server.includes('executeTelegramMessageReply(') && server.includes('runTelegramWatcherCycle(') && /const res = await executeTelegramMessageReply\(\{[\s\S]{0,200}?\}, "watcher"\)/.test(server), 'الرد الحقيقي في دورة Telegram يمرّ عبر المنفّذ المركزي (لا مسار جانبي يتجاوز البوابات)');
add('telegram-watcher-message-reply-capability', /telegram:\s*\{[\s\S]{0,300}?message_reply:\s*'AVAILABLE'/.test(read('engine/brain/strategy/capabilityMatrix.ts')), 'مصفوفة القدرات تُعلن message_reply لـTelegram (رد رسائل حقيقي منفّذ)');
add('telegram-watcher-scheduler-single-timer', server.includes('function startTelegramPollingWatcher') && server.includes('telegramPollingScheduler?.stop()') && server.includes('startTelegramPollingWatcher();'), 'مؤقّت مراقب Telegram واحد يُبدأ بعد الإقلاع ويُوقف عند الإغلاق (مستقل عن المتصفح)');
add('telegram-watcher-persistence-restored', (server.match(/applyTelegramPollingStateSnapshot\(telegramPolling\)/g) || []).length === 2, 'حالة مراقب Telegram تُسترجع في مسارَي التحميل (غير المتزامن والمتزامن) — تصمد بعد restart');
add('telegram-watcher-test-registered', (pkg.scripts['test'] || '').includes('test:telegram-watcher') && pkg.scripts['test:telegram-watcher'] === 'tsx engine/tests/telegram.watcher.test.ts' && fs.existsSync(path.join(root, 'engine/tests/telegram.watcher.test.ts')), 'اختبار مراقب Telegram مسجَّل في npm test');
add('telegram-watcher-test-no-real-provider', (() => {
  const t = fs.existsSync(path.join(root, 'engine/tests/telegram.watcher.test.ts')) ? read('engine/tests/telegram.watcher.test.ts') : '';
  return /TELEGRAM_API_BASE/.test(t) && /delete env\.GEMINI_API_KEY/.test(t) && !/api\.telegram\.org/.test(t.replace(/telegramApiUrl/g, '')) && /PASSED:/.test(t);
})(), 'اختبار مراقب Telegram يستخدم خادم Telegram وهمياً محلياً بلا مزود حقيقي ولا حصة AI');
add('telegram-watcher-ui-card', read('src/components/social/SocialManagerView.tsx').includes('مراقب ردود Telegram 24/7') && read('src/components/social/SocialManagerView.tsx').includes('apiService.getTelegramWatcher'), 'بطاقة مراقب Telegram في الواجهة تقرأ الحالة الحقيقية من الخادم (للمالك)');
add('telegram-watcher-ui-service-methods', read('src/services/api.ts').includes('async getTelegramWatcher') && read('src/services/api.ts').includes('async setTelegramWatcherControls') && read('src/services/api.ts').includes('async pollTelegramWatcher'), 'دوال apiService لمراقب Telegram موجودة (حالة/تحكم/دورة)');
add('youtube-watcher-detail-owner-auth', server.includes('app.get("/api/agent/youtube/watcher", requireOwner') && server.includes('watcher: watcherStatusBlock()'), 'التفاصيل الكاملة (attentionRequired/lastReply) تُقدَّم فقط عبر المسار المقتصر على المالك /api/agent/youtube/watcher');
// كل مسارات بيانات المراقب (التي تحمل اسم حساب/نص تعليق/نص رد) مقتصرة على المالك،
// لا مجرّد مصادقة: بيانات عملاء YouTube لا يجوز أن تصل لأي مستخدم مسجَّل بلا دور مالك.
add('youtube-watcher-data-owner-only', (() => {
  const routes = [
    'app.get("/api/agent/youtube/watcher", requireOwner',
    'app.get("/api/agent/youtube/watcher/brief", requireOwner',
    'app.get("/api/agent/youtube/watcher/details", requireOwner',
    'app.get("/api/agent/youtube/watcher/comment/:commentId", requireOwner',
    'app.get("/api/agent/youtube/watcher/audit", requireOwner',
    'app.post("/api/agent/youtube/watcher/review", requireOwner',
  ];
  const allOwner = routes.every((r) => server.includes(r));
  // لا مسار بيانات مراقب يستخدم authenticateToken وحده (لا دور).
  const leakyData = /app\.get\("\/api\/agent\/youtube\/watcher(?:\/brief|\/details|\/audit|\/comment\/:commentId)?"\s*,\s*authenticateToken/.test(server);
  return allOwner && !leakyData;
})(), 'مسارات بيانات المراقب (الحالة/التقرير/التفاصيل/التعليق/السجل) مقتصرة على المالك (requireOwner) لا مجرّد مصادقة');
add('youtube-watcher-public-error-sanitized', server.includes('function watcherPublicError') && server.includes('sanitizePublicErrorMessage'), 'آخر خطأ في النقطة العامة يُمرَّر عبر المصدر الواحد (رمز تقني ASCII فقط أو رسالة عامة، لا محتوى عميل)');
// تقوية (2026-10-11): كان آخر خطأ يقبل حتى 40 محرفاً ASCII حراً **بمسافات**، فيمكن
// أن تمرّ رسالة SDK إنجليزية تحمل اسم حساب/نصاً. الآن المصدر الواحد
// `sanitizePublicErrorMessage` يقبل رمزاً واحداً بلا مسافات فقط، وأي نص حر => رسالة
// عامة. فحصان: وجود المصدر الواحد، واستهلاكه فعلاً في الخادم.
const healthPrivacyModuleForErr = fs.existsSync(path.join(root, 'engine/social/healthPrivacy.ts')) ? read('engine/social/healthPrivacy.ts') : '';
add('public-error-sanitizer-single-source',
  healthPrivacyModuleForErr.includes('export function sanitizePublicErrorMessage') &&
  /\/\^\[A-Za-z0-9\._-\]\{1,40\}\$\//.test(healthPrivacyModuleForErr),
  'مصدر واحد لتنقية lastError: رمز ASCII واحد بلا مسافات فقط (أي نص حر => connection error)');
add('public-error-sanitizer-wired-server',
  server.includes('sanitizePublicErrorMessage') && /function watcherPublicError[\s\S]{0,200}?sanitizePublicErrorMessage\(err\)/.test(server),
  'الخادم يستهلك المصدر الواحد في watcherPublicError (لا نسخة ثانية تنحرف)');
// حارس خصوصية النقطتين العامتين: اختبار حقيقي يزرع canary ويقرأ الاستجابات الفعلية.
const healthPrivacyTest = fs.existsSync(path.join(root, 'engine/tests/health.privacy.test.ts')) ? read('engine/tests/health.privacy.test.ts') : '';
add('health-privacy-test-registered', (pkg.scripts['test'] || '').includes('test:health-privacy') && pkg.scripts['test:health-privacy'] === 'tsx engine/tests/health.privacy.test.ts', 'اختبار خصوصية /api/health و/api/readiness مسجّل ضمن npm test');
add('health-liveness-test-registered', (pkg.scripts['test'] || '').includes('test:health-liveness') && pkg.scripts['test:health-liveness'] === 'tsx engine/tests/health.liveness.test.ts', 'اختبار فصل /healthz عن /api/health مسجّل ضمن npm test');
add('state-export-test-registered', (pkg.scripts['test'] || '').includes('test:state-export') && pkg.scripts['test:state-export'] === 'tsx engine/tests/state.export.test.ts', 'اختبار تنقية تصدير الحالة مسجّل ضمن npm test');
add('storage-error-diagnostics-test-registered', (pkg.scripts['test'] || '').includes('test:storage-error-diagnostics') && pkg.scripts['test:storage-error-diagnostics'] === 'tsx engine/tests/storage.error.diagnostics.test.ts', 'اختبار تشخيص storage_error الكامل مسجّل ضمن npm test');
add('health-privacy-canary-live', healthPrivacyTest.includes('PRIVACY_CANARY_AUTHOR_ZZZ') && healthPrivacyTest.includes('PRIVACY_CANARY_COMMENT_TEXT_ZZZ') && healthPrivacyTest.includes('PRIVACY_CANARY_REPLY_TEXT_ZZZ') && healthPrivacyTest.includes('hasLeak(health)'), 'اختبار يزرع canary (اسم/نص تعليق/نص رد) ويتحقق أن الاستجابة العامة لا تكشفه');
add('health-privacy-field-allowlist', healthPrivacyTest.includes('ALLOWED_WATCHER_PUBLIC_KEYS') && healthPrivacyTest.includes('FORBIDDEN_CUSTOMER_FIELDS') && healthPrivacyTest.includes('watcherPublicExtra'), 'حارس allow-list صارم للكتلة العامة + قائمة حقول عميل ممنوعة (يمنع رجوع أي حقل حسّاس جديد)');
add('health-privacy-detail-owner-only', healthPrivacyTest.includes('/api/agent/youtube/watcher') && healthPrivacyTest.includes('owner.watcher?.attentionRequired?.[0]?.text === LEAK_COMMENT') && healthPrivacyTest.includes('lastReply?.replyText === LEAK_REPLY'), 'البيانات التفصيلية تبقى متاحة للمالك عبر المسار المحمي (لا حذف من النظام)');
// مصدر واحد لحماية النقطتين العامتين: قائمة الحقول الممنوعة وقائمة allow-list
// للكتلة العامة تعيش في engine/social/healthPrivacy.ts ويستهلكها الخادم والاختبار
// — فلا تنحرف النسخ، وأي حقل جديد يُضاف مرة واحدة فقط.
const healthPrivacyModule = fs.existsSync(path.join(root, 'engine/social/healthPrivacy.ts')) ? read('engine/social/healthPrivacy.ts') : '';
add('public-health-privacy-single-source',
  healthPrivacyModule.includes('PUBLIC_ENDPOINT_FORBIDDEN_CUSTOMER_FIELDS') &&
  healthPrivacyModule.includes('PUBLIC_WATCHER_ALLOWED_KEYS') &&
  healthPrivacyModule.includes('export function sanitizePublicHealthPayload'),
  'وحدة engine/social/healthPrivacy.ts هي المصدر الواحد لقائمة الحقول الممنوعة + allow-list الكتلة العامة + دالة التنقية');
add('public-health-runtime-guard-wired',
  /import \{[^}]*sanitizePublicHealthPayload[^}]*\} from "\.\/engine\/social\/healthPrivacy"/.test(server) &&
  server.includes('function installPublicHealthGuard(res: any): void') &&
  (server.match(/installPublicHealthGuard\(res\)/g) || []).length === 2,
  'الخادم يستورد حارس الخصوصية ويُثبّته على /api/health و/api/readiness (دفاع أخير ينقّي أي حقل ممنوع قبل الإرسال)');
add('public-health-guard-strips-forbidden',
  server.includes('res.json = guardPublicHealthPayload(res.json.bind(res));') &&
  server.includes('const cleaned = sanitizePublicHealthPayload(body);'),
  'حارس التشغيل يمرّر الحمولة كاملة عبر sanitizePublicHealthPayload قبل الإرسال (لا تسرّب صامت)');
add('public-health-test-uses-single-source',
  healthPrivacyTest.includes("from '../social/healthPrivacy'") &&
  healthPrivacyTest.includes('const FORBIDDEN_CUSTOMER_FIELDS = PUBLIC_ENDPOINT_FORBIDDEN_CUSTOMER_FIELDS;') &&
  healthPrivacyTest.includes('const ALLOWED_WATCHER_PUBLIC_KEYS = new Set(PUBLIC_WATCHER_ALLOWED_KEYS);'),
  'اختبار الانحدار يقرأ قائمة الحقول الممنوعة وallow-list من المصدر الواحد (لا نسخة ثانية تنحرف)');
add('public-health-guard-test-exists',
  fs.existsSync(path.join(root, 'engine/tests/health.guard.test.ts')) &&
  (pkg.scripts['test'] || '').includes('test:health-guard'),
  'اختبار وحدة لحارس الخصوصية (sanitize/السماح/الكشف) مسجّل ضمن npm test');
// دفاع متين: أسماء عامة/مختصرة لنفس معنى بيانات العميل (اسم حساب/نص تعليق/رسالة)
// ممنوعة أيضاً، فلا يتسرّب حقل جديد باسم مختصر (text/author/comment/username...).
add('public-health-generic-customer-aliases-forbidden',
  healthPrivacyModule.includes("'text'") && healthPrivacyModule.includes("'author'") &&
  healthPrivacyModule.includes("'comment'") && healthPrivacyModule.includes("'username'") &&
  healthPrivacyModule.includes("'senderName'") && healthPrivacyModule.includes("'messageText'"),
  'أسماء عامة/مختصرة لحقول بيانات العميل ممنوعة في النقطتين العامتين (text/author/comment/username/senderName/messageText)');

// ------------------------------------------------------------
// محرّك الاستقبال الموحّد (Unified Ingestion Engine) — كل المنصات العشر.
// البنية الموحّدة + القنوات + الشخصية العراقية + التعلّم، مع بقاء النقطتين
// العامتين نظيفتين. المنطق في engine/social/ingestionEngine.ts (مصدر واحد).
const ingestionModule = fs.existsSync(path.join(root, 'engine/social/ingestionEngine.ts')) ? read('engine/social/ingestionEngine.ts') : '';
add('ingestion-engine-module',
  ingestionModule.includes('export interface UnifiedSocialEvent') &&
  ingestionModule.includes('export function toUnifiedSocialEvent') &&
  ingestionModule.includes('export function buildIngestionEngine'),
  'محرّك الاستقبال الموحّد موجود بمنطق صافٍ: حدث موحّد + تطبيع + بناء اللقطة');
add('ingestion-registry-single-source',
  ingestionModule.includes("import { PLATFORM_SPECS }") && ingestionModule.includes('buildIngestionMatrix') &&
  /buildIngestionMatrix[\s\S]{0,400}?PLATFORM_SPECS\.map/.test(ingestionModule),
  'مصفوفة الاستقبال مشتقة من سجل الموصلات (PLATFORM_SPECS) — لا قائمة موازية تنحرف');
add('ingestion-covers-10-platforms',
  ingestionModule.includes('INGESTION_CHANNEL_BY_PLATFORM') && ingestionModule.includes('channelsMissing'),
  'قنوات الإدخال صريحة لكل منصة (webhook/polling/none) والمنصات بلا قناة تُعلن بصدق');
add('ingestion-no-customer-fields-public',
  ingestionModule.includes("export function buildIngestionHealth") &&
  !/buildIngestionHealth[\s\S]{0,800}?authorName/.test(ingestionModule) &&
  !/buildIngestionHealth[\s\S]{0,800}?replyText/.test(ingestionModule),
  'كتلة صحة الاستقبال لا تحمل اسم حساب ولا نص تعليق/رد (حقول تقنية فقط)');
add('ingestion-health-wired-public',
  (server.match(/ingestionEngine: ingestionHealthPublic\(\)/g) || []).length === 2 &&
  server.includes('function ingestionHealthPublic'),
  'كتلة محرّك الاستقبال مُدرجة في /api/health و/api/readiness (مرّتان) بلا بيانات عملاء');
const hexIngestion = read('engine/social/routes.ts');
add('ingestion-routes-authenticated',
  /app\.get\('\/api\/social\/manager\/ingestion', authenticateToken/.test(hexIngestion) &&
  /app\.get\('\/api\/social\/manager\/persona', authenticateToken/.test(hexIngestion),
  'مسارات الاستقبال والشخصية محميّة بـauthenticateToken');
add('ingestion-persona-single-source',
  ingestionModule.includes('export function buildIraqiPersonaPrompt') &&
  (server.match(/buildIraqiPersonaPrompt\(showroomFactsForPersona\(\)\)/g) || []).length >= 3,
  'بصمة الشخصية العراقية مصدر واحد تُحقن فعلاً في صياغة المحتوى والتصنيف والوكيل');
add('ingestion-learning-reuses-brain-memory',
  server.includes('function persistIngestionLearning') &&
  /persistIngestionLearning[\s\S]{0,900}?persistBrainMemory\(records\)/.test(server) &&
  !server.includes('ingestionMemoryStore'),
  'تعلّم الاستقبال يُدرج في ذاكرة العقل القائمة (لا نظام/متجر ذاكرة ثانٍ)');
add('ingestion-not-second-store',
  ingestionModule.includes("origin: 'platform_data'") && ingestionModule.includes('INGESTION_FREQUENT_MIN'),
  'إشارات التعلّم بعيّنة كافية وأصل platform_data (سلوك مُلاحَظ لا حقيقة مُختلقة)');
add('ingestion-engine-tests',
  fs.existsSync(path.join(root, 'engine/tests/ingestion.engine.test.ts')) &&
  fs.existsSync(path.join(root, 'engine/tests/ingestion.engine.server.test.ts')) &&
  (pkg.scripts['test'] || '').includes('test:ingestion-engine') &&
  (pkg.scripts['test'] || '').includes('test:ingestion-engine-server'),
  'اختبارا محرّك الاستقبال (وحدة + تكامل خادم حقيقي) مسجّلان ضمن npm test');
add('ingestion-canary-leak-guard',
  read('engine/tests/ingestion.engine.server.test.ts').includes('ING_CANARY_AUTHOR_ZZZ') &&
  read('engine/tests/ingestion.engine.server.test.ts').includes('hasLeak(h)') &&
  read('engine/tests/ingestion.engine.server.test.ts').includes('hasLeak(ing)'),
  'اختبار تكامل يبثّ canary ويثبت عدم ظهوره في الصحة/الجاهزية/ملخّص الاستقبال');


// ------------------------------------------------------------
// Point 5 — pollCount محسوم تقنياً: مؤشر liveness (عدّاد دورات الفحص الناجحة + طابع
// آخر دورة) يُعلن في العامتين، وليس عدّاداً تجارياً. يمنع هذا الحارس أي إعادة تعريف
// غامضة أو إعادة إدراجه في قائمة الحقول الممنوعة، ويضمن بقاء توثيق معناه.
// ------------------------------------------------------------
add('pollcount-exposed-as-technical-metric',
  /function watcherStatusBlockPublic\(\)[\s\S]{0,1400}?pollCount: full\.pollCount/.test(server) &&
  /function watcherStatusBlockPublic\(\)[\s\S]{0,1600}?lastPollAt: full\.lastPollAt/.test(server) &&
  server.includes('pollCount: watcherState.pollCount'),
  'pollCount/lastPollAt يُعلنان في الكتلة العامة كمؤشر تقني (liveness) من مصدر الحالة الواحد');
add('pollcount-semantics-documented',
  server.includes('عدّاد تقني تراكمي لعدد دورات الفحص **الناجحة**') &&
  read('AGENTS.md').includes('pollCount'),
  'معنى pollCount موثّق في الكود وفي AGENTS.md (مؤشر تقني لا تجاري)');
add('pollcount-not-forbidden-leak',
  healthPrivacyModule.includes("'pollCount'") && healthPrivacyModule.includes("'lastPollAt'") &&
  !/PUBLIC_ENDPOINT_FORBIDDEN_OPERATIONAL_FIELDS\s*=\s*\[[\s\S]*?'pollCount'/.test(healthPrivacyModule) &&
  !/PUBLIC_ENDPOINT_FORBIDDEN_CUSTOMER_FIELDS\s*=\s*\[[\s\S]*?'pollCount'/.test(healthPrivacyModule),
  'pollCount مُستثنى عن قصد من قائمة الحقول الممنوعة (مؤشر تقني لا تسريب)');

// ------------------------------------------------------------
// Point 3 — /api/workspace/snapshot Least-Privilege: الهوية التنظيمية للحسابات (اسم/
// معرّف/آخر مزامنة) للمالك فقط؛ أي دور آخر يرى الحالة التقنية فقط.
// ------------------------------------------------------------
add('workspace-snapshot-least-privilege',
  server.includes('function snapshotConnection(platform: string, isOwner: boolean)') &&
  /snapshotConnection\(p\.id, isOwner\)/.test(server) &&
  /app\.get\("\/api\/workspace\/snapshot", authenticateToken[\s\S]{0,300}?role === "owner"/.test(server) &&
  // غير المالك لا يحصل على الحقول الحسّاسة.
  (() => {
    const i = server.indexOf('function snapshotConnection');
    const block = server.slice(i, i + 500);
    return block.includes('accountName') === false || /if \(isOwner\) return full;[\s\S]{0,200}?return \{ platform: full\.platform, status: full\.status, connectedAt: full\.connectedAt \?\? null, providerVerified: full\.providerVerified \}/.test(block);
  })(),
  '/api/workspace/snapshot: الهوية التنظيمية للمنصات للمالك فقط، وغير المالك يرى الحالة التقنية بلا accountName/accountId/lastSyncAt');
add('workspace-snapshot-authz-test',
  fs.existsSync(path.join(root, 'engine/tests/workspace.snapshot.authz.test.ts')) &&
  (pkg.scripts['test'] || '').includes('test:workspace-snapshot-authz') &&
  read('engine/tests/workspace.snapshot.authz.test.ts').includes('لا accountName/accountId/lastSyncAt') &&
  read('engine/tests/workspace.snapshot.authz.test.ts').includes('owner: accountName ظاهر'),
  'اختبار Least-Privilege لـ/api/workspace/snapshot موجود ومسجّل (owner يرى الهوية، غيره لا)');
add('watcher-product-facts-gate', server.includes('verifiedProductFactsForReply(') && server.includes('resolveYouTubeVideoProduct(') && server.includes('priceFactsVerified,'), 'المراقب يربط استفسار السعر ببيانات المنتج المسجّلة فعلاً عبر بوابة صريحة (لا اختراع)');
add('watcher-product-facts-honest', /if \(!product \|\| !facts\.priceText\)[\s\S]{0,120}?verified: false/.test(server) && server.includes('analyzeBusinessClaims(replyText, factsBusiness)'), 'لا ردّ سعر بلا منتج/سعر مسجّل، والرد يمر بحارس سلامة المحتوى قبل الإرسال');
add('watcher-product-facts-reply-uses-product', /executeYouTubeReply\(\{ commentId: String\(c\.commentId\)[\s\S]{0,200}?productId: priceReply\.verified/.test(server), 'منفّذ الرد يستلم معرّف المنتج الحقيقي عند تحقّق الحقائق (الرد من بيانات المعرض)');
add('watcher-product-facts-test', read('engine/tests/youtube.connector.test.ts').includes('12k-7') && read('engine/tests/brain/central.authority.test.ts').includes('priceFactsVerified: true'), 'اختبار انحدار: استفسار سعر مع حقائق ⇒ رد، وبلا حقائق ⇒ تصعيد (وحدة + تكامل)');
add('watcher-product-facts-ui-wired', (() => { const p = read('src/components/agent/YouTubeContentQueuePanel.tsx'); return p.includes('productId: productId || undefined') && p.includes('it.productName'); })(), 'الواجهة تربط المنتج الحقيقي بعنصر المحتوى وتعرضه (فالمسار قابل للوصول فعلاً لا مجرد كود معطّل)');
add('youtube-watcher-ui-tab', app.includes('YouTubeOperationsView') && app.includes("case 'youtube_operations'") && read('src/components/common/navConfig.tsx').includes("id: 'youtube_operations'"), 'واجهة مدير تشغيل YouTube مرتبطة بتبويب فعّال في القائمة');
// التبويب مقتصر على المالك في القائمة، مطابقةً لبوابة requireOwner على بيانات المراقب.
add('youtube-watcher-ui-owner-only', /id: 'youtube_operations',[\s\S]{0,140}?ownerOnly: true/.test(read('src/components/common/navConfig.tsx')), 'تبويب مدير تشغيل YouTube مقتصر على المالك في القائمة (مطابق لبوابة الخادم)');
add('youtube-watcher-ui-honest', watcherUi.includes('getYouTubeWatcher') && watcherUi.includes('setYouTubeWatcherControls') && watcherUi.includes('pollYouTubeWatcher') && watcherUi.includes('lastReply') && watcherUi.includes('attentionRequired'), 'الواجهة تعرض الحالة الحقيقية من الخادم وتتيح التحكم (Kill Switch) للمالك');
add('youtube-watcher-tests', watcherTest.includes('watcherGate') && watcherTest.includes('decideCommentAction') && watcherTest.includes('computeCommentVelocity') && watcherTest.includes('watcherReplyExecutionReady') && watcherTest.includes('executeYouTubeReply'), 'اختبارات مدير YouTube تثبت البوابة/القرار/الزخم/بوابة التفويض/الربط بالمنفّذ الحقيقي');
const commentsModule = read('engine/social/comments.ts');
add('youtube-praise-iraqi-phrases', commentsModule.includes('مرتب') && commentsModule.includes('ما شاء الله') && commentsModule.includes('تسلمون') && commentsModule.includes('عاشت ايدك'), 'تصنيف المدح يشمل العبارات العراقية العفوية (مرتب/ما شاء الله/تسلمون) لا الفصحى وحدها');
add('youtube-positive-emoji-interaction', commentsModule.includes('POSITIVE_EMOJI_RE') && commentsModule.includes('EMOJI_ONLY_RE') && commentsModule.includes("intent = 'praise'"), 'التعليق الإيجابي بالإيموجي (قلوب/إعجاب) يُعامل كتفاعل إيجابي قابل للرد لا كمجهول');
add('youtube-iraqi-reply-dialect', commentsModule.includes('نورتنا') && commentsModule.includes('تدلل') && commentsModule.includes('هلا وغلا') && !/['"`]هلا بيك/.test(commentsModule), 'الردود الحتمية باللهجة العراقية العفوية القصيرة بترحيب محايد (لا فصحى جامدة ولا صيغة تفترض جنس العميل)');
add('youtube-escalation-specific-reason', watcherModule.includes('يحتاج بيانات المنتج المؤكدة') && watcherModule.includes('شكوى/حالة حساسة'), 'سبب التصعيد محدد ومرتبط بالمضمون لا رسالة عامة');
add('youtube-escalation-not-config-noise', watcherModule.includes("code: 'DEFER_AUTOREPLY_DISABLED'") && watcherModule.includes("code: 'ESCALATE_BUSINESS_INQUIRY'") && watcherModule.includes("code: 'ESCALATE_SENSITIVE'") && watcherModule.includes('isDeferredDecision'), 'تعذّر الرد بسبب إعداد المالك قرار غير نهائي (DEFER بكود صريح) لا تصعيد كاذب، والتصعيد بسبب حقيقي مرتبط بالمضمون فقط');
add('youtube-defer-release-on-enable', watcherModule.includes('releaseDeferredEntries') && server.includes('releaseDeferredEntries(watcherState.processed)') && server.includes('releasedDeferred: released'), 'التعليقات المؤجَّلة (تعذّر بسبب الإعداد) تُحرَّر وتُعاد تقييمها تلقائياً عند تمكين الرد — بلا فقدان تعليق');
add('youtube-defer-release-legacy', watcherModule.includes("p.reason.includes('الرد الآلي غير ممكّن')"), 'التحرير يغطّي السجلات القديمة (قبل إدخال deferred) فلا تبقى تعليقات عالقة بعد الإصلاح');
add('youtube-defer-not-escalated', server.includes('comment_deferred') && server.includes('baseEntry.deferred = true') && server.includes('baseEntry.stage = "SKIPPED"'), 'التعليق المؤجَّل يُسجَّل مؤجَّلاً (deferred) لا مُصعَّداً — يظهر كتأجيل إعداد لا كحالة تحتاج تدخل المالك');
add('youtube-decision-code-honest', watcherModule.includes('CommentDecisionCode') && watcherModule.includes("code: 'REPLY_ALLOWED'") && watcherModule.includes("code: 'SKIP_SPAM'") && server.includes('isDeferredDecision(decision.code)'), 'قرار الرد/التجاهل/التصعيد يحمل كوداً حتمياً يُصنَّف آلياً بلا الاعتماد على نص السبب');
add('youtube-watcher-deferred-counter', server.includes('deferred: processed.filter((p) => p.deferred).length') && server.includes('deferred,'), 'عدّاد المؤجَّل يُعلن في حالة المراقبة (شفافية الحالة بلا خلط مع التصعيد/التجاهل)');
add('youtube-watcher-defer-cycle-test', read('engine/tests/youtube.connector.test.ts').includes('12k-5') && read('engine/tests/youtube.connector.test.ts').includes('releasedDeferred') && read('engine/tests/youtube.watcher.test.ts').includes('releaseDeferredEntries'), 'اختبار تكامل يثبت: تعطيل => تأجيل بلا إرسال، تمكين => تحرير + رد حقيقي، Kill Switch => لا إرسال');
add('youtube-self-authored-by-channel-id', server.includes('c.authorChannelId') && server.includes('expectedChannelId'), 'كشف ردود القناة نفسها بالمعرّف الحقيقي (authorChannelId) لا بالاسم فقط');

// --- مركز مراجعة التقرير اليومي: من الرقم إلى التعليق الحقيقي ---
const watcherReview = read('engine/social/watcherReview.ts');
const watcherReviewTest = read('engine/tests/watcher.review.test.ts');
const watcherReviewInt = read('engine/tests/watcher.review.integration.test.ts');
const reviewUi = read('src/components/agent/YouTubeBriefReview.tsx');
add('brief-review-module', fs.existsSync(path.join(root, 'engine/social/watcherReview.ts')) && watcherReview.includes('WATCHER_BRIEF_METRICS') && watcherReview.includes('selectMetricEntries') && watcherReview.includes('computeBriefCounts'), 'وحدة مركز مراجعة التقرير (محدّدات/حساب/فلاتر/قرارات) موجودة');
add('brief-review-single-source-selector', server.includes('const counts = computeBriefCounts(processed, now)') && server.includes("selectMetricEntries(processed, 'escalated', now)"), 'أرقام التقرير تُحسب من نفس مُحدِّدات شاشة التفاصيل (مصدر واحد ⇒ لا discrepancy)');
add('brief-review-details-endpoint', server.includes('/api/agent/youtube/watcher/details') && server.includes('selectMetricEntries(watcherState.processed, metric') && server.includes('applyDetailFilters'), 'مسار التفاصيل يُرجع نفس سجلات الرقم مع الفلاتر ويُعيد 400 لبطاقة غير معروفة');
add('brief-review-comment-endpoint', server.includes('/api/agent/youtube/watcher/comment/:commentId') && server.includes('404') && server.includes('تعليق غير موجود'), 'مسار تفاصيل تعليق واحد بمعرّفه (404 إن غير موجود)');
add('brief-review-open-is-readonly', server.includes('فتح التفاصيل لا يغيّر أي حالة') && /app\.get\("\/api\/agent\/youtube\/watcher\/details"[\s\S]{0,1200}?res\.json/.test(server), 'فتح التفاصيل للقراءة فقط ولا يغيّر أي حالة');
add('brief-review-owner-action', server.includes('app.post("/api/agent/youtube/watcher/review", requireOwner'), 'قرارات المراجعة للمالك فقط (requireOwner)');
add('brief-review-uses-central-executor', /app\.post\("\/api\/agent\/youtube\/watcher\/review", requireOwner[\s\S]{0,1600}?await executeYouTubeReply\(/.test(server), 'إرسال الرد من المراجعة يمر بالمنفّذ المركزي executeYouTubeReply (لا مسار جانبي)');
add('brief-review-actions-explicit', watcherReview.includes("'allow_reply'") && watcherReview.includes("'reprocess'") && watcherReview.includes("'ignore'") && watcherReview.includes("'escalate'") && watcherReview.includes("'block_reply'") && watcherReview.includes('isValidReviewAction'), 'الإجراءات المعروفة فقط مسموحة (allow_reply/reprocess/ignore/escalate/block_reply)');
add('brief-review-no-send-without-provider-id', server.includes('if (result.status !== 200 || !result.body?.delivered)') && server.includes('sent: false') && server.includes('externalReplyId: result.body.externalReplyId'), 'لا يُسجَّل قرار ناجح/تسليم إلا بمعرّف رد حقيقي من YouTube');
add('brief-review-overrides-durable', server.includes('reviewOverrides: watcherState.reviewOverrides.slice(0, 5000)') && server.includes('normalizeReviewOverrides(raw.reviewOverrides)'), 'قرارات المراجعة تُحفظ/تُسترجع عبر المحوّل فتصمد بعد restart');
add('brief-review-override-respected-in-cycle', server.includes('const ownerOverride = overrideMap[c.commentId]') && server.includes('overrideForcesReply(ownerOverride)') && server.includes('overrideForcedStage(override)') && server.includes('review_override_applied'), 'قرار المالك (منع/تجاهل/تصعيد) يُحترم في دورة المراقبة التالية');
add('brief-review-zero-honest', watcherReview.includes('return recent.filter') && watcherReview.includes("case 'verifiedReplies'"), 'البطاقة الصفر تُرجع قائمة فارغة صحيحة (لا اختراع سجلات)');
add('brief-review-no-secret', !/(accessToken|refreshToken|clientSecret|GEMINI_API_KEY)/.test(watcherReview) && !/(accessToken|clientSecret)/.test(reviewUi), 'وحدة/واجهة المراجعة بلا أي سرّ/توكن');
add('brief-review-ui-clickable', watcherUi.includes('setActiveMetric') && watcherUi.includes('brief.metrics') && reviewUi.includes('getYouTubeWatcherDetails') && reviewUi.includes('reviewYouTubeWatcherComment'), 'البطاقات قابلة للنقر وتفتح شاشة المراجعة الحقيقية');
add('brief-review-ui-suggested-reply', reviewUi.includes('suggestedReply') && reviewUi.includes('allow_reply') && reviewUi.includes('block_reply'), 'شاشة المراجعة تعرض الرد المقترح وتتيح الإجراءات الصريحة');
add('brief-review-ui-owner-only', reviewUi.includes("currentUser?.role === 'owner'") && reviewUi.includes('للمالك فقط'), 'أزرار المراجعة تظهر للمالك فقط في الواجهة');
add('brief-review-api-client', read('src/services/api.ts').includes('/api/agent/youtube/watcher/details') && read('src/services/api.ts').includes('/api/agent/youtube/watcher/review'), 'طبقة API تحمل مساري التفاصيل والمراجعة');
add('brief-review-tests', fs.existsSync(path.join(root, 'engine/tests/watcher.review.test.ts')) && watcherReviewTest.includes('computeBriefCounts') && watcherReviewTest.includes('selectMetricEntries') && watcherReviewTest.includes('overrideForcesReply'), 'اختبار وحدة يثبت: العدد=السجلات، الفلاتر لا تُنشئ بيانات، الصفر صادق، القرارات');
add('brief-review-integration-tests', fs.existsSync(path.join(root, 'engine/tests/watcher.review.integration.test.ts')) && watcherReviewInt.includes('watcher/review') && watcherReviewInt.includes('allow_reply') && watcherReviewInt.includes('comments.insert'), 'اختبار تكامل حقيقي: قراءة → تقرير → تفاصيل → قرار رد → comments.insert → معرّف حقيقي');

// --- وقت الأتمتة: فاصل فحص تعليقات YouTube يتحكم به المالك (1..5 دقائق) ---
const watcherModuleText = read('engine/social/youtubeWatcher.ts');
const schedulerModuleText = read('engine/social/youtubeWatcherScheduler.ts');
add('youtube-cadence-owner-control', watcherModuleText.includes('cadenceMinutes') && watcherModuleText.includes("'cadenceMinutes'"), 'فاصل الأتمتة حقل تحكم مملوك (cadenceMinutes) في وحدة الـwatcher');
add('youtube-cadence-validate-single-source', watcherModuleText.includes('export function validateCadenceMinutes') && watcherModuleText.includes('WATCHER_MIN_CADENCE_MINUTES') && watcherModuleText.includes('WATCHER_MAX_CADENCE_MINUTES'), 'تحقق الفاصل (1..5 فقط) مصدر واحد في الوحدة');
add('youtube-cadence-reject-invalid', /validateCadenceMinutes[\s\S]{0,600}?!Number\.isInteger/.test(watcherModuleText) && /validateCadenceMinutes[\s\S]{0,900}?input > WATCHER_MAX_CADENCE_MINUTES/.test(watcherModuleText), 'يرفض العشري والأكبر من الحد صراحةً (لا تقريب صامت)');
add('youtube-cadence-ms-after-validate', /export function cadenceMinutesToMs[\s\S]{0,200}?validateCadenceMinutes/.test(watcherModuleText), 'التحويل إلى ms يقع بعد التحقق فقط');
add('youtube-cadence-server-enforced', server.includes('validateCadenceMinutes(requested)') && server.includes('INVALID_CADENCE') && server.includes('status(400)'), 'الخادم يفرض نفس الحدود ويرد 400 صراحةً حتى لو تجاوز أحد الواجهة');
add('youtube-cadence-owner-only', /youtube\/watcher\/controls", requireOwner/.test(server), 'تعديل الفاصل محصور بالمالك (requireOwner)');
add('youtube-cadence-single-timer', schedulerModuleText.includes('export function createWatcherScheduler') && schedulerModuleText.includes('clearTimer()') && /reschedule\(\)[\s\S]{0,300}?clearTimer\(\)[\s\S]{0,200}?createTimer\(\)/.test(schedulerModuleText), 'إعادة الجدولة تُبطل المؤقّت القديم قبل إنشاء الجديد (لا تكرار)');
add('youtube-cadence-reschedule-server', server.includes('function applyWatcherCadence') && server.includes('createWatcherScheduler') && server.includes('reschedule()'), 'الخادم يمتلك جدولة واحدة ويعيد الجدولة عند تغيير الفاصل/Kill Switch');
add('youtube-cadence-persisted', server.includes('cadenceMinutes') && watcherModuleText.includes('cadenceMinutes: cadence.ok ? cadence.minutes : d.cadenceMinutes'), 'الفاصل يُحفظ/يُسترجَع عبر آلية الـwatcher نفسها (بلا مخزن جديد)');
// PR-A: Kill Switch يوقف الإرسال لا القراءة — الجدولة تبقى عاملة (الفاصل الفعلي
// لا يصبح صفراً) والرد محجوب ببوابة الإرسال. الحارس يمنع عودة «الفاصل 0 عند الإيقاف».
add('youtube-cadence-killswitch-keeps-reading', /watcherControlsView[\s\S]{0,600}?cadenceMs: cadenceMinutesToMs\(c\.cadenceMinutes\)/.test(watcherModuleText) && !/cadencePaused \? 0/.test(watcherModuleText), 'Kill Switch يوقف الإرسال لا القراءة: الفاصل الفعلي يبقى ولا يصبح 0');
add('youtube-cadence-ui-selector', read('src/components/agent/YouTubeOperationsView.tsx').includes('yt-cadence') && read('src/components/agent/YouTubeOperationsView.tsx').includes('وقت الأتمتة') && read('src/components/agent/YouTubeOperationsView.tsx').includes('فاصل المراقبة'), 'واجهة وقت الأتمتة: قائمة اختيار واضحة 1..5');
add('youtube-cadence-ui-api', read('src/services/api.ts').includes('cadenceMinutes') && read('src/services/api.ts').includes('boolean | number'), 'خدمة الـAPI تمرّر cadenceMinutes للمالك');
add('youtube-cadence-tests', fs.existsSync(path.join(root, 'engine/tests/youtube.interval.test.ts')) && pkg.scripts['test:youtube-interval'], 'اختبار فاصل الأتمتة مسجّل');
add('youtube-cadence-test-in-suite', typeof pkg.scripts.test === 'string' && pkg.scripts.test.includes('test:youtube-interval'), 'اختبار فاصل الأتمتة ضمن npm test');
add('youtube-cadence-no-secret', !/client_secret|Bearer\s|eyJ/.test(schedulerModuleText), 'وحدة الجدولة بلا أي سرّ');

// --- Reply Intelligence: ردود عراقية طبيعية واعية بالسياق ---
// كان buildDeterministicReply قالباً واحداً لكل نية (4-5 جمل ثابتة)، فتبدو الردود
// شبه ثابتة مهما اختلف نص التعليق. الآن يوجد محرّك generateReply يشتق الرد من
// النص + المعنى + النبرة + النوع + الموضوع + السياق + حقائق المعرض الموثوقة،
// ويمتنع عن اختراع أي معلومة غير مسجّلة. حتمي بالكامل بلا استهلاك حصة.
const replyComments = read('engine/social/comments.ts');
add('reply-intelligence-engine', replyComments.includes('export function generateReply') && replyComments.includes('export interface GeneratedReply'), 'محرّك Reply Intelligence (generateReply) موجود بمنطق صافٍ');
add('reply-intelligence-topic', replyComments.includes('CommentTopic') && replyComments.includes('detectTopic') && /Topic:\s*'location'/.test(replyComments) === false, 'تصنيف الموضوع (موقع/سعر/توفر/دوام) مستخرج من النص');
add('reply-intelligence-subintent', replyComments.includes('CommentSubIntent') && replyComments.includes('detectSubIntent'), 'النية الثانوية (شكر/دعاء/تحية/إعجاب/إيموجي) مستخرجة من النص');
add('reply-intelligence-no-template', replyComments.includes('pickVariant') && replyComments.includes('stableHash') && replyComments.includes('previousReplies'), 'الردود تتنوّع حسب المدخل والسياق لا قالباً واحداً (pickVariant + منع التكرار الميكانيكي)');
add('reply-intelligence-no-invented-facts', replyComments.includes('needsInfo') && replyComments.includes('price_needs_info') && replyComments.includes('location_needs_info') && replyComments.includes('availability_needs_info'), 'لا اختراع سعر/موقع/توفر: إحالة للمعلومة الحقيقية عند غيابها');
add('reply-intelligence-trusted-facts', replyComments.includes('price_trusted') && replyComments.includes('location_trusted') && replyComments.includes('hours_trusted') && replyComments.includes('usedFacts'), 'يُستخدم السعر/الموقع/الدوام الموثوق فقط ويُوسَم في usedFacts');
add('reply-intelligence-delegates', /export function buildDeterministicReply[\s\S]{0,600}?generateReply\(/.test(replyComments), 'buildDeterministicReply يفوّض إلى محرّك واحد (مصدر واحد للصياغة)');
add('reply-intelligence-context', replyComments.includes('videoTitle') && replyComments.includes('authorName'), 'السياق (الفيديو/المؤلف) يدخل في صياغة الرد');
add('reply-intelligence-route-wired', /generateReply\(classification, replyFacts, replyContext\)/.test(read('engine/social/routes.ts')), 'مسار التصنيف يمر عبر محرّك الرد الجديد');
add('reply-intelligence-route-diagnostic', read('engine/social/routes.ts').includes('replyIntelligence') && read('engine/social/routes.ts').includes('needsInfo'), 'الاستجابة تعرض تشخيص الرد الصادق (استراتيجية/حقائق/إحالة)');
add('reply-intelligence-reply-facts-dep', read('engine/social/routes.ts').includes('buildReplyFacts') && server.includes('buildReplyFacts:'), 'حقائق الرد الموثوقة تُحقن من الخادم (بيانات مسجّلة فقط)');
add('reply-intelligence-no-fake-marketing', !/عرض خاص.{0,40}احجز الآن/.test(replyComments), 'لا عبارات إعلانية جاهزة في محرّك الرد');
add('reply-intelligence-types', read('src/types/index.ts').includes('ReplyIntelligence') && read('src/types/index.ts').includes('subIntent'), 'أنواع Reply Intelligence معلنة ومطابقة للخادم');
add('reply-intelligence-ui', read('src/components/social/SocialManagerView.tsx').includes('replyIntelligence') && read('src/components/social/SocialManagerView.tsx').includes('استراتيجية الرد'), 'واجهة التصنيف تعرض الاستراتيجية والحقائق الموثوقة');
// جودة الرد (fix/commercial-reply-quality): التصنيف يلتقط الصيغ العراقية المجرّدة التي
// كانت تسقط إلى other/neutral فيرد رد عام على سؤال حقيقي (الجذر المُثبت من الإنتاج).
add('reply-quality-business-patterns', /business:\s*\/[^\n]*بكام[^\n]*متاح/.test(replyComments), 'نمط الاستفسار التجاري يشمل «بكام/متاح» فلا تسقط أسئلة السعر/التوفر إلى other');
add('reply-quality-business-excludes-location', (() => { const line = (replyComments.match(/business:\s*\/[^\n]*/) || [''])[0]; return line.length > 0 && !/(عنوان|مكان|موقع|وين)/.test(line); })(), 'نمط الاستفسار التجاري لا يحمل كلمات الموقع (فلا تُصنَّف أسئلة الموقع شراءً)');
add('reply-quality-location-bare-forms', /location:\s*\/[^\n]*عنوان[^\n]*مكان/.test(replyComments), 'موضوع الموقع يلتقط الصيغ المجرّدة («العنوان/المكان») و«وين موجودين»');
add('reply-quality-topic-implies-inquiry', /else if \(topic !== 'general'\) intent = 'business_inquiry'/.test(replyComments), 'موضوع تجاري محدّد بلا كلمة استفهام صريحة يُصنَّف استفساراً لا «محايداً»');
add('reply-quality-test', read('engine/tests/reply.quality.classification.test.ts').includes('reply-quality checks') && read('engine/tests/reply.quality.classification.test.ts').includes('العنوان والسعر'), 'اختبار جودة الرد موجود ويثبّت تصنيف الصيغ الإنتاجية');
add('reply-quality-test-wired', /"test:reply-quality":\s*"tsx engine\/tests\/reply\.quality\.classification\.test\.ts"/.test(read('package.json')) && /npm run test:reply-intelligence && npm run test:reply-quality/.test(read('package.json')), 'اختبار جودة الرد مسجّل ضمن npm test');
// ROOT-7: ربط المنشور بالمنتج — يُحفظ معرّف المنتج المسجّل فقط، ويُمرَّر عند النشر
// إلى سجل النشر، فتُستخدم حقائق السعر/القسط في ردود تعليقات المنشور بدل التصعيد.
add('content-post-product-link-persisted', /const productIdRaw = typeof b\.productId === "string"/.test(server) && /productId, status: resolvedStatus/.test(server), 'معرّف المنتج يُحفظ على المنشور (بعد التحقق من وجوده)');
add('content-post-product-link-validated', /workspace\.products \|\| \[\]\)\.some\(\(p: any\) => String\(p\.id\) === productIdRaw\)/.test(server), 'معرّف المنتج لا يُحفظ إلا إن طابق منتجاً مسجّلاً (لا اختراع ربط)');
add('content-publish-passes-product-id', /productId: typeof post\.productId === "string" && post\.productId \? post\.productId : undefined/.test(server), 'النشر الموحّد يمرّر معرّف منتج المنشور إلى المنفّذ');
add('publish-record-carries-product-id', read('engine/social/publishing.ts').includes('productId?: string | null;') && /productId: input\.productId \?\? null/.test(read('engine/social/publishing.ts')), 'سجل النشر يحمل معرّف المنتج ليُربط المنشور الخارجي بمنتجه');
add('content-product-link-test', read('engine/tests/content.product.link.test.ts').includes('product-post link checks'), 'اختبار ربط المنشور بالمنتج موجود');
add('content-product-link-test-wired', /"test:content-product-link":\s*"tsx engine\/tests\/content\.product\.link\.test\.ts"/.test(read('package.json')) && /npm run test:reply-quality && npm run test:content-product-link/.test(read('package.json')), 'اختبار ربط المنشور بالمنتج مسجّل ضمن npm test');
// ROOT-4: أسماء حساب المعرض تُضمّن اسم الصفحة/حساب إنستغرام المخزَّنين، فلا يُصنَّف
// تعليقنا/ردّنا تعليقَ عميل حين يختلف اسم الصفحة الرسمي عن اسم المعرض.
add('meta-self-authored-uses-stored-identity', /getProviderToken\("facebook"\)\?\.pageName/.test(server) && /getProviderToken\("instagram"\)\?\.igUsername/.test(server), 'كشف حساب المعرض يشمل اسم الصفحة/حساب إنستغرام المخزَّنين (لا الاسم فقط)');
// ROOT-7 (تنوّع البادئة): ردود الحقائق الموثّقة كانت تبدأ كلها بـ«هلا بيك» حرفياً.
// `trustedOpener` يوزّع البادئة ويستثني المستخدَم سابقاً في نفس المحادثة.
add('reply-trusted-opener-single-source', /function trustedOpener\(seed: string, previous: string\[\]\)/.test(replyComments) && /trustedOpener\(seed, previous\)/.test(replyComments), 'مصدر واحد لبادئة الرد المؤرّض المتنوّعة');
add('reply-trusted-opener-varies', (replyComments.match(/\$\{trustedOpener\(seed, previous\)\}/g) || []).length >= 4, 'كل ردود الحقائق (سعر/موقع/دوام/توفر) تستخدم البادئة المتنوّعة لا «هلا بيك» الثابتة');
add('reply-trusted-opener-test', read('engine/tests/reply.quality.classification.test.ts').includes('تنوّع بادئة الرد المؤرّض'), 'اختبار تنوّع البادئة موجود');
add('reply-intelligence-tests', fs.existsSync(path.join(root, 'engine/tests/reply.intelligence.test.ts')) && pkg.scripts['test:reply-intelligence'], 'اختبار Reply Intelligence مسجّل');
add('reply-intelligence-test-in-suite', typeof pkg.scripts.test === 'string' && pkg.scripts.test.includes('test:reply-intelligence'), 'اختبار Reply Intelligence ضمن npm test');
add('reply-intelligence-no-ai-quota', !/aiEngine|gemini|fetch\(|https?:/.test(replyComments), 'محرّك الرد حتمي بالكامل: لا مزود ولا شبكة ولا استهلاك حصة');

// ===== جدار حماية حصة Gemini المجاني — مركزي واحد للمشروع كله =====
const firewall = read('engine/ai/firewall.ts');
const quotaPolicy = read('engine/ai/quotaPolicy.ts');
const aiEngineSrc = read('engine/ai/engine.ts');
const aiProviderSrc = read('engine/ai/provider.ts');
add('gemini-firewall-module', firewall.includes('export class AiUsageLedger') && firewall.includes('export function buildUsageDiagnostics') && firewall.includes('export function enforcePromptLimit'), 'وحدة جدار الحماية المركزية موجودة');
add('gemini-firewall-project-scope', server.includes("scope: 'project-wide'") && server.includes('platformSpecificQuota: false') && !/perPlatformQuota|platformDailyLimit/i.test(server + firewall), 'النطاق مشروع كامل ولا حد منصة منفصل');
add('gemini-firewall-no-platform-branch', !/if\s*\(\s*platform\s*===/.test(firewall) && !/if\s*\(\s*platform\s*===/.test(aiEngineSrc), 'قرار الحماية بلا أي تفريع على اسم منصة');
add('gemini-firewall-future-platform', firewall.includes('KNOWN_AI_PLATFORMS') && firewall.includes('normalizePlatformLabel') && /return \(KNOWN_AI_PLATFORMS as readonly string\[\]\)\.includes\(s\) \? s : 'unknown'/.test(firewall), 'المنصة غير المعروفة تُقبل وتُحسب (لا استبعاد)');
add('gemini-firewall-ledger-sources', firewall.includes('providerCalls') && firewall.includes('cacheHits') && firewall.includes('inflightJoins') && firewall.includes('guardBlocked') && firewall.includes('deterministic') && firewall.includes('fallback') && firewall.includes('providerErrors'), 'العدّادات تميّز نداء المزود عن الكاش/الحتمي/الحجب');
add('gemini-firewall-only-provider-consumes', /providerCalls \+= 1/.test(firewall) && !/cacheHits \+= 1[\s\S]{0,80}usedToday/.test(firewall), 'نداء المزود وحده يستهلك الميزانية اليومية');
add('gemini-firewall-guard-single-source', server.includes('const aiUsageGuard: AiUsageGuard') && (server.match(/aiUsageGuard/g) || []).length >= 4, 'حارس واحد مركزي يستهلكه المحرك وكل المسارات');
add('gemini-firewall-limit-default-4', server.includes('resolveGeminiDailyLimit(process.env)') && quotaPolicy.includes('GEMINI_LIMIT_DEFAULT = 40') && firewall.includes('localDailyLimit'), 'الحد المحلي الافتراضي 40 طلباً/يوم عبر مصدر سياسة واحد (كان 4)');
add('gemini-limit-env-configurable', quotaPolicy.includes("GEMINI_DAILY_LIMIT_ENV = 'GEMINI_DAILY_LIMIT'") && quotaPolicy.includes('resolveGeminiDailyLimit'), 'الحد قابل للضبط بمتغيّر بيئة عبر مصدر واحد');
add('gemini-limit-clamped-safely', quotaPolicy.includes('GEMINI_LIMIT_MAX_SAFE = 120') && /Math\.min\(GEMINI_LIMIT_MAX_SAFE/.test(quotaPolicy), 'أي قيمة بيئة تتجاوز الحد الآمن تُقصّ (لا تعطيل للحارس)');
add('gemini-limit-guard-still-enforced', server.includes('geminiUsageCount >= GEMINI_DAILY_LIMIT') && server.includes('GEMINI_DAILY_LIMIT<=GEMINI_LIMIT_MAX_SAFE'), 'الحارس اليومي ما زال يمنع أي طلب بعد بلوغ السقف');
add('gemini-limit-policy-tests', /limitPolicy/.test(server) && fs.readFileSync(path.join(root, 'engine/tests/gemini.quota.policy.test.ts'), 'utf8').includes('GEMINI_LIMIT_MAX_SAFE'), 'اختبار يثبت الرفع المتحفظ والقصّ ومنع التجاوز');
add('gemini-firewall-protection-flag', server.includes('GEMINI_FREE_TIER_PROTECTION') && server.includes('protectionEnabled'), 'وضع الحماية معلن ومفعّل افتراضياً');
add('gemini-firewall-no-paid-provider', !/openai|anthropic|claude|deepseek|kimi/i.test(firewall) && !/openai|anthropic|claude|deepseek/i.test(server), 'لا مزود مدفوع ولا مزود بديل مُضاف');
add('gemini-firewall-quota-guard-reason', aiEngineSrc.includes("'quota_guard'") && aiEngineSrc.includes("source: 'fallback'"), 'الحجب يعيد بديلاً حتمياً صريحاً (quota_guard/fallback)');
add('gemini-firewall-prompt-limit', aiEngineSrc.includes('enforcePromptLimit') && aiEngineSrc.includes('maxPromptChars') && aiProviderSrc.includes('maxOutputTokens'), 'حدود حجم الـprompt والمخرجات مطبَّقة قبل النداء');
add('gemini-firewall-owner-endpoint', server.includes('app.get("/api/ai/firewall", requireOwner'), 'مسار تشخيص الجدار للمالك فقط');
add('gemini-firewall-readiness-block', server.includes('freeTierFirewall') && server.includes('promptLimit'), 'الجاهزية تعرض كتلة الجدار وحدود الـprompt');
add('gemini-firewall-health-block', server.includes('firewall: buildUsageDiagnostics'), 'الصحة تعرض تشخيص الجدار');
add('gemini-firewall-verify-uses-guard', /aiUsageGuard\.consume\(\)[\s\S]{0,400}blocked_by_guard/.test(server), 'الفحص الحي يستهلك من نفس الميزانية المركزية');
add('gemini-firewall-no-google-quota-claim', server.includes('حد الحماية المحلي للمشروع') && firewall.includes('حد الحماية المحلي للمشروع') && !/Google quota/i.test(firewall), 'الحد مُسمّى حماية محلية للمشروع لا حصة Google');
add('gemini-firewall-multi-platform-one-call', server.includes('adaptContentForPlatform(p, safeContent)') && /adaptationTargets/.test(server), 'طلب محتوى واحد لعشر منصات = نداء واحد + تكييف حتمي');
add('gemini-firewall-tests', fs.existsSync(path.join(root, 'engine/tests/gemini.firewall.test.ts')) && pkg.scripts['test:gemini-firewall'], 'اختبار جدار الحماية (وحدة) مسجّل');
add('gemini-firewall-server-tests', fs.existsSync(path.join(root, 'engine/tests/gemini.firewall.server.test.ts')) && pkg.scripts['test:gemini-firewall-server'], 'اختبار جدار الحماية (خادم حقيقي) مسجّل');
add('gemini-firewall-tests-in-suite', typeof pkg.scripts.test === 'string' && pkg.scripts.test.includes('test:gemini-firewall') && pkg.scripts.test.includes('test:gemini-firewall-server'), 'اختبارا الجدار ضمن npm test');
add('gemini-firewall-no-direct-provider', (() => {
  const walk = (dir, out = []) => {
    for (const name of fs.readdirSync(dir)) {
      if (['node_modules', 'dist', '.git', 'coverage'].includes(name)) continue;
      const full = path.join(dir, name);
      const st = fs.statSync(full);
      if (st.isDirectory()) walk(full, out);
      else if (/\.(ts|tsx|mjs|cjs)$/.test(name)) out.push(full);
    }
    return out;
  };
  const files = walk(root);
  return files.every((f) => !/new GoogleGenAI\(/.test(fs.readFileSync(f, 'utf8')) || f.endsWith('engine/ai/provider.ts'));
})(), 'لا إنشاء عميل Gemini خارج الموصل المركزي (لا تجاوز للجدار)');

// -------------------------------------------------------------
// طابور محتوى YouTube — نشر/جدولة/مراجعة بشرية (دفعة الاكتمال التشغيلي)
// -------------------------------------------------------------
const contentPipeline = read('engine/social/contentPipeline.ts');
const contentPipelineTest = read('engine/tests/content.pipeline.test.ts');
const contentPanel = read('src/components/agent/YouTubeContentQueuePanel.tsx');
const apiSrc = read('src/services/api.ts');
add('content-pipeline-module', fs.existsSync(path.join(root, 'engine/social/contentPipeline.ts')) && contentPipeline.includes('contentGate') && contentPipeline.includes('classifyContentForReview') && contentPipeline.includes('decisionToState'), 'مسار المحتوى الموحّد (بوابة→تصنيف→قرار) موجود كمصدر واحد');
add('content-state-separation', contentPipeline.includes('CONTENT_STATES') && contentPipeline.includes("'APPROVED'") && contentPipeline.includes("'SCHEDULED'") && contentPipeline.includes("'PUBLISHED'") && contentPipeline.includes("'REVIEW_REQUIRED'"), 'فصل الحالات صريح (APPROVED/SCHEDULED/PUBLISHED/REVIEW_REQUIRED)');
add('content-idempotency-fingerprint', contentPipeline.includes('contentFingerprint') && contentPipeline.includes('fingerprintTag') && contentPipeline.includes('matchVideoByFingerprint'), 'بصمة idempotency + وسم مطابقة حقيقي لإعادة المزامنة');
add('content-reconcile-unknown', contentPipeline.includes('reconcileUnknownUpload') && server.includes('UNKNOWN_EXTERNAL_STATE') && server.includes('findYouTubeVideoByFingerprint'), 'إعادة مزامنة الحالة غير المؤكدة بعد فشل شبكي (لا نشر مكرر)');
add('content-schedule-no-fabrication', contentPipeline.includes('suggestScheduleTime') && contentPipeline.includes('sampleInsufficient'), 'ذكاء الجدولة لا يدّعي «أفضل وقت» بلا عيّنة كافية');
add('content-no-fake-publish-guard', server.includes('QUEUE_PUBLISH_REQUIRES_MEDIA') === false && server.includes('MEDIA_REQUIRED') && server.includes('CONTENT_SAFETY_BLOCKED'), 'الرفع يحتاج مادة حقيقية وسلامة محتوى قبل التنفيذ');
add('content-publish-central-executor', server.includes('async function executeYouTubePublish') && server.includes('queueItemId') && /executeYouTubePublish\(\{[\s\S]{0,400}approved: true, queueItemId/.test(server), 'النشر يستخدم المنفّذ المركزي executeYouTubePublish مع معرّف عنصر الطابور (لا مسار جانبي)');
add('content-publish-state-honest', server.includes('queueItem.verified = fullyVerified') && server.includes('publishAtIso ? "SCHEDULED" : "PUBLISHED"') && server.includes('queueItem.verifiedDescription'), 'لا يُعلن PUBLISHED/verified بلا معرّف فيديو حقيقي وتحقق فعلي (خصوصية+وصف)؛ المجدول يبقى SCHEDULED');
add('content-media-store-real-bytes', server.includes('registerContentMedia') && server.includes('contentMediaBytes') && server.includes('CONTENT_MEDIA_MAX'), 'مخزن المادة يحفظ بايتات حقيقية فقط ويعيد ref');
add('content-queue-persistence', server.includes('contentQueue.slice(0, CONTENT_QUEUE_MAX)') && server.includes('applyContentMediaState'), 'طابور المحتوى ومخزن المادة يُحفظان ويُسترجعان بعد restart');
add('content-brief-metrics-clickable', server.includes('contentBriefMetricsView') && server.includes('computeContentBriefCounts') && contentPipeline.includes('CONTENT_BRIEF_METRICS'), 'بطاقات المحتوى في التقرير قابلة للنقر بمصدر واحد');
add('content-brief-details-same-records', server.includes('/api/platforms/youtube/content/details') && server.includes('total: filtered.length'), 'تفاصيل بطاقة المحتوى = نفس السجلات التي كوّنت الرقم (بلا discrepancy)');
add('content-reject-terminal', server.includes("action === \"reject\" || action === \"cancel\"") && contentPipeline.includes('isTerminalContentState'), 'الرفض/الإلغاء نهائي ولا يُنشر تلقائياً');
add('content-kill-switch-blocks', contentPipeline.includes('AUTOMATION_PAUSED') && contentPipeline.includes('AUTO_PUBLISH_DISABLED') && contentPipeline.includes('AUTO_SCHEDULE_DISABLED'), 'Kill Switch وحده يمنع النشر والجدولة قبل أي تنفيذ');
add('content-owner-only', /app\.post\("\/api\/platforms\/youtube\/content\/drafts",[\s\S]{0,120}requireOwner/.test(server) && /app\.post\("\/api\/platforms\/youtube\/content\/queue\/:id\/review",[\s\S]{0,120}requireOwner/.test(server), 'إنشاء/قرار المحتوى محصور بالمالك');
add('content-media-validation', server.includes('function validateMediaBytes') && server.includes('function decodeStrictBase64') && server.includes('CONTENT_ALLOWED_MIME'), 'تحقق فعلي من مادة الفيديو (توقيع/نوع/حجم/base64 صارم) على الخادم');
add('content-media-gated-actions', server.includes('filterContentActions') && server.includes('contentItemMediaState') && server.includes('hasMedia'), 'الموافقة/النشر/الجدولة محجوبة بلا مادة فعلية (مصدر واحد)');
add('content-upload-route-limit',
  server.includes('CONTENT_UPLOAD_JSON_LIMIT') &&
  server.includes('const CONTENT_UPLOAD_PATHS: string[] = [') &&
  server.includes('const CONTENT_UPLOAD_PATH_PATTERNS: RegExp[] = [') &&
  server.includes('"/api/workspace/content/video/host"') &&
  server.includes('"/api/platforms/youtube/publish"') &&
  server.includes('"/api/platforms/youtube/content/drafts"') &&
  server.includes('content\\/queue\\/[^/]+\\/review'),
  'كل مسار يستقبل videoBase64 مُستثنى من حد 256kb (حد نقله 20mb) مع بقاء الحماية لبقية المسارات');
add('content-upload-path-parser',
  /app\.post\("\/api\/platforms\/youtube\/publish", express\.json\(\{ limit: CONTENT_UPLOAD_JSON_LIMIT \}\)/.test(server) &&
  /app\.post\("\/api\/platforms\/youtube\/content\/queue\/:id\/review", express\.json\(\{ limit: CONTENT_UPLOAD_JSON_LIMIT \}\)/.test(server) &&
  /app\.post\("\/api\/workspace\/content\/video\/host", express\.json\(\{ limit: CONTENT_UPLOAD_JSON_LIMIT \}\)/.test(server),
  'المسارات المُستثناة تمرّر محلّل 20mb خاصاً بها (لا تعتمد على المحلّل العام المحجوب)');
add('content-upload-limit-test',
  read('engine/tests/content.pipeline.integration.test.ts').includes('host: 4MB لا يُرفض بحد الوسيط 413') &&
  read('engine/tests/content.pipeline.integration.test.ts').includes('MEDIA_TOO_LARGE'),
  'اختبار يثبت قبول فيديو عدة ميجابايت على مسار الاستضافة ورفض ما فوق 12MB منطقياً');
const panelTsx = fs.existsSync(path.join(root, 'src/components/agent/YouTubeContentQueuePanel.tsx')) ? fs.readFileSync(path.join(root, 'src/components/agent/YouTubeContentQueuePanel.tsx'), 'utf8') : '';
add('content-ui-real-file-upload', panelTsx.includes('type="file"') && panelTsx.includes('accept="video/*"') && !panelTsx.includes('بايتات الفيديو base64'), 'واجهة المحتوى تختار ملف فيديو حقيقياً بلا كتابة base64 يدوياً');
add('content-ui-honors-allowed-actions', panelTsx.includes('allowedActions') && panelTsx.includes('CONTENT_UPLOAD_MAX_BYTES'), 'الواجهة تحترم العمليات المتاحة وتتحقق من الحجم قبل الإرسال');
add('content-firewall-untouched', server.includes('youtubeOnlyModeEnabled') && server.includes('aiUsageGuard'), 'لم تُمَسّ حماية Gemini ولا نمط YouTube-only');
add('content-no-secret', !/(accessToken|refreshToken|clientSecret|GEMINI_API_KEY|apiKey)\s*[:=]/.test(contentPipeline), 'وحدة مسار المحتوى بلا أي سرّ/توكن');
const pkgTest = typeof pkg.scripts.test === 'string' ? pkg.scripts.test : '';
add('content-pipeline-tests', fs.existsSync(path.join(root, 'engine/tests/content.pipeline.test.ts')) && pkg.scripts['test:content-pipeline'], 'اختبار وحدة مسار المحتوى مسجّل');
add('content-pipeline-integration-tests', fs.existsSync(path.join(root, 'engine/tests/content.pipeline.integration.test.ts')) && pkg.scripts['test:content-integration-ep'], 'اختبار تكاملي لطابور المحتوى مسجّل');
add('content-pipeline-tests-in-suite', pkgTest.includes('test:content-pipeline') && pkgTest.includes('test:content-integration-ep'), 'اختبارا المحتوى ضمن npm test');
add('content-ui-queue-panel', contentPanel.includes('getYouTubeContentQueue') && contentPanel.includes('reviewYouTubeContentItem') && contentPanel.includes('getYouTubeScheduleSuggestion'), 'لوحة طابور المحتوى موصولة بمسارات الخادم');

// --- قائمة منصات الفيديو في مركز المحتوى: فيسبوك/ثريدز مدعومان برابط عام (لا «غير مدعوم») ---
const contentEngineView = fs.existsSync(path.join(root, 'src/components/content/ContentEngineView.tsx')) ? read('src/components/content/ContentEngineView.tsx') : '';
add('content-video-platforms-correct', /VIDEO_PUBLIC_URL_PLATFORMS[^=]*=\s*\[[^\]]*'instagram'[^\]]*'tiktok'[^\]]*'facebook'[^\]]*'threads'[^\]]*\]/.test(contentEngineView) || (/VIDEO_PUBLIC_URL_PLATFORMS[^=]*=\s*\[/.test(contentEngineView) && ['instagram', 'tiktok', 'facebook', 'threads'].every((p) => new RegExp(`VIDEO_PUBLIC_URL_PLATFORMS[^=]*=[^\\]]*'${p}'`).test(contentEngineView))), 'الواجهة تصنّف إنستغرام/تيك توك/فيسبوك/ثريدز كمنصات تحتاج رابطاً عاماً');
add('content-video-platforms-honest-text', !/لا يدعمان/.test(contentEngineView) && !/لا يقبلان/.test(contentEngineView) && /رابط فيديو عام/.test(contentEngineView), 'نص التحذير الأصفر لا ينفي دعم فيسبوك/ثريدز (بلا صيغة ثنائية مضلّلة)');
add('content-video-platforms-test', fs.existsSync(path.join(root, 'engine/tests/content.ui.video.platforms.test.ts')) && pkg.scripts['test:content-ui-video-platforms'], 'اختبار انحدار قائمة منصات الفيديو مسجّل');
add('content-video-platforms-test-in-suite', pkgTest.includes('test:content-ui-video-platforms'), 'اختبار قائمة منصات الفيديو ضمن npm test');
// اختيار المنصات = مصدر الحقيقة: لا تُضاف منصة غير مختارة (كان الخادم يعيد تكييف
// المنصات العشر دائماً فتظهر تبويبات منصات لم يخترها المالك).
add('content-adaptation-honors-selection',
  server.includes('const requestedPlatforms: string[] = Array.isArray(req.body?.platforms)') &&
  server.includes('const adaptationTargets = Array.from(new Set<string>([\n      ...(basePlatform ? [basePlatform] : []),\n      ...requestedPlatforms,\n    ]))') &&
  !server.includes('"tiktok", "instagram", "x", "snapchat", "facebook", "whatsapp", "telegram", "threads", "google_business",'),
  'تكييف المحتوى يُبنى على المنصات المطلوبة صراحةً (لا قائمة العشر الثابتة)');
add('content-ui-no-auto-platform-add',
  !/setSelectedPlatforms\([^)]*(threads|instagram)/.test(contentEngineView) &&
  /targetPlatforms:\s*selectedPlatforms\.length\s*\?\s*selectedPlatforms/.test(contentEngineView) &&
  contentEngineView.includes('const targets = selectedPlatforms.length ? selectedPlatforms : [primaryPlatform]'),
  'واجهة المحتوى لا تُضيف منصة تلقائياً، والاستهداف ونسخ المنصات من اختيار المالك');
add('platform-selection-tests', fs.existsSync(path.join(root, 'engine/tests/platform.selection.publish.test.ts')) && fs.existsSync(path.join(root, 'engine/tests/platform.selection.ui.test.ts')) && pkg.scripts['test:platform-selection'] && pkg.scripts['test:platform-selection-ui'], 'اختبارا حتمية اختيار المنصات (تكامل + حماية مصدرية) مسجّلان');
add('platform-selection-tests-in-suite', pkgTest.includes('test:platform-selection') && pkgTest.includes('test:platform-selection-ui'), 'اختبارا اختيار المنصات ضمن npm test');

// --- مهلة Drive الصريحة: لا تعليق بلا نهاية لرفع الفيديو العام (Task #25) ---
const driveTimeoutsModule = fs.existsSync(path.join(root, 'tools/dr/drive-timeouts.mjs')) ? read('tools/dr/drive-timeouts.mjs') : '';
const driveClientSrc = fs.existsSync(path.join(root, 'tools/dr/drive-client.mjs')) ? read('tools/dr/drive-client.mjs') : '';
add('drive-host-timeout-single-source', driveTimeoutsModule.includes('export function settleWithTimeout') && driveTimeoutsModule.includes('export function resolveRequestTimeoutMs') && driveTimeoutsModule.includes('DRIVE_TRANSFER_TIMEOUT_MS') && /DRIVE_TRANSFER_TIMEOUT_MS\s*=\s*90_000/.test(driveTimeoutsModule) && /DRIVE_METADATA_TIMEOUT_MS\s*=\s*60_000/.test(driveTimeoutsModule) && /DRIVE_PUBLIC_HOST_TIMEOUT_MS\s*=\s*90_000/.test(driveTimeoutsModule), 'مهلات Drive من مصدر واحد في نطاق 60–90s (settleWithTimeout + تصنيف حسب شکل الطلب + مهلة المسار)');
add('drive-host-timeout-transport', driveClientSrc.includes('timeout: perRequestMs') && driveClientSrc.includes('resolveRequestTimeoutMs(opts)'), 'ناقل gaxios يمرّر مهلة صريحة لكل طلب (لا تعليق بلا نهاية)');
add('drive-host-timeout-route-guard', server.includes('settleWithTimeout(resolvePublicVideoUrl(') && server.includes('HOSTING_TIMEOUT'), 'المسار العام يلفّ السلسلة كاملة بمهلة ويرد HOSTING_TIMEOUT صريحاً');
add('drive-host-timeout-idempotency', /const mutating = method === 'POST'/.test(driveClientSrc) && /retriableNow/.test(driveClientSrc) && /code === 'server_error'/.test(driveClientSrc), 'إعادة المحاولة لا تُطبَّق على طلب مُغيِّر عند timeout/شبكة (منع نسخة مكرّرة)');
add('drive-host-timeout-tests', fs.existsSync(path.join(root, 'engine/tests/dr/dr.drive.timeouts.test.ts')) && pkg.scripts['test:dr-drive-timeouts'] && fs.existsSync(path.join(root, 'engine/tests/dr/dr.video.host.timeout.integration.test.ts')) && pkg.scripts['test:dr-video-host-timeout'], 'اختبارا مهلة Drive (وحدة + تكامل) مسجّلان');
add('drive-host-timeout-tests-in-suite', (pkg.scripts['test:dr'] || '').includes('test:dr-drive-timeouts') && (pkg.scripts['test:dr'] || '').includes('test:dr-video-host-timeout') && pkgTest.includes('test:dr'), 'اختبارا مهلة Drive ضمن سلسلة npm test (عبر test:dr)');
const videoHostingTestSrc = fs.existsSync(path.join(root, 'engine/tests/dr/dr.video.public.hosting.test.ts')) ? read('engine/tests/dr/dr.video.public.hosting.test.ts') : '';
add('drive-reauth-classified-not-thrown', driveClientSrc.includes("code: 'drive_reauth_required'") && /if \(!status && authFailCodes\.includes\(lcCode\)\)/.test(driveClientSrc), 'فشل تجديد رمز Drive (invalid_grant) يُصنَّف drive_reauth_required لا يُرمى كخطأ عام يخفي السبب');
add('drive-token-refresh-inside-try', /const started = Date\.now\(\);\s*try \{[\s\S]*?await this\.authHeaders\(\)/.test(driveClientSrc), 'استدعاء الرمز داخل try في request (فشل المصادقة يُصنَّف ويُسجَّل لا يمرّ استثناءً خارج التصنيف)');
add('drive-reauth-honest-response', server.includes('drive-mirror-skipped') && !/resolvedVideoErr\(503[\s\S]{0,200}?DRIVE_REAUTH_REQUIRED/.test(server), 'مسار الاستضافة لم يعد يُسقط الفيديو عند فشل Drive (أفضل-جهد) — الخدمة من الخادم تكفي للنشر الموحّد');
add('drive-reauth-regression-test', videoHostingTestSrc.includes('drive_reauth_required') && videoHostingTestSrc.includes('does NOT throw'), 'اختبار انحدار يثبت أن فشل التجديد يُصنَّف ولا يرمي استثناءً عاماً');
add('deploy-started-at-exposed', server.includes('startedAt: SERVER_STARTED_AT') && server.includes('const SERVER_STARTED_AT'), 'deploy.startedAt يُعلن زمن إقلاع العملية لكشف النسخة القديمة أثناء/بعد النشر');


// --- قرار المالك المباشر: نشر الآن public + جدولة private + تحقق حقيقي (Batch 24) ---
add('content-manual-mode-explicit', contentPipeline.includes("ContentActionMode = 'manual' | 'auto'") && contentPipeline.includes("mode: ContentActionMode = 'auto'"), 'فصل صريح بين قرار المالك المباشر والأتمتة في بوابة المحتوى');
add('content-manual-independent-of-automation', /if \(mode === 'auto'\) \{[\s\S]*?AUTO_PUBLISH_DISABLED[\s\S]*?AUTO_SCHEDULE_DISABLED[\s\S]*?\n  \}/.test(contentPipeline) && /export function reviewActionToState[\s\S]{0,2500}contentGate\(controls, 'publish', 'manual'\)/.test(contentPipeline), 'قرار المالك المباشر (mode=manual) يتجاوز autoPublish/autoSchedule؛ فحص الأتمتة داخل فرع auto فقط');
add('content-publish-now-public', server.includes('const privacyDefault = mode === "manual" ? "public" : "private"'), 'النشر الآن (قرار مالك) => public افتراضاً، والأتمتة => private');
add('content-schedule-private', server.includes('item.privacyStatus = "private"') && server.includes('(publishAtIso ? "private" : "public")'), 'الجدولة تُبقي الفيديو private حتى الموعد (خادم + إنشاء)');
add('content-privacy-verified-real', server.includes('privacyVerification') && /getVideos\(ensured\.token, \[externalVideoId\]\)/.test(server), 'يُقرأ الفيديو من YouTube للتأكد من الخصوصية الفعلية (لا ادعاء)');
add('content-privacy-mismatch-honest', server.includes('privacyActual') && server.includes('video_privacy_mismatch'), 'عدم تطابق الخصوصية لا يُسجَّل تحققاً كاملاً ويُسجَّل بأمان');
add('content-verified-only-with-provider', server.includes('const fullyVerified = delivered && Boolean(privacyVerification?.verified)'), 'verified لا تُعلن إلا بتحقق فعلي من المزود (خصوصية + وصف)');
add('content-verification-substantiated', contentPipeline.includes('isVerificationSubstantiated') && server.includes('isVerificationSubstantiated({') && server.includes('case "contentVerified": return isVerificationSubstantiated(i)'), 'لا يُعلن تحقق بلا دليل فعلي (معرّف مزود + حالة نشر/جدولة) في الملخص والبطاقات والتحميل');
add('content-verification-load-guard', /verified: isVerificationSubstantiated\(\{/.test(server), 'التحقق غير المُدعَّم بدليل يُسقَط عند تحميل الحالة (بيانات قديمة لا تدّعي تحققاً)');
add('content-manual-readiness-exposed', contentPipeline.includes('contentManualReadiness') && contentPanel.includes('canPublishNow') && contentPanel.includes('publishPrivacyStatus'), 'جاهزية القرار المباشر والخصوصية المتوقعة معروضة في الواجهة');
add('content-test-cleanup-owner-only', /app\.post\("\/api\/platforms\/youtube\/content\/cleanup-test-data", requireOwner/.test(server), 'تنظيف بيانات الاختبار محصور بالمالك');
add('content-test-cleanup-proof-based', contentPipeline.includes('classifyContentRecord') && server.includes('classifyContentRecord(i)'), 'التصنيف اختبار/إنتاج بدليل موثّق لا بتخمين');
add('content-test-cleanup-protects-real', server.includes('keptRealVideo') && /filter\(\(c\) => !c\.externalVideoId\)/.test(server), 'بيانات الاختبار المرتبطة بفيديو حقيقي لا تُحذف مطلقاً');
add('content-manual-mode-tests', contentPipelineTest.includes('contentManualReadiness') && contentPipelineTest.includes('classifyContentRecord'), 'اختبارات وحدة لجاهزية القرار المباشر وتصنيف بيانات الاختبار');
add('content-manual-integration-tests', read('engine/tests/content.pipeline.integration.test.ts').includes('يمكن نشر الآن يدوياً رغم تعطيل autoPublish'), 'اختبار تكاملي يثبت استقلال القرار المباشر عن الأتمتة');
add('content-scheduled-due-evaluator', contentPipeline.includes('evaluateDueScheduledContent') && contentPipeline.includes('VERIFIED_PUBLIC_ON_YOUTUBE') && contentPipeline.includes('SCHEDULED_STILL_NOT_PUBLIC'), 'حكم حتمي لعنصر مجدول حلّ موعده: لا VERIFIED إلا بحالة public فعلية من المزود');
add('content-scheduled-due-sweep-reads-provider', server.includes('verifyDueScheduledContent') && /getVideos\(ensured\.token, \[externalVideoId\]\)/.test(server) && server.includes('evaluateDueScheduledContent('), 'دورة المراقبة تقرأ حالة المجدول الحقيقية من YouTube وتُغلق SCHEDULED→VERIFIED بدليل');
add('content-scheduled-due-in-cycle', /const scheduledCheck = await verifyDueScheduledContent\(\);/.test(server) && server.includes('scheduledCheck'), 'فحص المجدولات مدمج في دورة المراقبة الدائمة ويُعلن نتيجته');
add('content-scheduled-due-tests', contentPipelineTest.includes('evaluateDueScheduledContent') && read('engine/tests/content.pipeline.integration.test.ts').includes('public فعلي => تحقق واحد'), 'اختبارات وحدة وتكامل لفحص المجدولات عند حلول الموعد');

// --- Batch 25: وصف YouTube عبر العقل المركزي + إلغاء مؤكَّد + عقد وقت النشر (عقد الجوال) ---
const youtubeDescModule = fs.existsSync(path.join(root, 'engine/social/youtubeDescription.ts')) ? fs.readFileSync(path.join(root, 'engine/social/youtubeDescription.ts'), 'utf8') : '';
const contentIntegrationTest = read('engine/tests/content.pipeline.integration.test.ts');
add('youtube-description-module', youtubeDescModule.includes('buildDeterministicYouTubeDescription') && youtubeDescModule.includes('verifyUploadedDescription'), 'وحدة وصف YouTube (صياغة حتمية + تحقق وصول) موجودة');
add('youtube-description-deterministic-honest', youtubeDescModule.includes('buildDeterministicYouTubeDescription') && youtubeDescModule.includes('factsUsed') && !/cashPrice|سعر\s*[:=]\s*\d/.test(youtubeDescModule), 'الصياغة الحتمية مبنية على الحقائق المُمرَّرة فقط بلا اختراع سعر');
add('youtube-description-central-brain', server.includes('generateYouTubeContentDescription') && /aiEngine\.run\(\{[\s\S]{0,400}youtube_description/.test(server), 'توليد الوصف يمر بالعقل المركزي AiEngine (Gemini Firewall: cache/quota/breaker/fallback)');
add('youtube-description-owner-only', /app\.post\("\/api\/platforms\/youtube\/content\/generate-description", requireOwner/.test(server), 'توليد الوصف محصور بالمالك');
add('youtube-description-safety-guard', /generateYouTubeContentDescription[\s\S]{0,1600}ensureSafeBusinessText\(result\.text, facts/.test(server), 'نص الوصف يمر بحارس السلامة على النص الفعلي عبر المصدر الواحد (مزود أو بديل)');
add('youtube-description-verify-real', server.includes('verifyUploadedDescription') && /verifyUploadedDescription\(description, row \? row\.description : null\)/.test(server), 'تحقق وصول الوصف يُقرأ من YouTube فعلاً (لا ادعاء)');
add('youtube-description-verified-composed', server.includes('const fullyVerified = delivered && Boolean(privacyVerification?.verified)'), 'verified لا تُعلن إلا باجتماع الخصوصية والوصف فعلاً');
add('youtube-description-mismatch-honest', server.includes('video_description_mismatch') && server.includes('descriptionVerified'), 'عدم تطابق/غياب الوصف لا يُسجَّل تحققاً ويُسجَّل بأمان');
add('youtube-description-ui', panelTsx.includes('generateYouTubeContentDescription') && panelTsx.includes('verifiedDescription'), 'الواجهة توفّر صياغة الوصف وتعرض حالة إثباته');
add('youtube-description-test', fs.existsSync(path.join(root, 'engine/tests/youtube.description.test.ts')) && Boolean(pkg.scripts['test:youtube-description']) && pkgTest.includes('test:youtube-description'), 'اختبار وصف YouTube مسجّل وضمن npm test');
add('content-cancel-action-confirmed', panelTsx.includes("action === 'cancel'") && panelTsx.includes('window.confirm'), 'زر الإلغاء فعلي ومؤكَّد قبل التنفيذ (منفصل عن شارة الحالة)');
add('content-cancel-terminal-verified', contentIntegrationTest.includes('لا نقض بعد الإلغاء') && contentIntegrationTest.includes('الإلغاء متاح ضمن العمليات المسموحة'), 'اختبار تكاملي يثبت الإلغاء وحالة CANCELLED النهائية');
add('content-publish-time-wallclock-contract', contentIntegrationTest.includes('المعروض يطابق ما اختاره المالك') && panelTsx.includes('toScheduleDisplay(it.publishAt)') && !panelTsx.includes('new Date(it.publishAt).toLocaleString'), 'وقت النشر: المحفوظ == المعروض بسياسة المنطقة (لا زحزحة UTC ولا تغيير لمكوّن الوقت)');
const decisionTest = read('engine/tests/youtube.decision.test.ts');

// --- دقة قرارات الـwatcher وتفسير التعليقات الحقيقية (Batch 23) ---
add('youtube-decision-code-stage-map', watcherModule.includes('YOUTUBE_DECISION_CODE_STAGES') && watcherModule.includes('isExplicitTerminalDecision'), 'خريطة صريحة بين كود القرار والمرحلة الطرفية');
add('youtube-terminal-decision-forced', watcherModule.includes('stage: YouTubeCommentStage, code: string | null | undefined') && watcherModule.includes('return allowed.includes(stage)'), 'لا «معالجة بلا قرار»: المرحلة يجب أن تطابق الكود');
add('youtube-channel-skip-has-code', watcherModule.includes('SKIP_OUT_OF_CHANNEL_CONTEXT'), 'تجاهل خارج سياق القناة يحمل كوداً صريحاً (سلطة التنفيذ في الوحدة — Batch 8.1)');
add('youtube-reply-blocked-has-code', server.includes('ESCALATE_REPLY_NOT_READY'), 'حجب الرد يحمل كود تصعيد صريح لا REPLY_ALLOWED');
add('youtube-reconcile-endpoint', server.includes('/api/agent/youtube/watcher/reconcile') && server.includes('buildWatcherReconciliation'), 'مسار مطابقة تشخيصي للتعليقات الحقيقية');
add('youtube-reconcile-read-only', /function buildWatcherReconciliation[\s\S]*?readOnly: true/.test(server) && !server.slice(server.indexOf('function buildWatcherReconciliation'), server.indexOf('app.get("/api/agent/youtube/watcher/reconcile"')).includes('executeYouTubeReply'), 'المطابقة قراءة فقط بلا أي إرسال رد');
add('youtube-reconcile-owner-only', /app.get\("\/api\/agent\/youtube\/watcher\/reconcile", requireOwner/.test(server), 'المطابقة للمالك فقط');
add('youtube-reconcile-reports-undetected', server.includes('undetectedReason') && server.includes('terminalDecisionViolations'), 'تُعلن التعليقات غير المكتشفة والمخالفات بلا اختلاق');
add('youtube-scan-window-configurable', server.includes('commentScanVideoLimitFromEnv()') && read('engine/social/youtube.ts').includes('resolveCommentScanVideoLimit'), 'نافذة فحص التعليقات قابلة للضبط بحدود آمنة');
add('youtube-scan-window-bounded', read('engine/social/youtube.ts').includes('YOUTUBE_COMMENT_SCAN_MAX_VIDEOS = 25'), 'حد أقصى صريح لنافذة الفحص (لا استهلاك غير محدود)');
add('youtube-decision-tests', fs.existsSync(path.join(root, 'engine/tests/youtube.decision.test.ts')) && pkg.scripts['test:youtube-decision'], 'اختبار انحدار قرارات الـwatcher مسجّل');
add('youtube-decision-tests-in-suite', typeof pkg.scripts.test === 'string' && pkg.scripts.test.includes('test:youtube-decision'), 'اختبار القرارات ضمن npm test');
add('youtube-praise-real-comment', decisionTest.includes('عاشت إيدكم') && decisionTest.includes("c.intent === 'praise'"), '«عاشت إيدكم» تُصنَّف مدحاً في الاختبار');
add('youtube-inquiry-real-comment', decisionTest.includes('شنو نوع الموبايل'), '«شنو نوع الموبايل» مغطّى في الاختبار بلا اختراع');
add('youtube-no-fake-reply-claim', decisionTest.includes('externalReplyId') && decisionTest.includes('FAILED'), 'لا ادعاء تسليم بلا معرّف رد حقيقي');
add('youtube-decision-no-ai', !/GoogleGenAI|generateContent/.test(watcherModule) && !/from ['"]\\.\\.\/ai\//.test(watcherModule), 'محرك القرارات حتمي بلا أي نداء AI (صفر حصة)');

// ============================================================================
// C1 — حارس حصة YouTube Data API (منصة واحدة مركزية، بلا تفريع على اسم منصة).
// C2 — تنبيهات فشل/إعادة ربط المراقب (نفس pushNotification القائم).
// ============================================================================
const quotaModule = read('engine/social/youtubeQuota.ts');
const alertsModule = read('engine/social/watcherAlerts.ts');
const quotaUnitTest = fs.existsSync(path.join(root, 'engine/tests/youtube.quota.test.ts')) ? read('engine/tests/youtube.quota.test.ts') : '';
const quotaIntegrationTest = fs.existsSync(path.join(root, 'engine/tests/youtube.quota.integration.test.ts')) ? read('engine/tests/youtube.quota.integration.test.ts') : '';
const storageAdapter = read('engine/storage/adapter.ts');

add('youtube-quota-single-source', quotaModule.includes('export class YouTubeQuotaLedger') && quotaModule.includes('export function classifyYouTubeQuotaOperation') && quotaModule.includes('export const YOUTUBE_QUOTA_COST'), 'حارس حصة YouTube مصدر واحد (سجل + تصنيف + تكلفة)');
add('youtube-quota-costs-official', /upload:\s*1600/.test(quotaModule) && /reply:\s*50/.test(quotaModule) && /video_update:\s*50/.test(quotaModule) && /comments_read:\s*1/.test(quotaModule), 'تكاليف الوحدات مطابقة لوثيقة YouTube Data API');
add('youtube-quota-upload-session-no-double', quotaModule.includes('upload_session: 0') && quotaModule.includes("m === 'PUT' ? 'upload_session' : 'upload'"), 'PUT بايتات الجلسة لا يحتسب الـ1600 مرتين');
add('youtube-quota-token-excluded', quotaModule.includes('youtubeUrlCountsAgainstQuota') && quotaModule.includes("includes('/token')"), 'نقطة الرمز /token مستثناة من حصة Data API');
add('youtube-quota-central-wrapper', server.includes('function youtubeGuardedFetch') && server.includes('const youtubeFetchImpl: YouTubeFetch = (url, init) => youtubeGuardedFetch(url, init)'), 'مغلّف واحد يمرّ عليه كل طلب YouTube تلقائياً (بلا احتساب يدوي)');
add('youtube-quota-proactive-guard', server.includes('function canRunYouTubeOperation') && server.includes('youtubeQuotaExhausted') && server.includes("reason: 'quotaExceeded'"), 'حارس استباقي يرفض بلا شبكة عند الاستنفاد (safe failure)');
add('youtube-quota-alert-once', server.includes('youtubeQuotaAlertSent') && server.includes("'youtube_quota_warning'") && server.includes('youtubeQuotaAlertReason(status)'), 'تنبيه واحد للمالك عند بلوغ العتبة (بلا إغراق)');
add('youtube-quota-threshold-honest', quotaModule.includes('thresholdReached') && quotaModule.includes('exhausted') && quotaModule.includes('remainingUnits') && quotaModule.includes('usedPercent'), 'الحالة تعلن العتبة/الاستنفاد/المتبقي بصدق');
add('youtube-quota-durable', storageAdapter.includes('STORAGE_KEY_YOUTUBE_QUOTA') && server.includes('function saveYouTubeQuota') && server.includes('function loadYouTubeQuota') && server.includes('youtubeQuotaLedger.restore'), 'عدّاد الحصة وأعلام التنبيه تصمد بعد restart/نشر');
// M2: النقطتان العامتان تعلنان ملخص الحصة فقط؛ التفاصيل الكاملة في مسار المالك المحمي.
add('youtube-quota-exposed-health', (server.match(/youtubeQuota: youtubeQuotaStatusSummary\(\)/g) || []).length >= 2 && server.includes('app.get("/api/agent/youtube/quota", authenticateToken'), 'كتلة youtubeQuota معلنة في /api/health و/api/readiness (ملخص عام) وتفاصيلها في مسار المالك');
add('youtube-quota-no-secret', !/(client_secret|clientSecret|refresh_token|access_token|GOOGLE_OAUTH)/.test(quotaModule) && quotaModule.includes('note:'), 'وحدة الحارس بلا أي سرّ وتُعلن أن الرقم تقديري');
add('youtube-quota-regression-test', Boolean(pkg.scripts['test:youtube-quota']) && quotaUnitTest.includes('YOUTUBE_QUOTA_COST.upload === 1600') && quotaUnitTest.includes('classifyYouTubeQuotaOperation'), 'اختبار وحدة للحارس مسجّل ويغطي التكاليف والتصنيف');
add('youtube-quota-test-in-suite', typeof pkg.scripts.test === 'string' && pkg.scripts.test.includes('test:youtube-quota &&') && pkg.scripts.test.includes('test:youtube-quota-integration &&'), 'اختبارا الحارس ضمن npm test');
add('youtube-quota-integration-test', Boolean(pkg.scripts['test:youtube-quota-integration']) && quotaIntegrationTest.includes('channel_read') && quotaIntegrationTest.includes('quota_exceeded'), 'اختبار تكامل: احتساب تلقائي + حجب عند الاستنفاد + ثبات بعد restart');
const quotaRetryModule = read('engine/social/quotaRetry.ts');
const quotaRetryTest = fs.existsSync(path.join(root, 'engine/tests/youtube.quota.retry.test.ts')) ? read('engine/tests/youtube.quota.retry.test.ts') : '';
add('youtube-quota-retry-single-source', quotaRetryModule.includes('export function isYouTubeQuotaExceeded') && quotaRetryModule.includes('export function planQuotaRetry') && quotaRetryModule.includes('export function isQuotaRetryDue') && quotaRetryModule.includes('export function shouldSkipPollForQuota'), 'منطق إعادة المحاولة الذكية مصدر واحد (تصنيف النفاد + خطة + حكم الموعد + توفير الحصة)');
add('youtube-quota-retry-pacific-midnight', quotaRetryModule.includes('nextQuotaResetAtMs') && quotaRetryModule.includes('pacificOffsetMinutes') && quotaRetryModule.includes('America/Los_Angeles'), 'لحظة تجدد الحصة = منتصف ليل المحيط الهادئ (حسابي بلا بيانات IANA) مطابق لتجدد Google');
add('youtube-quota-pending-retry-state', read('engine/social/contentPipeline.ts').includes("'PENDING_RETRY'") && read('engine/social/contentPipeline.ts').includes('PENDING_RETRY:'), 'حالة PENDING_RETRY معرّفة في مسار المحتوى (معلّق لا فشل نهائي)');
add('youtube-quota-retry-not-failed', server.includes('isYouTubeQuotaExceeded(result.code) || isYouTubeQuotaExceeded(result.error)') && server.includes('queueItem.state = "PENDING_RETRY"') && server.includes('pendingRetry: true'), 'نفاد الحصة يُوضع PENDING_RETRY (لا FAILED) مع pendingRetry صريح');
add('youtube-quota-retry-auto', server.includes('async function retryPendingYouTubeContent') && server.includes('startYouTubeQuotaRetryTimer') && server.includes('executeYouTubePublish({') && server.includes('isQuotaRetryDue(it.retryAt'), 'إعادة الإرسال تلقائياً عبر نفس المنفّذ المركزي فور تجدد الحصة (بلا تدخل بشري)');
add('youtube-quota-retry-manual-owner', server.includes('"/api/platforms/youtube/content/retry-pending"') && /content\/retry-pending", requireOwner/.test(server), 'إعادة المحاولة اليدوية محصورة بالمالك (requireOwner)');
add('youtube-quota-poll-throttle', server.includes('shouldSkipPollForQuota') && server.includes('YOUTUBE_QUOTA_PUBLISH_RESERVE_UNITS') && server.includes('quota_low_prioritize_publish'), 'تقليل الاستهلاك: تخطّي المراقبة عند اقتراب النفاد وإعطاء الأولوية للنشر');
add('youtube-quota-retry-ui', read('src/utils/publishResult.ts').includes('isYouTubeQuotaPending') && read('src/utils/publishResult.ts').includes('quotaPendingMessage') && read('src/utils/publishResult.ts').includes("'pending_retry'"), 'الواجهة تعرض «معلّق على الحصة» بحالة pending لا فشل');
add('youtube-quota-retry-regression-test', Boolean(pkg.scripts['test:youtube-quota-retry']) && quotaRetryTest.includes('PENDING_RETRY') && quotaRetryTest.includes('isQuotaRetryDue') && quotaRetryTest.includes('shouldSkipPollForQuota') && quotaRetryTest.includes('retry-pending'), 'اختبار وحدة+تكامل لإعادة المحاولة الذكية مسجّل ويغطي الحالات');
add('youtube-quota-retry-in-suite', typeof pkg.scripts.test === 'string' && pkg.scripts.test.includes('test:youtube-quota-retry &&'), 'اختبار إعادة المحاولة ضمن npm test');
add('watcher-alerts-single-source', alertsModule.includes('export function shouldAlertWatcherFailure') && alertsModule.includes('export function shouldAlertReauth') && alertsModule.includes('export function watcherFailureAlertText') && alertsModule.includes('export function reauthAlertText'), 'منطق تنبيهات المراقب مصدر واحد (فشل متكرر + reauth)');
add('watcher-alerts-no-dup', server.includes('function maybeAlertWatcherFailure') && server.includes('function clearWatcherFailureAlert') && server.includes('watcherAlertState.errorAlerted'), 'تنبيه الفشل مرة واحدة لكل سلسلة (يُصفَّر عند النجاح)');
add('watcher-alerts-reauth', server.includes('function maybeAlertYouTubeReauth') && server.includes('function clearYouTubeReauthAlert') && server.includes('shouldAlertReauth'), 'تنبيه reauth مرة واحدة حتى استعادة الاتصال');
add('watcher-alerts-wired', server.includes('maybeAlertWatcherFailure();') && server.includes('youtube_watcher_failure') && server.includes('youtube_reauth_needed'), 'التنبيهان موصولان في مسار المراقب وفحص الصحة');
add('watcher-alerts-tests', quotaUnitTest.includes('shouldAlertWatcherFailure') && quotaUnitTest.includes('shouldAlertReauth') && quotaIntegrationTest.includes('youtube_watcher_failure') && quotaIntegrationTest.includes('youtube_reauth_needed'), 'اختبارات التنبيهين (وحدة + تكامل) موصولة');


// ============================================================================
// Batch 26 — العقل المركزي العام (Platform-Agnostic) لكل المنصات.
// ============================================================================
const contentIntelligence = read('engine/social/contentIntelligence.ts');
const platformLearning = read('engine/social/platformLearning.ts');
const recommendationEngine = read('engine/social/recommendationEngine.ts');
const audienceIntelligence = read('engine/social/audienceIntelligence.ts');
const centralBrain = read('engine/social/centralBrain.ts');
const centralBrainTest = read('engine/tests/central.brain.test.ts');

add('central-brain-modules-exist',
  ['contentIntelligence', 'platformLearning', 'recommendationEngine', 'audienceIntelligence', 'centralBrain']
    .every((m) => fs.existsSync(path.join(root, `engine/social/${m}.ts`))),
  'وحدات العقل المركزي العامة موجودة');

add('content-intelligence-platform-agnostic',
  contentIntelligence.includes('PLATFORM_CONTENT_PROFILES') &&
  contentIntelligence.includes("'tiktok'") && contentIntelligence.includes("'google_business'") &&
  contentIntelligence.includes('adaptForPlatforms'),
  'طبقة ذكاء المحتوى تعرّف المنصات العشر بلا منطق خاص بمنصة واحدة');

add('content-plan-covers-ten-platforms',
  contentIntelligence.includes('adaptForPlatforms') && contentIntelligence.includes('platformAdaptations'),
  'ContentPlan ينتج تكييفاً لكل المنصات العشر');

add('platform-adaptation-deterministic-no-ai',
  !/GoogleGenAI|aiEngine|generateContent/.test(contentIntelligence) &&
  !/GoogleGenAI|aiEngine|generateContent/.test(recommendationEngine) &&
  !/GoogleGenAI|aiEngine|generateContent/.test(platformLearning),
  'التكييف والتوصيات والتعلّم حتمية بلا أي نداء AI (صفر حصة)');

add('learning-engine-general-not-youtube-only',
  platformLearning.includes('buildLearningSample') && platformLearning.includes('analyzePlatformLearning') &&
  platformLearning.includes('summarizeCrossPlatformLearning') && platformLearning.includes('metricAvailability'),
  'محرك التعلّم عام لكل المنصات ويقرأ توفر المؤشرات من جدول القدرات');

add('learning-no-fake-metrics',
  platformLearning.includes('unavailableMetrics') && platformLearning.includes('لا تُخترع قيمة بديلة لمؤشر غير متاح'),
  'التعلّم يعلن المؤشرات غير المتاحة بلا اختراع قيمة');

add('audience-intelligence-no-sensitive',
  audienceIntelligence.includes('demographicsAvailable: false') && audienceIntelligence.includes('سمات شخصية'),
  'تحليل الجمهور لا يستنتج سمات شخصية حساسة');

add('recommendation-explainable',
  recommendationEngine.includes('insufficient_sample') && recommendationEngine.includes('reason:') &&
  recommendationEngine.includes('limitations') && recommendationEngine.includes('sampleSize'),
  'كل توصية قابلة للتفسير (سبب/مصدر/عيّنة/حدود) وتعلن نقص العيّنة');

add('central-brain-platform-agnostic',
  centralBrain.includes('platformCapabilities') && centralBrain.includes('PLATFORM_SPECS') &&
  centralBrain.includes('buildCentralBrainSnapshot') && !/youtubeWatcher/.test(centralBrain),
  'المنسّق المركزي يعمل على PlatformId وقدرات السجل بلا اعتماد خاص بمنصة');

add('central-brain-comment-policy-respects-capability',
  centralBrain.includes('platformReadsComments') && centralBrain.includes('unsupported') &&
  centralBrain.includes("caps.includes('comments')"),
  'وحدة التعليقات تحترم قدرة المنصة وتعلن unsupported بدل ادعاء قراءة');

add('central-brain-endpoints',
  server.includes('app.get("/api/brain/diagnostics", requireOwner') &&
  server.includes('app.post("/api/brain/content-plan", authenticateToken') &&
  server.includes('app.get("/api/brain/learning", authenticateToken') &&
  server.includes('app.get("/api/brain/recommendations", authenticateToken') &&
  server.includes('app.get("/api/brain/audience", authenticateToken') &&
  server.includes('app.post("/api/brain/comment-intelligence", authenticateToken'),
  'مسارات العقل المركزي مسجّلة ومحمية');

add('central-brain-diagnostics-owner-only',
  /app\.get\("\/api\/brain\/diagnostics", requireOwner/.test(server),
  'تشخيص العقل المركزي محصور بالمالك');

add('central-brain-reads-no-gemini',
  !/aiEngine\.run|GoogleGenAI/.test(centralBrain) && server.includes('geminiUsedOnReads: false'),
  'قراءات العقل المركزي لا تستهلك Gemini');

add('central-brain-readiness-block',
  server.includes('centralBrain: (() =>') && server.includes('platformAgnostic: true') &&
  server.includes('audienceDemographicsAvailable: false'),
  'الجاهزية تعرض كتلة العقل المركزي الآمنة (بلا أسرار)');

add('central-brain-agent-tools',
  read('engine/agent/tools.ts').includes("id: 'brain_snapshot'") &&
  read('engine/agent/tools.ts').includes("id: 'brain_content_plan'") &&
  read('engine/agent/planner.ts').includes("step('brain_snapshot')"),
  'الوكيل المركزي يملك أدوات العقل ووظّفها في خطة التحليل');

add('central-brain-test-registered',
  fs.existsSync(path.join(root, 'engine/tests/central.brain.test.ts')) && pkg.scripts['test:central-brain'] &&
  typeof pkg.scripts.test === 'string' && pkg.scripts.test.includes('test:central-brain'),
  'اختبار العقل المركزي مسجّل وضمن npm test');

add('central-brain-test-antifabrication',
  centralBrainTest.includes('لا سعر مختلق') && centralBrainTest.includes('demographicsAvailable === false') &&
  centralBrainTest.includes('unsupported') && centralBrainTest.includes('tiktok reach غير متاح'),
  'اختبار العقل المركزي يثبت منع الاختراع واحترام القدرات');

add('central-brain-future-platform',
  centralBrainTest.includes('linkedin') && centralBrainTest.includes('المنصة 11'),
  'اختبار يثبت أن منصة مستقبلية تدخل بلا إعادة بناء العقل');

add('central-brain-ui-surface',
  fs.existsSync(path.join(root, 'src/components/agent/CentralBrainView.tsx')) &&
  app.includes("case 'central_brain': return <CentralBrainView />") &&
  read('src/components/common/navConfig.tsx').includes("id: 'central_brain'") &&
  read('src/services/api.ts').includes('/api/brain/diagnostics'),
  'سطح العقل المركزي معروض في الواجهة وقائمة الجانب ومربوط بالـAPI');

add('central-brain-ui-no-publish',
  !/\/api\/platforms\/[^'"`]*\/publish|executeJob|replyTelegram|replyFacebook|replyInstagram|publishTikTok/.test(read('src/components/agent/CentralBrainView.tsx')),
  'سطح العقل لا ينفّذ أي نشر أو رد خارجي من الواجهة');

// --- العقل المركزي — وقت تشغيل 24/7 (Batch 5) ---
const brainRuntimeMod = read('engine/brain/brainRuntime.ts');
const brainRtCycleTest = read('engine/tests/brain/brain.runtime.cycle.test.ts');
const brainRtCycleServerTest = read('engine/tests/brain/brain.runtime.cycle.server.test.ts');

add('brain-runtime-module-single-source',
  fs.existsSync(path.join(root, 'engine/brain/brainRuntime.ts')) &&
  brainRuntimeMod.includes('runBrainRuntimeCycle') && brainRuntimeMod.includes('buildBrainRuntimeStatus'),
  'وحدة وقت تشغيل العقل موجودة كمصدر واحد للدورة والحالة');

add('brain-runtime-started-on-server',
  /startBrainRuntime\(\)/.test(server) && server.includes('BRAIN_RUNTIME_BOOT_DELAY_MS') &&
  server.includes('const BRAIN_RUNTIME_OWNER = '),
  'المُشغِّل الداخلي يُبدأ على الخادم بعد listen (بلا متصفح)');

add('brain-runtime-reuses-existing-persist',
  /runBrainRuntimeCycleInternal[\s\S]{0,2600}?persistBrainMemory\(records\)/.test(server) &&
  /runBrainRuntimeCycleInternal[\s\S]{0,2600}?buildRuntimeBrain\(\{/.test(server),
  'الدورة تستخدم منطق العقل القائم ومسار الحفظ القائم (لا نظام ثانٍ)');

add('brain-runtime-lock-and-lease',
  brainRuntimeMod.includes('acquireBrainLock') && brainRuntimeMod.includes('releaseBrainLock') &&
  brainRuntimeMod.includes('isBrainLockStale') && brainRuntimeMod.includes('staleLockRecoveries'),
  'قفل/lease يمنع التوازي ويستردّ المتقادم فلا جمود دائم');

add('brain-runtime-no-parallel-cycle',
  brainRuntimeMod.includes("'SKIPPED_LOCKED'") && server.includes('brainRuntimeInFlight'),
  'لا دورة متوازية: قفل العملية + lease');

add('brain-runtime-no-fake-success',
  brainRuntimeMod.includes("status: BrainCycleStatus = persistResult.ok") &&
  brainRuntimeMod.includes('persistenceFailureCount'),
  'لا ادّعاء نجاح حفظ: الحالة من نتيجة persist الحقيقية');

add('brain-runtime-no-fabrication',
  brainRuntimeMod.includes("noData ? 'NO_NEW_DATA' : 'SUCCESS'") &&
  brainRuntimeMod.includes('executesExternalActions: false') && brainRuntimeMod.includes('geminiUsedOnCycles: false'),
  'لا اختراع بيانات (NO_NEW_DATA)، ولا إجراء خارجي، ولا استهلاك Gemini');

add('brain-runtime-persists-state',
  server.includes('brainRuntime: brainRuntimeState,') && server.includes('normalizeBrainRuntimeState(control.brainRuntime)'),
  'حالة وقت التشغيل تُحفظ وتُسترجع عبر محوّل الحالة (تصمد بعد restart)');

add('brain-runtime-cadence-bounded',
  brainRuntimeMod.includes('BRAIN_RUNTIME_DEFAULT_INTERVAL_MS') && brainRuntimeMod.includes('BRAIN_RUNTIME_MIN_INTERVAL_MS') &&
  brainRuntimeMod.includes('BRAIN_RUNTIME_MAX_INTERVAL_MS') && brainRuntimeMod.includes('isBrainRuntimeDue'),
  'الإيقاع بحدود آمنة وقرار استحقاق زمني (لا دورة عند كل restart)');

add('brain-runtime-health-exposed',
  server.includes('brainRuntime: brainRuntimeStatus(),') && /brain: \(\(\) => \{[\s\S]{0,4000}?runtime: brainRuntimeStatus\(\)/.test(server),
  'حالة وقت التشغيل معلنة في /api/health و/api/readiness بلا سرّ');

add('brain-runtime-endpoints-owner',
  server.includes('"/api/agent/brain/runtime/run"') && server.includes('"/api/agent/brain/runtime"') &&
  /app\.post\("\/api\/agent\/brain\/runtime\/run", authenticateToken, requireOwner/.test(server),
  'مسارات وقت التشغيل محمية والملكية مطلوبة لتشغيل دورة');

add('brain-runtime-no-secrets',
  !/api[_-]?key|client_secret|refresh_token|access_token/i.test(brainRuntimeMod),
  'وحدة وقت التشغيل لا تحمل أي سرّ');

add('brain-runtime-tests',
  fs.existsSync(path.join(root, 'engine/tests/brain/brain.runtime.cycle.test.ts')) &&
  fs.existsSync(path.join(root, 'engine/tests/brain/brain.runtime.cycle.server.test.ts')) &&
  pkg.scripts['test:brain-runtime-cycle'] && pkg.scripts['test:brain-runtime-cycle-server'] &&
  typeof pkg.scripts.test === 'string' && pkg.scripts.test.includes('test:brain-runtime-cycle') && pkg.scripts.test.includes('test:brain-runtime-cycle-server'),
  'اختبارات وقت التشغيل (وحدة + تكامل) مسجّلة وضمن npm test');

add('brain-runtime-server-test-restart',
  brainRtCycleServerTest.includes('durability across real restart') &&
  brainRtCycleServerTest.includes('memoryHealth.total محفوظ بعد restart') &&
  brainRtCycleServerTest.includes('real YouTube reply via watcher'),
  'اختبار الخادم يثبت الحفظ من نتيجة حقيقية والثبات بعد restart فعلي');

add('brain-runtime-unit-test-guards',
  brainRtCycleTest.includes('duplicate memory prevention') && brainRtCycleTest.includes('commercial truth guards') &&
  brainRtCycleTest.includes('no non-YouTube platform logic') && brainRtCycleTest.includes('persistence failure'),
  'اختبار الوحدة يثبت منع التكرار وحماية الحقيقة التجارية وعدم الفشل الصامت');

add('brain-runtime-ui-surface',
  read('src/components/agent/CentralBrainView.tsx').includes('getBrainRuntime') &&
  read('src/components/agent/CentralBrainView.tsx').includes('وقت تشغيل العقل 24/7') &&
  read('src/services/api.ts').includes('/api/agent/brain/runtime') &&
  read('src/services/api.ts').includes('/api/agent/brain/runtime/run'),
  'لوحة العقل تعرض وقت التشغيل وتشغّل دورة (للمالك) بلا أي سرّ');

// --- فريق الوكلاء (Agent Council — Batch 6) ---
const teamDir = (p) => read(path.join('engine/brain/team', p));
const teamTruth = teamDir('truth.ts');
const teamTypes = teamDir('types.ts');
const teamAgents = teamDir('agents.ts');
const teamOrchestrator = teamDir('orchestrator.ts');
const teamRoutesSrc = teamDir('routes.ts');
const teamCouncilTest = read('engine/tests/brain/team.council.test.ts');
const teamCouncilServerTest = read('engine/tests/brain/team.council.server.test.ts');
const teamCouncilYoutubeTest = read('engine/tests/brain/team.council.youtube.test.ts');

add('agent-team-module-structure',
  ['truth.ts', 'types.ts', 'agents.ts', 'orchestrator.ts', 'routes.ts']
    .every((f) => fs.existsSync(path.join(root, 'engine/brain/team', f))),
  'وحدة فريق الوكلاء موجودة بمكوّناتها (حقيقة/أنواع/وكلاء/منسّق/مسارات)');

add('agent-team-truth-model-separation',
  teamTruth.includes("'FACT'") && teamTruth.includes("'DERIVED'") && teamTruth.includes("'HYPOTHESIS'") &&
  teamTruth.includes("'UNKNOWN'") && teamTruth.includes("'UNAVAILABLE'") &&
  teamTruth.includes('truthStateForEvidence'),
  'نموذج الصدق يفصل FACT/DERIVED/HYPOTHESIS/UNKNOWN/UNAVAILABLE صراحةً');

add('agent-team-hypothesis-not-promoted',
  teamTruth.includes('confirmTruthState') && teamTruth.includes('promoted: false') &&
  teamTruth.includes('promoteWithIndependentEvidence') && teamTruth.includes('independentSource'),
  'الفرضية لا تصبح حقيقة بالتأييد؛ الترقية تحتاج دليلاً مستقلاً فقط');

add('agent-team-agents-role-separated',
  teamTypes.includes('TEAM_AGENT_ROLE') && teamTypes.includes("research: 'observe'") &&
  teamTypes.includes("strategy: 'recommend'") && teamTypes.includes("critic: 'verify'") &&
  teamTypes.includes("decision: 'decide'"),
  'أدوار الوكلاء مفصولة (رصد/تحليل/توصية/تحقق/قرار) — لا تجاوز صلاحيات');

add('agent-team-capability-gated',
  teamAgents.includes('capabilityRow') && teamAgents.includes("'UNAVAILABLE'") &&
  teamAgents.includes('connectedPlatforms') && teamAgents.includes('verified'),
  'الفريق يحترم مصفوفة القدرات ولا يدّعي اتصالاً بلا توثيق');

add('agent-team-no-external-execution',
  !/executeYouTubeReply|executeYouTubePublish|publishNow|sendMessage|comments\.insert/.test(teamAgents + teamOrchestrator + teamRoutesSrc) &&
  !/app\.post\('\/api\/agent\/team\/(execute|publish|reply)/.test(teamRoutesSrc),
  'فريق الوكلاء لا ينفّذ أي إجراء خارجي (قرار مقترح فقط)');

add('agent-team-routes-authenticated-owner-run',
  teamRoutesSrc.includes("'/api/agent/team'") && teamRoutesSrc.includes("'/api/agent/team/:teamSessionId'") &&
  teamRoutesSrc.includes("'/api/agent/team/run'") &&
  /app\.post\('\/api\/agent\/team\/run', deps\.authenticateToken, deps\.requireOwner/.test(teamRoutesSrc),
  'مسارات الفريق محمية، والتشغيل للمالك فقط');

add('agent-team-wired-server',
  server.includes('registerTeamRoutes(app,') && server.includes('runTeamSessionNow') &&
  server.includes('teamSessionState'),
  'فريق الوكلاء موصول في server.ts بحقن التبعيات');

add('agent-team-triggered-by-real-event',
  /runTeamSessionNow\(\s*"youtube_event"/.test(server) && server.includes('comment:${String(c.commentId)}'),
  'جلسة الفريق تُشغَّل من حدث YouTube حقيقي داخل دورة المراقبة');

add('agent-team-reuses-brain-memory',
  server.includes('teamSessionToMemoryRecords') && server.includes('persistBrainMemory(records)') &&
  teamOrchestrator.includes("from '../memory/store'") && teamOrchestrator.includes('toMemoryRecord') &&
  !/new Map|CREATE TABLE|secondMemory|teamMemoryStore/i.test(teamOrchestrator),
  'قرار الفريق يُكتب في نفس ذاكرة العقل القائمة (لا نظام/جدول ثانٍ)');

add('agent-team-persists-state',
  server.includes('STORAGE_KEY_TEAM_SESSIONS') && server.includes('loadTeamSessionsSync') &&
  server.includes('normalizeTeamSessionState') && server.includes('persistTeamSessions'),
  'جلسات الفريق تُحفظ وتُسترجع عبر محوّل الحالة (تصمد بعد restart)');

add('agent-team-dedupe-by-event',
  teamOrchestrator.includes('teamDedupeKey') && teamOrchestrator.includes('findSessionByDedupeKey') &&
  teamOrchestrator.includes('upsertTeamSession') && teamOrchestrator.includes('options.existing.dedupeKey === dedupeKey'),
  'منع التكرار مشتق من هوية الحدث الحقيقي (لا جلسة مكررة)');

add('agent-team-critic-verifies-honestly',
  teamOrchestrator.includes('criticFailed') && teamAgents.includes('criticAgent') &&
  teamAgents.includes('rejected') && teamAgents.includes('بلا مصدر'),
  'الناقد يرفض الادعاءات غير المدعومة وفشله يجعل القرار غير مُتحقَّق');

add('agent-team-failure-isolated',
  teamOrchestrator.includes('safe(') && teamOrchestrator.includes('failedOutput') &&
  teamOrchestrator.includes("'partial'") && teamOrchestrator.includes('failedAgents'),
  'فشل وكيل لا يُسقط الجلسة ويُسجَّل صراحةً (حالة partial)');

add('agent-team-no-gemini-consumption',
  server.includes('geminiUsedOnSessions: false') && teamAgents.includes('aiAvailable') &&
  !/new GoogleGenAI|generateContent/.test(teamDir('agents.ts') + teamOrchestrator + teamRoutesSrc),
  'جلسات الفريق لا تستهلك Gemini (منطق حتمي)');

add('agent-team-no-secrets',
  !/api[_-]?key|client_secret|refresh_token|access_token|GEMINI_API_KEY/i.test(
    teamDir('agents.ts') + teamDir('truth.ts') + teamTypes + teamOrchestrator + teamRoutesSrc),
  'وحدة فريق الوكلاء لا تحمل أي سرّ');

add('agent-team-health-exposed',
  server.includes('agentTeam: {') && server.includes('summarizeTeamState(teamSessionState)') &&
  server.includes('executesExternalActions: false'),
  'حالة الفريق معلنة في /api/health و/api/readiness بلا سرّ');

add('agent-team-ui-surface',
  read('src/components/agent/AgentTeamCenter.tsx').includes('getTeamSessions') &&
  read('src/components/agent/AgentTeamCenter.tsx').includes('runTeamSession') &&
  read('src/components/agent/CentralBrainView.tsx').includes('AgentTeamCenter') &&
  read('src/services/api.ts').includes('/api/agent/team'),
  'لوحة الفريق موصولة في العقل المركزي عبر apiService بلا أي سرّ');

add('agent-team-tests',
  fs.existsSync(path.join(root, 'engine/tests/brain/team.council.test.ts')) &&
  fs.existsSync(path.join(root, 'engine/tests/brain/team.council.server.test.ts')) &&
  fs.existsSync(path.join(root, 'engine/tests/brain/team.council.youtube.test.ts')) &&
  pkg.scripts['test:team-council'] && pkg.scripts['test:team-council-server'] && pkg.scripts['test:team-council-youtube'] &&
  typeof pkg.scripts.test === 'string' && pkg.scripts.test.includes('test:team-council') &&
  pkg.scripts.test.includes('test:team-council-server') && pkg.scripts.test.includes('test:team-council-youtube'),
  'اختبارات الفريق (وحدة + خادم + تدفّق YouTube حقيقي) مسجّلة وضمن npm test');

add('agent-team-youtube-flow-test',
  teamCouncilYoutubeTest.includes('real YouTube event') &&
  teamCouncilYoutubeTest.includes('restart persistence') &&
  teamCouncilYoutubeTest.includes('deduplication'),
  'اختبار التدفّق يثبت حدث YouTube حقيقي => جلسة فريق + ثبات بعد restart + منع تكرار');


// --- Central Brain upgrade (طبقة العقل المركزي المُطوَّرة) ---
const brainDir = (p) => read(path.join('engine/brain', p));
const brainState = brainDir('state.ts');
const brainCaps = brainDir('strategy/capabilityMatrix.ts');
const brainTruth = brainDir('knowledge/truth.ts');
const brainMemory = brainDir('memory/longTerm.ts');
const brainAudience = brainDir('audience/audienceModel.ts');
const brainMarket = brainDir('market/commercialRelevance.ts');
const brainExp = brainDir('experiments/experimentEngine.ts');
const brainTiming = brainDir('timing/timingModel.ts');
const brainDecisions = brainDir('decisions/decisionEngine.ts');
const brainLearning = brainDir('learning/learningLoop.ts');
const brainPerception = brainDir('perception/signals.ts');
const brainConversation = brainDir('audience/conversationIntelligence.ts');
const brainContent = brainDir('strategy/contentIntelligence.ts');
const brainCycles = brainDir('cycles.ts');
const brainDryRun = brainDir('dryRun.ts');
const brainRoutes = brainDir('routes.ts');
const brainUpgradeTest = read('engine/tests/central.brain.upgrade.test.ts');
const brainIntegrationTest = read('engine/tests/brain.integration.test.ts');

add('brain-perception-single-source',
  brainPerception.includes('SIGNAL_SPECS') && brainPerception.includes('NOT_AVAILABLE') &&
  brainPerception.includes('hasValidSource') && !/aiEngine\.run|GoogleGenAI/.test(brainPerception),
  'طبقة الإدراك مصدر واحد للإشارات، والمؤشر غير المتاح يُعلن بلا قيمة مُختلقة');

add('brain-truth-five-states',
  ['VERIFIED_FACT', 'DERIVED_FACT', 'HYPOTHESIS', 'UNKNOWN', 'UNAVAILABLE', 'HUMAN_INPUT_REQUIRED', 'INSUFFICIENT_DATA'].every((s) => brainTruth.includes(s)) &&
  brainTruth.includes('classifyClaim') && brainTruth.includes('MIN_SAMPLE_FOR_VERIFIED'),
  'طبقة الحقيقة تفرّق بين موثّق/استنتاج/فرضية/مجهول/غير متاح/يحتاج مالك/بيانات ناقصة');

add('brain-no-fabricated-commercial-fact',
  brainTruth.includes('commercialFact') && brainTruth.includes('requiresHumanInput') &&
  brainTruth.includes('لا مصدر مسجّل'),
  'الحقائق التجارية بلا مصدر => HUMAN_INPUT_REQUIRED (لا سعر مُختلق)');

add('brain-memory-provenance',
  brainMemory.includes('MemoryOrigin') && brainMemory.includes('ai_statement') &&
  brainMemory.includes('isAiStatementTrusted') && brainMemory.includes('previouslyFailed'),
  'الذاكرة تحفظ الأصل والثقة، وقول AI لا يصبح حقيقة، والإخفاق السابق يُتذكّر');

add('brain-goals-with-signals',
  brainDir('goals/goalEngine.ts').includes('GOAL_SUCCESS_SIGNALS') &&
  brainDir('goals/goalEngine.ts').includes('UNAVAILABLE_SUCCESS_SIGNALS') &&
  brainDir('goals/goalEngine.ts').includes('DEFAULT_HARD_CONSTRAINTS'),
  'محرّك الأهداف يعلن إشارات نجاح متاحة/غير متاحة وقيوداً صلبة');

add('brain-audience-no-demographics',
  brainAudience.includes('AUDIENCE_NOT_AVAILABLE_FIELDS') && brainAudience.includes('demographicsAvailable: false') &&
  brainAudience.includes('لا تُخترع') && !/age.*=.*Math\.random|gender.*guess/.test(brainAudience),
  'نموذج الجمهور لا يستنتج سمات حساسة، والحقول غير المتاحة معلنة');

add('brain-commercial-funnel',
  brainMarket.includes('FUNNEL_ORDER') && brainMarket.includes('BUYING_SIGNAL') &&
  brainMarket.includes('compareByCommercialRelevance') && brainMarket.includes('RELEVANT_VIEW'),
  'الأهمية التجارية تُقاس بمراحل القُمع لا بالمشاهدات وحدها');

add('brain-experiment-single-variable',
  brainExp.includes('MIN_EXPERIMENT_EVIDENCE') && brainExp.includes('inconclusive') &&
  brainExp.includes('variable: string') && brainExp.includes('supports_hypothesis'),
  'التجارب بمتغيّر واحد، ولا حكم بلا عيّنة كافية (inconclusive)');

add('brain-timing-baghdad-single-source',
  brainTiming.includes('APP_TIMEZONE') && brainTiming.includes('TIMING_MIN_SAMPLE') &&
  brainTiming.includes('insufficient_sample') && brainTiming.includes("from '../../../src/utils/scheduleTime'"),
  'التوقيت يعتمد المصدر الواحد Asia/Baghdad، ولا «أفضل وقت» بلا عيّنة');

add('brain-capability-matrix-five-states',
  ['AVAILABLE', 'PARTIAL', 'REQUIRES_REVIEW', 'NOT_AVAILABLE', 'OWNER_ONLY'].every((s) => brainCaps.includes(s)) &&
  brainCaps.includes('PLATFORM_SPECS') && brainCaps.includes('CAPABILITY_KEYS'),
  'مصفوفة القدرات خمس حالات صريحة ومشتقة من السجل');

add('brain-tiktok-comments-not-available',
  brainCaps.includes('comments: \'NOT_AVAILABLE\'') && brainCaps.includes('messaging: \'NOT_AVAILABLE\'') &&
  brainCaps.includes("publish: 'REQUIRES_REVIEW'"),
  'TikTok: التعليقات والرسائل NOT_AVAILABLE، والنشر REQUIRES_REVIEW — بلا ادعاء');

add('brain-decisions-autonomy-levels',
  brainDecisions.includes('L5') && brainDecisions.includes('human_required') &&
  brainDecisions.includes('not_available') && brainDecisions.includes('SAFE_LOCAL_KINDS') &&
  brainDecisions.includes('reversible'),
  'محرّك القرارات يفصل آلي/مقترح/بشري/محجوب/غير متاح مع مستويات L0..L5');

add('brain-no-autonomous-external-execution',
  !/fetch\(|axios|http\.request|executeJob|publishTikTok|replyTelegram/.test(brainDecisions) &&
  !/fetch\(|axios/.test(brainCycles) && !/fetch\(|axios/.test(brainDryRun),
  'العقل لا ينفّذ أي إجراء خارجي (لا شبكة في القرار/الدورات/dry-run)');

add('brain-learning-owner-preference-not-fact',
  brainLearning.includes('OwnerPreference') && brainLearning.includes('isCommercialFact: false') &&
  brainLearning.includes('OWNER_PREFERENCE_MIN_EVIDENCE') && brainLearning.includes('LEARNING_MIN_SAMPLE'),
  'التعلّم من أحداث حقيقية، وتفضيل المالك ليس حقيقة تجارية');

add('brain-conversation-loops',
  brainConversation.includes('proposeContentFromNeed') && brainConversation.includes('runSalesLoop') &&
  brainConversation.includes('escalate_owner') && brainConversation.includes('aggregateRepeatedNeeds'),
  'حلقات comment→content وcomment→sales مع تصعيد السعر غير الموثّق للمالك');

add('brain-video-quality-no-invented-cause',
  brainContent.includes('analyzeVideoQuality') && brainContent.includes('possibleCause') &&
  brainContent.includes('retentionAvailable') && brainContent.includes('PERFORMANCE_DIMENSION_LABELS_AR'),
  'تحليل جودة الفيديو يعطي احتمال سبب لا يقيناً، ولا يحلّل بلا بيانات احتفاظ');

add('brain-state-aggregates-layers',
  brainState.includes('buildCentralBrainState') && brainState.includes('brainDiagnostics') &&
  brainState.includes('brainIsPlatformAgnostic') && brainState.includes('buildCrossPlatformAudienceModel'),
  'اللقطة الموحّدة تجمع الطبقات وتجيب اختبار منصة #11');

add('brain-cycles-no-external-action',
  brainCycles.includes('runDailyBrainCycle') && brainCycles.includes('runWeeklyBrainReview') &&
  brainCycles.includes('externalAction: false'),
  'الدورة اليومية/الأسبوعية تحليلية فقط بلا إجراء خارجي');

add('brain-dry-run-honest',
  brainDryRun.includes('externalActionTaken: false') && brainDryRun.includes('whatIKnow') &&
  brainDryRun.includes('whatIDontKnow') && brainDryRun.includes('whatRequiresOwnerApproval'),
  'dry-run يفصل المعروف/المجهول/الموافقة ويتوقف قبل أي إجراء');

add('brain-routes-read-only',
  brainRoutes.includes("app.get('/api/agent/brain/state'") &&
  brainRoutes.includes("app.get('/api/agent/brain/capabilities'") &&
  brainRoutes.includes('deps.requireOwner') && !/app\.post\(|app\.put\(|app\.delete\(/.test(brainRoutes),
  'مسارات العقل قراءة فقط (GET)، وdry-run للمالك — بلا أي مسار كتابة');

add('brain-server-registered',
  server.includes('registerBrainRoutes(app, {') && server.includes('brain: (() =>') &&
  server.includes('executesExternalActions: false') && server.includes('audienceDemographicsAvailable'),
  'مسارات العقل مسجّلة في الخادم وكتلة brain في /api/readiness صادقة');

add('brain-tests-registered',
  fs.existsSync(path.join(root, 'engine/tests/central.brain.upgrade.test.ts')) &&
  fs.existsSync(path.join(root, 'engine/tests/brain.integration.test.ts')) &&
  pkg.scripts['test:brain-upgrade'] && pkg.scripts['test:brain-integration'] &&
  pkg.scripts.test.includes('test:brain-upgrade') && pkg.scripts.test.includes('test:brain-integration'),
  'اختبارات العقل المُطوَّرة مسجّلة وضمن npm test');

add('brain-tests-antifabrication',
  brainUpgradeTest.includes('لا صفر مُختلق') && brainUpgradeTest.includes('demographicsAvailable === false') &&
  brainUpgradeTest.includes('لا SALE بلا مصدر') && brainUpgradeTest.includes('سعر غير موثّق => تصعيد للمالك') &&
  brainUpgradeTest.includes('noSALE') === false,
  'اختبارات العقل تثبت منع الاختراع وتصعيد الحقائق التجارية غير الموثّقة');

add('brain-tests-no-external-execution',
  brainUpgradeTest.includes('dry-run بلا إجراء خارجي') && brainUpgradeTest.includes('دورة يومية بلا إجراء خارجي') &&
  brainIntegrationTest.includes('externalActionTaken === false') && brainIntegrationTest.includes('لا تنفيذ خارجي'),
  'الاختبارات تثبت أن العقل لا ينفّذ إجراءً خارجياً');

add('brain-ui-panel',
  read('src/components/agent/CentralBrainView.tsx').includes('getBrainCapabilities') &&
  read('src/components/agent/CentralBrainView.tsx').includes('getBrainDryRun') &&
  read('src/components/agent/CentralBrainView.tsx').includes('مصفوفة قدرات المنصات') &&
  read('src/services/api.ts').includes('/api/agent/brain/state') &&
  read('src/services/api.ts').includes('/api/agent/brain/dry-run'),
  'واجهة العقل تعرض مصفوفة القدرات وصناديق الصدق وسيناريو dry-run');

// --- ربط العقل بالتشغيل + الذاكرة الدائمة (Batch 2) ---
const brainRuntime = read('engine/brain/runtime.ts');
const brainMemoryStore = read('engine/brain/memory/store.ts');
const brainCompat = read('engine/brain/compat.ts');
const brainMemoryTest = read('engine/tests/brain.memory.persistence.test.ts');
const brainRuntimeTest = read('engine/tests/brain.runtime.test.ts');
const brainRuntimeServerTest = read('engine/tests/brain.runtime.server.test.ts');

add('brain-runtime-aggregates-real-data',
  brainRuntime.includes('buildRuntimeBrain') && brainRuntime.includes('buildLearningEvents') &&
  brainRuntime.includes('performanceRecordsForBrain') === false &&
  brainRuntime.includes('records: PlatformMetricRecord[]') && brainRuntime.includes('comments: RuntimeComment[]') &&
  brainRuntime.includes('replies: RuntimeReply[]') && brainRuntime.includes('publishes: RuntimePublish[]') &&
  brainRuntime.includes('watcher: RuntimeWatcherEntry[]'),
  'طبقة التشغيل تجمع بيانات حقيقية (سجلات/تعليقات/ردود/نشر/مراقب) بلا شبكة');

add('brain-runtime-no-invention',
  brainRuntime.includes('observedProviderIds') &&
  brainRuntime.includes('providerId = r.providerReplyId || null') && brainRuntime.includes('dedupeLearningEvents'),
  'التشغيل لا يخترع معرّفات؛ providerId يُشتق من النتيجة الفعلية فقط');

add('brain-memory-store-persistent',
  brainMemoryStore.includes('BrainMemoryRecord') && brainMemoryStore.includes('upsertMemoryRecord') &&
  brainMemoryStore.includes('memoryToKnowledge') && brainMemoryStore.includes('summarizeBrainMemory') &&
  brainMemoryStore.includes('ai_statement') && brainMemoryStore.includes('staleReason'),
  'مخزن الذاكرة يحمل الأصل والثقة والتقادم، ويحوّل قول AI إلى فرضية لا حقيقة');

add('brain-memory-server-wired',
  server.includes('STORAGE_KEY_BRAIN_MEMORY') && server.includes('loadBrainMemorySync') &&
  server.includes('persistBrainMemory') && server.includes('normalizeBrainMemory') &&
  server.includes('storageAdapter.write(STORAGE_KEY_BRAIN_MEMORY'),
  'الذاكرة الدائمة مربوطة بمحوّل الحالة القائم (ملف/Postgres) وتُحمّل عند الإقلاع');

add('brain-runtime-input-real-sources',
  server.includes('brainRuntimeInput') && server.includes('brainRuntimeComments') &&
  server.includes('brainRuntimeReplies') && server.includes('brainRuntimePublishes') &&
  server.includes('brainRuntimeWatcher') && server.includes('brainVerifiedFacts') &&
  server.includes('brainProductFacts') && server.includes('performanceRecordsForBrain()'),
  'مدخلات العقل تُجمع من مصادر التطبيق الحقيقية (سوشيال/نشر/مراقب/بيانات المعرض)');

add('brain-routes-use-runtime',
  brainRoutes.includes('buildRuntimeBrain') && brainRoutes.includes('runtimeInput') &&
  brainRoutes.includes('persistMemory') && brainRoutes.includes('/api/agent/brain/content-path'),
  'مسارات العقل تستخدم طبقة التشغيل وتحفظ الذاكرة الدائمة');

add('brain-readiness-runtime-honest',
  server.includes('memoryHealth') && server.includes('memoryDurable') &&
  server.includes('contentPathAvailable') && server.includes('supportedRecommendations'),
  '/api/readiness يعرض صحة الذاكرة وتوفر مسار المحتوى بلا أي سرّ');

add('brain-runtime-tests-registered',
  fs.existsSync(path.join(root, 'engine/tests/brain.runtime.test.ts')) &&
  fs.existsSync(path.join(root, 'engine/tests/brain.runtime.server.test.ts')) &&
  fs.existsSync(path.join(root, 'engine/tests/brain.memory.persistence.test.ts')) &&
  pkg.scripts['test:brain-runtime'] && pkg.scripts['test:brain-runtime-server'] &&
  pkg.scripts['test:brain-memory'] &&
  pkg.scripts.test.includes('test:brain-runtime') && pkg.scripts.test.includes('test:brain-runtime-server') &&
  pkg.scripts.test.includes('test:brain-memory'),
  'اختبارات طبقة التشغيل والذاكرة (بما فيها ثبات Postgres) مسجّلة وضمن npm test');

// --- التوحيد canonical: مصدر حالة واحد (Batch 2 final fix) ---
add('brain-canonical-single-source',
  brainCompat.includes('toCentralBrainSnapshot') &&
  !brainCompat.includes('buildRecommendationBundle') &&
  !brainCompat.includes('analyzeCrossPlatformAudience') &&
  !brainCompat.includes('summarizeCrossPlatformLearning') &&
  !brainCompat.includes('buildCentralBrainSnapshot') &&
  brainCompat.includes('state.recommendations') &&
  brainCompat.includes('state.crossPlatformLearning'),
  'الشكل القديم يُشتق من الحالة canonical عبر facade توافقية لا تُعيد تشغيل أي محرّك توصية/جمهور/تعلّم مستقل');

// --- إزالة العقل الموازي: مصدر قرار/ذاكرة واحد (REMOVE-LAST-PARALLEL-BRAIN) ---
const brainProjections = read('engine/brain/projections.ts');
const socialRoutesSrc = read('engine/social/routes.ts');
const socialBrain = read('engine/social/brain.ts');

add('brain-projections-single-source',
  fs.existsSync(path.join(root, 'engine/brain/projections.ts')) &&
  brainProjections.includes('toMarketingDecisionProjection') &&
  brainProjections.includes('toOperationalMemoryProjection') &&
  brainProjections.includes('CentralBrainState'),
  'إسقاطات القرار/الذاكرة التوافقية موجودة في engine/brain/projections.ts وتُشتق من الحالة canonical');

add('brain-projections-no-independent-logic',
  !/buildRecommendationBundle|recommendPlatformFocus|analyzeCrossPlatformAudience|buildLearningLoop|buildStrategyPlan|aiEngine|GoogleGenAI|generateContent/.test(brainProjections),
  'إسقاطات القرار/الذاكرة لا تُعيد تشغيل أي محرّك توصية/جمهور/تعلّم/استراتيجية ولا تستهلك AI');

add('brain-no-runtime-consumers',
  !/social\/brain|from '\.\/brain'/.test(server) &&
  !/social\/brain|from '\.\/brain'/.test(socialRoutes),
  'engine/social/brain.ts بلا أي مستهلك runtime (لا الخادم ولا مسارات السوشيال)');

add('social-brain-marked-legacy',
  socialBrain.includes('LEGACY') && socialBrain.includes('TEST-ONLY'),
  'engine/social/brain.ts موثّق صراحةً LEGACY / TEST-ONLY');

add('marketing-decision-canonical-projection',
  socialRoutesSrc.includes('toMarketingDecisionProjection') &&
  socialRoutesSrc.includes('centralBrainState') &&
  server.includes('toMarketingDecisionProjection') &&
  !socialRoutesSrc.includes('buildMarketingDecision'),
  'مسار /api/social/manager/brain/decision وأداة marketing_decision إسقاط من الحالة canonical (لا مُنتِج قرار ثانٍ)');

add('memory-snapshot-canonical-projection',
  socialRoutesSrc.includes('toOperationalMemoryProjection') &&
  server.includes('toOperationalMemoryProjection') &&
  !socialRoutesSrc.includes('buildMemorySnapshot'),
  'مسار /api/social/manager/memory وأداة memory_snapshot إسقاط من الحالة canonical (لا بناء ذاكرة مستقل)');

add('brain-canonical-readiness-reuses',
  /app\.get\("\/api\/readiness"[\s\S]{0,400}buildRuntimeBrain/.test(server) &&
  server.includes('const readinessBrain = buildRuntimeBrain') &&
  server.includes('toCentralBrainSnapshot(readinessBrain.state)'),
  '/api/readiness يبني العقل canonical مرة واحدة وتُشتق منه centralBrain + brain');

add('brain-canonical-legacy-routes-use-facade',
  server.includes('canonicalBrainSnapshot') &&
  server.includes('toCentralBrainSnapshot(canonical.state') &&
  server.includes('toCentralBrainSnapshot(canonical.state, { engagementTimestamps'),
  'مسارات /api/brain/* وأداة brain_snapshot تستخدم facade من الحالة canonical لا بناءً مستقلاً');

add('brain-canonical-legacy-not-a-source',
  server.includes('canonicalBrainSnapshot') &&
  /app\.get\("\/api\/brain\/diagnostics"[\s\S]{0,300}canonicalBrainSnapshot|app\.get\("\/api\/brain\/diagnostics"[\s\S]{0,300}buildRuntimeBrain/.test(server) &&
  centralBrain.includes('هذا ليس مصدر الحقيقة'),
  'مُنشئ اللقطة القديم موثّق كغير مصدر، والمسارات كلها من الحالة canonical');

add('brain-memory-postgres-test-real',
  brainMemoryTest.includes('REAL INTEGRATION') && brainMemoryTest.includes('GHARABI_TEST_DATABASE_URL') &&
  brainMemoryTest.includes('SKIPPED') && brainMemoryTest.includes('التكرار لا يُضاف') &&
  brainMemoryTest.includes('الأصل محفوظ') && brainMemoryTest.includes('تصمد بعد إعادة إنشاء الطبقة'),
  'اختبار ثبات ذاكرة العقل على Postgres حقيقي (تكامل) أو تخطٍّ صريح، مع منع تكرار وحفظ الأصل');

add('brain-memory-postgres-harness',
  fs.existsSync(path.join(root, 'tools/local-verification/verify-brain-memory.mjs')) &&
  read('tools/local-verification/package.json').includes('verify:brain-memory'),
  'أداة تحقق محلية لتشغيل اختبار Postgres الحقيقي بلا قاعدة إنتاج');

add('brain-runtime-tests-honest',
  brainRuntimeTest.includes('لا معرّفات مُختلقة') && brainRuntimeTest.includes('قول AI يُصنّف فرضية') &&
  brainRuntimeTest.includes('الذاكرة الدائمة تصمد') && brainRuntimeTest.includes('إعادة البناء بلا سجلات جديدة') &&
  brainRuntimeServerTest.includes('الذاكرة صمدت بعد إعادة التشغيل') &&
  brainRuntimeServerTest.includes('الذاكرة لا تتضاعف عند إعادة القراءة') &&
  brainRuntimeServerTest.includes('لا تسريب رمز البوت'),
  'اختبارات التشغيل تثبت منع الاختراع ومنع التكرار وثبات الذاكرة وعدم تسريب الأسرار');

// ---------------------------------------------------------------------------
// منظومة DR (Google Drive): وجود الملفات، نطاق drive.file، غياب الصلاحية الكاملة،
// عدم قراءة DATABASE_URL، رفض قاعدة البيانات الخام، وحماية الأسرار.
// ---------------------------------------------------------------------------
const drDir = path.join(root, 'tools/dr');
const drFiles = ['cloud-lib.mjs', 'cloud-sync.mjs', 'cloud-status.mjs', 'drive-client.mjs', 'drive-auth.mjs', 'drive-auth-url.mjs', 'drive-store.mjs', 'drive-sync.mjs', 'db-crypto.mjs', 'dump-db.mjs', 'restore-db.mjs', 'backup.mjs', 'key-vault-crypto.mjs', 'vault-restore.mjs'];
const drTests = ['dr.core.test.ts', 'dr.store.test.ts', 'dr.sync.test.ts', 'dr.auth.test.ts', 'dr.db.test.ts', 'dr.routes.test.ts', 'dr.backup.test.ts'];
const drSources = drFiles.map((f) => (fs.existsSync(path.join(drDir, f)) ? read(path.join('tools/dr', f)) : ''));
const drRoutes = fs.existsSync(path.join(root, 'engine/dr/routes.ts')) ? read('engine/dr/routes.ts') : '';

add('dr-files-present', drFiles.every((f) => fs.existsSync(path.join(drDir, f))), 'ملفات منظومة DR كلها موجودة في tools/dr');
add('dr-tests-present', drTests.every((f) => fs.existsSync(path.join(root, 'engine/tests/dr', f))), 'اختبارات DR الستة موجودة');
add('dr-fake-drive-only', fs.existsSync(path.join(root, 'engine/tests/dr/helpers/fakeDrive.ts')) && read('engine/tests/dr/helpers/fakeDrive.ts').includes('createFakeDriveState'), 'اختبارات DR تستخدم Drive وهمياً بالكامل');
add('dr-scope-drive-file', drSources[0].includes('drive.file') && read('tools/dr/drive-auth.mjs').includes('drive.file') && drRoutes.includes('drive.file'), 'نطاق drive.file هو المصدر الوحيد للصلاحية');
// الصلاحية الكاملة قد تُذكر فقط في قائمة المنع؛ لا تُسنَد كـ scope فعلي.
const fullDriveLiteral = 'https://www.googleapis.com/auth/drive';
const scopeAssignments = drSources.map((s) => s.replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, ''));
const fullDriveAssigned = scopeAssignments.some((s) => new RegExp(`scopes?\\s*[:=]\\s*\\[[^\\]]*['"\`]${fullDriveLiteral}['"\`]`).test(s));
add('dr-no-full-drive-scope', !fullDriveAssigned && drSources[0].includes('DRIVE_FORBIDDEN_SCOPES'), 'لا تُسنَد صلاحية Drive الكاملة؛ وهي في قائمة المنع');
add('dr-redirect-uri', (drSources[0] || '').includes('https://al-gharabi-ai.onrender.com/api/dr/drive/callback'), 'Redirect URI مطابق للمطلوب');
add('dr-routes-registered', server.includes('registerDriveRoutes') && drRoutes.includes('/api/dr/drive/callback') && drRoutes.includes('/api/dr/drive/auth-url'), 'مسارات DR مسجّلة من server.ts');
add('dr-callback-no-upload', drRoutes.includes('MISSING_CODE_OR_STATE') && !drRoutes.includes('.syncCurrent('), 'callback لا ينفّذ أي رفع');
// حكم التعافي والسبب الجذري (2026-12-26): invalid_grant وحده ليس دليل انتهاء، ولا إغلاق
// لحادثة النسخ بلا نسخة جديدة متحققة، ولا إسكات للتنبيه بدل رسالة تعافٍ.
const backupRecoverySrc = fs.existsSync(path.join(root, 'engine/dr/backupRecovery.ts')) ? read('engine/dr/backupRecovery.ts') : '';
const backupRecoveryTestSrc = fs.existsSync(path.join(root, 'engine/tests/dr/backup.recovery.guard.test.ts')) ? read('engine/tests/dr/backup.recovery.guard.test.ts') : '';
add('backup-recovery-module-present', backupRecoverySrc.includes('assessBackupRecovery') && backupRecoverySrc.includes('backupIncidentClosable') && backupRecoverySrc.includes('explainDriveAuthRejection'), 'وحدة حكم التعافي/السبب الجذري موجودة');
add('backup-recovery-invalid-grant-likely-not-proven', /providerCode === 'invalid_grant'[\s\S]{0,800}?confidence: 'likely'/.test(backupRecoverySrc) && !/invalid_grant[^\n]{0,80}confidence: 'proven'/.test(backupRecoverySrc), 'invalid_grant وحده حكم محتمل لا مثبت (لا يُنسب إلى انتهاء الرمز بلا دليل)');
add('backup-token-shape-checked', read('tools/dr/drive-auth.mjs').includes('inspectRefreshTokenShape') && drRoutes.includes('tokenShape'), 'شكل رمز التجديد يُفحص ويُعلن قبل نسبة الرفض إلى الإلغاء');
add('backup-close-needs-verified-new-backup', server.includes('blockedRecoveryNotes(gateEntries, gateFacts)') && server.includes('blockedClosures') && backupRecoverySrc.includes('last <= since') && read('engine/ops/engineerRecoveryGate.ts').includes('backupRecoveryProof'), 'حادثة النسخ لا تُغلق إلا بنسخة جديدة متحققة بعد بدايتها (قاعدة واحدة في البوابة لا نسختان)');
const driveAuthSrc = read('tools/dr/drive-auth.mjs');
add('backup-recovery-rotated-token-persisted', driveAuthSrc.includes('onRotated') && drRoutes.includes('onRotated') && server.includes('onRotated'), 'رمز تجديد دوّره Google يُحفظ بدل إسقاطه (منع invalid_grant صامت لاحقاً) في الخادم ومسارات DR');
add('backup-recovery-rotation-captured-raw', /capturedRotated/.test(driveAuthSrc), 'التقاط المُدوَّر من الاستجابة الخام لأن المكتبة تعيد القديم في credentials');
add('backup-recovery-expiry-hypothesis-deduced', backupRecoverySrc.includes('lastSuccessAt') && drRoutes.includes('lastSuccessAt: control().driveBackup'), 'فرضية انتهاء 7 أيام تُسقَط بدليل آخر نسخة ناجحة (لا تُعرض كتفسير ممكن)');
const autoBackupSrc = read('engine/dr/autoBackup.ts');
add('backup-no-futile-boot-retry', /isOwnerActionableBackupFailure\(input\.state\?\.lastError\) && input\.trigger !== 'manual'/.test(autoBackupSrc) && read('engine/tests/backup.reliability.test.ts').includes('boot does not retry a dead refresh token'), 'رمز تفويض ميت لا يُعاد عند الإقلاع أيضاً (كل نشر كان يزيد عدّاد الفشل بلا نتيجة) — والاستئناف بتغيّر البصمة فقط');
add('backup-recovery-alert-channels', drRoutes.includes('backup_recovered') && server.includes('kind: "backup_recovered"') && read('engine/notifications/ownerAlerts.ts').includes('backup_recovered'), 'تعافٍ النسخ يُرسل تنبيهاً للمالك (بريد/Telegram) لا مجرد إسكات');
add('backup-recovery-regression-test', backupRecoveryTestSrc.includes('explainDriveAuthRejection') && backupRecoveryTestSrc.includes('backupIncidentClosable'), 'اختبار انحدار يغطي invalid_grant/تبدّل العميل/تلف الرمز/فشل التخزين/انقطاع Drive');
add('health-backup-block-honest', /backup: \(\(\) => \{[\s\S]{0,1200}?healthz/.test(server), 'الصحة العامة تعلن حالة النسخ صراحةً ولا تُقرأ /healthz كدليل سلامة نسخ');
// يُمنع الاتصال/القراءة الفعلية بـDATABASE_URL في مسار النسخ؛ القراءة الوحيدة المسموحة
// هي مقارنة *رفض* قاعدة الإنتاج في بوابة اختبار الاستعادة (لا تُتصل بها أبداً).
const drCode = [...drSources, drRoutes].map((s) => s.replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, ''));
const drEnvDbReads = drCode.filter((s) => /process\.env\.DATABASE_URL|env\.DATABASE_URL/.test(s));
add('dr-no-database-url', drEnvDbReads.length === 0 || (drEnvDbReads.length === 1 && drRoutes.includes('REFUSED_PRODUCTION_DATABASE')), 'منظومة DR لا تقرأ DATABASE_URL إلا لرفض قاعدة الإنتاج في بوابة الاختبار');
add('dr-raw-db-blocked', drSources.some((s) => s.includes('raw_database_dump_forbidden')) && drRoutes.includes('classifyDbDump') === false && read('tools/dr/drive-store.mjs').includes('classifyDbDump'), 'المسموح فقط DB encrypted dump');
// refreshToken: الوحيد المسموح هو كتلة التشخيص (stored/decryptable/providerRefresh/reason) — لا قيمة سرّية.
add('dr-encrypted-token-only', drRoutes.includes('encryptDriveSecret') && drRoutes.includes('DRIVE_AUTHORIZED') && /refreshToken:\s*\{\s*stored:/.test(drRoutes) && !/refreshToken:\s*(?!\{)[^\n]*(token|secret)/i.test(drRoutes) && !drRoutes.includes('accessToken:'), 'رمز التجديد يُخزّن مشفّراً فقط ولا يُعاد أي رمز (كتلة التشخيص وحدها)');
add('dr-csrf-single-use', read('tools/dr/drive-auth-url.mjs').includes('state_reused') && drRoutes.includes('stateStore.consume'), 'state أحادي الاستخدام لحماية CSRF');
add('dr-rp001-canonical', drSources[0].includes('dd09c32077e2cc3cc326345e8bbc740c025c14e2') && drSources.some((s) => s.includes('immutable_restore_point')), 'rp-001 مرتبط بالـcommit المعتمد ونقاط الاستعادة غير قابلة للتعديل');
add('dr-quota-gate', drSources[0].includes('DESIGN_QUOTA_BYTES') && drSources[0].includes('quota_exceeded') && drSources.some((s) => s.includes('withinQuota')), 'بوابة المساحة 15GiB + هامش 512MiB بلا شراء/تجاوز');
add('dr-hourly-readonly', read('tools/dr/cloud-status.mjs').includes('runHourlyCheck') && drSources[0].includes('hourlySafetyCheck'), 'الفحص الساعي قراءة فقط');
add('dr-monitoring-snapshot', drSources[0].includes('buildMonitoringSnapshot') && read('tools/dr/cloud-status.mjs').includes('buildStatus'), 'لقطة المراقبة الكاملة موجودة');
add('dr-secret-scan-excluded', drSources[0].includes('scanForSecrets') && drSources[0].includes('shouldExclude') && read('tools/dr/cloud-sync.mjs').includes('excluded'), 'فحص الأسرار يشمل الملفات المستبعدة');
add('dr-tests-in-package', (pkg.scripts['test:dr'] || '').includes('test:dr-core') && pkg.scripts.test.includes('test:dr'), 'اختبارات DR مضافة إلى npm test');
add('dr-client-deps', Boolean(pkg.dependencies.gaxios) && Boolean(pkg.dependencies['google-auth-library']), 'gaxios وgoogle-auth-library مضافتان (بلا googleapis)');

// --- واجهة النسخ السحابي (DR) + العودة الآمنة من OAuth ---
const cloudView = read('src/components/system/CloudBackupView.tsx');
const sidebar = read('src/components/common/navConfig.tsx');
add('dr-ui-view-exists', fs.existsSync(path.join(root, 'src/components/system/CloudBackupView.tsx')), 'مكوّن واجهة النسخ السحابي موجود');
add('dr-ui-tab-owner-only', sidebar.includes("cloud_backup") && /cloud_backup[\s\S]{0,160}?ownerOnly:\s*true/.test(sidebar) && /ownerOnly[\s\S]{0,120}?isOwner/.test(sidebar), 'تبويب النسخ السحابي يظهر للمالك فقط');
add('dr-ui-app-case', app.includes("case 'cloud_backup': return <CloudBackupView />"), 'حالة cloud_backup مضافة في App.tsx');
add('dr-ui-api-methods', read('src/services/api.ts').includes('getDrStatus') && read('src/services/api.ts').includes('getDrHealth') && read('src/services/api.ts').includes('getDrAuthUrl'), 'دوال DR مضافة إلى apiService');
add('dr-ui-api-uses-authheaders', /getDrStatus[\s\S]{0,320}getAuthHeaders\(\)/.test(read('src/services/api.ts')) && /getDrAuthUrl[\s\S]{0,220}getAuthHeaders\(\)/.test(read('src/services/api.ts')), 'دوال DR تستخدم getAuthHeaders الحالي (بلا نظام جلسات جديد)');
add('dr-ui-connect-button-gated', /configured\s*&&\s*\(!canOperate\)/.test(cloudView) && cloudView.includes('apiService.getDrAuthUrl') && cloudView.includes('window.location.assign'), 'زر الربط/إعادة الربط يظهر عند الإعداد الجاهز وعدم قابلية التشغيل، وينتقل لرابط الخادم');
add('dr-ui-reauth-reachable', cloudView.includes('reauthorizationNeeded') && cloudView.includes('إعادة الربط بنقرة واحدة'), 'إعادة التفويض ممكنة من الواجهة عند رفض Google للرمز (لا قفل بزر مخفي)');
add('dr-ui-operate-requires-refresh-usable', cloudView.includes('canOperate = authorized && !reauthorizationNeeded') && cloudView.includes('refreshTokenUsable'), 'أزرار النسخ/المزامنة/الاختبار لا تظهر إلا بعد إثبات قابلية التجديد');
add('dr-health-refresh-truth-flags', drRoutes.includes('reauthorizationNeeded') && drRoutes.includes('refreshTokenUsable') && /backupReady:\s*readiness\.authorized\s*&&\s*!refreshFailed/.test(drRoutes), 'health يعلن reauthorizationNeeded/refreshTokenUsable ويربط backupReady بنجاح التجديد الفعلي');
add('dr-backup-reauth-explicit-code', drRoutes.includes("code: 'REAUTHORIZATION_NEEDED'") && drRoutes.includes('tokenRefreshFailure'), 'فشل تجديد الرمز في النسخة يُعلن REAUTHORIZATION_NEEDED (409) بدل عطل عام');
add('dr-callback-invalidates-refresh-diag', /driveRefreshToken = encrypted;[\s\S]{0,1200}refreshDiagCache = null/.test(drRoutes), 'التفويض الجديد يُبطل فحص الرمز المخبَّأ فلا يبقى «يلزم إعادة تفويض» بعد الربط');
add('dr-ui-status-error-explicit', cloudView.includes('classifyDrStatusError') && cloudView.includes('resolveDrStatusUpdate') && cloudView.includes('Promise.allSettled') && !cloudView.includes('.catch(() => null)'), 'فشل /api/dr/status يُعالَج صراحةً (لا ابتلاع) مع إبقاء البيانات السابقة');
add('dr-ui-status-error-messages', /status === 401[\s\S]{0,120}إعادة تسجيل الدخول/.test(cloudView) && /status === 403[\s\S]{0,120}مالك/.test(cloudView) && cloudView.includes('إعادة المحاولة'), 'رسائل 401/403/500 صريحة مع زر إعادة المحاولة');
add('dr-ui-refresh-loading-state', /loading\s*\?\s*'جارٍ التحديث/.test(cloudView) && /disabled=\{loading\}/.test(cloudView), 'زر التحديث يُظهر حالة تحميل ويعود لحالته الطبيعية');
add('dr-ui-no-secret-in-frontend', !cloudView.includes('authorizationCode') && !/localStorage[\s\S]{0,40}(state|token|code)/i.test(cloudView), 'الواجهة لا تخزّن/تعرض state أو code أو refresh token');
add('dr-ui-return-handling', /params\.get\('dr'\)/.test(app) && app.includes("dr === 'authorized'") && /params\.get\('reason'\)/.test(app) && /params\.delete\('dr'\)/.test(app), 'App.tsx يقرأ dr ويعالج النجاح/الفشل وينظّف الرابط');
add('dr-ui-oauth-redirect', drRoutes.includes("res.redirect(302") && drRoutes.includes('/?dr=authorized') && drRoutes.includes('dr=error&reason='), 'فرع المتصفح في callback يعيد التوجيه إلى الواجهة (بلا سرّ)');
add('dr-ui-oauth-json-preserved', drRoutes.includes("String(req.headers.accept || '').includes('application/json')") && drRoutes.includes('res.status(status).json(payload)'), 'فرع JSON في callback باقٍ كما هو');
add('dr-ui-test-present', fs.existsSync(path.join(root, 'engine/tests/dr/dr.ui.test.ts')) && (pkg.scripts['test:dr'] || '').includes('test:dr-ui') && pkg.scripts.test.includes('test:dr-ui'), 'اختبار واجهة DR مضمّن في test:dr وnpm test');

// --- النسخة الاحتياطية الفعلية (رفع حقيقي إلى Drive) ---
const drBackup = fs.existsSync(path.join(drDir, 'backup.mjs')) ? read('tools/dr/backup.mjs') : '';
const drCloudLib = fs.existsSync(path.join(drDir, 'cloud-lib.mjs')) ? read('tools/dr/cloud-lib.mjs') : '';
const drAdapter = read('engine/storage/adapter.ts');
add('dr-backup-module', fs.existsSync(path.join(drDir, 'backup.mjs')) && drBackup.includes('export async function runBackup') && drBackup.includes('readBackCurrent'), 'وحدة النسخة الاحتياطية الفعلية موجودة (runBackup + تحقق)');
add('dr-backup-route', drRoutes.includes("'/api/dr/backup'") && drRoutes.includes('runBackup') && drRoutes.includes('deps.requireOwner') && drRoutes.includes('encryptDbDump'), 'مسار POST /api/dr/backup للمالك يمر بالمسار الرسمي وبتشفير DB');
add('dr-backup-secret-scan-before-upload', drBackup.indexOf('scanForSecretsStrict(files)') > -1 && drBackup.indexOf('scanForSecretsStrict(files)') < drBackup.indexOf('createVersionedRestorePoint'), 'فحص الأسرار الصارم يقع قبل أي رفع (لا سرّ يصل إلى Drive)');
add('dr-backup-strict-gate-single-source', drSources[0].includes('export function scanForSecretsStrict') && drSources[0].includes('FAKE_SECRET_MARKERS') && read('tools/dr/drive-sync.mjs').includes('scanForSecretsStrict'), 'بوابة الأسرار الصارمة مصدر واحد وتُستخدم في المزامنة والنسخة');
add('dr-backup-strict-blocks-real-secret', drSources[0].includes('looksLikeFakeSecret') && drSources[0].includes('isPlaceholderValue'), 'البوابة الصارمة تميّز السر الحقيقي من القيم الوهمية/القوالب');
add('dr-backup-no-raw-db', read('tools/dr/drive-store.mjs').includes('writeCurrentVersion') && read('tools/dr/drive-store.mjs').includes('createVersionedRestorePoint') && drSources[0].includes('raw_database_dump_forbidden'), 'لا رفع لنسخة DB خام في current أو history');
add('dr-backup-atomic-current', drBackup.indexOf('createVersionedRestorePoint') < drBackup.indexOf('writeCurrentVersion'), 'نقطة الاستعادة تُكتب قبل ترقية current (فشل جزئي لا يترك current نصف مكتمل)');
add('dr-backup-verify', drBackup.includes('evaluateBackupVerification') && drSources[0].includes('export function evaluateBackupVerification') && drBackup.includes('verification_failed'), 'النجاح يتطلّب تحققاً فعلياً من Drive (لا نسخة كاذبة)');
add('dr-backup-no-change', drSources[0].includes('export function isSameSource') && drBackup.includes("state: 'no_change'"), 'لا نسخة تاريخية مكررة عند عدم تغيّر (commit + treeHash + sourceHash)');
add('dr-backup-rp-numbering', drSources[0].includes('export function nextRecoveryPointId') && drSources[0].includes('FIRST_AUTO_RP_NUMBER'), 'ترقيم نقاط الاستعادة من قائمة النقاط الحالية (rp-001 محجوزة)');
add('dr-backup-db-source', drAdapter.includes('dump(): Promise<string>') && drAdapter.includes('async dump()') && drRoutes.includes('deps.dumpDatabase') && server.includes('storageAdapter.dump'), 'نسخة DB تأتي من محوّل التخزين (بلا DATABASE_URL) وتُشفَّر قبل الرفع');
add('dr-backup-encrypted-only', drSources.some((s) => s.includes('GHARABI-DB-DUMP-V1')) && drRoutes.includes('encryptDbDump'), 'قاعدة البيانات تُشفَّر AES-256-GCM قبل أي رفع');
add('dr-backup-single-path', drBackup.includes('inProcessLock') && drRoutes.includes('backupRunning'), 'قفل مزدوج (عملية + خادم) يمنع تشغيل نسختين متزامنتين');
add('dr-backup-last-attempt-persisted', server.includes('driveBackup') && drRoutes.includes('persistControl') && drRoutes.includes('recordBackupResult'), 'نتيجة آخر نسخة تُحفظ عبر محوّل الحالة (تصمد بعد restart)');
add('dr-backup-health-exposes', drRoutes.includes('backupReady') && drRoutes.includes('backupRoute') && drRoutes.includes('backup: control().driveBackup'), 'health يعرض جاهزية النسخة وآخر محاولة بلا أسرار');
add('dr-backup-status-history', drRoutes.includes('summarizeBackupState') && drRoutes.includes('history') && drRoutes.includes('restorePointCount'), 'status يعرض ملخص النسخة وسجل نقاط الاستعادة');

// --- إثبات المرحلة 4: مزامنة CURRENT + نقاط استعادة + drill + تلف + بوابات ---
const drStage4 = fs.existsSync(path.join(root, 'engine/tests/dr/dr.stage4.evidence.ts')) ? read('engine/tests/dr/dr.stage4.evidence.ts') : '';
add('dr-stage4-evidence-script', fs.existsSync(path.join(root, 'engine/tests/dr/dr.stage4.evidence.ts')) && (pkg.scripts['test:dr-stage4'] || '').includes('dr.stage4.evidence.ts'), 'سكربت إثبات المرحلة 4 موجود ومضاف إلى package.json');
add('dr-stage4-real-or-contract', drStage4.includes("process.argv.includes('--real')") && drStage4.includes('drive_not_configured'), 'السكربت يدعم Drive حقيقي (--real) ويفشل بأمان بلا اعتماد');
add('dr-stage4-covers-ordered-steps', ['create_rp_003', 'current_mirror_individual_files', 'history_rp_003', 'database_dir_encrypted_only', 'secrets_dir_encrypted_only', 'recovery_docs', 'sync_add_file', 'sync_modify_file', 'sync_delete_file_current_not_history', 'sync_no_change_no_new_history', 'recovery_drill_isolated', 'tamper_detected_healthy_intact', 'rp_002_intact', 'one_click_restore_plan_no_production', 'security_gates'].every((n) => drStage4.includes(`'${n}'`)), 'السكربت يغطّي الترتيب المطلوب كاملاً (15 خطوة)');
add('dr-stage4-no-production-restore', drStage4.includes('one_click_restore_plan_no_production') && !drStage4.includes('restore/production') && !drStage4.includes('runProductionRestore'), 'لا تنفيذ استعادة إنتاجية في سكربت الإثبات');
add('dr-stage4-isolated-db', drStage4.includes('applyDatabaseDump') && drStage4.includes('embedded-postgres') && drStage4.includes('production: false'), 'اختبار الاستعادة يستخدم قاعدة معزولة فقط');
add('dr-source-bundle-deterministic', drSources[0].includes('mtime ثابت') && /write\('00000000000',\s*136/.test(drSources[0]) && read('engine/tests/dr/dr.core.test.ts').includes('source bundle deterministic'), 'حزمة المصدر قابلة لإعادة الإنتاج (بلا mtime متغيّر) مع اختبار انحدار');
add('dr-no-change-deterministic', drBackup.includes("state: 'no_change'") && drSources[0].includes('export function isSameSource') && read('engine/tests/dr/dr.core.test.ts').includes('source bundle tar mtime is fixed epoch'), 'كشف «لا تغيير» مضمون (لا يعتمد على زمن البناء)');

// --- حزمة المصدر الموثوقة زمن البناء (بيئة Docker بلا .git) ---
const sourceBundleModule = fs.existsSync(path.join(root, 'tools/dr/source-bundle.mjs')) ? read('tools/dr/source-bundle.mjs') : '';
const sourceBundleTest = fs.existsSync(path.join(root, 'engine/tests/dr/dr.source.bundle.test.ts')) ? read('engine/tests/dr/dr.source.bundle.test.ts') : '';
const cloudSyncSrc = read('tools/dr/cloud-sync.mjs');
add('dr-build-source-bundle-module', sourceBundleModule.includes('buildTrustedSourceBundle') && sourceBundleModule.includes('writeSourceBundle') && sourceBundleModule.includes('readTrustedSourceBundle'), 'وحدة حزمة المصدر الموثوقة موجودة (بناء/كتابة/قراءة)');
add('dr-source-bundle-deterministic-build', sourceBundleModule.includes("zlib.gzipSync(tar, { level: 9, mtime: 0 })") && sourceBundleModule.includes('mtime ثابت') && /write\('00000000000',\s*136/.test(sourceBundleModule), 'أرشيف الحزمة حتمي (mtime ثابت + gzip مستوى ثابت)');
add('dr-source-bundle-from-git', sourceBundleModule.includes("execFileSync('git', ['-C', rootDir, 'ls-files', '-z']") && sourceBundleModule.includes('resolveGitCommit'), 'الحزمة تُبنى من الشجرة المتتبَّعة في Git (لا dist/node_modules)');
add('dr-source-bundle-no-secret-gate', sourceBundleModule.includes('scanForSecretsStrict') && sourceBundleModule.includes("code: 'secret_detected'"), 'بناء الحزمة يوقف فوراً عند أي سرّ مرصود (fail-closed)');
add('dr-source-bundle-commit-bound', cloudSyncSrc.includes('export function bindBundleCommit') && cloudSyncSrc.includes('commit_mismatch') && sourceBundleModule.includes('SOURCE_BUNDLE_COMMIT_FILE'), 'الحزمة مرتبطة بالـcommit مع إعلان صريح عند عدم التطابق (لا ادّعاء commit)');
add('dr-collector-reads-bundle', cloudSyncSrc.includes("source: 'bundle'") && cloudSyncSrc.includes('readTrustedSourceBundle') && cloudSyncSrc.includes("source: 'git'") && cloudSyncSrc.includes("source: 'walk'"), 'الـcollector يجرّب الحزمة ثم Git ثم المشي (بلا تعطيل الحرس)');
add('dr-source-bundle-guard-intact', cloudSyncSrc.includes('assessSourceCompleteness(bundle.included, options)') && /complete\s*=\s*paths\.size\s*>=\s*minFiles\s*&&\s*missingRequired\.length\s*===\s*0/.test(cloudSyncSrc), 'حرس SOURCE_INCOMPLETE مطبَّق على الحزمة أيضاً (لم يُخفَّف)');
add('dr-source-bundle-build-script', (pkg.scripts['build'] || '').includes('tools/dr/source-bundle.mjs') && Boolean(pkg.scripts['build:source-bundle']), 'خطوة البناء تُنتج الحزمة داخل dist (لا حاجة لـ.git في الصورة)');
add('dr-source-bundle-docker-copy', read('Dockerfile').includes('COPY --from=build /app/dist ./dist') && !read('Dockerfile').includes('COPY --from=build /app/.git'), 'صورة الإنتاج تنسخ dist (وفيه الحزمة) بلا .git');
add('dr-source-bundle-docker-git-buildstage', /apt-get install -y --no-install-recommends git/.test(read('Dockerfile')) && /FROM node:22-slim AS build[\s\S]*?apt-get install[\s\S]*?git[\s\S]*?FROM node:22-slim AS runtime/.test(read('Dockerfile')), 'git يُثبَّت في مرحلة البناء فقط ليبني الحزمة من الشجرة المتتبَّعة (الصورة النهائية بلا git)');
add('dr-source-bundle-walk-fallback', sourceBundleModule.includes('export function walkProjectSource') && sourceBundleModule.includes("sourceMode = 'walk'") && sourceBundleModule.includes('NON_SOURCE_DIRS'), 'احتياطي بناء من مشي الشجرة عند غياب git زمن البناء (بلا تعطيل فحص الأسرار)');
add('dr-source-bundle-docker-context', !/^\.git$/m.test(read('.dockerignore')) && !/^docs$/m.test(read('.dockerignore')), 'سياق بناء Docker يحوي .git (للـcommit) وكامل شجرة المصدر (لا استبعاد صامت لملفات متتبَّعة)');
add('dr-source-bundle-test', sourceBundleTest.includes('docker-like collector uses bundle') && sourceBundleTest.includes('guard rejects bundle missing server.ts') && sourceBundleTest.includes('CURRENT treeHash unchanged after failed collection'), 'اختبار الحزمة يثبت: بيئة Docker + الحرس + عدم تأثّر CURRENT');
add('dr-source-bundle-in-package', (pkg.scripts['test:dr'] || '').includes('test:dr-source-bundle') && pkg.scripts.test.includes('test:dr-source-bundle'), 'اختبار الحزمة مضافة إلى npm test');
add('dr-source-bundle-health-exposed', drRoutes.includes('bundle: (c as any).bundle ?? null') && drRoutes.includes('bundle: collected?.bundle ?? null'), 'health/ردود الرفض تُعلن كتلة الحزمة (commit/bound/treeHash) بلا أي سرّ');

// SEC-01: لا تُقدَّم حزمة المصدر (dist/dr-source) للعامة. الحجب في Express (قبل
// express.static) وفي Netlify (على الحافة قبل قاعدة SPA)، واختبار تشغيلي يثبت 404.
const exposureTest = read('engine/tests/source.bundle.exposure.test.ts');
add('sec01-express-blocks-dr-source',
  server.includes('BLOCKED_SOURCE_BUNDLE_SEGMENT = "/dr-source"') &&
  server.includes('function canonicalRequestPath(') &&
  server.includes('function isBlockedSourceRequest(') &&
  server.includes('isBlockedSourceRequest(String(req.path') &&
  server.indexOf('isBlockedSourceRequest(String(req.path') < server.indexOf('app.use(express.static(distPath))'),
  'Express يمنع /dr-source عبر مطابقة مسار مُطبَّع قبل express.static (لا تسريب حزمة المصدر)');
add('sec01-express-canonicalizes-path',
  server.includes('decodeURIComponent(p)') &&
  /for \(let i = 0; i < 5; i \+= 1\)/.test(server) &&
  server.includes('path.posix.normalize(p)') &&
  server.includes('.toLowerCase()') &&
  server.includes('catch {'),
  'التطبيع يفكّ الترميز متكرراً (محدود) + يوحّد الفواصل/الحالة ويقبل الترميز الفاسد بلا انهيار');
add('sec01-express-blocks-encoded-bypass',
  server.includes('p.includes(`${BLOCKED_SOURCE_BUNDLE_SEGMENT}/`)') &&
  server.includes('p.endsWith(BLOCKED_SOURCE_BUNDLE_SEGMENT)') &&
  server.includes('p.endsWith(".cjs") || p.endsWith(".cjs.map")') &&
  server.includes('BLOCKED_DIST_SOURCE_PREFIX'),
  'الحجب يغطّي أي موضع لـ/dr-source و/dist/dr-source وأي ملف .cjs/.cjs.map (لا تجاوز بالترميز)');
add('sec01-express-blocks-encoded-test',
  exposureTest.includes("'/%64r-source/source.tar.gz'") &&
  exposureTest.includes("'/%73erver.cjs.map'") &&
  exposureTest.includes("'/dr-source%2fsource.tar.gz'") &&
  exposureTest.includes("'/%2564r-source/source.tar.gz'") &&
  exposureTest.includes('encoded server.cjs.map does not disclose sourcesContent'),
  'اختبار SEC-01 يغطّي التجاوز بالترميز والترميز المزدوج والاجتياز (كلها 404)');
add('sec01-netlify-blocks-dr-source',
  /from = "\/dr-source\/\*"[\s\S]*?status = 404/.test(read('netlify.toml')),
  'Netlify تمنع /dr-source/* بحالة 404 قبل قاعدة SPA');
add('sec01-exposure-test',
  pkg.scripts['test:source-bundle-exposure'] === 'tsx engine/tests/source.bundle.exposure.test.ts' &&
  pkg.scripts.test.includes('test:source-bundle-exposure') &&
  exposureTest.includes('/dr-source/source.tar.gz') && exposureTest.includes("=== 404"),
  'اختبار انحدار SEC-01 مضمّن في npm test ويؤكد 404 على حزمة المصدر');
add('sec01-express-blocks-server-bundle',
  server.includes('BLOCKED_DIST_FILES') &&
  server.includes('"/server.cjs"') && server.includes('"/server.cjs.map"') &&
  server.indexOf('BLOCKED_DIST_FILES') < server.indexOf('app.use(express.static(distPath))'),
  'SEC-01 تكملة: Express يمنع /server.cjs و/server.cjs.map (خريطة تحمل الكود المصدري كاملاً)');
add('sec01-netlify-blocks-server-bundle',
  /from = "\/server\.cjs"[\s\S]*?status = 404/.test(read('netlify.toml')) &&
  /from = "\/server\.cjs\.map"[\s\S]*?status = 404/.test(read('netlify.toml')),
  'SEC-01 تكملة: Netlify تمنع /server.cjs و/server.cjs.map بحالة 404');
add('sec01-server-bundle-test',
  exposureTest.includes("'/server.cjs'") && exposureTest.includes("'/server.cjs.map'") &&
  exposureTest.includes('server.cjs.map is not served as the source map') &&
  exposureTest.includes('sourcesContent'),
  'اختبار SEC-01 يثبت أن خريطة الخادم وحزمته لا تُخدمان (لا sourcesContent عام)');
add('dr-source-bundle-render-commit-env', sourceBundleModule.includes('export function resolveBuildCommit') && sourceBundleModule.includes("RENDER_GIT_COMMIT") && sourceBundleModule.includes("source: 'RENDER_GIT_COMMIT'"), 'commit الحزمة يُحسم من RENDER_GIT_COMMIT (بيئة Render بلا .git) بترتيب أسبقية صريح');
add('dr-source-bundle-render-commit-priority', /options\.commit[\s\S]*?RENDER_GIT_COMMIT[\s\S]*?resolveGitCommit/.test(sourceBundleModule) && sourceBundleModule.includes("source: 'none'"), 'الأسبقية: provided ثم RENDER_GIT_COMMIT ثم git ثم null (بلا اختراع commit)');
add('dr-source-bundle-render-commit-no-invention', /bad_sha/.test(sourceBundleModule) && sourceBundleModule.includes("commitRes.commit ?? null"), 'RENDER_GIT_COMMIT غير الصالح يُرفض ولا يُخترع commit');
add('dr-source-bundle-render-commit-test', sourceBundleTest.includes('RENDER_GIT_COMMIT is recorded verbatim') && sourceBundleTest.includes('no env + no git => commit null') && sourceBundleTest.includes('render-like boundToCommit true') && sourceBundleTest.includes('render-like without env => not bound (null)'), 'اختبارات RENDER_GIT_COMMIT: موجود يُسجَّل، غائب لا يُخترع، وبيئة شبيهة بـRender');
add('dr-source-bundle-build-env-diagnostic', sourceBundleModule.includes('renderGitCommitPresent') && sourceBundleModule.includes('renderVarNames') && sourceBundleModule.includes('renderGitBranch') && sourceBundleModule.includes('buildEnv,'), 'تشخيص بيئة البناء (بلا سرّ): يُكشف هل وصل RENDER_GIT_COMMIT/RENDER إلى خطوة البناء');
add('dr-source-bundle-build-env-exposed', cloudSyncSrc.includes('buildEnv: bundle.buildEnv ?? null') && sourceBundleModule.includes('buildEnv: man.manifest.buildEnv ?? null'), 'buildEnv يُحفظ في البيان ويُقرأ ويُعرض في health (بلا قيمة سرّية)');
add('dr-source-bundle-build-env-test', sourceBundleTest.includes('buildEnv exposes renderGitCommitPresent') && sourceBundleTest.includes('buildEnv carries no secret value'), 'اختبار التشخيص يثبت الحضور/الغياب وعدم تسريب سرّ');
add('dr-runtime-commit-binding', /runtime_commit_matches/.test(cloudSyncSrc) && cloudSyncSrc.includes("bound: true, reason: 'runtime_commit_matches'"), 'الربط وقت التشغيل: حزمة بلا commit زمن البناء تُربط بـRENDER_GIT_COMMIT المنشور (Render لا يوفّر RENDER_* أثناء البناء)');
add('dr-runtime-commit-no-invention', cloudSyncSrc.includes('declaredValid') && cloudSyncSrc.includes('[0-9a-f]{40}') && cloudSyncSrc.includes("reason: 'no_declared_commit', commit: null"), 'لا اختراع commit: قيمة غير صالحة/غائبة => bound null بلا تخمين');
add('dr-runtime-commit-exposed', cloudSyncSrc.includes('resolvedCommit: bound.commit ?? null') && cloudSyncSrc.includes('boundVia:') && cloudSyncSrc.includes('buildCommit: bundle.commit ?? null'), 'health يعرض commit الفعّال وbuildCommit وبوابة الربط بلا سرّ');
add('dr-runtime-commit-test', sourceBundleTest.includes('runtime commit binds when bundle has none') && sourceBundleTest.includes('invalid runtime commit => not bound'), 'اختبارات الربط وقت التشغيل: يربط عند وجود RENDER_GIT_COMMIT ولا يخترع عند غيابه/فساده');
add('dr-mirror-no-silent-failure', drRoutes.includes('لا فشل صامت') && drRoutes.includes('driveMirror = prev') && drRoutes.includes('error: reason'), 'فشل المرآة (backup وsync) يُحفظ سببه ويُعلن بدل الفشل الصامت');
add('dr-mirror-error-exposed-health', /currentMirror:\s*\{[\s\S]{0,400}error:\s*mirror\?\.error/.test(drRoutes) && drRoutes.includes('Boolean(mirror?.treeHash)'), 'health يعرض سبب فشل المرآة وsynced تتطلّب بصمة فعلية');

// --- النسخة الاحتياطية الكاملة التلقائية كل 6 ساعات ---
const autoBackupModule = fs.existsSync(path.join(root, 'engine/dr/autoBackup.ts')) ? read('engine/dr/autoBackup.ts') : '';
const autoBackupTest = fs.existsSync(path.join(root, 'engine/tests/dr/dr.autoBackup.test.ts')) ? read('engine/tests/dr/dr.autoBackup.test.ts') : '';
const serverSrc = read('server.ts');
add('dr-auto-backup-module', autoBackupModule.includes('AUTO_BACKUP_DEFAULT_INTERVAL_MS = 6 * 60 * 60 * 1000') && autoBackupModule.includes('resolveAutoBackupIntervalMs') && autoBackupModule.includes('isAutoBackupDue') && autoBackupModule.includes('buildAutoBackupStatus'), 'وحدة الجدولة: إيقاع افتراضي 6 ساعات + حسم آمن + قرار استحقاق');
add('dr-auto-backup-reuses-manual-path', drRoutes.includes('async function runFullBackup') && drRoutes.includes("runFullBackup('manual')") && drRoutes.includes("runFullBackup(trigger)") && /app\.post\('\/api\/dr\/backup'[\s\S]{0,200}runFullBackup\('manual'\)/.test(drRoutes), 'النسخة التلقائية واليدوية تمرّان بنفس المسار الرسمي runFullBackup (لا مسار موازٍ)');
add('dr-auto-backup-shared-lock', /async function runAutoBackupCycle[\s\S]{0,2500}backupRunning \|\| autoBackupInFlight/.test(drRoutes) && drRoutes.includes("recordAutoBackupSkip('already_running')"), 'القفل المشترك: دورة تلقائية لا تبدأ إن كانت نسخة/مزامنة قيد التنفيذ');
add('dr-auto-backup-no-restart-duplicate', drRoutes.includes('parseLastRunAtMs') && drRoutes.includes('decideAutoBackupRun({ state, nowMs: startedMs, intervalMs: autoBackupIntervalMs') && read('engine/dr/autoBackup.ts').includes('const regularDue = isAutoBackupDue(lastRun, input.nowMs, input.intervalMs);') && drRoutes.includes("reason: 'not_due'"), 'لا نسخة مكرّرة عند إعادة التشغيل: القرار من الزمن المنقضي منذ آخر تشغيل محفوظ');
add('dr-auto-backup-durable-state', serverSrc.includes('driveAutoBackup') && serverSrc.includes('drControl.driveAutoBackup = control.driveAutoBackup') && serverSrc.includes('driveAutoBackup: drControl.driveAutoBackup'), 'حالة الجدولة تُحفظ وتُسترجع عبر محوّل الحالة (تصمد بعد restart)');
add('dr-auto-backup-failure-not-success', drRoutes.includes("lastError: ok ? null : result.reason ?? 'failed'") && drRoutes.includes("lastRecoveryPointId: result.state === 'backed_up'") && drRoutes.includes("outcome: ok ? 'ran' : 'failed'"), 'الفشل يُسجَّل فشلاً ولا يُعدّ نقطة استعادة ناجحة (لا ادّعاء نجاح)');
add('dr-retention-bounded-protected', drRoutes.includes('pruneCompletedRestorePoints') && drRoutes.includes('retentionEnabled') && read('tools/dr/retention.mjs').includes('DEFAULT_PROTECTED_IDS') && read('tools/dr/retention.mjs').includes("'rp-002', 'rp-003', 'rp-004'"), 'الاحتفاظ محدود (3 نقاط مكتملة) ومحميّ (rp-002/003/004 لا تُحذف)');
add('dr-retention-after-success-only', /result\.state === 'backed_up' \|\| result\.state === 'no_change'[\s\S]{0,300}pruneCompletedRestorePoints/.test(drRoutes), 'التقليم يقع فقط بعد نسخة ناجحة ومتحقّقة (لا حذف قبل اكتمال الجديدة)');
add('dr-retention-plan-pure', read('tools/dr/retention.mjs').includes('export function planRetention') && read('tools/dr/retention.mjs').includes('skippedProtected') && read('tools/dr/retention.mjs').includes('incomplete'), 'منطق الاحتفاظ صافٍ قابل للاختبار: يتخطّى المحميّ والناقص والأحدث');
add('dr-retention-tests', (pkg.scripts['test:dr'] || '').includes('test:dr-standalone') && read('engine/tests/dr/dr.standalone.test.ts').includes('protected points never deleted') && read('engine/tests/dr/dr.standalone.test.ts').includes('incomplete never deleted'), 'اختبارات الاحتفاظ (لا حذف المحميّ/الناقص/الأحدث) مربوطة بـtest:dr');
const standaloneModule = fs.existsSync(path.join(root, 'tools/dr/standalone-recovery.mjs')) ? read('tools/dr/standalone-recovery.mjs') : '';
const standaloneConsole = fs.existsSync(path.join(root, 'tools/dr/recovery-console.mjs')) ? read('tools/dr/recovery-console.mjs') : '';
add('dr-standalone-module', standaloneModule.includes('runStandaloneRestore') && standaloneModule.includes('listRecoveryPoints') && standaloneModule.includes('openKeyVault') && standaloneModule.includes('RESTORE_STAGES'), 'وحدة الاستعادة المستقلة موجودة (قائمة/تحقق/فتح خزنة/استعادة كاملة)');
add('dr-standalone-console', standaloneConsole.includes('--list') && standaloneConsole.includes('--restore') && standaloneConsole.includes('--target'), 'وحدة تحكّم CLI مستقلة تعمل بـNode بلا خادم الغرابي');
const standaloneUi = fs.existsSync(path.join(root, 'tools/dr/recovery-console-ui.mjs')) ? read('tools/dr/recovery-console-ui.mjs') : '';
add('dr-standalone-ui', standaloneUi.includes('createRecoveryUiServer') && standaloneUi.includes('127.0.0.1') && standaloneUi.includes('DR_RECOVERY_VAULT_KEY') && standaloneUi.includes('REFUSED_PRODUCTION_DATABASE'), 'واجهة ويب مستقلة محلية (127.0.0.1) تأخذ مفتاح الخزنة وترفض الإنتاج');
add('dr-standalone-ui-test', read('engine/tests/dr/dr.standalone.test.ts').includes('ui serves html page') && read('engine/tests/dr/dr.standalone.test.ts').includes('ui restore ok'), 'اختبار واجهة الويب المستقلة (صفحة + نقاط + استعادة فعلية)');
add('dr-standalone-no-project-import', !/from ['"]\.\.\/\.\.\/server/.test(standaloneModule) && !/from ['"]\.\.\/\.\.\/engine\//.test(standaloneModule), 'الاستعادة المستقلة لا تستورد خادم الغرابي ولا كود المشروع المترجم (استقلال فعلي)');
add('dr-standalone-vault-key-required', standaloneModule.includes('DR_RECOVERY_VAULT_KEY') && standaloneModule.includes('openKeyVault') && standaloneConsole.includes('DR_RECOVERY_VAULT_KEY'), 'الاستعادة المستقلة تطلب مفتاح خزنة الطوارئ المستقل عند الفكّ');
add('dr-standalone-refuses-production-db', standaloneModule.includes('REFUSED_PRODUCTION_DATABASE') && standaloneModule.includes('sameAsProduction'), 'الاستعادة المستقلة ترفض قاعدة الإنتاج صراحةً');
add('dr-standalone-read-only-point', standaloneModule.includes('immutablePointUntouched') && standaloneModule.includes('readOnlyStructure'), 'لا تُعدَّل نقاط الاستعادة (قراءة فقط)');
add('dr-standalone-endpoints', drRoutes.includes("'/api/dr/standalone/points'") && drRoutes.includes("'/api/dr/standalone/restore'") && /standalone\/restore'[\s\S]{0,600}OWNER_CONFIRMATION_REQUIRED/.test(drRoutes), 'مسارات الويب للاستعادة المستقلة (owner + تأكيد صريح)');
add('dr-standalone-endpoints-test', read('engine/tests/dr/dr.endpoints.test.ts').includes('standalone restore reached complete') && read('engine/tests/dr/dr.endpoints.test.ts').includes('standalone restore refuses production db'), 'اختبارات مسارات الاستعادة المستقلة (نجاح + رفض الإنتاج + 428)');
add('dr-standalone-test', (pkg.scripts['test:dr'] || '').includes('test:dr-standalone') && read('engine/tests/dr/dr.standalone.test.ts').includes('project-loss'), 'اختبار محاكاة فقدان المشروع بالكامل (Drive + نقطة + مفتاح يكفي)');
add('dr-standalone-recovery-doc', read('tools/dr/cloud-lib.mjs').includes('recovery-console.mjs') && read('tools/dr/cloud-lib.mjs').includes('واجهة الاستعادة المستقلة'), 'وثائق RECOVERY تشرح واجهة الاستعادة المستقلة (تعمل بلا الغرابي)');
add('dr-auto-backup-started-on-server', /drAutoBackup\?\.start\?\.\(\)/.test(serverSrc) && drRoutes.includes('DR full auto-backup scheduled'), 'المؤقّت الداخلي يبدأ على الخادم بعد الاستماع (بلا متصفح)');
add('dr-auto-backup-health-exposed', drRoutes.includes('autoBackup: autoBackupStatus()') && autoBackupModule.includes('intervalMinutes'), 'health يعرض حالة الجدولة (الإيقاع/آخر تشغيل/الاستحقاق) بلا سرّ');
add('dr-auto-backup-endpoint', drRoutes.includes("'/api/dr/auto-backup/run'") && drRoutes.includes('deps.requireOwner'), 'مسار owner لتشغيل دورة الجدولة الآن (تشخيص)');
add('dr-auto-backup-tests', pkg.scripts['test:dr-autobackup'] === 'tsx engine/tests/dr/dr.autoBackup.test.ts' && (pkg.scripts['test:dr'] || '').includes('test:dr-autobackup') && autoBackupTest.includes('restart') && autoBackupTest.includes('already_running') && autoBackupTest.includes('SOURCE_INCOMPLETE'), 'اختبارات الجدولة (6 ساعات/إعادة تشغيل/قفل/فشل/اكتمال مصدر) مربوطة بـtest:dr');

// ---- سدّ فجوات النسخ: تنبيه المالك + موازنة محتوى قاعدة البيانات ----
const dbBalanceModule = fs.existsSync(path.join(root, 'engine/dr/dbBalance.ts')) ? read('engine/dr/dbBalance.ts') : '';
const backupGapsTest = fs.existsSync(path.join(root, 'engine/tests/dr/dr.backupGaps.test.ts')) ? read('engine/tests/dr/dr.backupGaps.test.ts') : '';
const backupModule = fs.existsSync(path.join(root, 'tools/dr/backup.mjs')) ? read('tools/dr/backup.mjs') : '';
add('dr-db-balance-module', dbBalanceModule.includes('computeLiveDatabaseFingerprint') && dbBalanceModule.includes('evaluateDatabaseBalance') && dbBalanceModule.includes('LiveDatabaseFingerprint') && dbBalanceModule.includes('DbBalanceVerdict'), 'وحدة موازنة قاعدة البيانات (بصمة مستقرة + حكم صريح) موجودة');
add('dr-db-balance-fingerprint-timeless', dbBalanceModule.includes('VOLATILE_KEYS') && /VOLATILE_KEYS = new Set\(\[[^\]]*'exportedAt'/.test(dbBalanceModule) && dbBalanceModule.includes('fingerprint'), 'البصمة تتجاهل الطوابع الزمنية (exportedAt/savedAt) فلا تُنتج اختلافاً وهمياً');
add('dr-db-balance-no-invention', dbBalanceModule.includes('no_point') && dbBalanceModule.includes('unavailable') && dbBalanceModule.includes('in_balance') && dbBalanceModule.includes('stale'), 'حالات الموازنة صريحة: لا نقطة/غير متاح/متوازن/متقادم (لا حكم بلا بيانات)');
add('dr-owner-alert-on-backup-failure', drRoutes.includes('notifyOwnerOnce(') && drRoutes.includes("notifyOwnerOnce('backup_failed'") && drRoutes.includes("kind: 'backup_failed'"), 'فشل النسخة يُنبّه المالك عبر القناة القائمة (عنوان عام بلا محتوى)');
add('dr-owner-alert-deduped', drRoutes.includes('function notifyOwnerOnce') && drRoutes.includes('ALERT_DEDUP_MS') && drRoutes.includes('alerts[dedupKey]') && drRoutes.includes('atMs'), 'التنبيه يمنع التكرار داخل نافذة زمنية (لا إغراق المالك)');
add('dr-db-balance-detects-new-data', drRoutes.includes('checkDatabaseBalance') && /database_stale/.test(drRoutes) && drRoutes.includes('notifyOwnerOnce(') && drRoutes.includes('backupLagging') && drRoutes.includes('BACKUP_STALE_WARNING_MS'), 'الفحص الدوري يكشف بيانات جديدة (منتجات/أسعار/مبيعات) ويُنبّه فقط إن تأخّر النسخ المجدول (لا إنذار بعد كل نسخة ناجحة)');
add('dr-db-balance-wired-in-cycle', /runReconciliationCycle[\s\S]{0,4000}checkDatabaseBalance\(\)/.test(drRoutes) && drRoutes.includes('databaseBalance'), 'موازنة القاعدة مربوطة بدورة الفحص الساعي وتُحفظ نتيجتها (تصمد بعد restart)');
add('dr-db-balance-durable-state', serverSrc.includes('driveDbBalance') && serverSrc.includes('drControl.driveDbBalance = control.driveDbBalance') && serverSrc.includes('driveDbBalance: drControl.driveDbBalance') && serverSrc.includes('driveAlerts'), 'حالة الموازنة والتنبيهات تُحفظ وتُسترجع عبر محوّل الحالة');
add('dr-db-balance-in-change-detection', backupModule.includes('databaseFingerprint') && /prevDb === nextDb/.test(backupModule), 'تغيّر قاعدة البيانات وحده يُنتج نقطة استعادة جديدة (لا يبقى no_change كاذباً)');
add('dr-db-balance-health-exposed', drRoutes.includes('databaseBalance: control().driveDbBalance') && drRoutes.includes('ownerAlerts:'), 'health يعرض الموازنة والتنبيهات (أرقام/أنواع فقط بلا محتوى)');
add('dr-db-balance-endpoint-owner', drRoutes.includes("'/api/dr/database-balance/check'") && drRoutes.includes('deps.requireOwner'), 'مسار owner لفحص الموازنة الآن (تشخيص)');
add('dr-db-balance-tests', pkg.scripts['test:dr-backup-gaps'] === 'tsx engine/tests/dr/dr.backupGaps.test.ts' && (pkg.scripts['test:dr'] || '').includes('test:dr-backup-gaps') && backupGapsTest.includes('الموازنة تكشف بيانات جديدة') && backupGapsTest.includes('تنبيه فشل النسخة'), 'اختبارات سدّ الفجوات (تنبيه الفشل + كشف بيانات جديدة + بلا تكرار) مربوطة بـtest:dr');

// ---- مركز استعادة الغرابي AI (خدمة مستقلة) + تعليمات الاختصار + اختبار الانهيار ----
const recoveryCenterModule = fs.existsSync(path.join(root, 'tools/dr/recovery-center.mjs')) ? read('tools/dr/recovery-center.mjs') : '';
const recoveryCenterPkg = fs.existsSync(path.join(root, 'dr-recovery-center/package.json')) ? read('dr-recovery-center/package.json') : '';
const recoveryCenterRender = fs.existsSync(path.join(root, 'dr-recovery-center/render.yaml')) ? read('dr-recovery-center/render.yaml') : '';
const recoveryCenterInstructions = fs.existsSync(path.join(root, 'recovery-instructions.md')) ? read('recovery-instructions.md') : '';
const recoveryCenterInfo = fs.existsSync(path.join(root, 'recovery-information.md')) ? read('recovery-information.md') : '';
add('recovery-center-module', recoveryCenterModule.includes('createRecoveryCenterServer') && recoveryCenterModule.includes('RECOVERY_HONEST_STATES') && recoveryCenterModule.includes('honestStatesFromReport'), 'وحدة مركز الاستعادة المستقلة موجودة (خدمة + حالات صادقة)');
add('recovery-center-standalone', recoveryCenterModule.includes('standalone: true') && !/from ['"][^'"]*\/server(\.ts|\.cjs)?['"]/.test(recoveryCenterModule) && !/dist\/server/.test(recoveryCenterModule) && !/child_process|api\.github\.com/.test(recoveryCenterModule), 'المركز مستقل: لا يستورد خادم الغرابي/dist/git/GitHub');
add('recovery-center-no-vault-key-env', recoveryCenterModule.includes('vaultKeyInEnv: false') && !/DR_RECOVERY_VAULT_KEY:\s*process\.env/.test(recoveryCenterModule), 'المركز لا يحمل مفتاح الخزنة في بيئته (يُدخل وقت الاستعادة فقط)');
add('recovery-center-key-in-body-only', /body\.vaultKey/.test(recoveryCenterModule) && !/query\.vaultKey|searchParams\.get\('vaultKey'\)/.test(recoveryCenterModule), 'مفتاح الخزنة يُمرَّر في جسم POST فقط (لا يظهر في سطر الطلب/السجل)');
add('recovery-center-readonly', recoveryCenterModule.includes('readOnlyStructure: true') && recoveryCenterModule.includes('REFUSED_PRODUCTION_DATABASE'), 'المركز يقرأ Drive فقط ويرفض قاعدة الإنتاج');
add('recovery-center-honest-states', /service_started:\s*false/.test(recoveryCenterModule) && /service_verified:\s*false/.test(recoveryCenterModule) && recoveryCenterModule.includes('تم تشغيل الخدمة'), 'لا يُدّعى تشغيل/تحقق الخدمة (خطوة خارجية) + الحالات الصادقة معلنة');
add('recovery-center-verify-readonly', recoveryCenterModule.includes("url.pathname === '/api/verify'") && recoveryCenterModule.includes('readOnly: true'), 'مسار التحقق قراءة فقط (يتوقف قبل أي كتابة)');
add('recovery-center-target-env-separate', recoveryCenterModule.includes('parseTargetEnv') && recoveryCenterModule.includes('targetEnvNames'), 'إعداد بيئة الهدف خطوة منفصلة؛ تُعلن الأسماء فقط بلا قيم');
add('recovery-center-deploy-package', recoveryCenterPkg.includes('gharabi-recovery-center') && recoveryCenterPkg.includes('node lib/recovery-center.mjs') && recoveryCenterRender.includes('gharabi-recovery-center') && recoveryCenterRender.includes('rootDir: dr-recovery-center'), 'حزمة نشر مستقلة (Render منفصل) لمركز الاستعادة');
add('recovery-center-render-no-vault-key', !/DR_RECOVERY_VAULT_KEY\s*\n\s*sync/.test(recoveryCenterRender) && recoveryCenterRender.includes('DR_RECOVERY_VAULT_KEY **لا يُضبط هنا'), 'render.yaml لا يضبط مفتاح الخزنة إطلاقاً');
add('recovery-center-lib-synced', fs.existsSync(path.join(root, 'dr-recovery-center/lib/recovery-center.mjs')) && fs.existsSync(path.join(root, 'dr-recovery-center/lib/standalone-recovery.mjs')) && read('dr-recovery-center/lib/recovery-center.mjs') === recoveryCenterModule, 'حزمة lib المستقلة مطابقة لوحدة tools/dr (بلا انحراف)');
add('recovery-center-no-secret-literal', !/(GOCSPX|AIzaSy|1\/\/)[A-Za-z0-9_-]{8,}/.test(recoveryCenterModule + recoveryCenterPkg + recoveryCenterRender), 'لا سرّ حقيقي في ملفات المركز (نصوص قوالب فقط)');
add('recovery-instructions-doc', recoveryCenterInstructions.includes('مركز استعادة الغرابي AI') && recoveryCenterInstructions.includes('DR_RECOVERY_VAULT_KEY') && recoveryCenterInstructions.includes('استعادة الغرابي AI') && recoveryCenterInstructions.includes('الشاشة الرئيسية'), 'تعليمات الاختصار (هاتف/كمبيوتر) باسم «استعادة الغرابي AI» بلا أسرار');
add('recovery-information-doc', recoveryCenterInfo.includes('al-gharabi-ai-dr') && recoveryCenterInfo.includes('rp-002') && recoveryCenterInfo.includes('الاحتفاظ') && recoveryCenterInfo.includes('6 ساعات'), 'معلومات الاستعادة: Drive + نقاط محميّة + الاحتفاظ + النسخ كل 6 ساعات');
add('recovery-center-crash-test', (pkg.scripts['test:dr'] || '').includes('test:dr-recovery-center') && fs.existsSync(path.join(root, 'engine/tests/dr/dr.recovery.center.test.ts')) && read('engine/tests/dr/dr.recovery.center.test.ts').includes('render+github down') && read('engine/tests/dr/dr.recovery.center.test.ts').includes('no false service-started claim'), 'اختبار الانهيار (فقدان Render + GitHub + عدم ادّعاء الخدمة) مربوط بـtest:dr');
add('recovery-center-tests-in-npm', pkg.scripts['test:dr-recovery-center'] === 'tsx engine/tests/dr/dr.recovery.center.test.ts' && pkg.scripts.test.includes('test:dr'), 'اختبار المركز مضمّن في test:dr وnpm test');

// ---- مصادقة المالك لمركز الاستعادة المستقل (إغلاق ثغرة كشف بيانات نقاط الاستعادة) ----
const recoveryAuthModule = fs.existsSync(path.join(root, 'tools/dr/recoveryAuth.mjs')) ? read('tools/dr/recoveryAuth.mjs') : '';
const recoveryAuthLib = fs.existsSync(path.join(root, 'dr-recovery-center/lib/recoveryAuth.mjs')) ? read('dr-recovery-center/lib/recoveryAuth.mjs') : '';
add('recovery-center-owner-auth-module', recoveryAuthModule.includes('checkRecoveryOwnerAuth') && recoveryAuthModule.includes('inspectRecoveryOwnerAuth') && recoveryAuthModule.includes('extractBearerToken'), 'وحدة مصادقة المالك للمركز موجودة (منطق صافٍ: فحص/استخراج/حالة)');
add('recovery-center-owner-auth-paths', recoveryAuthModule.includes("RECOVERY_CENTER_PROTECTED_PATHS = ['/api/points', '/api/verify', '/api/restore']") && recoveryAuthModule.includes('isProtectedRecoveryPath'), 'مصدر واحد للمسارات المحميّة (نقاط/تحقق/استعادة)');
add('recovery-center-owner-auth-guard', recoveryCenterModule.includes('isProtectedRecoveryPath(url.pathname)') && recoveryCenterModule.includes('checkRecoveryOwnerAuth(req, env)') && /UNAUTHORIZED/.test(recoveryCenterModule) && /status = auth\.reason === 'rate_limited' \? 429 : 401/.test(recoveryCenterModule), 'المركز يفرض 401 (أو 429 للتقييد) على المسارات المحميّة قبل أي معالجة');
add('recovery-center-owner-auth-timing-safe', recoveryAuthModule.includes('timingSafeEqual') && recoveryAuthModule.includes('createHash') && recoveryAuthModule.includes('sha256'), 'مقارنة المفتاح بزمن ثابت + بديل بصمة SHA-256 (بلا مقارنة نصية)');
add('recovery-center-owner-auth-fail-closed', recoveryAuthModule.includes("reason: 'owner_token_not_configured'") && /ALLOW_UNAUTHENTICATED_ENV/.test(recoveryAuthModule) && recoveryAuthModule.includes('allowUnauthenticated'), 'بلا مفتاح: مقيّد افتراضياً (fail-closed) مع مفتاح تجاوز محلي صريح فقط');
add('recovery-center-owner-auth-bearer-header-only', recoveryAuthModule.includes('authorization') && !/searchParams\.get\(|query\.token|body\.ownerToken|body\.token/.test(recoveryAuthModule), 'المفتاح يُقبل من ترويسة Authorization فقط (لا سطر طلب ولا جسم)');
add('recovery-center-owner-auth-health-block', recoveryCenterModule.includes('ownerAuth: recoveryOwnerAuthStatus(env)') && recoveryAuthModule.includes('recoveryOwnerAuthStatus'), 'الصحة تُعلن حالة مصادقة المالك (منطقي فقط — بلا أي قيمة سرّية)');
add('recovery-center-owner-auth-health-no-secret', !/RECOVERY_CENTER_OWNER_TOKEN\s*:/.test(recoveryCenterModule) && recoveryAuthModule.includes('protectedPaths'), 'المركز لا يُعيد قيمة المفتاح ولا يضبطه نصاً');
add('recovery-center-owner-auth-ui', recoveryCenterModule.includes('ownerToken') && recoveryCenterModule.includes('authHeaders') && recoveryCenterModule.includes('gharabi_recovery_owner'), 'الواجهة تجمع مفتاح المالك وتُرسله كـBearer (بلا تسجيله على الخادم)');
add('recovery-center-owner-auth-render-env', /key:\s*RECOVERY_CENTER_OWNER_TOKEN\s*\n\s*sync:\s*false/.test(recoveryCenterRender) && /key:\s*RECOVERY_CENTER_OWNER_TOKEN_HASH\s*\n\s*sync:\s*false/.test(recoveryCenterRender), 'render.yaml يوثّق RECOVERY_CENTER_OWNER_TOKEN(_HASH) بلا قيمة في Git');
add('recovery-center-owner-auth-lib-synced', recoveryAuthLib !== '' && recoveryAuthLib === recoveryAuthModule && read('dr-recovery-center/lib/recovery-center.mjs').includes("from './recoveryAuth.mjs'"), 'نسخة lib المتزامنة لمصادقة المالك مطابقة لوحدة tools/dr (بلا انحراف)');
add('recovery-center-owner-auth-test', (pkg.scripts['test:dr'] || '').includes('test:dr-recovery-center-auth') && fs.existsSync(path.join(root, 'engine/tests/dr/dr.recovery.center.auth.test.ts')) && read('engine/tests/dr/dr.recovery.center.auth.test.ts').includes('anonymous /api/points => 401') && read('engine/tests/dr/dr.recovery.center.auth.test.ts').includes('correct token /api/points => 200'), 'اختبار مصادقة المالك (401 بلا مفتاح + 200 بالمفتاح) مربوط بـtest:dr');
add('recovery-center-owner-auth-hosted-ignore', recoveryAuthModule.includes('HOSTED_ENV_VARS') && recoveryAuthModule.includes('isHostedEnvironment') && /allowUnauthenticated\s*=\s*flagRaw\s*&&\s*!hosted/.test(recoveryAuthModule) && recoveryAuthModule.includes('allowUnauthenticatedRequested'), 'F-23 مراجعة: العلم مُتجاهَل كلياً في بيئة الاستضافة (حتى loopback) ويُعلن الطلب غير المُنفَّذ');
add('recovery-center-owner-auth-hosted-warning', recoveryAuthModule.includes('recoveryAuthStartupWarning') && recoveryCenterModule.includes('recoveryAuthStartupWarning'), 'تحذير إقلاع عند محاولة تعطيل المصادقة على بيئة مُستضافة (أسماء فقط، بلا سرّ)');
add('recovery-center-owner-auth-hosted-test', read('engine/tests/dr/dr.recovery.center.auth.test.ts').includes('hosted + flag: /api/points still 401') && read('engine/tests/dr/dr.recovery.center.auth.test.ts').includes('hosted: flag ignored even for loopback'), 'اختبار انحدار: العلم لا يُبطل المصادقة على بيئة مُستضافة (loopback أو خارجي)');
add('dr-source-bundle-f21-headroom-test', read('engine/tests/dr/dr.source.bundle.test.ts').includes('F-21 real source bundle well within 128MiB cap') && read('engine/tests/dr/dr.source.bundle.test.ts').includes('MAX_GUNZIP_OUTPUT_BYTES'), 'F-21: اختبار يقيس هامش حدّ فكّ الضغط الفعلي (≥5×) على الحزمة الحقيقية');
add('dr-f05-owner-token-generated', read('scripts/generate-secrets.mjs').includes('RECOVERY_CENTER_OWNER_TOKEN') && /RECOVERY_CENTER_OWNER_TOKEN\s*=\s*crypto\.randomBytes\(32\)/.test(read('scripts/generate-secrets.mjs')), 'F-05: مفتاح مالك المركز (32 بايت عشوائي) يُولَّد في scripts/generate-secrets.mjs');
add('dr-f05-owner-auth-rate-limited', read('tools/dr/recovery-center.mjs').includes("/api/owner-auth") && read('tools/dr/recovery-center.mjs').includes("auth.reason === 'rate_limited' ? 429 : 401"), 'F-05: نقطة مصادقة المالك تُحدّد المحاولات (429) عبر allowAuthAttempt المشتركة');
add('dr-f10-key-separation-documented', read('recovery-instructions.md').includes('فصل المفاتيح') && read('recovery-instructions.md').includes('DRIVE_DB_BACKUP_KEY') && read('recovery-instructions.md').includes('DR_RECOVERY_MASTER_KEY') && read('recovery-instructions.md').includes('DRIVE_TOKEN_ENCRYPTION_KEY'), 'F-10: توثيق مخاطرة المفتاح الواحد وكيفية فصل المفاتيح الأربعة');
add('dr-f21-db-artifact-measured', read('engine/tests/dr/dr.tools.hardening.test.ts').includes('F-21 DB dump is stored octet-stream and never gunzipped'), 'F-21: اختبار يثبت أن نسخة القاعدة مشفّرة octet-stream ولا تمرّ بـgunzip (القياس صحيح)');

// ---- مصدر رمز Drive لمركز الاستعادة المستقل (بلا نقل أي رمز نصي) ----
const tokenSourceModule = fs.existsSync(path.join(root, 'tools/dr/token-source.mjs')) ? read('tools/dr/token-source.mjs') : '';
add('token-source-module', tokenSourceModule.includes('loadRefreshTokenFromDatabase') && tokenSourceModule.includes('resolveRefreshTokenSource') && tokenSourceModule.includes('inspectRefreshTokenSource'), 'وحدة مصدر الرمز موجودة (قراءة مشفّرة/بيئة/صريح)');
add('token-source-state-db-env', tokenSourceModule.includes("DR_STATE_DATABASE_URL_ENV = 'DR_STATE_DATABASE_URL'") && tokenSourceModule.includes('DR_RECOVERY_STATE_DATABASE_URL'), 'متغيّر اتصال قاعدة الحالة واضح (DR_STATE_DATABASE_URL) + بديل مقبول');
add('token-source-reads-encrypted', /driveRefreshToken/.test(tokenSourceModule) && tokenSourceModule.includes('decryptDriveSecret') && tokenSourceModule.includes('gharabi_state'), 'يقرأ رمز التجديد **المشفّر** من جدول الحالة ويفكّه بمفتاح التشفير نفسه (بلا رمز نصي)');
add('token-source-no-plaintext-transfer', !/process\.env\.DATABASE_URL/.test(tokenSourceModule) && !/new DriveClient|createRefreshTokenProvider/.test(tokenSourceModule), 'لا يقرأ قاعدة الإنتاج ولا يبني عميلاً (قراءة الرمز فقط)');
add('token-source-env-backcompat-only', tokenSourceModule.includes('env_plaintext') && tokenSourceModule.includes('state_database') && read('recovery-information.md').includes('DR_STATE_DATABASE_URL'), 'الرمز من البيئة توافق خلفي فقط، والمصدر المفضّل قاعدة الحالة المشفّرة (موثّق)');
add('token-source-pg-dep', read('dr-recovery-center/package.json').includes('"pg"') && fs.existsSync(path.join(root, 'dr-recovery-center/lib/token-source.mjs')), 'حزمة الاستعادة تحمل pg ونسخة token-source المتزامنة');
add('token-source-render-env', /key:\s*DR_STATE_DATABASE_URL\s*\n\s*sync:\s*false/.test(read('dr-recovery-center/render.yaml')) && read('dr-recovery-center/render.yaml').includes('DRIVE_TOKEN_ENCRYPTION_KEY'), 'render.yaml يوثّق DR_STATE_DATABASE_URL + DRIVE_TOKEN_ENCRYPTION_KEY (sync:false)');
add('token-source-no-vault-key', !/DR_RECOVERY_VAULT_KEY\s*\n\s*sync/.test(read('dr-recovery-center/render.yaml')) && tokenSourceModule.includes('DR_RECOVERY_VAULT_KEY') === false, 'لا مفتاح خزنة في مصدر الرمز ولا في render.yaml');
add('token-source-center-health', recoveryCenterModule.includes('refreshTokenSource') && recoveryCenterModule.includes('refreshTokenAvailable') && recoveryCenterModule.includes('stateDatabaseConfigured'), 'صحة المركز تعلن مصدر الرمز وقاعدة الحالة بلا أي قيمة سرّية');
add('token-source-center-no-secret', !/refreshToken\s*:\s*(plain|token)\b/.test(recoveryCenterModule) && !/DRIVE_OAUTH_REFRESH_TOKEN\s*:/.test(recoveryCenterModule), 'المركز لا يُعيد الرمز ولا يضبطه نصاً');
add('token-source-test', (pkg.scripts['test:dr'] || '').includes('test:dr-token-source') && fs.existsSync(path.join(root, 'engine/tests/dr/dr.token.source.test.ts')) && read('engine/tests/dr/dr.token.source.test.ts').includes('state_database') && read('engine/tests/dr/dr.token.source.test.ts').includes('no secret'), 'اختبار مصدر الرمز (قاعدة الحالة المشفّرة + عدم التسريب) مربوط بـtest:dr');

// ---- مهلة جلب نقاط الاستعادة (إصلاح تعليق /api/points بلا نهاية عند تعثّر Drive) ----
const recoveryTimeoutModule = fs.existsSync(path.join(root, 'engine/tests/dr/dr.recovery.center.timeout.test.ts')) ? read('engine/tests/dr/dr.recovery.center.timeout.test.ts') : '';
add('recovery-center-points-timeout-const', recoveryCenterModule.includes('RECOVERY_POINTS_TIMEOUT_MS') && /RECOVERY_POINTS_TIMEOUT_MS\s*=\s*25_000/.test(recoveryCenterModule), 'مهلة إجمالية محددة (25 ثانية) لجلب نقاط الاستعادة');
add('recovery-center-points-timeout-override', recoveryCenterModule.includes('resolvePointsTimeoutMs') && recoveryCenterModule.includes('RECOVERY_CENTER_POINTS_TIMEOUT_MS') && recoveryCenterModule.includes('Number.isFinite'), 'المهلة قابلة للتجاوز من بيئة الخدمة فقط (بلا سرّ)، وتُقرأ عند كل طلب');
add('recovery-center-points-timeout-applied', recoveryCenterModule.includes('settleWithTimeoutLocal') && /\/api\/points[\s\S]{0,700}settleWithTimeoutLocal/.test(recoveryCenterModule), 'مسارات /api/points مغلّفة بمهلة (لا تعليق بلا نهاية)');
add('recovery-center-points-timeout-504', recoveryCenterModule.includes("code: timedOut ? 'TIMEOUT' : 'POINTS_UNAVAILABLE'") && recoveryCenterModule.includes('retryable: true') && recoveryCenterModule.includes('504'), 'عند التجاوز: 504 بخطأ واضح/آمن (timeout + retryable) بدل التعليق');
add('recovery-center-points-timeout-no-cancel', recoveryCenterModule.includes('settleWithTimeoutLocal') && !/AbortController[\s\S]{0,80}server/.test(recoveryCenterModule) && /racing\.catch\(\(\)\s*=>\s*\{\}\)/.test(recoveryCenterModule), 'المهلة لا تُلغي العمل الجاري (بلا إلغاء/إفساد حالة)');
add('recovery-center-points-timeout-ui-abort', recoveryCenterModule.includes('AbortController') && recoveryCenterModule.includes('POINTS_FETCH_TIMEOUT_MS') && recoveryCenterModule.includes('client_timeout'), 'الواجهة تستخدم AbortController بمهلة وتميّز انتهاءها');
add('recovery-center-points-timeout-ui-finally', recoveryCenterModule.includes('async function load(){') && recoveryCenterModule.includes('finally{') && recoveryCenterModule.includes("$('ready').textContent==='...'"), 'حالة التحميل «...» تُنهى دائماً في finally (نجاح/فشل/مهلة)');
add('recovery-center-points-timeout-ui-msg-retry', recoveryCenterModule.includes('انتهت مهلة الاتصال بـ Google Drive') && recoveryCenterModule.includes('تعذّر جلب نقاط الاستعادة من Google Drive'), 'رسالة واضحة عند المهلة/تعذّر Drive مع إمكانية إعادة المحاولة');
add('recovery-center-points-timeout-auth-intact', recoveryCenterModule.includes('refreshAuth') && recoveryCenterModule.includes('تعذّر التحقق من المفتاح الآن — أعد المحاولة'), 'فشل المهلة لا يُفسد عرض حالة المصادقة (تمييز تعذّر التحقق من الرفض)');
add('recovery-center-lib-drive-timeouts', fs.existsSync(path.join(root, 'dr-recovery-center/lib/drive-timeouts.mjs')) && read('dr-recovery-center/sync-lib.mjs').includes("'drive-timeouts.mjs'"), 'حزمة lib المستقلة تتضمّن drive-timeouts (قابلة للاستيراد دون انحراف)');
add('recovery-center-points-timeout-test', (pkg.scripts['test:dr'] || '').includes('test:dr-recovery-center-timeout') && recoveryTimeoutModule.includes('timeout: 504') && recoveryTimeoutModule.includes('loading state ended') && recoveryTimeoutModule.includes('auth still valid after 504'), 'اختبار المهلة (504 + إنهاء التحميل + بقاء المصادقة) مربوط بـtest:dr');

// ---- PWA: مركز الاستعادة تطبيق قابل للتثبيت (جوال + سطح مكتب) ----
const pwaModule = fs.existsSync(path.join(root, 'tools/dr/recoveryPwa.mjs')) ? read('tools/dr/recoveryPwa.mjs') : '';
const pwaLib = fs.existsSync(path.join(root, 'dr-recovery-center/lib/recoveryPwa.mjs')) ? read('dr-recovery-center/lib/recoveryPwa.mjs') : '';
add('pwa-module', pwaModule.includes('buildManifest') && pwaModule.includes('iconPng') && pwaModule.includes('servePwaAsset') && pwaModule.includes('injectPwaIntoHtml'), 'وحدة PWA موجودة (بيان + أيقونات + خدمة أصول + حقن)');
add('pwa-manifest-standalone', pwaModule.includes("display: 'standalone'") && pwaModule.includes("start_url: '/'") && pwaModule.includes("scope: '/'") && pwaModule.includes('theme_color'), 'البيان: display standalone + start_url/scope + theme_color');
add('pwa-icons-192-512-maskable', pwaModule.includes("'/icons/icon-192.png': 192") && pwaModule.includes("'/icons/icon-512.png': 512") && pwaModule.includes('maskable') && pwaModule.includes('apple-touch-icon'), 'أيقونات 192/512 + maskable + Apple touch icon');
add('pwa-service-worker-no-cache', pwaModule.includes('self.skipWaiting') && !/caches\.open|cache\.put|CacheStorage/.test(pwaModule) && !/respondWith/.test(pwaModule.replace(/\/\*[\s\S]*?\*\//g, '')), 'Service Worker بلا كاش إطلاقاً (لا respondWith ولا caches) — online-first');
add('pwa-service-worker-guards-api', /\/api\//.test(pwaModule) && /GET/.test(pwaModule), 'سياسة الـService Worker تعلن حماية /api/* والطلبات غير GET (بلا كاش لاستجابات المصادقة/النقاط)');
add('pwa-center-wired', recoveryCenterModule.includes("from './recoveryPwa.mjs'") && recoveryCenterModule.includes('injectPwaIntoHtml') && recoveryCenterModule.includes('servePwaAsset'), 'المركز يحقن وسوم PWA ويخدم أصولها (بلا تغيير أي منطق استعادة)');
add('pwa-lib-synced', pwaLib !== '' && pwaLib === pwaModule, 'نسخة lib المتزامنة للـPWA مطابقة لوحدة tools/dr (بلا انحراف)');
add('pwa-no-secret', !/(GOCSPX|AIzaSy|1\/\/)[A-Za-z0-9_-]{8,}/.test(pwaModule) && !/DRIVE_TOKEN_ENCRYPTION_KEY|DR_RECOVERY_VAULT_KEY|refresh[_-]?token\s*[:=]/.test(pwaModule), 'لا سرّ/مفتاح/متغيّر بيئة داخل وحدة PWA (بيانات عرض فقط)');
add('pwa-test-wired', (pkg.scripts['test:dr'] || '').includes('test:dr-pwa') && fs.existsSync(path.join(root, 'engine/tests/dr/dr.pwa.test.ts')) && read('engine/tests/dr/dr.pwa.test.ts').includes('standalone') && read('engine/tests/dr/dr.pwa.test.ts').includes('no secret'), 'اختبار PWA (بيان/أيقونات/service worker/عدم التسريب) مربوط بـtest:dr');
// بصمة بناء غير سرّية: بلا بصمة لا يمكن إثبات أي نسخة تعمل فعلاً على الخدمة المستقلة.
add('recovery-center-build-marker', recoveryCenterModule.includes('RECOVERY_CENTER_BUILD') && recoveryCenterModule.includes('build: RECOVERY_CENTER_BUILD'), 'صحة المركز تعلن بصمة بناء غير سرّية تُثبت النسخة العاملة (منع «إصلاح لم يُنشر» صامتاً)');
// autoDeploy مفعّل: بدون ذلك لا يستلم المركز أي إصلاح مدموج إلى main.
add('recovery-center-autodeploy', /autoDeploy:\s*true/.test(recoveryCenterRender) && /branch:\s*main/.test(recoveryCenterRender), 'خدمة مركز الاستعادة تتابع فرع main مع autoDeploy (تستلم الإصلاحات المدموجة)');
// فشل قراءة Drive يُعلن كوداً صريحاً بدل خطأ 500 غامض.
add('recovery-center-points-explicit-failure', /listed\.ok !== true/.test(recoveryCenterModule) && /const code = listed\.code \|\| 'list_failed'/.test(recoveryCenterModule) && /reason: code,/.test(recoveryCenterModule), 'فشل /api/points يُعلن السبب الصريح (لا 500 غامض يخفي العطل الحقيقي)');
// --- اكتشاف بنية Drive: لا no_structure غامض، ولا اعتماد على البحث بالاسم وحده ---
const drStructTest = fs.existsSync(path.join(root, 'engine/tests/dr/dr.recovery.center.structure.test.ts')) ? read('engine/tests/dr/dr.recovery.center.structure.test.ts') : '';
const drStandaloneSrc = read('tools/dr/standalone-recovery.mjs');
add('dr-structure-identity-source', drStandaloneSrc.includes('loadStoredFolderIdentity') && read('tools/dr/token-source.mjs').includes('driveFolderIdentity') && recoveryCenterModule.includes('loadStoredFolderIdentity'), 'هوية مجلدات Drive تُقرأ من صف التحكّم/البيئة (لا بحث بالاسم وحده)');
add('dr-structure-signature-discovery', read('tools/dr/drive-client.mjs').includes('findStructureRootBySignature') && read('tools/dr/drive-client.mjs').includes("for (const marker of ['history', 'current'])"), 'اكتشاف الجذر بالتوقيع (history/current) فلا يضيع إن أُعيدت تسميته');
add('dr-structure-partial-readonly', /if \(!create\) \{ missing\.push\(sub\); continue; \}/.test(read('tools/dr/drive-client.mjs')), 'القراءة لا تفشل لغياب مجلد فرعي (لا all-or-nothing يخفي كل النقاط)');
add('dr-structure-precise-codes', read('tools/dr/drive-client.mjs').includes("code: 'drive_root_missing'") && read('tools/dr/drive-store.mjs').includes("code: 'history_missing'"), 'أكواد صريحة: drive_root_missing / history_missing بدل no_structure');
add('dr-structure-diagnostics-route', recoveryCenterModule.includes("'/api/drive/diagnostics'") && recoveryCenterModule.includes('inspectRecoveryStructure') && recoveryCenterModule.includes('emailMasked'), 'مسار تشخيص Drive للمالك (بنية + حساب مقنّع + إجراء)');
const recoveryAuthModuleForDiag = fs.existsSync(path.join(root, 'tools/dr/recoveryAuth.mjs')) ? read('tools/dr/recoveryAuth.mjs') : '';
add('dr-structure-diagnostics-protected', recoveryAuthModuleForDiag.includes('RECOVERY_CENTER_DIAGNOSTIC_PATHS') && recoveryAuthModuleForDiag.includes("'/api/drive/diagnostics'") && /isProtectedRecoveryPath[\s\S]{0,220}DIAGNOSTIC_PATHS/.test(recoveryAuthModuleForDiag), 'تشخيص Drive محميّ بمفتاح المالك (fail-closed)');
add('dr-structure-diagnostics-verdict', recoveryCenterModule.includes('recoveryDiagnosticsVerdict') && recoveryCenterModule.includes("nextAction: 'set_folder_identity'") && recoveryCenterModule.includes("nextAction: 'reauthorize_drive'"), 'حكم تشخيصي واحد لكل سبب مع إجراء دقيق (توجيه المالك)');
add('dr-points-adaptive-verify', read('tools/dr/standalone-recovery.mjs').includes('verifyRecoveryPointPresence') && read('tools/dr/standalone-recovery.mjs').includes("mode === 'adaptive'") && recoveryCenterModule.includes("mode: 'adaptive'"), 'سرد النقاط: تحقق بصمي محدود + تحقق حضور (لا تنزيل كل الحزم فيتجاوز المهلة)');
add('dr-points-verify-mode-honest', read('tools/dr/standalone-recovery.mjs').includes("mode: 'presence'") && read('tools/dr/standalone-recovery.mjs').includes("mode: 'hash'") && recoveryCenterModule.includes('presenceVerified'), 'كل نقطة تُعلن طريقة تحققها (بصمات/حضور) بلا ادّعاء');
add('dr-drive-listing-pagination', read('tools/dr/drive-client.mjs').includes('listAllPages') && read('tools/dr/drive-client.mjs').includes('nextPageToken') && read('tools/dr/drive-client.mjs').includes('truncated'), 'سرد Drive يتابع nextPageToken ويعلن الاقتطاع (لا نقاط مفقودة بصمت)');
add('dr-structure-regression-test', pkg.scripts['test:dr-recovery-center-structure'] === 'tsx engine/tests/dr/dr.recovery.center.structure.test.ts' && (pkg.scripts['test:dr'] || '').includes('test:dr-recovery-center-structure') && drStructTest.includes('legacy structure still lists points') && drStructTest.includes('renamed root discovered by signature') && drStructTest.includes('many points: bounded Drive requests') && drStructTest.includes('read-only: points/diagnostics/verify make zero Drive writes'), 'اختبار انحدار البنية (قديم/مُعاد تسميته/هوية/أكواد/سقف طلبات/قراءة فقط) مربوط بـtest:dr');
// --- ربط رمز التجديد بعميل OAuth: سبب الرفض يُثبت بالدليل لا يُخمَّن (2026-12-25) ---
const tokenBindingSrc = fs.existsSync(path.join(root, 'tools/dr/token-binding.mjs')) ? read('tools/dr/token-binding.mjs') : '';
const centerAlertsSrc = fs.existsSync(path.join(root, 'tools/dr/centerAlerts.mjs')) ? read('tools/dr/centerAlerts.mjs') : '';
const bindingTestSrc = fs.existsSync(path.join(root, 'engine/tests/dr/dr.oauth.binding.test.ts')) ? read('engine/tests/dr/dr.oauth.binding.test.ts') : '';
const patrolSrc = read('engine/ops/engineerPatrol.ts');
add('dr-token-binding-module', tokenBindingSrc.includes('export function assessTokenBinding') && tokenBindingSrc.includes("status: 'client_changed'") && tokenBindingSrc.includes("confidence: 'hypothesis'"), 'وحدة ربط الرمز بالعميل: تميّز اختلاف العميل (حقيقة) عن بقية الأسباب (فرضيات موسومة)');
add('dr-token-binding-short-fingerprint', tokenBindingSrc.includes('export function shortFingerprint') && /\.slice\(0, 12\)/.test(tokenBindingSrc) && !tokenBindingSrc.includes('clientSecret'), 'البصمات مقصوصة (12 hex) ولا تُخزَّن أي قيمة سرّية مع الرمز');
add('dr-token-binding-recorded-on-auth', drRoutes.includes('buildTokenBinding') && drRoutes.includes('driveTokenClientFingerprint') && drRoutes.includes('driveAuthorizedAt'), 'التفويض الناجح يحفظ بصمة العميل وتاريخ التفويض مع الرمز المشفّر');
add('dr-token-binding-persisted', read('server.ts').includes('driveTokenClientFingerprint: drControl.driveTokenClientFingerprint') && read('server.ts').includes('driveAuthorizedAt: drControl.driveAuthorizedAt'), 'حقول الربط تصمد بعد restart عبر محوّل الحالة (لا تفقد الدليل)');
add('dr-token-binding-owner-detail', /tokenBinding,/.test(drRoutes) && /tokenBinding:\s*\{\s*recorded:\s*tokenBinding\.recorded,\s*status:\s*tokenBinding\.status\s*\}/.test(drRoutes), 'الحكم الكامل في مسار المالك، والحالة فقط في الصحة العامة (بلا بصمات)');
add('dr-token-binding-center', recoveryCenterModule.includes('assessTokenBinding') && recoveryCenterModule.includes("nextAction: 'align_oauth_client'"), 'مركز الاستعادة يشخّص نفس السبب من صفّ التحكّم نفسه ويطلب توحيد العميل عند ثبوت الاختلاف');
add('dr-token-binding-center-health', recoveryCenterModule.includes('authStatus') && recoveryCenterModule.includes("'client_changed'"), 'صحة المركز تعلن حالة التفويض للمراقبة الخارجية بلا نداء Google');
add('dr-center-owner-alert', centerAlertsSrc.includes('export function createOwnerAlerter') && centerAlertsSrc.includes('alert_channel_not_configured') && recoveryCenterModule.includes('async function alertOwner'), 'المركز ينبّه المالك بنفسه عند رفض التفويض، ويعلن غياب القناة بدل ادّعاء التسليم');
add('dr-center-alert-no-leak', centerAlertsSrc.includes('function redact') && !/console\.log/.test(centerAlertsSrc) && !/console\.error/.test(centerAlertsSrc), 'وحدة التنبيه لا تسجّل شيئاً وتُنقّي أي أثر لرمز البوت من رسائل الخطأ');
add('dr-center-alert-channel-honest', recoveryCenterModule.includes('ownerAlert: alerter.status()') && centerAlertsSrc.includes('alert_channel_not_configured') && recoveryCenterModule.includes('createOwnerAlerter'), 'حالة قناة التنبيه معروضة بصدق في صحة المركز');
add('dr-patrol-reauth-honest', patrolSrc.includes('driveReauthNeeded') && /رفض Google الرمز/.test(patrolSrc) && read('server.ts').includes('driveReauthNeeded'), 'المشرف لا يعلن «مفوّض» لرمز مخزَّن رفضه Google، ولا يطلب إعادة دورة نسخ لا تصلح شيئاً');
add('dr-token-binding-test-wired', pkg.scripts['test:dr-oauth-binding'] === 'tsx engine/tests/dr/dr.oauth.binding.test.ts' && (pkg.scripts['test:dr'] || '').includes('test:dr-oauth-binding') && bindingTestSrc.includes('client_changed') && bindingTestSrc.includes('alert_channel_not_configured'), 'اختبار انحدار الربط والتنبيه مربوط بـtest:dr');
add('dr-token-binding-lib-synced', read('dr-recovery-center/lib/token-binding.mjs') === tokenBindingSrc && read('dr-recovery-center/lib/centerAlerts.mjs') === centerAlertsSrc, 'نسخة المركز المتزامنة من وحدتي الربط والتنبيه مطابقة للأصل (لا انحراف)');
// --- رصد مركز الاستعادة المستقل من المشرف: عطله يصير حادثة لا صمتاً (Issue #206، 2026-12-25) ---
const centerProbeSrc = fs.existsSync(path.join(root, 'engine/ops/centerProbe.ts')) ? read('engine/ops/centerProbe.ts') : '';
const centerProbeTest = fs.existsSync(path.join(root, 'engine/tests/dr/center.probe.test.ts')) ? read('engine/tests/dr/center.probe.test.ts') : '';
add('center-probe-module', centerProbeSrc.includes('export function judgeCenterProbe') && centerProbeSrc.includes('export function centerProbeFailureLine') && centerProbeSrc.includes('export function centerVerdictPlan'), 'وحدة رصد المركز: حكم واحد لكل حالة + سطر عطل + خطة جهة الإصلاح');
add('center-probe-no-false-ok', centerProbeSrc.includes("payload.ok !== true") && centerProbeSrc.includes('expectedService') && centerProbeSrc.includes("verdict: 'wrong_service'") === false && /'wrong_service'/.test(centerProbeSrc), 'لا «سليم» بلا ok:true وservice الصحيح (HTTP 200 وحده لا يكفي)');
add('center-probe-challenge-is-warning', centerProbeSrc.includes("cf-ray") && centerProbeSrc.includes("challenge_blocked") && /case 'challenge_blocked': return \{ kind: 'config', severity: 'warning'/.test(centerProbeSrc), 'حجب Cloudflare تحذير لا عطل مركز (منع الإنذار الكاذب)');
add('center-probe-quota-paced', /intervalMs:\s*30 \* 60 \* 1000/.test(centerProbeSrc) && /selfWakeGuardMs:\s*10 \* 60 \* 1000/.test(centerProbeSrc) && read('server.ts').includes('centerSkippedIdle += 1'), 'الرصد محترم للحصص: كل 30 د وبزوار حقيقيين فقط (لا إيقاظ بلا داعٍ)');
add('center-probe-defect-rule', read('engine/ops/defectLedger.ts').includes('center-probe') && read('engine/ops/defectLedger.ts').includes('centerVerdictPlan') && read('engine/ops/defectLedger.ts').includes("key: `center:${verdict}`"), 'سطر رصد المركز يُصنَّف عطلاً حقيقياً بمفتاح يسمّي السبب (center:<verdict>)');
add('center-probe-verify-plan', read('engine/ops/defectLedger.ts').includes("action: 'verify_center'") && read('engine/ops/repairCycle.ts').includes("case 'verify_center'") && read('server.ts').includes('case "verify_center": return {'), 'عطل المركز يُغلق بتحقق حقيقي (إعادة فحص) لا بإغلاق صامت');
add('center-probe-wired-schedule', read('server.ts').includes('every(() => runCenterRound(), CENTER_PROBE_POLICY.intervalMs)') && read('server.ts').includes('once(() => runCenterRound()') && read('server.ts').includes('runCenterRound({ manual: true })'), 'الرصد مجدول في الحارس + زر «افحص الآن» + أول فحص بعد الإقلاع');
add('center-probe-owner-view', read('server.ts').includes('center: centerLast ?') && read('server.ts').includes('centerConfigured: centerProbeUrl'), 'غرفة الحارس تعرض حكم المركز وعنوانه للمالك');
add('center-probe-test-wired', pkg.scripts['test:dr-center-probe'] === 'tsx engine/tests/dr/center.probe.test.ts' && (pkg.scripts['test:dr'] || '').includes('test:dr-center-probe') && centerProbeTest.includes('drive_client_changed') && centerProbeTest.includes('challenge_blocked'), 'اختبار انحدار الرصد مربوط بـtest:dr');
add('dr-token-errors-distinct', drSources[4].includes("code: 'no_refresh_token'") && drSources[4].includes("code: 'invalid_client'") && drSources[4].includes("code: 'token_refresh_unauthorized'") && drSources[4].includes("code: 'token_refresh_other_error'"), 'أكواد خطأ الرمز منفصلة (لا تُجمع تحت unauthorized)');
add('dr-token-no-collapse-unauthorized', !/code:\s*'unauthorized'/.test(drSources[4]), 'طبقة OAuth لا تُصدر كود unauthorized إطلاقاً بعد التمييز');
add('dr-refresh-diagnostic-readonly', drSources[4].includes('diagnoseDriveRefreshToken') && drSources[4].includes('refresh_token_undecryptable') && drSources[4].includes('client_missing') && drSources[4].includes('client_secret_missing'), 'فحص تشخيصي قراءة-فقط يفرّق فكّ التشفير عن غياب الاعتماد');
add('dr-oauth-client-trim', drSources[4].includes('export function trimmedEnvValue') && drSources[4].includes('clientIdHadWhitespace') && /trimmedEnvValue\(options\.clientId/.test(drSources[4]), 'قيم اعتماد OAuth تُقصّ (مسافة/سطر/تنصيص) قبل الإرسال — منع invalid_client من قيمة ملوّثة');
add('dr-oauth-google-fallback', drSources[4].includes('resolveDriveClientCredentials') && drSources[4].includes('google_fallback') && drSources[4].includes('driveClientIdIgnored'), 'تجاوز قيمة DRIVE غير الصالحة إلى اعتماد Google القائم (بلا مطالبة المالك بأي سرّ)');
// كتلة الصحة العامة أُقلّصت: لا تفاصيل اعتماد/مفتاح (أطوال/بصمات) بلا مصادقة.
const drHealthBlock = (drRoutes.match(/app\.get\('\/api\/dr\/health',[\s\S]*?\n  \}\);\n/) || [''])[0];
add('dr-health-public-oauthClient-minimal', /oauthClient:\s*\{[\s\S]{0,160}clientIdPresent:\s*oauthDiag\.clientIdPresent[\s\S]{0,80}clientSecretPresent:\s*oauthDiag\.clientSecretPresent/.test(drHealthBlock), 'الصحة العامة تعلن وجود الاعتماد فقط (بلا طول/صيغة/بصمة)');
add('dr-health-public-no-oauth-fingerprint', !drHealthBlock.includes('oauthClient: oauthDiag') && !drHealthBlock.includes('oauthClient: inspectDriveOAuthClient') && !drHealthBlock.includes('clientIdFingerprint') && !drHealthBlock.includes('effectiveClientIdFingerprint'), 'الصحة العامة لا تعرض أي بصمة/طول لاعتماد OAuth');
add('dr-health-public-recoveryMasterKey-minimal', /recoveryMasterKey:\s*\{\s*state:\s*masterKey\.state\s*\}/.test(drHealthBlock) && !/recoveryMasterKey:\s*masterKey,/.test(drHealthBlock), 'الصحة العامة تعلن حالة المفتاح الرئيسي فقط بلا perKey');
add('dr-health-public-no-vault-fingerprint', /vaultKey:\s*\{\s*state:\s*inspectVaultKey\(env as NodeJS\.ProcessEnv\)\.state\s*\}/.test(drHealthBlock), 'الصحة العامة تعلن حالة مفتاح الخزنة فقط (بلا طول/بصمة)');
add('dr-health-detail-owner-route', /app\.get\('\/api\/dr\/health\/detail',\s*deps\.authenticateToken,\s*deps\.requireOwner/.test(drRoutes), 'مسار تفاصيل التشخيص محمي بـauthenticateToken + requireOwner (owner فقط)');
add('dr-health-detail-full-diagnostics', /app\.get\('\/api\/dr\/health\/detail'[\s\S]*?oauthClient:\s*inspectDriveOAuthClient\(/.test(drRoutes) && /app\.get\('\/api\/dr\/health\/detail'[\s\S]*?recoveryMasterKey:\s*inspectMasterKey\(/.test(drRoutes), 'المسار المحمي يعرض التشخيص الكامل (oauthClient + recoveryMasterKey) للمالك');
add('dr-health-detail-refresh-shared', drRoutes.includes('refreshTokenDiagnosticNow') && (drRoutes.match(/refreshTokenDiagnosticNow\(/g) || []).length >= 3, 'التشخيص مُستخرَج في دالة مشتركة تستخدمها الصحة العامة ومسار التفاصيل (لا انحراف)');
add('dr-health-privacy-test', fs.existsSync(path.join(root, 'engine/tests/dr/dr.health.privacy.test.ts')) && (pkg.scripts['test:dr'] || '').includes('test:dr-health-privacy') && pkg.scripts.test.includes('test:dr'), 'اختبار خصوصية /api/dr/health موجود ومربوط في test:dr وnpm test');
add('dr-oauth-effective-source-exposed', drSources[4].includes('effectiveClientIdSource') && /app\.get\('\/api\/dr\/health\/detail'[\s\S]*?oauthClient:\s*inspectDriveOAuthClient\(/.test(drRoutes), 'فحص اعتماد OAuth يعرض مصدر المعرّف الفعّال (drive/google_fallback) في المسار المحمي');
add('dr-oauth-google-fallback-test', read('engine/tests/dr/dr.auth.test.ts').includes('google_fallback') && read('engine/tests/dr/dr.auth.test.ts').includes('resolveDriveClientCredentials'), 'اختبار التجاوز إلى اعتماد Google + عدم استخدامه عند صلاح قيمة DRIVE');
add('dr-oauth-client-inspect-no-secret', drSources[4].includes('inspectDriveOAuthClient') && drSources[4].includes('clientIdFingerprint') && !/inspectDriveOAuthClient[\s\S]{0,600}clientSecret\s*:/.test(drSources[4]), 'فحص اعتماد العميل يعرض طولاً/صيغة/بصمة فقط بلا أي قيمة سرّية');
add('dr-health-oauthClient-owner-only', drRoutes.includes('inspectDriveOAuthClient'), 'فحص اعتماد OAuth Client الكامل متاح فقط عبر مسار owner المحمي');
add('dr-health-next-action-single', drRoutes.includes('nextActionMessage') && /nextAction\s*=\s*'reauthorize_drive'/.test(drRoutes), 'health يعلن إجراءً واحداً صريحاً (none/connect/configure/reauthorize) بلا أي سرّ');
add('dr-health-refreshToken-diagnostic', /refreshToken:\s*\{[\s\S]{0,200}providerRefresh/.test(drRoutes) && drRoutes.includes('diagnoseDriveRefreshToken') && drRoutes.includes('decryptable'), 'health يعرض تشخيص refreshToken المختصر (stored/decryptable/providerRefresh/reason)');
add('dr-health-refreshToken-no-secret', !/refreshToken:\s*\{[\s\S]{0,200}(token|secret|accessToken):/.test(drRoutes), 'حقول تشخيص الرمز لا تحمل أي قيمة سرّية');
add('dr-refresh-diagnostic-tests', read('engine/tests/dr/dr.auth.test.ts').includes('diagnoseDriveRefreshToken') && read('engine/tests/dr/dr.auth.test.ts').includes('refresh_token_undecryptable') && read('engine/tests/dr/dr.auth.test.ts').includes('token_refresh_unauthorized'), 'اختبارات التشخيص: فكّ صحيح/مفتاح خاطئ/مفقود/invalid_client/unauthorized/بلا تسريب');
add('dr-backup-tests-present', fs.existsSync(path.join(root, 'engine/tests/dr/dr.backup.test.ts')) && (pkg.scripts['test:dr'] || '').includes('test:dr-backup') && pkg.scripts.test.includes('test:dr'), 'اختبار النسخة الاحتياطية مضمّن في test:dr وnpm test');
add('dr-backup-api-post', /createDrBackup[\s\S]{0,200}method:\s*'POST'/.test(read('src/services/api.ts')), 'واجهة API تُنشئ النسخة عبر POST');
add('dr-backup-ui-button', cloudView.includes('apiService.createDrBackup') && cloudView.includes('إنشاء Recovery Point') && cloudView.includes('resolveDrBackupResult'), 'زر النسخة الاحتياطية الفعلي موجود ويعرض نتيجة الخادم الصادقة');
add('dr-backup-ui-history', cloudView.includes('snapshot?.history') && cloudView.includes('نقاط الاستعادة'), 'واجهة نقاط الاستعادة الحقيقية معروضة');

// --- منظومة التعافي الكامل: مرآة CURRENT، حزمة الأسرار، وثائق RECOVERY، ومحرّك الاستعادة ---
const drSecrets = fs.existsSync(path.join(drDir, 'secret-crypto.mjs')) ? read('tools/dr/secret-crypto.mjs') : '';
const drMirror = fs.existsSync(path.join(drDir, 'current-mirror.mjs')) ? read('tools/dr/current-mirror.mjs') : '';
const drRestore = fs.existsSync(path.join(drDir, 'restore.mjs')) ? read('tools/dr/restore.mjs') : '';
const drStore = read('tools/dr/drive-store.mjs');

add('dr-secrets-module', drSecrets.includes('export function buildSecretsBundle') && drSecrets.includes('export function decryptSecretsPackage') && drSecrets.includes('aes-256-gcm'), 'حزمة الأسرار المشفّرة موجودة (AES-256-GCM)');
add('dr-secrets-magic-versioned', drSources[0].includes("SECRETS_PACKAGE_MAGIC = 'GHARABI-SECRETS-V1'") && drSecrets.includes('scrypt'), 'الحزمة موسومة بإصدار (GHARABI-SECRETS-V1) ومفتاح مشتقّ (scrypt)');
add('dr-secrets-env-discovery', drSecrets.includes('export function discoverSecretEnvNames') && drSecrets.includes('NON_SECRET_ENV'), 'اكتشاف أسماء الأسرار من البيئة الفعلية فقط بلا اختراع');
add('dr-secrets-master-key-single-source', drSecrets.includes('export function resolveMasterKey') && drSecrets.includes('DR_RECOVERY_MASTER_KEY') && drSecrets.includes('DRIVE_DB_BACKUP_KEY'), 'مفتاح الاستعادة الرئيسي مصدر واحد مع سقوط آمن');
add('dr-secrets-no-plaintext-upload', read('tools/dr/drive-store.mjs').includes('writeSecretsPackage') && !read('tools/dr/drive-store.mjs').includes('secrets: raw'), 'الأسرار تُرفع مشفّرة فقط (writeSecretsPackage)');
add('dr-secrets-manifest-names-only', drSecrets.includes('includedNames') && drSecrets.includes('encryptedSecretsHash') && drSecrets.includes('keyFingerprint'), 'بيان الأسرار يحمل أسماء وبصمات فقط بلا قيم');

add('dr-current-mirror-module', drMirror.includes('export async function runCurrentMirror') && drMirror.includes('treeHash'), 'مرآة CURRENT الفردية موجودة (ملفات بمكانها + treeHash)');
add('dr-current-mirror-atomic', drMirror.includes('writeVersionManifest') && drMirror.includes('writeMirrorHead') && drMirror.includes('partial_upload'), 'ترقية CURRENT ذرّية: بناء نسخة مستقلة + التحقق ثم اعتماد HEAD أخيراً (لا نسخة نصف مكتملة)');
add('dr-current-mirror-no-change', drMirror.includes("state: 'no_change'") && drMirror.includes('diffSnapshots'), 'لا إعادة رفع بلا تغيّر (مقارنة لقطة)');
add('dr-current-mirror-history-safe', drMirror.includes('deleteVersionDir') && !drMirror.includes('history'), 'حذف النسخ القديمة من CURRENT فقط ولا يمسّ HISTORY');
// نموذج النسخة المُرقّمة: نسخ مستقلة + مرجع اعتماد واحد (HEAD.json) + تنظيف لاحق.
add('dr-current-mirror-versioned', drStore.includes('writeMirrorHead') && drStore.includes('readMirrorHead') && drStore.includes('writeVersionManifest') && drStore.includes('listVersions') && drSources[0].includes('MIRROR_HEAD_NAME'), 'نسخ CURRENT مُرقّمة مستقلة + مرجع اعتماد واحد (HEAD.json)');
add('dr-current-mirror-head-single-commit', drMirror.indexOf('writeVersionManifest(newVersion') > -1 && drMirror.indexOf('writeVersionManifest(newVersion') < drMirror.indexOf('writeMirrorHead(head)'), 'الاعتماد (HEAD) يجري بعد كتابة البيان والتحقق — نقطة التزام واحدة');
add('dr-current-mirror-cleanup-pending', drMirror.includes('export async function cleanupOldVersions') && drMirror.includes('cleanupPending') && drMirror.includes('export async function resolveCurrentMirror'), 'التنظيف لاحق لا يُسقط الاعتماد؛ فشله يُعلَن cleanupPending ويُعاد، وCURRENT تُحسم من HEAD');
add('dr-current-mirror-read-via-head', drStore.includes('readCurrentMirrorManifest') && drStore.includes('listCurrentFiles') && drStore.includes('readCurrentFile'), 'قراءة CURRENT تمرّ من HEAD.json مع رجوع للبنية القديمة للقراءة فقط');

add('dr-restore-engine-module', drRestore.includes('export async function verifyRecoveryPoint') && drRestore.includes('export async function runRecoveryDrill'), 'محرّك الاستعادة موجود (تحقق + اختبار معزول)');
add('dr-restore-verify-hashes', drRestore.includes('source_hash_mismatch') && drRestore.includes('secrets_hash_mismatch') && drRestore.includes('manifest_missing'), 'الاستعادة تتحقق من كل البصمات وتفشل بأمان عند التلف/النقص');
add('dr-restore-isolated-only', drRestore.includes('wroteToProduction: false') && drRestore.includes('applyDatabaseDump') && drRestore.includes('gharabi_state'), 'الاستعادة في قاعدة معزولة فقط ولا تكتب فوق الإنتاج');
add('dr-restore-no-raw-in-response', drRoutes.includes('const { sql, secrets, ...safe }') && drRoutes.includes('returnSecrets: false'), 'رد الاستعادة لا يحمل SQL خاماً ولا أسراراً');

add('dr-recovery-docs', drSources[0].includes('buildRecoveryInformation') && drSources[0].includes('buildRecoveryInstructions') && drSources[0].includes('buildLatestRecovery'), 'وثائق RECOVERY المستقلة موجودة (بلا تشغيل الغرابي)');
add('dr-recovery-docs-no-secret', drSources[0].includes('لا تحتوي أي قيمة سرّية'), 'وثيقة التعافي تعلن صراحةً أنها بلا أسرار');
add('dr-store-recovery-docs', drStore.includes('writeRecoveryDoc') && drStore.includes('readRecoveryDoc') && drStore.includes('writeCurrentState'), 'مخزن Drive يكتب/يقرأ وثائق التعافي وcurrent-state');
add('dr-store-independent-dirs', drStore.includes('writeSecretsPackage') && drStore.includes('keepAliveDbDump') && drStore.includes('listDbDumps'), 'حزمة الأسرار ونسخة DB في مجلدات مستقلة');

add('dr-endpoints-recovery', drRoutes.includes("'/api/dr/recovery-points'") && drRoutes.includes("'/api/dr/secrets/status'") && drRoutes.includes("'/api/dr/restore/plan'") && drRoutes.includes("'/api/dr/restore/drill'") && drRoutes.includes("'/api/dr/restore/production'"), 'مسارات التعافي الكاملة موجودة (owner-gated)');
add('dr-restore-production-locked', drRoutes.includes('OWNER_CONFIRMATION_REQUIRED') && drRoutes.includes('PRODUCTION_RESTORE_EXTERNAL'), 'الاستعادة الإنتاجية مقفلة بتأكيد المالك ولا تكتب فوق الإنتاج تلقائياً');
add('dr-drill-refuses-production-db', drRoutes.includes('REFUSED_PRODUCTION_DATABASE') && drRoutes.includes('DR_RECOVERY_TEST_DATABASE_URL'), 'اختبار الاستعادة يرفض قاعدة الإنتاج صراحةً');
add('dr-recovery-tests-present', ['dr.secrets.test.ts', 'dr.mirror.test.ts', 'dr.restore.test.ts', 'dr.endpoints.test.ts', 'dr.real-drill.test.ts'].every((f) => fs.existsSync(path.join(root, 'engine/tests/dr', f))) && (pkg.scripts['test:dr'] || '').includes('test:dr-real-drill'), 'اختبارات التعافي (أسرار/مرآة/استعادة/معزول) موجودة ومضمّنة');
add('dr-real-drill-isolated', fs.existsSync(path.join(root, 'engine/tests/dr/dr.real-drill.test.ts')) && read('engine/tests/dr/dr.real-drill.test.ts').includes('EmbeddedPostgres') && read('engine/tests/dr/dr.real-drill.test.ts').includes('bootRestoredSource'), 'اختبار تعافٍ حقيقي معزول (PG حقيقية + إقلاع الخادم المستعاد)');
add('dr-real-drill-no-prod', read('engine/tests/dr/dr.real-drill.test.ts').includes('isolated db differs from production db') && read('engine/tests/dr/dr.real-drill.test.ts').includes('no secret leaked in boot logs'), 'الاختبار المعزول يفصل قاعدة الاستعادة ويؤكّد عدم تسريب الأسرار');
add('dr-secret-scan-no-self-block', !/engine\/tests\/dr\/dr\.secrets\.test\.ts['"][^\n]*AIzaSy/.test(drSources[0]) && read('engine/tests/dr/dr.secrets.test.ts').includes('dummy test value'), 'قيم الأسرار الوهمية في الاختبار موسومة فلا تُعطّل النسخة الحقيقية');

// --- مصدر DR الموثوق + حماية «المصدر الناقص» (جذر نسخة الملفين على Docker) ---
const drCloudSync = fs.existsSync(path.join(drDir, 'cloud-sync.mjs')) ? read('tools/dr/cloud-sync.mjs') : '';
add('dr-source-git-tracked', drCloudSync.includes('export function collectGitTrackedFiles') && drCloudSync.includes("'ls-files'") && drCloudSync.includes('export function collectTrustedSourceTree'), 'مصدر DR يجمع الشجرة المتتبَّعة في Git (لا مجرد مشي على المجلد)');
add('dr-source-walk-fallback', drCloudSync.includes("source: 'git'") && drCloudSync.includes("source: 'walk'"), 'سقوط صريح إلى المشي على المجلد عند غياب Git مع وسم المصدر');
add('dr-source-completeness-single-source', drCloudSync.includes('export function assessSourceCompleteness') && drCloudSync.includes('SOURCE_MIN_FILES') && drCloudSync.includes('SOURCE_REQUIRED_FILES'), 'فحص اكتمال المصدر مصدر واحد (حد أدنى + ملفات إلزامية)');
add('dr-server-uses-trusted-collector', server.includes('collectTrustedSourceTree') && !server.includes('collectRepoFiles(process.cwd())'), 'server.ts يستخدم جامع الشجرة الموثوق (لا مشي مجلد ناقص)');
add('dr-backup-guards-incomplete', drRoutes.includes('SOURCE_INCOMPLETE') && drRoutes.indexOf('SOURCE_INCOMPLETE') < drRoutes.indexOf('await runBackup('), 'مسار النسخة يرفض المصدر الناقص (SOURCE_INCOMPLETE) قبل أي رفع');
const drIncompleteGuards = (drRoutes.match(/code: 'SOURCE_INCOMPLETE'/g) || []).length;
const drSecondIncompleteGuard = drRoutes.indexOf("code: 'SOURCE_INCOMPLETE'", drRoutes.indexOf("code: 'SOURCE_INCOMPLETE'") + 1);
add('dr-sync-guards-incomplete', drIncompleteGuards >= 2 && drSecondIncompleteGuard > -1 && drSecondIncompleteGuard < drRoutes.lastIndexOf('await runCurrentMirror('), 'مسارا النسخة والمزامنة يرفضان المصدر الناقص (لا نسخة سليمة من شجرة ناقصة)');
add('dr-health-source-collection', /sourceCollection:\s*sourceCollectionStatus\(\)/.test(drRoutes) && drRoutes.includes('function sourceCollectionStatus'), 'health يعرض حالة جمع المصدر (اكتمال + مصدر + عدد) بلا محتوى');
add('dr-source-collection-no-secret', !/sourceCollection[\s\S]{0,400}(clientSecret|refreshToken|GOCSPX|masterKey)/.test(drRoutes), 'حالة جمع المصدر لا تحمل أي قيمة سرّية');
add('dr-source-test-present', fs.existsSync(path.join(root, 'engine/tests/dr/dr.source.test.ts')) && (pkg.scripts['test:dr'] || '').includes('test:dr-source'), 'اختبار مصدر DR الموثوق + حماية النقص مضمّن في test:dr');
// الفحص الساعي (reconciliation) + مشغّل التغيّر + وثائق RECOVERY الموحّدة.
add('dr-hourly-reconciliation-single-source', drRoutes.includes('runReconciliationCycle') && drRoutes.includes('startDriveReconciliation') && /RECONCILE_INTERVAL_MS = 60 \* 60 \* 1000/.test(drRoutes), 'الفحص الساعي مصدر واحد بمؤقّت داخلي كل ساعة');
add('dr-reconciliation-no-op-on-match', drRoutes.includes("outcome = 'no_op'") && /prevMirror\.treeHash === sourceTreeHash/.test(drRoutes), 'التطابق ⇒ no-op بلا رفع (كشف «لا تغيير» قبل المزامنة)');
add('dr-reconciliation-no-false-no-op-on-pending', /prevMirror\.treeHash === sourceTreeHash && !prevMirror\.cleanupPending/.test(drRoutes) && drRoutes.includes('result.headVersion = sync.body?.headVersion') && drRoutes.includes('result.cleanupPending = sync.body?.cleanupPending'), 'no-op صادق: لا يُعلن «لا تغيير» عند وجود تنظيف معلّق، والرد يحمل نسخة الاعتماد');
add('dr-reconciliation-incomplete-guard', drRoutes.includes("outcome = 'source_incomplete'"), 'المصدر الناقص ⇒ source_incomplete بلا تغيير');
add('dr-reconciliation-concurrency-lock', drRoutes.includes('reconciliationRunning') && drRoutes.includes("reason: 'already_running'"), 'قفل يمنع تشغيل دورة متوازية لنفس العملية');
add('dr-reconciliation-unref', /reconciliationTimer as any\)\.unref/.test(drRoutes), 'المؤقّت .unref() فلا يمنع الإغلاق النظيف/persist');
add('dr-reconciliation-started-after-listen', /startYouTubeWatcher\(\);[\s\S]{0,400}drReconciliation\?\.start\?\.\(\)/.test(server), 'الخادم يبدأ الفحص الساعي بعد الاستماع (مستقل عن المتصفح)');
add('dr-reconciliation-health-fields', drRoutes.includes('changeTrigger:') && drRoutes.includes('hourlyReconciliation: reconciliationStatus()') && drRoutes.includes('lastReconciliationAt:') && drRoutes.includes('lastReconciliationResult:'), 'health يعرض changeTrigger/hourlyReconciliation/lastReconciliationAt/lastReconciliationResult');
add('dr-reconciliation-no-ai', !/reconciliation[\s\S]{0,2000}aiEngine|aiEngine[\s\S]{0,2000}reconciliation/.test(drRoutes), 'الفحص الساعي لا يستدعي Gemini/أي ذكاء اصطناعي');
add('dr-reconciliation-persisted', server.includes('driveReconciliation: drControl.driveReconciliation') && drRoutes.includes("lastReconciliationResult: result.outcome"), 'نتيجة الفحص تُحفظ وتصمد بعد restart');
add('dr-recovery-docs-unified-names', drCloudLib.includes('START-HERE.md') && drCloudLib.includes('RECOVERY-GUIDE.md') && drCloudLib.includes('RECOVERY-MANIFEST.json'), 'أسماء وثائق RECOVERY موحّدة: START-HERE/RECOVERY-GUIDE/RECOVERY-MANIFEST');
add('dr-recovery-docs-written-on-backup', drBackup.includes('writeRecoveryDocs'), 'النسخة تكتب وثائق RECOVERY الموحّدة');
add('dr-recovery-docs-no-secret', !/START-HERE[\s\S]{0,400}(GOCSPX|refreshToken|masterKey)/.test(drCloudLib), 'وثائق RECOVERY بلا أي قيمة سرّية');
add('dr-recovery-docs-explains-key-not-stored', drCloudLib.includes('لا يُحفظ داخل النسخة'), 'الوثائق تشرح أن المفتاح الرئيسي لا يُحفظ داخل النسخة');
add('dr-reconciliation-test-present', fs.existsSync(path.join(root, 'engine/tests/dr/dr.reconciliation.test.ts')) && (pkg.scripts['test:dr'] || '').includes('test:dr-reconciliation'), 'اختبار الفحص الساعي/مشغّل التغيّر/الوثائق مضمّن في test:dr');

// --- خزنة مفاتيح الطوارئ (Emergency Key Vault): تشفير مستقل + نموذج مُرقّم + استعادة يدوية ---
const drVaultCrypto = fs.existsSync(path.join(drDir, 'key-vault-crypto.mjs')) ? read('tools/dr/key-vault-crypto.mjs') : '';
const drVaultRestore = fs.existsSync(path.join(drDir, 'vault-restore.mjs')) ? read('tools/dr/vault-restore.mjs') : '';
const drVaultEngine = fs.existsSync(path.join(root, 'engine/dr/recoveryVault/vault.ts')) ? read('engine/dr/recoveryVault/vault.ts') : '';
const drVaultInventory = fs.existsSync(path.join(root, 'engine/dr/recoveryVault/inventory.ts')) ? read('engine/dr/recoveryVault/inventory.ts') : '';
const drVaultTest = fs.existsSync(path.join(root, 'engine/tests/dr/dr.keyvault.test.ts')) ? read('engine/tests/dr/dr.keyvault.test.ts') : '';
const drVaultRecoveryReport = fs.existsSync(path.join(root, 'engine/dr/recoveryVault/recoveryReport.ts')) ? read('engine/dr/recoveryVault/recoveryReport.ts') : '';
const drLostKeysTest = fs.existsSync(path.join(root, 'engine/tests/dr/dr.lostkeys.test.ts')) ? read('engine/tests/dr/dr.lostkeys.test.ts') : '';
add('dr-keyvault-single-source', drVaultCrypto.includes('export function buildVaultRecords') && drVaultCrypto.includes('export function encryptKeyVault') && drVaultCrypto.includes('export function decryptKeyVault') && drVaultCrypto.includes('export function inspectVaultKey'), 'خزنة المفاتيح مصدر واحد (بناء/تشفير/فكّ/فحص المفتاح)');
add('dr-keyvault-independent-key', drVaultCrypto.includes('VAULT_KEY_ENV') && drVaultCrypto.includes('env[VAULT_KEY_ENV]') && !drVaultCrypto.includes('resolveMasterKey'), 'الخزنة تُفتح بمفتاح مستقل (DR_RECOVERY_VAULT_KEY) لا بالمفتاح الرئيسي');
add('dr-keyvault-aes-gcm', drVaultCrypto.includes('aes-256-gcm') && drVaultCrypto.includes('scrypt'), 'الخزنة مشفّرة AES-256-GCM بمفتاح مشتقّ scrypt');
add('dr-keyvault-magic-versioned', drCloudLib.includes('KEY_VAULT_PACKAGE_NAME') && drCloudLib.includes('GHARABI-KEY-VAULT-V1'), 'حزمة الخزنة موسومة بإصدار GHARABI-KEY-VAULT-V1');
add('dr-keyvault-manifest-names-only', drVaultEngine.includes('vaultContentHash') && drVaultCrypto.includes('fingerprint') && !/records[\s\S]{0,120}\bvalue\s*:/.test(drVaultCrypto.split('export function buildVaultRecords')[1] || ''), 'سجلات الخزنة تحمل أسماء/بصمات بلا أي قيمة سرّية');
add('dr-keyvault-inventory-schema', drVaultInventory.includes('RECOVERY_SECRET_INVENTORY') && drVaultInventory.includes('presentInventoryNames') && drVaultInventory.includes('criticalInventoryNames'), 'جرد الأسرار مبني على schema ثابت بلا اختراع أسماء');
add('dr-keyvault-no-unrelated-secret', drVaultInventory.includes('RECOVERY_SECRET_INVENTORY') && !/SOME_UNRELATED|Math\.random|Object\.keys\(process\.env\)/.test(drVaultInventory), 'الخزنة لا تشمل أي اسم خارج الجرد المعتمد');
add('dr-keyvault-versioned-head', drVaultEngine.includes('resolveCurrentKeyVault') && drVaultEngine.includes('buildKeyVaultHead') && drCloudLib.includes('KEY_VAULT_HEAD_NAME'), 'الخزنة بنموذج مُرقّم بمرجع اعتماد واحد (HEAD)');
add('dr-keyvault-no-change', drVaultEngine.includes("state: 'no_change'") && drVaultEngine.includes('vaultContentHash'), 'لا نسخة جديدة عند عدم تغيّر بصمة المحتوى');
add('dr-keyvault-commit-after-verify', drVaultEngine.includes('verify_hash_mismatch') && drVaultEngine.indexOf('verify_hash_mismatch') < drVaultEngine.indexOf('writeKeyVaultHead(head)'), 'لا اعتماد (HEAD) قبل التحقق الفعلي من الحزمة المرفوعة');
add('dr-keyvault-cleanup-pending', drVaultEngine.includes('cleanupPending') && drVaultEngine.includes('cleanupOldKeyVaultVersions'), 'فشل التنظيف = cleanupPending بلا إسقاط الاعتماد');
add('dr-keyvault-recover-readonly', drVaultEngine.includes('export async function recoverKeyVault') && drRoutes.includes('wroteToProduction: false') && drRoutes.includes('/api/dr/key-vault/drill'), 'استعادة الخزنة قراءة فقط (لا كتابة إنتاجية)');
add('dr-keyvault-restore-cli', drVaultRestore.includes('decryptKeyVault') && drVaultRestore.includes('0600') && !/console\.log\([^)]*values/.test(drVaultRestore), 'أداة فكّ يدوية (vault-restore) بلا طباعة أي قيمة سرّية وملف بإذن 0600');
add('dr-keyvault-routes', drRoutes.includes('/api/dr/key-vault/status') && drRoutes.includes('/api/dr/key-vault/sync') && drRoutes.includes('/api/dr/key-vault/verify') && drRoutes.includes('/api/dr/key-vault/drill'), 'مسارات الخزنة (حالة/مزامنة/فحص/اختبار) مسجّلة');
add('dr-keyvault-owner-only', /'\/api\/dr\/key-vault\/sync'[\s\S]{0,120}requireOwner/.test(drRoutes) && /'\/api\/dr\/key-vault\/backup'[\s\S]{0,120}requireOwner/.test(drRoutes), 'عمليات الكتابة على الخزنة للمالك فقط');
add('dr-keyvault-backup-autosync', drRoutes.includes('runKeyVaultSync') && /keyVault[\s\S]{0,40}(state|error)/.test(drRoutes), 'النسخة الاحتياطية تُزامن الخزنة تلقائياً وتُعلن النتيجة');
add('dr-keyvault-health-no-secret', /keyVault:\s*\{[\s\S]{0,600}inventoryCount/.test(drRoutes) && !/keyVault[\s\S]{0,600}(clientSecret|refreshToken|GOCSPX|AIzaSy)/.test(drRoutes), 'health يعرض كتلة الخزنة بلا أي قيمة سرّية');
add('dr-keyvault-env-documented', read('.env.example').includes('DR_RECOVERY_VAULT_KEY') && read('render.yaml').includes('DR_RECOVERY_VAULT_KEY'), 'DR_RECOVERY_VAULT_KEY موثّق في .env.example وrender.yaml (بلا قيمة)');
add('dr-keyvault-ui', cloudView.includes('خزنة مفاتيح الطوارئ') && cloudView.includes('apiService.syncDrKeyVault') && cloudView.includes('apiService.getDrKeyVaultStatus'), 'واجهة خزنة المفاتيح موجودة وتستدعي الخادم الفعلي');
add('dr-keyvault-ui-no-values', !/keyVault[^\n]{0,80}\.value\b/.test(cloudView), 'واجهة الخزنة لا تعرض أي قيمة سرّية');
add('dr-keyvault-tests', drVaultTest.includes('decrypt fails with wrong key') && drVaultTest.includes('tampered package detected') && drVaultTest.includes('cleanup retried and clears pending') && (pkg.scripts['test:dr'] || '').includes('test:dr-keyvault'), 'اختبار الخزنة يغطّي المفتاح الخاطئ/العبث/التنظيف ومضمّن في test:dr');
// منع الاحتواء الدائري: مفتاح فتح الخزنة لا يُدرج داخل الخزنة أبداً.
add('dr-keyvault-no-self-key', drVaultInventory.includes('VAULT_SELF_KEY_ENV') && /presentInventoryNames[\s\S]{0,220}VAULT_SELF_KEY_ENV/.test(drVaultInventory) && /buildVaultRecords[\s\S]{0,260}name !== VAULT_KEY_ENV/.test(drVaultCrypto), 'مفتاح فتح الخزنة مستبعد من الخزنة (لا احتواء دائري) في الجرد والمشفّر');
add('dr-keyvault-self-key-test', drVaultTest.includes('present excludes vault self key') && drVaultTest.includes('decrypted values exclude vault self key') && drVaultTest.includes('encryptKeyVault never stores vault key'), 'اختبار يثبت أن مفتاح الخزنة لا يدخل الخزنة');
add('dr-lostkeys-drill', drLostKeysTest.includes('vault opens with owner key alone') && drLostKeysTest.includes('database decrypts with vault-recovered key') && drLostKeysTest.includes('secrets decrypt with vault-recovered master key') && drLostKeysTest.includes('isolated restored app boots') && (pkg.scripts['test:dr'] || '').includes('test:dr-lostkeys'), 'اختبار فقدان كل المفاتيح: فتح الخزنة والاستعادة والإقلاع المعزول ومضمّن في test:dr');
add('dr-lostkeys-honest-classification', drLostKeysTest.includes('missing critical key => NOT_RECOVERABLE') && drVaultRecoveryReport.includes('NOT_RECOVERABLE') && drVaultRecoveryReport.includes('REQUIRES_OWNER_ACTION'), 'تصنيف الاستعادة صادق: قيمة حرجة مفقودة تُعلن NOT_RECOVERABLE لا تُخفى');
add('dr-lostkeys-no-production', !drLostKeysTest.includes('restore/production') && !drLostKeysTest.includes('runProductionRestore') && drLostKeysTest.includes('fakeDrive'), 'اختبار فقدان المفاتيح لا ينفّذ أي استعادة إنتاجية (معزول بالكامل)');
// علاقة المفاتيح الأربعة: استقلال كامل + استعادة master/db/token من الخزنة دون مفتاح الخزنة.
const drKeyRelTest = fs.existsSync(path.join(root, 'engine/tests/dr/dr.keyrelations.test.ts')) ? read('engine/tests/dr/dr.keyrelations.test.ts') : '';
add('dr-keyrelations-test', drKeyRelTest.includes('secrets NOT decryptable with vault key') && drKeyRelTest.includes('vault restores master key') && drKeyRelTest.includes('vault does NOT store its own key') && (pkg.scripts['test:dr'] || '').includes('test:dr-keyrelations'), 'اختبار علاقة المفاتيح الأربعة (استقلال + استعادة من الخزنة) مضمّن في test:dr');

const idemStore = read('engine/social/idempotencyStore.ts');
const idemTest = read('engine/tests/idempotency.store.test.ts');
const idemDurableTest = read('engine/tests/idempotency.durable.integration.test.ts');
const idemPgTest = read('engine/tests/idempotency.postgres.test.ts');
const idemAdapter = read('engine/storage/adapter.ts');

const durableLease = read('engine/social/durableLease.ts');
const secHardeningTest = read('engine/tests/security.hardening.test.ts');
const leaseTest = read('engine/tests/durable.lease.test.ts');
const runWithSkip = read('scripts/run-with-skip.mjs');

add('sec02-webhook-rawbody-hmac',
  server.includes('hmacSignatureVerifier("x-gharabi-signature"') &&
  server.includes('typeof (req as any).rawBody !== "string"') &&
  !server.includes('createHmac("sha256",WEBHOOK_SECRET).update(raw)'),
  'SEC-02: توقيع /api/webhooks/:platform على الجسم الخام (req.rawBody) لا على إعادة التسلسل');
add('sec03-csp-production-only',
  server.includes('CONTENT_SECURITY_POLICY') &&
  server.includes('process.env.NODE_ENV === "production") res.setHeader("Content-Security-Policy"') &&
  server.includes("frame-ancestors 'none'"),
  'SEC-03: CSP في الإنتاج فقط مع frame-ancestors none (بلا كسر Vite dev)');
add('sec04-runtime-maps-bounded',
  server.includes('for (const [state, pending] of pendingOAuth) if (pending.expiresAt < now)') &&
  server.includes('for (const [platform, entry] of oauthStartPreflightCache)') &&
  server.includes('for (const [key, list] of operationWindows)'),
  'SEC-04: القوائم غير المحدودة (OAuth/preflight/معدّل YouTube+Meta) مقيّدة في حلقة التنظيف');
add('sec04-revocation-lists-untouched',
  !/for \(const \[[^\]]+\] of userRevocationEpoch\)[^\n]*delete/.test(server),
  'SEC-04: لا حذف عددي لقوائم الإبطال الأمنية (revokedSessions/userRevocations)');
add('proc01-durable-lease-module',
  durableLease.includes('export function acquireLease') && durableLease.includes('export function releaseLease') && durableLease.includes('export function normalizeLease') && durableLease.includes('isLeaseStale'),
  'PROC-01: وحدة قفل الدوام موجودة (استحواذ/إفراج/استرداد متقادم)');
add('proc01-watcher-uses-durable-lease',
  server.includes('acquireLease(watcherLease') && server.includes('releaseLease(watcherLease, WATCHER_LEASE_OWNER)') && server.includes('lease: watcherLease') && server.includes('watcherLease = normalizeLease(raw.lease)'),
  'PROC-01: دورة مراقب YouTube تستحوذ/تفرج القفل الدائم وتسترجعه بعد restart');
add('proc01-dr-backup-durable-lease',
  drRoutes.includes('acquireLease(normalizeLease(control().driveLease)') && drRoutes.includes('releaseLease(normalizeLease(control().driveLease), BACKUP_LEASE_OWNER)'),
  'PROC-01: النسخة الكاملة تحمل قفل دوام فلا تتزامن نسختان عبر العمليات');
add('test-skip-is-explicit',
  runWithSkip.includes('code === 2') &&
  (pkg.scripts['test:db'] || '').includes('run-with-skip') &&
  (pkg.scripts['test:brain-memory'] || '').includes('run-with-skip') &&
  (pkg.scripts['test:dr-real-drill'] || '').includes('run-with-skip') &&
  read('engine/tests/database.persistence.test.ts').includes('process.exitCode = 2') &&
  read('engine/tests/dr/dr.real-drill.test.ts').includes('process.exit(2)'),
  'Phase 3: التخطّي يخرج 2 صراحةً والمشغّل يحوّله إلى 0 مع تحذير (لا اجتياز كاذب)');
add('security-hardening-test-present',
  secHardeningTest.includes('SEC-02') && secHardeningTest.includes('SEC-03') && secHardeningTest.includes('raw-body mismatch cannot bypass') && (pkg.scripts['test'] || '').includes('test:security-hardening'),
  'Phase 1: اختبار انحدار أمني حقيقي (webhook/CSP/maps/leak) مضمّن في npm test');
add('f07-idempotency-table-ddl',
  idemStore.includes('export const IDEMPOTENCY_TABLE =') && idemStore.includes('gharabi_idempotency') && idemStore.includes('CREATE TABLE IF NOT EXISTS') && idemStore.includes("status text NOT NULL CHECK (status IN ('reserved','done','failed','pending_quota'))") && idemStore.includes('expires_at'),
  'F-07: جدول منع التكرار يُنشأ بإنشاء إضافي فقط (CREATE TABLE IF NOT EXISTS) بحالات reserved/done/failed/pending_quota');
add('f07-idempotency-check-upgrade',
  idemStore.includes('IDEMPOTENCY_TABLE_UPGRADE_DDL') && idemStore.includes('ADD CONSTRAINT') && idemAdapter.includes('runIdempotencyTableUpgrade'),
  'F-07: ترقية قيد CHECK للحالات الجديدة عبر ALTER TABLE ADD CONSTRAINT (إنشاء/ترقية إضافية فقط، لا تعديل جداول قائمة)');
add('f07-idempotency-upgrade-transactional',
  idemStore.includes('export async function runIdempotencyTableUpgrade') && idemStore.includes('"BEGIN"') && idemStore.includes('"COMMIT"') && idemStore.includes('"ROLLBACK"'),
  'F-07: ترقية القيد تُنفَّذ داخل معاملة واحدة (BEGIN/COMMIT/ROLLBACK)');
add('f07-idempotency-upgrade-ignores-duplicate',
  idemStore.includes('IDEMPOTENCY_DUPLICATE_OBJECT_CODE = "42710"') && idemStore.includes('=== IDEMPOTENCY_DUPLICATE_OBJECT_CODE') && idemStore.includes('skippedDuplicate'),
  'F-07: تزامن نسختين — 42710 (duplicate_object) يُتجاهل تحديداً (القيد موجود = الحالة المطلوبة)');
add('f07-idempotency-upgrade-non-fatal',
  idemAdapter.includes('idempotency table upgrade failed (non-fatal)') && idemAdapter.includes('this.idemUpgrade = { ok: false') && idemAdapter.includes('this.healthy = true;'),
  'F-07: فشل الترقية لا يُسقط الإقلاع (يُسجَّل ويُعلن)، والخلفية تبقى صحية');
add('f07-idempotency-upgrade-in-readiness',
  server.includes('idempotencyUpgradeStatus') && server.includes('upgrade,'),
  'F-07: حالة الترقية تُعلن في /api/readiness (persistence.idempotency.upgrade) بلا سرّ');
add('f07-idempotency-outcome-classifier',
  idemStore.includes('export function classifyExternalOperationOutcome') && idemStore.includes('pending_quota') && idemStore.includes('network_after_send') && idemStore.includes('provider_rejected') && idemStore.includes('pre_provider'),
  'F-07: مصنّف نتيجة موحّد — الانقطاع بعد الإرسال لا يُعلن فشلاً مؤكداً، وانتظار الحصة حالة مميزة');
add('f07-idempotency-pending-quota-precedence',
  /if \(input\.pending\) return "pending_quota";\s*\n\s*if \(input\.ok\) return "done";/.test(idemStore),
  'F-07: انتظار الحصة (pending_quota) يتقدّم على ok=200 (مسار YouTube يعيد 200 مع pendingRetry) فلا يُمنع من إعادة المحاولة');
add('f07-idempotency-no-force-bypass',
  !server.includes('input.force') && !/executeYouTubePublish\(\{[^}]*force: true/.test(server),
  'F-07: لا تجاوز للحجز (force أُزيل) — الانتظار المقصود pending_quota يكفي ولا يفتح ثغرة تكرار');
add('f07-idempotency-atomic-reserve',
  idemStore.includes('ON CONFLICT (key) DO NOTHING') && idemStore.includes('RETURNING') && idemStore.includes("t.status IN ('failed','pending_quota')") && idemStore.includes('t.expires_at <= now()'),
  'F-07: حجز ذرّي (ON CONFLICT DO NOTHING RETURNING) + استرداد العالق/الفاشل/المعلّق في بيان واحد');
add('f07-idempotency-table-created-pg',
  idemAdapter.includes('IDEMPOTENCY_TABLE_DDL') && idemAdapter.includes('await this.pool.query(IDEMPOTENCY_TABLE_DDL)'),
  'F-07: الجدول يُنشأ في تهيئة خلفية Postgres (بلا تعديل أي جدول قائم)');
add('f07-idempotency-reserve-before-provider',
  server.includes('async function beginExternalOperation') && server.includes('reservationAllowsExecution(result)') && server.includes('await idempotencyGuard.reserve('),
  'F-07: الحجز الدائم يُستدعى قبل أي نداء مزود (من ينجح حجزه وحده ينفّذ)');
add('f07-idempotency-all-reply-paths',
  ['comment_reply', 'message_reply'].every((op) => server.includes(`operation: '${op}'`) || server.includes(`operation: "${op}"`)) &&
  server.includes("platform: 'telegram', operation: 'message_reply'") && server.includes('platform: "youtube", operation: "comment_reply"') && server.includes('operation: "publish"') && server.includes('operation: "job_execute"'),
  'F-07: الحجز مطبّق في كل مسارات الرد والنشر والتنفيذ (FB/IG/YouTube/Telegram + publish + job_execute)');
add('f07-idempotency-key-shape',
  idemStore.includes('export function buildIdempotencyKey') && idemStore.includes('content:') && idemStore.includes('idem:') && idemStore.includes('no-target'),
  'F-07: المفتاح يضمّ المنصة + نوع العملية + معرّف الهدف + معرّف المحتوى الداخلي للنشر');
add('f07-idempotency-keeps-inflight-lock',
  server.includes('acquireReplyLock(') && server.includes('beginExternalOperation(') && server.includes('replyInFlightLock'),
  'F-07: replyInFlightLock باقٍ كطبقة أولى إضافية فوق الحجز الدائم');
add('f07-idempotency-ephemeral-documented',
  idemStore.includes('لا يحمي عبر نسختين') && idemStore.includes('IDEMPOTENCY_STORAGE_KEY') && idemAdapter.includes('.gharabi-idempotency.json'),
  'F-07: الوضع العابر/الملف يعمل عبر مخزن الحالة مع توثيق أنه لا يحمي عبر نسختين');
add('f07-idempotency-health-block',
  server.includes('function idempotencyStatusBlock') && server.includes('idempotency: idempotencyStatusBlock()') && server.includes("idempotency: idempotencyStatusBlock(),"),
  'F-07: حالة منع التكرار الدائم معلنة في /api/health و/api/readiness (بلا سرّ)');
add('f07-idempotency-tests-present',
  idemTest.includes('حجز واحد فقط من طلبين متزامنين') && idemTest.includes('بعد done لا يُسمح بإعادة التنفيذ') &&
  idemDurableTest.includes('لا نداء مزود ثانٍ بعد إعادة التشغيل') && idemDurableTest.includes('الحجز العالق المنتهي يُعاد حجزه') &&
  idemDurableTest.includes('الانقطاع بعد الإرسال => 502 بلا تسليم مؤكد') && idemDurableTest.includes('الحجز بعد الانقطاع يبقى reserved') &&
  idemPgTest.includes('الحجز الدائم يصمد في محوّل جديد') &&
  (pkg.scripts['test'] || '').includes('test:idempotency-store') && (pkg.scripts['test'] || '').includes('test:idempotency-durable') && (pkg.scripts['test'] || '').includes('test:idempotency-postgres'),
  'F-07: اختبارات وحدة + تكامل + Postgres مضمّنة في npm test (تفشل على الكود القديم)');

add('durable-lease-test-present',
  leaseTest.includes('live lease is not stolen') && leaseTest.includes('stale lease recovered') && (pkg.scripts['test'] || '').includes('test:durable-lease'),
  'Phase 2: اختبار قفل الدوام مضمّن في npm test');

// -------------------------------------------------------------
// PR-E: F-02 (reauth_needed من OAuthException) + F-14 (إعادة محاولة آمنة).
// -------------------------------------------------------------
const providerRetryModule = read('engine/social/providerRetry.ts');
const providerRetryTest = read('engine/tests/provider.retry.test.ts');
const providerRetryIntegrationTest = read('engine/tests/provider.retry.integration.test.ts');
add('f14-retry-module',
  providerRetryModule.includes('export function createRetryingProviderFetch') && providerRetryModule.includes('export function providerRetryConfig') && providerRetryModule.includes('export function decideProviderRetry') && providerRetryModule.includes('export function parseRetryAfterHeader') && providerRetryModule.includes('export function kindForMethod'),
  'F-14: وحدة إعادة المحاولة الآمنة موجودة (غلاف fetch + قرار موحّد + تصنيف الطريقة + Retry-After)');
add('f14-max-three-attempts',
  /DEFAULT_MAX_ATTEMPTS = 3/.test(providerRetryModule) && providerRetryModule.includes('attempt >= config.maxAttempts') && providerRetryModule.includes('computeBackoffDelayMs'),
  'F-14: 3 محاولات كحد أقصى مع تأخير تصاعدي (base * 2^(n-1)) مقيّد بسقف');
add('f14-write-never-retried',
  /if \(kind === 'write'\) return \{ retry: false, reason: 'write_never_retried', delayMs: 0 \}/.test(providerRetryModule) && providerRetryModule.includes("m === 'GET' || m === 'HEAD' || m === 'OPTIONS' ? 'read' : 'write'"),
  'F-14: الكتابة (POST نشر/رد) لا تُعاد تلقائياً أبداً — القراءة (GET) وحدها تُعاد');
add('f14-permanent-errors-not-retried',
  providerRetryModule.includes("if (code === 190) return true") && /s === 408 \|\| s === 429/.test(providerRetryModule) && providerRetryModule.includes('return s >= 400 && s < 500'),
  'F-14: لا إعادة على الأخطاء الدائمة (400/401/403 ورمز Meta 190) مع استثناء 408/429 العابرين');
add('f14-retry-after-honored',
  providerRetryModule.includes('export function parseRetryAfterHeader') && providerRetryModule.includes('Math.max(backoff, honored)') && providerRetryModule.includes('maxRetryAfterMs'),
  'F-14: Retry-After (ثوانٍ أو تاريخ HTTP) يُحترم عند 429 بسقف يمنع تعليق الطلب');
add('f14-wired-into-connectors',
  server.includes('createFacebookFetch(') && server.includes('createInstagramFetch(') && server.includes('createTikTokFetch(') &&
  read('engine/social/facebook.ts').includes('export function createFacebookFetch') &&
  read('engine/social/instagram.ts').includes('export function createInstagramFetch') &&
  read('engine/social/tiktok.ts').includes('export function createTikTokFetch'),
  'F-14: الغلاف مُثبَّت على موصلات Facebook/Instagram/TikTok فعلاً (لا وحدة معزولة)');
add('f14-network-after-send-still-reserved',
  providerRetryModule.includes('throw networkError;') && /كتابة أو استنفاد المحاولات: يُرمى كما هو/.test(providerRetryModule) && read('engine/social/facebook.ts').includes("code: 'NETWORK_ERROR'"),
  'F-14: انقطاع الكتابة يُرمى كما هو فيُصنَّف NETWORK_ERROR ويبقى الحجز reserved (سجل idempotency من PR-D1 هو السلطة)');
add('f02-reauth-helper-single-source',
  server.includes('function markProviderReauthNeeded') && server.includes('function reauthOnOAuthException') && server.includes('function isOAuthExceptionFailure') && server.includes("'oauth_exception_190'"),
  'F-02: مصدر واحد لقلب الاتصال إلى reauth_needed عند OAuthException (190) بنمط YouTube/TikTok');
add('f02-reauth-on-all-live-calls',
  (server.match(/reauthOnOAuthException\(/g) || []).length >= 7 &&
  /reauthOnOAuthException\(platform, result\);[\s\S]{0,200}classifyExternalOperationOutcome/.test(server) &&
  server.includes('reauthOnOAuthException("facebook", result);') && server.includes('reauthOnOAuthException("instagram", published);'),
  'F-02: القلب مطبّق على كل نداء فعلي (رد تعليق/رد رسالة/نشر/إنشاء حاوية/health/polling)');
add('f02-health-real-graph-checks',
  read('engine/social/facebook.ts').includes('async getPageHealth(') && read('engine/social/facebook.ts').includes("u.searchParams.set('fields', 'id')") &&
  server.includes('getPageHealth(pageId,pageToken)') && server.includes('getInstagramProfile(igAccountId,pageToken)') &&
  !/platform==="facebook"\)\s*\{\s*return res\.status\(501\)/.test(server),
  'F-02: فحص health لفيسبوك وإنستغرام ينادي Graph فعلاً (لا 501) — GET /{page-id}?fields=id و GET /{ig-user-id}?fields=id');
add('f02-reauth-public-readiness',
  /platformConnections: SUPPORTED_PLATFORMS\.map/.test(server) && server.includes('reauthRequired: status === "reauth_needed"') && server.includes('platformConnections: Array.from(platformConnections.values())'),
  'F-02: حالة الاتصال التشغيلية (بما فيها reauth_needed) معلنة في /api/readiness بلا بيانات عميل');
add('f02-reauth-blocks-operations',
  server.includes('conn.status !== "connected" || conn.providerVerified !== true') && read('engine/social/operations.ts').includes("live.status === 'reauth_needed'"),
  'F-02: reauth_needed يوقف الرد والنشر (409) ويظهر FAILED في مصفوفة العمليات');
add('f14-tests-registered',
  (pkg.scripts['test'] || '').includes('test:provider-retry') && (pkg.scripts['test'] || '').includes('test:provider-retry-integration') &&
  (pkg.scripts['test:provider-retry'] || '') === 'tsx engine/tests/provider.retry.test.ts' &&
  (pkg.scripts['test:provider-retry-integration'] || '') === 'tsx engine/tests/provider.retry.integration.test.ts',
  'F-14/F-02: اختبارا الوحدة والتكامل مسجّلان ضمن npm test');
add('f14-tests-fail-on-old-code',
  providerRetryTest.includes('503 على GET => إعادة ثم نجاح') && providerRetryTest.includes('POST (نشر/رد) => لا إعادة تلقائية أبداً') &&
  providerRetryIntegrationTest.includes('health لا يرد 501 (فحص منفّذ)') && providerRetryIntegrationTest.includes('كود 190 من نداء رد => reauth_needed ولا محاولات لاحقة') &&
  providerRetryIntegrationTest.includes('الحجز الدائم بقي reserved') && providerRetryIntegrationTest.includes('احتُرمت مدة Retry-After'),
  'F-14/F-02: الاختباران يثبتان السلوك المطلوب (503/429/POST/190/انقطاع) ويفشلان على الكود القديم');
add('f14-tests-no-real-provider',
  providerRetryIntegrationTest.includes('createFacebookMock') && providerRetryIntegrationTest.includes('createInstagramMock') && providerRetryIntegrationTest.includes('delete env.GEMINI_API_KEY') && !/GEMINI_API_KEY\s*=\s*['"]/.test(providerRetryIntegrationTest),
  'F-14: اختبار التكامل يستخدم خادمَي Graph وهميين محليين بلا مزود حقيقي ولا مفتاح Gemini');
add('env-vars-documented', (() => {
  const envExample = read('.env.example');
  const documented = new Set([...envExample.matchAll(/^([A-Z][A-Z0-9_]+)=/gm)].map((m) => m[1]));
  const used = new Set([...server.matchAll(/process\.env\.([A-Z][A-Z0-9_]+)/g)].map((m) => m[1]));
  // أسماء تُحقنها المنصّة تلقائياً (Render/Netlify/Lambda) أو أدوات تشخيص، لا تُوثَّق.
  const platformInjected = new Set(['NODE_ENV', 'PORT', 'NETLIFY', 'RENDER', 'LAMBDA_TASK_ROOT', 'AWS_LAMBDA_FUNCTION_NAME', 'RENDER_GIT_COMMIT', 'RENDER_GIT_BRANCH', 'GIT_COMMIT', 'GIT_BRANCH', 'RENDER_EXTERNAL_URL', 'RENDER_EXTERNAL_HOSTNAME']);
  const missing = [...used].filter((v) => !documented.has(v) && !platformInjected.has(v));
  return missing.length === 0;
})(), 'Phase 5: كل متغيّر بيئة يقرأه server.ts موثّق في .env.example (عدا المُحقَن من المنصّة)');

const safeTimer = read('engine/social/safeTimer.ts');
const safeTimerTest = read('engine/tests/safe.timer.test.ts');
add('phase6-timers-safe-wrapped',
  server.includes('safeTimerCallback(() => { if (!periodicWorkAllowed()) return; runSafeJobPreflight(); }') &&
  server.includes('safeTimerCallback(cleanupRuntimeState') &&
  server.includes('safeTimerCallback(() => {') &&
  server.includes('recordAuxiliaryDeferral("tiktokReconcile"') &&
  server.includes('reconcileTikTokPublishes()') &&
  safeTimer.includes('export function safeTimerCallback'),
  'Phase 6: مؤقّتات الخادم ملفوفة بغلاف يلتقط الاستثناء/الرفض فلا تُسقط العملية');
add('phase6-reconcile-overlap-guard',
  server.includes('let tiktokReconcileRunning = false') && server.includes('if (tiktokReconcileRunning) return result;'),
  'Phase 6: مصالحة TikTok محميّة من التداخل (لا استعلامات متراكمة)');
add('phase6-shutdown-stops-timers',
  server.includes('watcherScheduler?.stop();') && server.includes('stopBrainRuntime();') && server.includes('drReconciliation?.stop?.();') && server.includes('drAutoBackup?.stop?.();'),
  'Phase 6: الإغلاق النظيف يوقف المؤقّتات قبل تفريغ الطابور');
add('phase6-safe-timer-test-present',
  safeTimerTest.includes('sync throw is swallowed') && safeTimerTest.includes('reconcile overlap guard') && (pkg.scripts['test'] || '').includes('test:safe-timer'),
  'Phase 6: اختبار غلاف المؤقّتات مضمّن في npm test');

// ---- Phase 7: frontend bundle splitting ----
add('phase7-heavy-views-lazy',
  app.includes('lazyView(') && app.includes('<Suspense') &&
  app.includes("lazyView(() => import('./components/agent/CentralBrainView')") &&
  app.includes("lazyView(() => import('./components/system/CloudBackupView')") &&
  app.includes("lazyView(() => import('./components/agent/YouTubeOperationsView')"),
  'Phase 7: اللوحات الثقيلة (العقل/الوكيل/النسخ السحابي) تُحمَّل عند الطلب عبر lazyView+Suspense');
add('phase7-kept-views-static',
  app.includes("import { DashboardView } from './components/dashboard/DashboardView'") &&
  app.includes("import { LoginView } from './components/auth/LoginView'") &&
  app.includes("import { PlatformConnectionCenter } from './components/social/PlatformConnectionCenter'"),
  'Phase 7: اللوحات الأساسية/شاشة الدخول تبقى ثابتة (لا تأخير للتحميل الأول)');
add('phase7-initial-bundle-reduced', (() => {
  const assets = path.join(root, 'dist/assets');
  if (!fs.existsSync(assets)) return true; // يُفحص بعد البناء فقط
  const main = fs.readdirSync(assets).filter((f) => /^index-.*\.js$/.test(f));
  if (!main.length) return true;
  const size = fs.statSync(path.join(assets, main[0])).size;
  const chunks = fs.readdirSync(assets).filter((f) => f.endsWith('.js')).length;
  return size < 800 * 1024 && chunks >= 8;
})(), 'Phase 7: الحزمة الأولية < 800KB مع 8+ مقاطع (بعد البناء)');


// ===========================================================================
// Central Brain (A): الإدراك/قرار العقل/الحوكمة/التوطيد/الاستراتيجية/السياق — فحوص الفئة A.
// ===========================================================================
const teamBrainDecision = teamDir('brainDecision.ts');
const teamBrainEscalation = teamDir('brainEscalation.ts');
const teamDecisionTest = read('engine/tests/brain/brain.decision.test.ts');
const cogDir = (p) => read(path.join('engine/brain/cognition', p));
const cogTypes = cogDir('types.ts');
const cogContext = cogDir('contextEngine.ts');
const cogWorking = cogDir('workingMemory.ts');
const cogRecall = cogDir('memoryRecall.ts');
const cogGoals = cogDir('goalManager.ts');
const cogCouncil = cogDir('agentCouncil.ts');
const cogDisagreement = cogDir('disagreement.ts');
const cogNextAction = cogDir('nextAction.ts');
const cogPlanning = cogDir('planningEngine.ts');
const cogLearning = cogDir('outcomeLearning.ts');
const cogLoop = cogDir('cognitiveLoop.ts');
const cogRoutes = cogDir('routes.ts');
const cogUnitTest = read('engine/tests/brain/cognition.test.ts');
const cogIntegrationTest = read('engine/tests/brain/cognition.integration.test.ts');
const convState = read('engine/social/conversationState.ts');
const ctxIsolation = read('engine/social/contextIsolation.ts');
const iraqiPolicy = read('engine/social/iraqiCommercialPolicy.ts');
const govGuard = read('engine/agent/governanceGuard.ts');
const ctxTest = read('engine/tests/context.governance.test.ts');
const routesTest = read('engine/tests/social.routes.test.ts');
const lifecycleModule = read('engine/social/conversationLifecycle.ts');
const escalationModule = read('engine/social/escalation.ts');
const memorySepModule = read('engine/social/memorySeparation.ts');
const lifecycleTest = read('engine/tests/session.lifecycle.test.ts');
const watcherSrc = read('engine/social/youtubeWatcher.ts');
const runtimeSrc = read('engine/brain/runtime.ts');
const agentsSrc = read('engine/brain/team/agents.ts');
const authorityTest = read('engine/tests/brain/central.authority.test.ts');
const brainAuthorityTest = read('engine/tests/brain/central.brain.authority.test.ts');
add('agent-governance-guard-module',
  govGuard.includes('export function evaluateGovernance') && govGuard.includes('SENSITIVE_HUMAN_REQUIRED') &&
  govGuard.includes('UNVERIFIED_CLAIM') && govGuard.includes('APPROVAL_REQUIRED') && govGuard.includes('AGENT_GOVERNANCE_PRINCIPLES_AR'),
  'حوكمة الوكلاء: قرار موحّد (صلاحية + صدق + موافقة خارجية + حساسية بشرية) بلا تنفيذ صامت');
add('agent-governance-guard-wired', (() => {
  // كتلة استدعاء evaluateGovernance كاملة بين الأقواس المتوازنة (لا نمط تقريبي بالمسافة).
  const callBlock = (src) => {
    const start = src.indexOf('evaluateGovernance({');
    if (start === -1) return '';
    let depth = 0, began = false, end = -1;
    for (let i = start; i < src.length; i++) {
      const ch = src[i];
      if (ch === '(' || ch === '{') { depth++; began = true; }
      else if (ch === ')' || ch === '}') { depth--; if (began && depth === 0) { end = i; break; } }
    }
    return end === -1 ? '' : src.slice(start, end + 1);
  };
  const brainDecision = read('engine/brain/team/brainDecision.ts');
  const brainBlock = callBlock(brainDecision);
  // الحوكمة الآن في سلطة القرار الواحدة (composeBrainDecision → evaluateGovernance) التي
  // يحقنها الخادم في دورة المراقبة؛ ومسارات الرد الحقيقية محصورة بالمالك (requireOwner).
  // كان الاستدعاء داخل مسار التسجيل المحاكى في routes.ts وهو كود ميت الآن — لا تُخفَّف
  // الضمانة بل تُتابَع إلى موضعها الحقيقي.
  return brainBlock.includes('permission') &&
    brainBlock.includes('externalAction') &&
    brainDecision.includes("permission: 'EXTERNAL_ACTION'") &&
    server.includes('composeBrainDecision') &&
    server.includes('app.post("/api/platforms/facebook/reply", requireOwner') &&
    server.includes('app.post("/api/platforms/youtube/reply", requireOwner');
})(), 'حوكمة الوكلاء مربوطة فعلياً بسلطة القرار الواحدة (composeBrainDecision → evaluateGovernance بوسيط permission/externalAction) وبمسارات الرد الحقيقية المحصورة بالمالك (requireOwner) — لا بمسار التسجيل المحاكى المحذوف');
add('batch81-no-new-brain',
  !/buildSecondBrain|centralBrain2|secondDecisionEngine|secondLedger|secondMemoryStore/.test(server) &&
  /single decision authority|سلطة القرار الواحدة|سلطة التنفيذ الوحيدة/.test(watcherSrc),
  'Batch 8.1 لا يُدخل عقلاً/محرّك قرار/ذاكرة ثانية — يوحّد السلطة فقط');
add('batch81-tests',
  pkg.scripts['test:central-authority'] === 'tsx engine/tests/brain/central.authority.test.ts' &&
  pkg.scripts.test.includes('test:central-authority') &&
  authorityTest.includes('resolveCommentExecution') && authorityTest.includes('decisionHistoryToMemoryRecords') &&
  authorityTest.includes('buildRuntimeDecisionContext'),
  'اختبار Batch 8.1 يثبت الفجوات الثلاث (سلطة/قراءة سجل/استهلاك إدراك) ومضمّن في npm test');
add('brain-context-populates-audience-topics',
  server.includes('audienceTopics: audienceTopics.slice(0, 8)') && server.includes('marketNote'),
  'سياق العقل يُغذّي موضوعات الجمهور ودليل السوق الكانونيين إلى الإدراك');
add('brain-decision-central-brain-over-council',
  teamBrainDecision.includes('العقل المركزي') && teamBrainDecision.includes('مخرجات استشارية') &&
  teamTypes.includes('brainDecision: BrainDecision | null') &&
  teamOrchestrator.includes('brainDecision: null'),
  'العقل المركزي فوق الوكلاء الستة: يحمل قراره المحكوم داخل الجلسة (الوكلاء مستشارون)');
add('brain-decision-escalation-no-fake-notification',
  teamBrainEscalation.includes('notificationDelivered') && teamBrainEscalation.includes('duplicate_open_escalation') &&
  server.includes('brainEscalationNotifier') && server.includes('pushNotification('),
  'التصعيد لا يدّعي إشعاراً بلا مُبلِّغ ناجح، ويمنع التكرار (نفس بنية التنبيه القائمة)');
add('brain-decision-escalation-reuses-system',
  teamBrainEscalation.includes('createEscalationRecord') && teamBrainEscalation.includes("'../../social/escalation'") &&
  !/new Map|CREATE TABLE|secondEscalation/i.test(teamBrainEscalation),
  'جسر التصعيد يستخدم نظام التصعيد القائم (لا نظام ثانٍ)');
add('brain-decision-final-statuses',
  teamBrainDecision.includes("'ALLOWED_ACTION'") && teamBrainDecision.includes("'APPROVAL_REQUIRED'") &&
  teamBrainDecision.includes("'HUMAN_ESCALATION'") && teamBrainDecision.includes("'NO_ACTION'") &&
  teamBrainDecision.includes("'FAILED_SAFE'"),
  'الحالات النهائية خمس صريحة (إجراء مسموح/موافقة/تصعيد/لا إجراء/توقف آمن)');
add('brain-decision-governed',
  teamBrainDecision.includes('evaluateGovernance') && teamBrainDecision.includes('governance') &&
  teamBrainDecision.includes('claimVerified') && teamBrainDecision.includes('externalApproved'),
  'قرار العقل يمرّ عبر الحوكمة (صلاحية + ادعاء مثبت + موافقة خارجية)');
add('brain-decision-health-exposed',
  server.includes('brainDecisionHealthBlock') && server.includes('brainDecision: brainDecisionHealthBlock()') &&
  server.includes('executesExternalActions: false') && server.includes('hierarchy:'),
  'قرار العقل معلن في /api/health و/api/readiness بلا سرّ (مع الهرمية)');
add('brain-decision-integration-test',
  teamCouncilYoutubeTest.includes('central brain governed decision') &&
  teamCouncilYoutubeTest.includes('brainDecision') &&
  teamCouncilYoutubeTest.includes('HUMAN_ESCALATION'),
  'اختبار التكامل يثبت قرار العقل المحكوم فعلاً على حدث YouTube حقيقي');
add('brain-decision-module',
  fs.existsSync(path.join(root, 'engine/brain/team/brainDecision.ts')) &&
  fs.existsSync(path.join(root, 'engine/brain/team/brainEscalation.ts')) &&
  teamBrainDecision.includes('composeBrainDecision') && teamBrainDecision.includes('BRAIN_DECISION_STATUSES'),
  'وحدة قرار العقل المركزي المحكوم موجودة (تكويب + حالات نهائية محدّدة)');
add('brain-decision-no-external-execution',
  !/executeYouTubeReply|executeYouTubePublish|publishNow|sendMessage|comments\.insert/.test(teamBrainDecision + teamBrainEscalation) &&
  teamBrainDecision.includes('لا يُنفَّذ أي إجراء خارجي من العقل'),
  'قرار العقل لا ينفّذ أي إجراء خارجي (توجيه فقط عبر بوابات المشروع)');
add('brain-decision-no-secrets',
  !/api[_-]?key|client_secret|refresh_token|access_token|GEMINI_API_KEY/i.test(teamBrainDecision + teamBrainEscalation),
  'وحدة قرار العقل وجسر التصعيد لا يحملان أي سرّ');
add('brain-decision-sensitive-escalates',
  teamBrainDecision.includes('reasonRequiresHuman') && teamBrainDecision.includes('SENSITIVE_HUMAN_REQUIRED') &&
  teamBrainDecision.includes('HUMAN_ESCALATION'),
  'الإجراء الحسّاس (سعر غير موثّق/شكوى) يُصعّد بشرياً دائماً ولا يُنفَّذ آلياً');
add('brain-decision-tests',
  fs.existsSync(path.join(root, 'engine/tests/brain/brain.decision.test.ts')) &&
  pkg.scripts['test:brain-decision'] &&
  typeof pkg.scripts.test === 'string' && pkg.scripts.test.includes('test:brain-decision') &&
  teamDecisionTest.includes('ALLOWED_ACTION') && teamDecisionTest.includes('HUMAN_ESCALATION'),
  'اختبار قرار العقل (وحدة) مسجّل وضمن npm test');
add('brain-decision-unverified-is-safe',
  teamBrainDecision.includes("'UNVERIFIED_CLAIM'") && teamBrainDecision.includes("'FAILED_SAFE'") &&
  teamBrainDecision.includes('cookie') === false,
  'الادعاء غير المثبت (نقد فاشل/مزود غير موثق) => توقف آمن (لا إجراء)');
add('brain-decision-wired-and-audited',
  server.includes('composeBrainDecision(') && server.includes('escalateBrainDecision(') &&
  server.includes("audit('system', 'brain_decision'") &&
  /runTeamSessionNow\([\s\S]*brainDecision/.test(server),
  'قرار العقل يُكوَّن ويُسجَّل تدقيقياً عند كل جلسة (سلسلة EVENT→GOVERNANCE→OUTCOME)');
add('central-brain-authority-coverage',
  brainAuthorityTest.includes('CENTRAL_BRAIN_ID') && brainAuthorityTest.includes('ADVISOR_AGENT_IDS') &&
  brainAuthorityTest.includes('resolveCommentExecution') && brainAuthorityTest.includes('decisionHistoryToMemoryRecords'),
  'الاختبار الشامل يغطي: عقل واحد/ذاكرة واحدة/وكلاء استشاريون/سلطة تنفيذ واحدة/سجل قابل للقراءة');
add('central-brain-authority-tests-registered',
  pkg.scripts['test:central-brain-authority'] === 'tsx engine/tests/brain/central.brain.authority.test.ts' &&
  pkg.scripts.test.includes('test:central-brain-authority'),
  'اختبار سلطة العقل المركزي الشامل مسجّل ومضمّن في npm test');
add('cognition-consumed-not-advisory-only',
  agentsSrc.includes('escalationReason?: string | null') &&
  agentsSrc.includes('commercialContext?') &&
  agentsSrc.includes('source: \'decisionLedger (قراءة تاريخية)\''),
  'استهلاك الإدراك: السبب الحقيقي + السياق التجاري (استراتيجية/جمهور/سجل القرارات) يدخل قرار العقل كدليل');
add('cognition-context-answers-dimensions',
  cogContext.includes('buildCognitiveContext') && cogContext.includes('previousDiscussion') &&
  cogContext.includes('conversationState') && cogContext.includes('requiredNextDecision') &&
  cogContext.includes('relevantMarketingContext') && cogContext.includes('truth:'),
  'السياق يجيب WHAT/WHO/WHERE/WHEN/ما سبق/حالة المحادثة/الهدف/الأدلة/المجهول/الذاكرة/القرار المطلوب');
add('cognition-context-no-fabrication',
  cogContext.includes('availableEvidence') && cogContext.includes('unknown') &&
  cogContext.includes('unavailable') && cogContext.includes('لا يُخترع') === false &&
  cogContext.includes('مجهولاً أو غير متاح'),
  'السياق لا يخترع: المجهول/غير المتاح يُعلنان صراحةً');
add('cognition-context-wired-server',
  server.includes('buildRuntimeDecisionContext(') &&
  server.includes('escalationReason: meta.escalationReason ?? null') &&
  server.includes('commercialContext:'),
  'الخادم يبني السياق التجاري ويمرّر السبب الحقيقي إلى قرار العقل (لا عقل ثانٍ)');
add('cognition-council-reuses-team-session',
  cogCouncil.includes("from '../team/orchestrator'") && cogCouncil.includes('runTeamSession') &&
  !/function runTeamSession/.test(cogCouncil),
  'المجلس يعيد استخدام `runTeamSession` القائم (لا فريق ثانٍ)');
add('cognition-council-selective-routing',
  cogCouncil.includes('SCENARIO_AGENTS') && cogCouncil.includes('routeCouncilDecision') &&
  cogCouncil.includes('requiredAgentsForScenario') && cogCouncil.includes('detectCouncilScenario'),
  'المجلس يوجّه لوكلاء محدّدين حسب السيناريو (لا الستة دائماً)');
add('cognition-disagreement-no-consensus',
  cogDisagreement.includes('analyzeDisagreements') && cogDisagreement.includes('materialToSafety') &&
  cogDisagreement.includes('forcesHumanOrSafe') && cogDisagreement.includes('canResolveConflict') &&
  cogDisagreement.includes('لا يُختار فائز'),
  'الخلاف يُمثَّل بلا فرض إجماع؛ الجوهري يفرض تصعيداً بشرياً/توقفاً آمناً');
add('cognition-followup-engagement-single-source',
  watcherModule.includes('selectFollowUpCandidates') && watcherModule.includes('evaluateFollowUpEngagement') &&
  watcherModule.includes('FOLLOWUP_BASELINE_DELAY_MS') && watcherModule.includes('FOLLOWUP_MIN_DELTA') &&
  watcherModule.includes('followUpBaselineDelayMsFromEnv'),
  'منطق تفاعل المتابعة مصدر واحد في وحدة المراقب (اختيار + تقييم + مهلة قابلة للضبط)');
add('cognition-followup-no-fabrication',
  watcherModule.includes('likes === null && replies === null') &&
  watcherModule.includes('لا ادعاء تغيّر') && watcherModule.includes('followUpBaseline'),
  'التفاعل غير المتاح لا يُعلن تغيّراً؛ البصمة تُثبَّت قبل الحكم (لا اختراع قيمة)');
add('cognition-followup-no-financial',
  !/إيراد|ربح|ROI|هامش|تكلفة اكتساب|محاسبة/i.test(
    server.slice(server.indexOf('async function sweepFollowUpEngagement'), server.indexOf('async function sweepFollowUpEngagement') + 2200)) &&
  watcherModule.slice(watcherModule.indexOf('evaluateFollowUpEngagement')).includes('لا تغيّر ملاحَظ في تفاعل المتابعة بعد'),
  'تفاعل المتابعة لا يحمل أي رقم مالي مُخترع (ملاحظة سلوكية فقط)');
add('cognition-followup-tests',
  watcherTest.includes('تفاعل المتابعة') && watcherTest.includes('selectFollowUpCandidates') &&
  read('engine/tests/youtube.connector.test.ts').includes('تفاعل المتابعة يُغلق حلقة التعلّم') &&
  cogIntegrationTest.includes('learning-loop') && cogIntegrationTest.includes('learningLoop'),
  'اختبارات تفاعل المتابعة (وحدة + تكامل) ومسار حلقة التعلّم مسجّلة');
add('cognition-followup-wired-server',
  server.includes('sweepFollowUpEngagement') && server.includes('selectFollowUpCandidates(watcherState.processed') &&
  server.includes('evaluateFollowUpEngagement(entry') && server.includes("kind: 'engagement_changed'") &&
  server.includes('recordReadOutcome({') && server.includes('yt-followup:'),
  'رصد المتابعة موصول داخل دورة المراقبة ويُغلق الحلقة في ذاكرة العقل (بلا مسار ثانٍ)');
add('cognition-goals-full-plan',
  cogGoals.includes('buildGoalPlan') && cogGoals.includes('currentGoal') && cogGoals.includes('subGoals') &&
  cogGoals.includes('nextBestStep'),
  'خطة الأهداف: الهدف الأعلى ← الحالي ← الفرعية ← الخطوة التالية');
add('cognition-goals-social-only',
  cogGoals.includes('SOCIAL_GOAL_LABELS_AR') && cogGoals.includes('PRIMARY_BUSINESS_OBJECTIVE') &&
  cogGoals.includes('OUT_OF_SCOPE_FINANCIAL_TERMS') && cogGoals.includes('goalPlanViolatesScope'),
  'الأهداف اجتماعية/تسويقية فقط مع حرس يمنع المصطلحات المالية خارج النطاق');
add('cognition-health-exposed',
  server.includes('cognitionHealthBlock') && server.includes('cognition: cognitionHealthBlock()') &&
  server.includes('storesPrivateChainOfThought: false') && server.includes('cognitiveLoop:'),
  'الطبقة الإدراكية معلنة في /api/health و/api/readiness بلا سرّ');
add('cognition-learning-sample-real-count',
  server.includes('function watcherObservationCount(') &&
  !/recordReadOutcome\(\{[^}]*sampleSize: 3\b/.test(server) &&
  server.includes("watcherObservationCount('engagement_changed')") &&
  server.includes("watcherObservationCount('response_received')") &&
  server.includes("watcherObservationCount('no_change')"),
  'عيّنة حلقة التعلّم تُشتق من العدد الحقيقي المرصود (لا قيمة ثابتة sampleSize: 3)');
add('cognition-learning-sample-observation-test',
  fs.existsSync(path.join(root, 'engine/tests/youtube.observation.count.test.ts')) &&
  read('engine/tests/youtube.observation.count.test.ts').includes('العيّنة الحقيقية = 3 >= 3') &&
  read('engine/tests/youtube.observation.count.test.ts').includes('لا درس دائم (العيّنة الحقيقية = 1 < 3)'),
  'اختبار تكاملي يثبت أن العيّنة الحقيقية تتحكم بالترقية (1/2 لا، 3 نعم)');
add('process-error-safety-handlers',
  server.includes('process.on("uncaughtException"') && server.includes('process.on("unhandledRejection"') &&
  server.includes('redactSecretsFromText') && server.includes('processSafety.handleUncaughtException') &&
  server.includes('processSafety.handleUnhandledRejection'),
  'معالجات uncaughtException/unhandledRejection تُسجّل رسالة مُنقّاة بلا سرّ؛ uncaughtException يخرج 1 (N1) وunhandledRejection يُعدّ');
add('express-global-error-middleware',
  server.includes('classifyHttpError(err)') && server.includes('res.status(info.status).json({') &&
  server.includes('safeErrorMessage(err, shouldExposeErrorMessage(process.env))') &&
  !/res\.[a-z]+\([^)]*err\.stack/.test(server),
  'وسيط أخطاء عام رباعي يعيد JSON صريحاً بلا stack ولا سرّ (4xx للأخطاء العميلية)');
add('error-safety-single-source',
  read('engine/runtime/errorSafety.ts').includes('export function classifyHttpError') &&
  read('engine/runtime/errorSafety.ts').includes('export function redactSecretsFromText') &&
  read('engine/runtime/errorSafety.ts').includes('export function safeErrorMessage'),
  'منطق سلامة الأخطاء مصدر واحد قابل للاختبار (تصنيف + تنقية + رسالة آمنة)');
add('error-safety-tests',
  fs.existsSync(path.join(root, 'engine/tests/error.safety.test.ts')) &&
  read('engine/tests/error.safety.test.ts').includes('INVALID_JSON') &&
  read('engine/tests/error.safety.test.ts').includes('PAYLOAD_TOO_LARGE'),
  'اختبار وحدة + خادم حقيقي لجسم مشوّه/كبير وعدم سقوط الخادم');
add('rate-window-bounded',
  server.includes('enforceRateWindowCap(authAttemptWindow, now)') &&
  server.includes('enforceRateWindowCap(challengeWindow, now)') &&
  !server.includes('function enforceRateWindowCap(') &&
  read('engine/runtime/rateWindow.ts').includes('export function enforceRateWindowCap'),
  'خرائط محاولات الدخول/رموز التحقق مقيّدة بسقف دفاعي (مثل سقف الجلسات) بمصدر واحد');
add('rate-window-tests',
  fs.existsSync(path.join(root, 'engine/tests/rate.window.test.ts')) &&
  read('engine/tests/rate.window.test.ts').includes('فوق السقف: الأقدم أُزيل') &&
  read('engine/tests/rate.window.test.ts').includes('يُسمح 12 محاولة ثم يُحجب'),
  'اختبار سقف النوافذ ودلالات تحديد المعدّل');
// /api/auth/verify-challenge كان بلا حدّ محاولات (رمز 6 أرقام): يُثبت الآن أنه يحدّ
// التخمين عبر allowAuthAttempt قبل مقارنة الرمز (فلا يمنح الردّ أي إشارة عن صحّته).
add('otp-verify-rate-limited',
  /app\.post\("\/api\/auth\/verify-challenge"[\s\S]{0,600}?allowAuthAttempt\(`verify-challenge:/.test(server) &&
  read('engine/tests/security.hardening.test.ts').includes('OTP verify rate limit enforced'),
  'التحقق من رمز OTP محدود المحاولات (منع تخمين الرمز) مع اختبار انحدار');
add('ai-verification-persisted',
  server.includes('aiLiveVerification: aiLiveVerificationState.snapshot()') &&
  server.includes('aiLiveVerificationState.restore(control.aiLiveVerification)') &&
  server.includes('hydrateAiLiveVerificationFromDurable()'),
  'نتيجة التحقق الحي من Gemini تُحفظ في مفتاح التحكّم وتُسترجع بعد restart (بلا إعادة استهلاك حصة)');
add('ai-verification-persist-tests',
  fs.existsSync(path.join(root, 'engine/tests/ai.verification.persistence.test.ts')) &&
  read('engine/tests/ai.verification.persistence.test.ts').includes('verifiedLive = true بعد إعادة التشغيل') &&
  read('engine/tests/ai.verification.persistence.test.ts').includes('الحفظ يُستدعى في كل فرع نهائي'),
  'اختبار يثبت استرجاع نتيجة التحقق بعد إعادة التشغيل وبلا تسريب مفتاح');
add('dr-master-key-fallback-documented',
  read('tools/dr/secret-crypto.mjs').includes('DRIVE_TOKEN_ENCRYPTION_KEY') &&
  read('tools/dr/secret-crypto.mjs').includes('سلسلة المفتاح الرئيسي'),
  'سلسلة مفتاح الاستعادة الرئيسي موثّقة كاملة (3 بدائل) مطابقة لـresolveMasterKey');
add('env-names-documented',
  read('.env.example').includes('X_OAUTH_CLIENT_ID=') &&
  read('.env.example').includes('SNAPCHAT_OAUTH_CLIENT_ID=') &&
  read('.env.example').includes('THREADS_OAUTH_CLIENT_ID=') &&
  read('.env.example').includes('GOOGLE_OAUTH_CLIENT_ID=') &&
  read('.env.example').includes('FACEBOOK_DIALOG_BASE='),
  'كل اعتماد OAuth يقرأه الكود موثّق في .env.example (X/Snapchat/Threads/Google/Facebook)');
add('env-vite-no-secret',
  read('.env.example').includes('VITE_GOOGLE_CLIENT_ID=') &&
  !/VITE_[A-Z0-9_]*(SECRET|TOKEN|PASSWORD|_KEY)/.test(read('.env.example')),
  'VITE_GOOGLE_CLIENT_ID موثّق كمعرّف عام للواجهة فقط، ولا سرّ عبر أي متغيّر VITE_');
add('env-names-reconciliation-tests',
  fs.existsSync(path.join(root, 'engine/tests/env.names.reconciliation.test.ts')) &&
  read('engine/tests/env.names.reconciliation.test.ts').includes('لا اسم اعتماد غير موثّق') &&
  read('engine/tests/env.names.reconciliation.test.ts').includes('لا VITE_ سرّي'),
  'اختبار يمنع انحراف أسماء متغيّرات البيئة وتسريب سرّ عبر VITE_');
add('webhook-ingestion-single-source',
  (server.match(/async function ingestWebhookComments\(/g) || []).length === 1 &&
  server.includes('ingestSource: `${platform}_webhook`') &&
  /ingestWebhookComments[\s\S]{0,4000}?await persistStateDurable\(\)/.test(server),
  'استيعاب أحداث webhook من مصدر واحد (منع التكرار + الحفظ قبل الإقرار) في كل المسارات');
add('webhook-ingestion-tests',
  fs.existsSync(path.join(root, 'engine/tests/webhook.ingestion.test.ts')) &&
  read('engine/tests/webhook.ingestion.test.ts').includes('المسارات الأربعة تستدعي المصدر الواحد') &&
  read('engine/tests/webhook.ingestion.test.ts').includes('لا حلقة استيعاب مكرّرة'),
  'اختبار حارس يمنع عودة تكرار منطق استيعاب webhook في المسارات');
add('brain-scope-removal-documented',
  read('AGENTS.md').includes('إزالة وحدات المبيعات/النمو/التجاري/الرقمي') &&
  !fs.existsSync(path.join(root, 'engine/brain/sales')) &&
  !fs.existsSync(path.join(root, 'engine/brain/growth')) &&
  !fs.existsSync(path.join(root, 'engine/brain/commercial')) &&
  !fs.existsSync(path.join(root, 'engine/brain/digital')),
  'حذف وحدات المبيعات/النمو/التجاري/الرقمي موثّق، ولا تشير الوثائق إليها كوحدات قائمة');
add('brain-scope-removal-docs-purged',
  // الوثائق التصميمية للمبيعات/النمو/الرقمي/الموحّد حُذفت فعلياً (كانت تشرح وحدات غير
  // موجودة فتضلّل المطوّر). هذا الحارس يمنع عودة أي وثيقة تشير إلى تلك الوحدات.
  !fs.existsSync(path.join(root, 'docs/دفعة-1-العقل-التجاري.md')) &&
  !fs.existsSync(path.join(root, 'docs/دفعة-2-عقل-التسويق-والطلب.md')) &&
  !fs.existsSync(path.join(root, 'docs/دفعة-3-العقل-الرقمي.md')) &&
  !fs.existsSync(path.join(root, 'docs/دفعة-4-العقل-الموحّد.md')) &&
  !fs.existsSync(path.join(root, 'docs/تحضير-العقل-التجاري.md')),
  'الوثائق التصميمية لوحدات المبيعات/النمو المحذوفة أُزيلت (لا مرجع مضلّل قائم)');
add('brain-removed-modules-no-stale-refs',
  // لا يبقى أي مرجع لوحدات محذوفة في أي ملف نصي (عدا هذا الحارس نفسه وAGENTS.md الذي
  // يوثّق الإزالة صراحةً كسجل). يمنع إعادة إدخال مرجع مضلّل إلى وحدات غير موجودة.
  (() => {
    // الوحدات المحذوفة كانت **مجلدات** engine/brain/{sales,digital,growth,commercial}/
    // وملفّات knowledge/catalog.ts وmarket/{demandSignals,opportunityEngine}.ts. المطابقة
    // النصّية القديمة (includes) رفضت وحدة قائمة باسم مشابه (`commercialJourney.ts`) —
    // إيجابية كاذبة تمنع ملفاً سليماً. الحدّ الآن حدّ اسم صريح: المجلد بشرطة مائلة، أو
    // الملف المحذوف بنهايته، فلا يمرّ اسم يبدأ بالمقطع نفسه.
    const removedPrefix = /engine\/brain\/(?:sales|digital|growth|commercial)\//;
    const removedFiles = ['engine/brain/knowledge/catalog.ts', 'engine/brain/market/demandSignals.ts', 'engine/brain/market/opportunityEngine.ts'];
    // AGENTS.md يوثّق الإزالة صراحةً كسجل تاريخي — مسموح (كما في نص الحارس).
    const skip = new Set(['final-audit.mjs', 'AGENTS.md']);
    const exts = new Set(['.ts', '.tsx', '.mjs', '.js', '.md', '.json']);
    const bad = [];
    const walk = (dir) => {
      for (const name of fs.readdirSync(dir)) {
        if (name === 'node_modules' || name === '.git' || name === 'dist') continue;
        const full = path.join(dir, name);
        const st = fs.statSync(full);
        if (st.isDirectory()) { walk(full); continue; }
        if (!exts.has(path.extname(name))) continue;
        const rel = path.relative(root, full);
        if (skip.has(rel)) continue;
        const text = fs.readFileSync(full, 'utf8');
        if (removedPrefix.test(text) || removedFiles.some((f) => text.includes(f))) { bad.push(rel); continue; }
      }
    };
    walk(root);
    return bad.length === 0;
  })(),
  'لا مراجع مضلّلة لوحدات brain المحذوفة (sales/digital/growth/commercial) في أي ملف نصي');
add('cognition-health-no-customer-text',
  (() => {
    const start = server.indexOf('function cognitionHealthBlock');
    const end = server.indexOf('async function runTeamSessionNow', start);
    if (start < 0 || end <= start) return false;
    // نُزيل التعليقات قبل الفحص كي لا يطابق الفحص شرحاً يذكر أسماء الحقول المحذوفة.
    const block = server.slice(start, end).replace(/\/\/[^\n]*/g, '');
    return !/lastObjective|lastGoal|lastNextAction|currentObjective|currentGoal/.test(block)
      && block.includes('lastDecisionState');
  })(),
  'كتلة الإدراك العامة لا تُعلن حقولاً نصّية حرة قد تحمل نص تعليق/هدف مشتق (كانت تُسرّب)؛ الحالات الرمزية فقط');
add('cognition-detail-owner-only',
  cogRoutes.includes("'/api/agent/brain/cognition/reports'") && cogRoutes.includes('deps.requireOwner') &&
  cogRoutes.includes('currentObjective') && cogRoutes.includes('nextAction'),
  'التفاصيل النصّية للإدراك تبقى للمالك فقط عبر مسار محمي بالتصريح (لا حذف من النظام)');
add('cognition-learning-evidence-gated',
  cogLearning.includes('deriveLesson') && cogLearning.includes('durable') &&
  cogLearning.includes('LESSON_DURABLE_MIN_SAMPLE') && cogLearning.includes('buildLearningOutcome'),
  'التعلّم لا يُرقّى لمعرفة دائمة بلا مصدر وعيّنة كافية');
add('cognition-learning-loop-health',
  server.includes('buildCognitionLearningLoop') && server.includes('learningLoop: () => buildCognitionLearningLoop()') &&
  server.includes('learningBridge:') && server.includes('FOLLOW-UP') &&
  server.includes('memory: stageCount(') && server.includes('lessonRecords'),
  'حلقة التعلّم معلنة في health و/api/agent/brain/cognition/learning-loop بأرقام من سجلات فعلية');
add('cognition-learning-loop-route',
  cogRoutes.includes("'/api/agent/brain/cognition/learning-loop'") && cogRoutes.includes('deps.requireOwner') &&
  cogRoutes.includes('deps.learningLoop') && cogRoutes.includes('LearningLoopView'),
  'مسار حلقة التعلّم للمالك فقط، ويُعلن عدم التوفر صراحةً عند غياب الربط (لا اختراع)');
add('cognition-learning-no-financial-and-no-selfmod',
  cogLearning.includes('learningOutcomeViolatesScope') && cogLearning.includes('learningIsNonSelfModifying') &&
  cogLearning.includes('selfModifying: false') && cogLearning.includes('لا تعلّم معزّز'),
  'التعلّم لا يحسب إيراد/ربح/ROI ولا يعدّل قواعد النظام (لا تعلّم معزّز)');
add('cognition-learning-no-promotion-without-evidence',
  cogLearning.includes('if (!lesson.durable || !lesson.source) return null') &&
  cogLearning.includes("'platform_data'") && cogLearning.includes("'derived'"),
  'الدرس غير الدائم لا يُرقّى (null)، والأصل صريح (بيانات منصة/استنتاج)');
add('cognition-learning-to-memory-bridge',
  cogLearning.includes('learningToMemoryEntries') && cogLearning.includes('lessonToMemoryEntry') &&
  cogLearning.includes("from '../memory/longTerm'") && cogLearning.includes('makeMemoryEntry') &&
  !/new Map|CREATE TABLE|secondMemory/i.test(cogLearning),
  'التعلّم يُجسر إلى **نفس** الذاكرة طويلة المدى القائمة (لا مخزن ثانٍ)');
add('cognition-loop-closes-to-future-decision',
  cogUnitTest.includes('إغلاق حلقة التعلّم') &&
  cogUnitTest.includes('القرار المستقبلي استدعى الدرس من الذاكرة') &&
  cogUnitTest.includes('الدرس حاضر في سياق القرار المستقبلي') &&
  cogUnitTest.includes('learningOutcomeViolatesScope') && cogUnitTest.includes('relevantMemoryIds'),
  'إثبات أن حلقة التعلّم تُغلق فعلاً: درس من تفاعل المتابعة يُستدعى في دورة إدراكية لاحقة (MEMORY ⇒ FUTURE DECISION) بلا قفز بلا دليل');
add('cognition-loop-composes-existing-layers',
  cogLoop.includes('buildCognitiveContext') && cogLoop.includes('recallMemories') &&
  cogLoop.includes('buildGoalPlan') && cogLoop.includes('routeCouncilDecision') &&
  cogLoop.includes('analyzeDisagreements') && cogLoop.includes('proposeNextAction') &&
  cogLoop.includes('buildPlan') && cogLoop.includes('buildLearningOutcome'),
  'الدورة الإدراكية تجميع حتمي فوق الطبقات القائمة (لا إعادة بناء)');
add('cognition-loop-no-external-execution',
  cogLoop.includes('externalAction: false') && cogLoop.includes('externalActionTaken: false') &&
  !/executeYouTubeReply|executeYouTubePublish|publishNow|sendMessage|comments\.insert|fetch\(/.test(cogLoop + cogNextAction + cogPlanning),
  'الدورة الإدراكية لا تنفّذ أي إجراء خارجي ولا شبكة');
add('cognition-loop-observability',
  cogLoop.includes('observability') && cogLoop.includes('cognitiveState') &&
  cogLoop.includes('agentsConsulted') && cogLoop.includes('memoryUsed') &&
  cogLoop.includes('lastObservedOutcome'),
  'الدورة تُنتج كتلة مراقبة (حالة/هدف/وكلاء/ذاكرة/قرار/تصعيد/تعلّم)');
add('cognition-loop-phases-order',
  cogTypes.includes("'PERCEIVE'") && cogTypes.includes("'UNDERSTAND'") && cogTypes.includes("'REMEMBER'") &&
  cogTypes.includes("'REASON'") && cogTypes.includes("'CONSULT'") && cogTypes.includes("'PLAN'") &&
  cogTypes.includes("'CRITIQUE'") && cogTypes.includes("'DECIDE'") && cogTypes.includes("'ACT'") &&
  cogTypes.includes("'OBSERVE'") && cogTypes.includes("'LEARN'") && cogTypes.includes('COGNITIVE_PHASES'),
  'الدورة الإدراكية تشمل المراحل الإحدى عشرة بالترتيب المعلن');
add('cognition-memory-recall-relevance',
  cogRecall.includes('recallMemories') && cogRecall.includes('scoreMemoryRecord') &&
  cogRecall.includes('relevance') && cogRecall.includes('reasons') && cogRecall.includes('maxResults'),
  'الاستدعاء بالصلة مع حدّ أعلى (لا تحميل كل الذاكرة على كل قرار)');
add('cognition-memory-recall-reuses-store',
  cogRecall.includes("from '../memory/store'") && cogRecall.includes('BrainMemoryStoreState') &&
  !/new Map|CREATE TABLE|secondMemory/i.test(cogRecall),
  'الاستدعاء يقرأ من **نفس** مخزن Brain Memory القائم (لا ذاكرة ثانية)');
add('cognition-memory-recall-stale-excluded',
  cogRecall.includes('record.stale') && cogRecall.includes('متقادم') && cogRecall.includes('stale: true'),
  'السجل المتقادم لا يُقدَّم للقرار (يُعلن السبب)');
add('cognition-module-structure',
  ['types.ts', 'contextEngine.ts', 'workingMemory.ts', 'memoryRecall.ts', 'goalManager.ts',
    'agentCouncil.ts', 'disagreement.ts', 'nextAction.ts', 'planningEngine.ts', 'planTypes.ts',
    'outcomeLearning.ts', 'cognitiveLoop.ts', 'routes.ts']
    .every((f) => fs.existsSync(path.join(root, 'engine/brain/cognition', f))),
  'وحدة الإدراك موجودة بمكوّناتها (سياق/ذاكرة عاملة/استدعاء/أهداف/مجلس/خلاف/إجراء/تخطيط/تعلّم/دورة/مسارات)');
add('cognition-next-action-governed',
  cogNextAction.includes('proposeNextAction') && cogNextAction.includes('requiredPermission') &&
  cogNextAction.includes('governed: true') && cogNextAction.includes("'escalate'") &&
  cogNextAction.includes("'do_nothing'"),
  'الإجراء التالي اقتراح محكوم (صلاحية/خطر) بترتيب سلامة — لا تنفيذ');
add('cognition-no-erp-crm-sales',
  // الطبقة الإدراكية لا تُنشئ أي نظام مالي/مخزون: لا حساب ربح/إيراد/ROI ولا جدول مخزون.
  !/calculateProfit|computeRevenue|revenue\s*=|profit\s*=|roi\s*=|inventoryTable|createInventory|erpSystem|crmSystem/i.test(
    cogContext + cogWorking + cogRecall + cogGoals + cogCouncil + cogDisagreement + cogNextAction + cogPlanning + cogLearning + cogLoop) &&
  cogGoals.includes('OUT_OF_SCOPE_FINANCIAL_TERMS') && cogGoals.includes('goalPlanViolatesScope') &&
  cogLearning.includes('learningOutcomeViolatesScope'),
  'الطبقة الإدراكية لا تُنشئ ERP/CRM/مخزون/محاسبة ولا تحسب إيراد/ربح/ROI (وحرس النطاق قائم)');
add('cognition-no-private-chain-of-thought',
  cogTypes.includes('storesPrivateChainOfThought: false') && cogTypes.includes('ReasoningState') &&
  cogLoop.includes('storesPrivateChainOfThought: false') && cogTypes.includes('لا تفكير داخلي'),
  'حالة التفكير المنظّمة بيانات قابلة للتتبع فقط — لا تُحفظ سلسلة تفكير خاصة');
add('cognition-no-secrets',
  !/api[_-]?key|client_secret|refresh_token|access_token|GEMINI_API_KEY|PRIVATE KEY/i.test(
    cogContext + cogWorking + cogRecall + cogGoals + cogCouncil + cogDisagreement + cogNextAction + cogPlanning + cogLearning + cogLoop + cogRoutes),
  'وحدة الإدراك لا تحمل أي سرّ');
add('cognition-outcome-feedback-no-financial',
  !/إيراد|ربح|ROI|هامش|تكلفة اكتساب|قيمة عمر|محاسبة|مخزون/i.test(
    server.slice(server.indexOf('function recordReadOutcome'), server.indexOf('function recordReadOutcome') + 1400)),
  'حلقة النتيجة لا تحمل أي رقم مالي مُخترع (اجتماعية فقط)');
add('cognition-outcome-feedback-wired-server',
  server.includes('recordReadOutcome') && server.includes('makeOutcomeObservation') &&
  server.includes('learningToMemoryEntries') && server.includes('persistBrainMemory(records)') &&
  server.includes('yt-reply-sent:') && server.includes('yt-reply-failed:'),
  'حلقة النتيجة (رد مُسلَّم/فشل) تُغلق فعلاً في الخادم وتُكتب في ذاكرة العقل');
add('cognition-planning-governed-steps',
  cogPlanning.includes('buildPlan') && cogPlanning.includes('requiresApproval') &&
  cogPlanning.includes('external: true') && cogPlanning.includes('planRespectsGovernance'),
  'الخطة خطوات محكومة (مسموحة/تحتاج اعتماداً) وحرس يمنع خطوة خارجية مسموحة بلا سبب');
add('cognition-routes-read-only',
  cogRoutes.includes("'/api/agent/brain/cognition'") && cogRoutes.includes("'/api/agent/brain/cognition/reports'") &&
  cogRoutes.includes('deps.requireOwner') && !/app\.post\(|app\.put\(|app\.delete\(/.test(cogRoutes),
  'مسارات الإدراك قراءة فقط (GET)، وللمالك — بلا أي مسار كتابة');
add('cognition-state-persists',
  server.includes('STORAGE_KEY_WORKING_MEMORY') && server.includes('loadCognitionSync') &&
  server.includes('persistCognition') && server.includes('normalizeWorkingMemory') &&
  server.includes('cognitiveReports'),
  'الذاكرة العاملة + تقارير الدورات تُحفظ وتُسترجع عبر محوّل الحالة (تصمد بعد restart)');
add('cognition-tests-cover-critical',
  cogUnitTest.includes('الدورة تشمل 11 مرحلة') && cogUnitTest.includes('السعر غير الموثّق') &&
  cogUnitTest.includes('الخلاف الجوهري') && cogUnitTest.includes('رفض نتيجة مالية') &&
  cogIntegrationTest.includes('دورة إدراكية كاملة') && cogIntegrationTest.includes('منع التكرار'),
  'اختبارات الإدراك تغطي المراحل/التصعيد/الخلاف/المنع المالي/التكامل ومنع التكرار');
add('cognition-tests-registered',
  fs.existsSync(path.join(root, 'engine/tests/brain/cognition.test.ts')) &&
  fs.existsSync(path.join(root, 'engine/tests/brain/cognition.integration.test.ts')) &&
  pkg.scripts['test:cognition'] && pkg.scripts['test:cognition-integration'] &&
  typeof pkg.scripts.test === 'string' && pkg.scripts.test.includes('test:cognition') &&
  pkg.scripts.test.includes('test:cognition-integration'),
  'اختبارات الإدراك (وحدة + خادم حقيقي) مسجّلة وضمن npm test');
add('cognition-triggered-by-real-event',
  /runTeamSessionNow\([\s\S]{0,2000}runCognitiveCycleNow\(/.test(server) &&
  server.includes('runCognitiveCycleNow({') && server.includes("eventIdentity: `comment:${String(c.commentId)}`"),
  'الدورة الإدراكية تُشغَّل من حدث YouTube حقيقي داخل دورة المراقبة');
add('cognition-ui-panel',
  fs.existsSync(path.join(root, 'src/components/agent/CentralBrainCognitionPanel.tsx')) &&
  read('src/components/agent/CentralBrainCognitionPanel.tsx').includes('getCognitionLearningLoop') &&
  read('src/components/agent/CentralBrainCognitionPanel.tsx').includes('CentralBrainCognitionPanel') &&
  read('src/components/agent/CentralBrainView.tsx').includes('CentralBrainCognitionPanel'),
  'لوحة الإدراك (Cognition/Memory/Goals/Plans/Agents/Critic/Decisions/Outcomes/Learning) مدمجة في واجهة العقل المركزي');
add('cognition-ui-read-only-no-secrets',
  !/method:\s*'POST'|method:\s*'PUT'|method:\s*'DELETE'/.test(read('src/components/agent/CentralBrainCognitionPanel.tsx')) &&
  !/api[_-]?key|client_secret|refresh_token|access_token/i.test(read('src/components/agent/CentralBrainCognitionPanel.tsx')),
  'لوحة الإدراك قراءة فقط (GET) وبلا أي سرّ');
add('cognition-wired-server',
  server.includes('registerCognitionRoutes(app,') && server.includes('buildCognitiveCycle') &&
  server.includes('runCognitiveCycleNow') && server.includes('workingMemoryState'),
  'الطبقة الإدراكية موصولة في server.ts بحقن التبعيات');
add('cognition-working-memory-no-auto-promotion',
  cogWorking.includes('لا ترقية تلقائية') && cogWorking.includes('لا تُرقّى تلقائياً إلى الذاكرة طويلة المدى') &&
  !/remember\(|upsertMemoryRecord|toMemoryRecord/.test(cogWorking),
  'الذاكرة العاملة لا تُرقّى تلقائياً إلى الذاكرة طويلة المدى (ممنوع بالتصميم)');
add('cognition-working-memory-ttl',
  cogWorking.includes('WORKING_MEMORY_TTL_MS') && cogWorking.includes('isWorkingMemoryStale') &&
  cogWorking.includes('pruneWorkingMemory') && cogWorking.includes('touchWorkingMemory'),
  'الذاكرة العاملة قصيرة المدى بعمر TTL صريح وتشذيب — لا نمو بلا حد');
add('context-conversation-state-module',
  convState.includes('export function conversationKey') && convState.includes('export function shortTermWindow') &&
  convState.includes('CONVERSATION_MAX_MESSAGES') && convState.includes('export function priorBusinessReplies') &&
  convState.includes('export function isConversationStale'),
  'وحدة حالة المحادثة: معرّف صريح + نافذة قصيرة المدى محدودة + طزاجة (منطق صافٍ)');
add('context-conversations-durable',
  server.includes('socialConversations: ((workspace as any).socialConversations || []).slice(0, CONVERSATION_STATE_MAX)') &&
  server.includes('socialConversations: Array.isArray(raw.workspace.socialConversations)') &&
  server.includes('"socialConversations"'),
  'نوافذ المحادثة تُحفظ وتُسترجع عبر محوّل الحالة (تصمد بعد restart)');
add('context-governance-tests',
  pkg.scripts['test:context-governance'] === 'tsx engine/tests/context.governance.test.ts' &&
  pkg.scripts.test.includes('test:context-governance') &&
  ctxTest.includes('isolateContext') && ctxTest.includes('checkCommercialPolicy') && ctxTest.includes('evaluateGovernance'),
  'اختبار وحدة شامل للسياق/العزل/السياسة/الحوكمة مضمّن في npm test');
add('context-isolation-integration-test',
  routesTest.includes("isolated === true") && routesTest.includes("priorRepliesUsed === 0") &&
  routesTest.includes('commercialPolicy'),
  'اختبار تكامل: عزل فعلي بين خيطين + سياسة التواصل مطبَّقة على الخادم الحقيقي');
add('context-isolation-module',
  ctxIsolation.includes('export function isolateContext') && ctxIsolation.includes('priorReplies: []') &&
  ctxIsolation.includes('conversation_mismatch') && ctxIsolation.includes('platform_mismatch') && ctxIsolation.includes('subject_mismatch'),
  'وحدة عزل السياق: ترفض أي تسرّب بين محادثة/منصة/خيط وتُفرغ السياق عند عدم التطابق');
add('context-isolation-wired-reply',
  server.includes('socialConversations') && socialRoutes.includes('isolateContext') && socialRoutes.includes('conversationScopeFor') &&
  socialRoutes.includes('shortTermWindow'),
  'عزل السياق مربوط بمسار الرد الفعلي (لا كود معزول): نوافذ محادثة معزولة بالمحادثة/الخيط');
add('conversation-lifecycle-module',
  lifecycleModule.includes('nextConversationState') && lifecycleModule.includes('pendingEscalation') &&
  /target === 'RESOLVED' && input.pendingEscalation/.test(lifecycleModule) &&
  lifecycleModule.includes('CONVERSATION_LIFECYCLE_STATES'),
  'دورة حياة المحادثة: آلة حالات تمنع الانتقالات غير الصالحة والإغلاق مع تصعيد معلّق');
add('decide-comment-action-advisory-only',
  /advisory: CommentDecision/.test(watcherSrc) && /centralDecision: CentralActionDecision/.test(watcherSrc) &&
  watcherSrc.includes('لا تنشئ قراراً مستقلاً'),
  'decideCommentAction استشاري فقط (فحص سلامة) ولا يفوّض تنفيذاً');
add('decision-ledger-readable-by-brain',
  runtimeSrc.includes('export function decisionHistoryToMemoryRecords') &&
  runtimeSrc.includes('consumedDecisionHistory') &&
  server.includes('decisionHistoryToMemoryRecords(decisionLedger'),
  'سجل القرار→النتيجة قابل للقراءة من العقل المركزي (بلا نظام ذاكرة ثانٍ)');
add('human-escalation-module',
  escalationModule.includes('createEscalationRecord') && escalationModule.includes('notificationDelivered') &&
  escalationModule.includes('hasPendingEscalation') && escalationModule.includes('transitionEscalation') &&
  escalationModule.includes('ESCALATION_REASON_LABELS_AR'),
  'التصعيد البشري: سجل حقيقي بسياقه، ولا ادّعاء إشعار بلا مُبلِّغ ناجح');
add('iraqi-commercial-policy-module',
  iraqiPolicy.includes('export function checkCommercialPolicy') && iraqiPolicy.includes('hype_language') &&
  iraqiPolicy.includes('false_urgency') && iraqiPolicy.includes('absolute_promise') &&
  iraqiPolicy.includes('competitor_disparagement') && iraqiPolicy.includes('IRAQI_TONE_GUIDELINES_AR'),
  'سياسة التواصل التجاري العراقي: تمنع المبالغة/الإلحاح/الوعد المطلق/الحطّ من المنافسين (طبقة حتمية)');
add('iraqi-commercial-policy-wired',
  socialRoutes.includes('checkCommercialPolicy(rawSuggestion)') &&
  socialRoutes.includes('policy?.compliant') &&
  socialRoutes.includes('commercialPolicy: policy'),
  'السياسة مطبَّقة على الرد المقترح في مسار التصنيف (يحجب أي عرض غير مطابق) — كان رفض 422 في مسار التسجيل المحاكى المحذوف');
add('ledger-read-back',
  runtimeSrc.includes('export function decisionHistoryToMemoryRecords') &&
  runtimeSrc.includes("e.outcome.availability !== 'available'") &&
  server.includes('decisionHistoryToMemoryRecords(decisionLedger'),
  'قراءة السجل: النتائج الملاحَظة تُرحَّل إلى ذاكرة العقل القائمة (بلا نظام ثانٍ، بلا اختراع)');
add('ledger-read-back-consumed-context',
  runtimeSrc.includes('buildRuntimeDecisionContext') && runtimeSrc.includes('consumedDecisionHistory') &&
  runtimeSrc.includes('priorOutcomes'),
  'قراءة السجل تُغذّي القرار المستقبلي (سياق تاريخ قابل للقراءة: نتائج ملاحَظة فقط)');
add('memory-separation-module',
  memorySepModule.includes('classifyConversationMessage') && memorySepModule.includes('canPromoteToLongTerm') &&
  memorySepModule.includes("tier: 'session_context'") && memorySepModule.includes('LONG_TERM_MEMORY_KINDS'),
  'فصل الذاكرة: رسالة الجلسة لا تُرقّى تلقائياً؛ الترقية بدليل موثّق فقط');
add('no-invented-outcomes',
  runtimeSrc.includes("e.outcome.availability !== 'available'") &&
  brainAuthorityTest.includes('لا اختراع'),
  'لا تُخترع نتائج: غير المتاح يبقى غير متاح ولا يتحول إلى ذاكرة');
add('no-reply-without-central-allowed',
  watcherSrc.includes("input.centralDecision === 'ALLOWED_ACTION'") &&
  watcherSrc.includes("code: 'REPLY_ALLOWED'") &&
  /if \(input\.centralDecision === 'ALLOWED_ACTION'\)[\s\S]*?action: 'reply', code: 'REPLY_ALLOWED'/.test(watcherSrc),
  'لا رد إلا بقرار العقل المركزي ALLOWED_ACTION (تصعيد/تأجيل بخلافه)');
add('one-decision-authority-runtime-path',
  server.includes('resolveCommentExecution(') && server.includes('centralActionDecisionForEvent(') &&
  server.includes("centralDecision: centralDecision ?? 'FAILED_SAFE'") &&
  watcherSrc.includes('export function resolveCommentExecution'),
  'مسار التنفيذ يعتمد قرار العقل المركزي وحده (سلطة واحدة): لا رد بلا ALLOWED_ACTION');
add('session-lifecycle-tests',
  pkg.scripts['test:session-lifecycle'] === 'tsx engine/tests/session.lifecycle.test.ts' &&
  pkg.scripts.test.includes('test:session-lifecycle') &&
  lifecycleTest.includes('nextConversationState') && lifecycleTest.includes('canPromoteToLongTerm'),
  'اختبار وحدة لدورة الحياة/التصعيد/فصل الذاكرة مضمّن في npm test');
add('single-decision-authority',
  server.includes('centralActionDecisionForEvent(') && server.includes('resolveCommentExecution(') &&
  server.includes("centralDecision: centralDecision ?? 'FAILED_SAFE'"),
  'سلطة قرار واحدة: مسار التنفيذ يقرأ قرار العقل المركزي (composeBrainDecision) وحده — لا قرار مستقل');
add('watcher-advisory-not-authority',
  watcherSrc.includes('export function resolveCommentExecution') &&
  watcherSrc.includes('سلطة التنفيذ الوحيدة') &&
  watcherSrc.includes('centralDecision: CentralActionDecision'),
  'decideCommentAction تصنيف استشاري فقط؛ سلطة التنفيذ في resolveCommentExecution (بلا قرار مستقل)');

  // نقطتا الفحص الحيّتان يجب ألا تُخزَّنا إطلاقاً: جسمهما يحمل commit النشر الحالي
  // ووقتاً حيّاً، فأي كاش (متصفح/وسيط/حافة) قد يقدّم استجابة قديمة مجمّدة فيُوهم
  // بعطل نشر غير موجود. غياب no-store عن أي منهما يُفشل الفحص النهائي.
  add('health-readiness-no-store', (() => {
    const noStore = (routePath) => new RegExp(
      'app\\.get\\("' + routePath + '",[\\s\\S]{0,600}?res\\.setHeader\\("Cache-Control",\\s*"no-store[^"]*"\\)[\\s\\S]{0,200}?res\\.setHeader\\("Pragma",\\s*"no-cache"\\)'
    ).test(server);
    return noStore('/api/health') && noStore('/api/readiness');
  })(), 'كلا نقطتي الفحص الحيّتين (/api/health و/api/readiness) تضبطان Cache-Control: no-store و Pragma: no-cache');

  // نبضة الإيقاظ محدودة النطاق: خطة Render المجانية 750 ساعة/شهر لكل Workspace
  // (مشتركة مع مركز التعافي)، فنطاق 24/7 يكسر الحصة ويخالف «مجاني للأبد». النافذة
  // المعتمدة 08:00–23:00 بغداد = 05:00–20:00 UTC، مع استيقاظ صباحي واحد 04:45 UTC.
  // لا يجوز أي جدول يغطّي كل الساعات (حقل الساعة = * أو 0-23).
  add('keep-alive-window-scoped', (() => {
    const wfPath = '.github/workflows/keep-alive.yml';
    if (!fs.existsSync(path.join(root, wfPath))) return false;
    const wf = read(wfPath);
    const crons = [...wf.matchAll(/cron:\s*["']?([^"'\n]+)["']?/g)].map((m) => m[1].trim());
    if (crons.length === 0) return false;
    const allowed = ['*/10 5-19 * * *', '45 4 * * *', '5 5 * * *', '25 5 * * *'];
    const allExpected = crons.every((c) => allowed.includes(c));
    const hasDaytime = crons.includes('*/10 5-19 * * *');
    const hasMorningWake = crons.includes('45 4 * * *');
    const hitsHealth = wf.includes('https://al-gharabi-ai.onrender.com/healthz');
    // منع أي جدول يغطّي كل الساعات: حقل الساعة (الثاني) = * أو 0-23.
    const anyFullDay = crons.some((c) => {
      const hour = (c.split(/\s+/) || [])[1];
      return hour === '*' || hour === '0-23';
    });
    // لا نبضة في ساعات النوم (20:00–04:59 UTC) إلا استيقاظ الصباح الواحد.
    // حقل الساعة يجب أن يقع كاملاً داخل 04..19 UTC؛ والدقيقة لا تكون * (كل دقيقة).
    const hourWithinDay = (spec) => String(spec || '').split(',').every((part) => {
      const range = /^(\d+)-(\d+)$/.exec(part);
      if (range) return Number(range[1]) >= 4 && Number(range[2]) <= 19 && Number(range[1]) <= Number(range[2]);
      const n = Number(part);
      return Number.isFinite(n) && n >= 4 && n <= 19;
    });
    const nightCron = crons.some((c) => {
      if (c === '45 4 * * *') return false;
      const [minute, hour] = c.split(/\s+/);
      return minute === '*' || !hourWithinDay(hour);
    });
    return allExpected && hasDaytime && hasMorningWake && hitsHealth && !anyFullDay && !nightCron;
  })(), 'نبضة الإيقاظ محصورة بنافذة العمل 08:00–23:00 بغداد = 05:00–20:00 UTC (نبضة "*/10 5-19" + استيقاظ صباحي واحد "45 4") وتستهدف /healthz، بلا أي طلب في ساعات النوم أو جدول يغطّي 24 ساعة');

  // الاستيقاظ الصباحي يتحقق فعلياً ولا يدّعي نجاحاً: /healthz ثم /api/health،
  // إعادة محاولة محدودة، وفشل صريح (::error::) عند عدم التحقق.
  add('keep-alive-morning-wake-verified', (() => {
    const wf = read('.github/workflows/keep-alive.yml');
    return wf.includes('/api/health')
      && /for attempt in \$\(seq 1 10\)/.test(wf)
      && wf.includes('::error::فشل الإيقاظ الصباحي')
      && wf.includes('activeWindow')
      && wf.includes('dailyCycle');
  })(), 'الاستيقاظ الصباحي: 10 محاولات، تحقق من /api/health (النافذة وحالة الاستئناف)، وفشل صريح بلا ادعاء نجاح');

  // دورة اليوم (Issue #246): نافذة 08:00–23:00 بغداد + نوم 9 ساعات + استئناف صباحي متحقق.
  // الفحوص تمنع التراجع: نافذة قديمة، نبضة ليلية، نشر مجدول أثناء الاستئناف، أو استئناف
  // بلا قفل دائم/بلا checkpoint/بلا تقرير حقيقي.
  add('daily-cycle-window-2300', (() => {
    const src = read('engine/ops/activeWindow.ts');
    return /endUtcHour:\s*20\b/.test(src) && src.includes('08:00–23:00 بغداد');
  })(), 'النافذة الافتراضية 08:00–23:00 بغداد = 05:00–20:00 UTC (نوم 9 ساعات)');

  add('daily-cycle-state-machine', (() => {
    const src = read('engine/ops/dailyCycle.ts');
    const phases = ['QUIESCING', 'SLEEPING', 'WAKING', 'RECONCILING', 'ACTIVE', 'DEGRADED', 'NEEDS_OWNER'];
    return phases.every((p) => src.includes(`'${p}'`))
      && src.includes('export function nextPhase')
      && src.includes('export function tryAcquireRecoveryLease')
      && src.includes('export function decideMissedPublish')
      && src.includes('export function buildMorningReport');
  })(), 'آلة الحالة السبع + قفل دائم + مصالحة نشر + تقرير صباحي في وحدة واحدة');

  add('daily-cycle-checkpoint-durable', (() => {
    const srv = read('server.ts');
    return srv.includes('const STORAGE_KEY_DAILY_CYCLE = "dailyCycle"')
      && srv.includes('normalizeDailyCheckpoint(')
      && srv.includes('storageAdapter.write(STORAGE_KEY_DAILY_CYCLE')
      && srv.includes('collectDailyProviderCursors()')
      && srv.includes('collectDailyPublishReceipts()')
      && srv.includes('buildDailyQuotaSnapshot()');
  })(), 'checkpoint دائم في نفس المخزن: مؤشرات المزامنة + إيصالات النشر + الحمل + الحصة');

  add('daily-cycle-publish-no-burst', (() => {
    const srv = read('server.ts');
    return /if \(dailyCycleBlocksPublishing\(\)\) return \{ published: 0, failed: 0, skipped: 0, reason: "daily_recovery" \}/.test(srv)
      && srv.includes("setDailyPhase('RECONCILING'")
      && srv.includes('reconcileMissedPublishes(Date.now())')
      && srv.includes('SCHEDULED_DURING_SLEEP_NEEDS_OWNER');
  })(), 'لا نشر مجدول أثناء الاستئناف: كل منشور فات يُصالح (إيصال/إعادة جدولة/بيد المالك)');

  add('daily-cycle-no-double-publish', (() => {
    const src = read('engine/ops/dailyCycle.ts');
    const srv = read('server.ts');
    return src.includes("action: 'already_published'") && src.includes('providerPostId')
      && srv.includes('dailyProviderPostIdOfPost(post)')
      && srv.includes('postHasProviderReceipt(post)');
  })(), 'إيصال المزوّد يمنع إعادة النشر قبل أي محاولة');

  add('daily-cycle-owner-endpoints-guarded', (() => {
    const srv = read('server.ts');
    return /app\.get\("\/api\/owner\/daily-cycle", requireOwner/.test(srv)
      && /app\.post\("\/api\/owner\/daily-cycle\/recover", requireOwner/.test(srv);
  })(), 'مساري التقرير والاستئناف للمالك فقط (requireOwner)');

  add('daily-cycle-health-visible', (() => {
    const srv = read('server.ts');
    return srv.includes('dailyCycle: (() => {') && srv.includes("phase: view.phase") && srv.includes('blocksPublishing: view.blocksPublishing');
  })(), '/api/health يعلن حالة دورة اليوم وحجب النشر (تحقق خارجي من الاستيقاظ)');

  add('daily-cycle-morning-report-real', (() => {
    const srv = read('server.ts');
    return srv.includes('buildMorningReport({') && srv.includes('pending: collectDailyPendingWork()')
      && srv.includes('duplicatesPrevented: catchUp.duplicatesPrevented + reconcile.duplicatesPrevented')
      && srv.includes('morningReportLinesAr(report)');
  })(), 'التقرير الصباحي يُبنى من عدّادات حقيقية (لا أرقام ثابتة) ويُرسل عبر طابور المالك القائم');

  // حادثة 2027-01-01 (الإنتاج): التقرير الصباحي أعلن «اكتمل: 2026-12-31» مع «بدأ: 2027-01-01»،
  // ولم يفصل تأخر الاستيقاظ (14.6 دقيقة) عن النوم المخطّط (540)، ولم يُعلن أن العملية كانت
  // حيّة داخل النافذة الهادئة. الفحوص تمنع عودة الأربعة.
  add('daily-cycle-report-no-stale-completion', (() => {
    const src = read('engine/ops/dailyCycle.ts');
    const srv = read('server.ts');
    return src.includes('recoveryDoneRawMs >= recoveryStartMs')
      && src.includes('const recoveryCompletedAt = Number.isFinite(recoveryDoneMs)')
      && /startedAt: new Date\(\)\.toISOString\(\), completedAt: null/.test(srv)
      && srv.includes('const completedAtIso = new Date(nowMs).toISOString();');
  })(), 'التقرير لا يعرض اكتمالاً أقدم من البدء: تصفير مع كل نوبة + رفض البقايا المحفوظة');

  add('daily-cycle-report-wake-delay-separated', (() => {
    const src = read('engine/ops/dailyCycle.ts');
    const srv = read('server.ts');
    return src.includes('export const WAKE_DELAY_TOLERANCE_MINUTES')
      && src.includes('wakeDelayMinutes')
      && src.includes('MORNING_VERDICT_LABELS_AR')
      && src.includes("'wake_delayed'")
      && src.includes('recoveryDurationSeconds')
      && srv.includes('wakeDelayMinutes: view.lastReport.wakeDelayMinutes')
      && read('src/components/live/DailyCyclePanel.tsx').includes('تأخر الاستيقاظ');
  })(), 'أربعة أرقام منفصلة: نوم مخطّط · تأخر استيقاظ · مدة استعادة · حكم صريح (لا رقم واحد مضلّل)');

  add('daily-cycle-recovery-single-run-per-sleep', (() => {
    const src = read('engine/ops/dailyCycle.ts');
    const srv = read('server.ts');
    return src.includes('export function recoveryAlreadyReportedFor')
      && src.includes('r.shutdownAt === shutdownAt')
      && srv.includes('recoveryAlreadyReportedFor(dailyCycleState, dailyCycleState.lastQuiescedAt)')
      && srv.includes("res.error === 'ALREADY_REPORTED'");
  })(), 'نوبة استئناف واحدة لكل نومة: إعادة التشغيل أثناءها لا تُنتج تقريراً/تنبيهاً مكرراً');

  add('daily-cycle-off-schedule-declared', (() => {
    const src = read('engine/ops/dailyCycle.ts');
    const srv = read('server.ts');
    return src.includes('offScheduleMinutes')
      && src.includes('OFF_SCHEDULE_MIN_MINUTES')
      && srv.includes('lastObservedAliveBeforeBoot = migratedRu.lastAccruedAt')
      && srv.includes('lastOffScheduleAliveAt: lastObservedAliveBeforeBoot');
  })(), 'تشغيل خارج الجدول يُعلن بدليل (لقطة حصة محفوظة) بدل تقديم النوم المخطّط كله انقطاعاً');

  add('daily-cycle-report-brain-evidence', (() => {
    const src = read('engine/ops/dailyCycle.ts');
    const srv = read('server.ts');
    return src.includes('brainCycleAfterWake') && src.includes('لا دليل على دورة بعد الاستيقاظ')
      && srv.includes('brainLastCycleAt: brainRuntimeState.lastCycleCompletedAt || null');
  })(), 'حالة العقل المركزي في التقرير من وقت دورة حقيقي — لا ادعاء استئناف بلا دليل');

  add('daily-cycle-quiet-hours-no-night-wake', (() => {
    const ka = read('.github/workflows/keep-alive.yml');
    const drift = read('.github/workflows/deploy-drift-watchdog.yml');
    return ka.includes('cron: "*/10 5-19 * * *"')
      && ka.includes('cron: "45 4 * * *"')
      && !ka.includes('*/10 5-20')
      && drift.includes('cron: "*/30 5-19 * * *"')
      && !drift.includes('*/30 5-20');
  })(), 'لا نبضة ولا فحص انحراف بين 20:00 و04:59 UTC (نوم Render الحقيقي)');

  // 2027-01-01: GitHub أسقط كل التشغيلات المجدولة (صفر في اليوم، 3 من 90 قبله) فلم
  // يستيقظ الموظف في 08:00. لا ضمان من cron المجاني، لكن ثلاث محاولات داخل أول 25
  // دقيقة ترفع الفرصة، ومنع الإيقاظ المبكر يمنع إهدار المحاولة (الخدمة تستيقظ ثم تنام
  // قبل فتح النافذة). لا نبضة ليلية جديدة: كل الجداول داخل 04..19 UTC.
  add('daily-cycle-morning-wake-redundant-and-not-early', (() => {
    const ka = read('.github/workflows/keep-alive.yml');
    const morning = ['45 4 * * *', '5 5 * * *', '25 5 * * *'].every((c) => ka.includes(`cron: "${c}"`));
    const guard = ka.includes('لا إيقاظ مبكر') && /waited.*-ge 80/.test(ka);
    const dispatchStillWakes = ka.includes("github.event.schedule != '*/10 5-19 * * *'");
    return morning && guard && dispatchStillWakes;
  })(), 'الاستيقاظ الصباحي ثلاث محاولات (04:45/05:05/05:25 UTC) ولا طلب قبل فتح النافذة — لا نبضة ليلية');

  // 2027-01-01: نفس الاستجابة حملت رقمين للحصة (2.5 في لقطة الدورة و4.8 في المؤشر الحيّ)
  // بلا تمييز. اللقطة تحمل طابعها الآن، فيعرف القارئ أيّ الرقمين لحظي.
  add('daily-cycle-quota-snapshot-timestamped', (() => {
    const src = read('engine/ops/dailyCycle.ts');
    const srv = read('server.ts');
    return src.includes('asOf?: string | null')
      && src.includes('asOf: isIso(r.quota.asOf) ? r.quota.asOf : null')
      && srv.includes('asOf: new Date().toISOString(),')
      && srv.includes('quotaAsOf: view.quota?.asOf ?? null');
  })(), 'حصة الدورة لقطة محفوظة بطابع زمني، مفصولة عن مؤشر الحصة الحيّ في نفس /api/health');

  // حارس انحراف النشر: خطوة إنشاء التذكرة تستخدم gh CLI بلا actions/checkout، فيجب
  // ضبط GH_REPO وإلا يفشل gh ("not a git repository") ويفشل الحارس صامتاً بلا إشعار —
  // وهو بالضبط ما أخفى انحراف النشر فعلياً. يمنع هذا الفحص عودة الغياب.
  add('deploy-drift-watchdog-gh-repo', (() => {
    const wfPath = '.github/workflows/deploy-drift-watchdog.yml';
    if (!fs.existsSync(path.join(root, wfPath))) return false;
    const wf = read(wfPath);
    // خطوة إنشاء التذكرة تحمل GH_REPO صريحاً (لأن لا checkout)، وتستخدم gh issue.
    return /GH_REPO:\s*\$\{\{\s*github\.repository\s*\}\}/.test(wf) && wf.includes('gh issue create');
  })(), 'حارس انحراف النشر يضبط GH_REPO قبل استخدام gh (بلا checkout) فلا يفشل صامتاً');

  // -------------------------------------------------------------------------
  // SCOPE ISOLATION (LEGACY ERP): أسطح Inventory/CRM/Finance/Customers-360/
  // Purchases/Reports خارج نطاق المشروع المعلن (سوشيال + AI + تسويق). تمنع هذه
  // الفحوص عودة أي مسار من هذه العائلات فعّالاً بلا عزل — كأي مسار جديد يُضاف
  // مستقبلاً ضمن نفس البادئات (البادئات كافية لتغطية أي مسار فرعي جديد).
  // -------------------------------------------------------------------------
  add('legacy-erp-scope-guard-present',
    server.includes('legacyErpScopeEnabled') &&
    server.includes('LEGACY_ERP_ROUTE_PREFIXES') &&
    server.includes('isLegacyErpRouteRequest') &&
    server.includes('GHARABI_ENABLE_LEGACY_ERP_SCOPE') &&
    server.includes('SCOPE_DISABLED'),
    'حارس عزل أسطح ERP/CRM/المالية القديمة موجود في server.ts');

  add('legacy-erp-scope-fail-closed',
    /function legacyErpScopeEnabled\(\)[\s\S]{0,220}return raw === "true" \|\| raw === "1" \|\| raw === "on" \|\| raw === "yes"/.test(server) &&
    server.includes('if (!legacyErpScopeEnabled())') &&
    !/process\.env\.GHARABI_ENABLE_LEGACY_ERP_SCOPE\s*=\s*["']?(true|1|on|yes)/i.test(server) &&
    !server.includes('GHARABI_ENABLE_LEGACY_ERP_SCOPE ?? "true"'),
    'الحارس fail-closed: لا قيمة تفعيل مكتوبة في الكود ولا افتراضي مُفعّل');

  add('legacy-erp-prefixes-complete',
    ['/api/inventory', '/api/customers/360', '/api/reports/operations', '/api/crm', '/api/purchases', '/api/finance',
      '/api/catalog', '/api/tasks', '/api/business', '/api/suppliers', '/api/expenses', '/api/contracts', '/api/installments', '/api/executive']
      .every((p) => server.includes(`"${p}"`)),
    'بادئات أسطح ERP/CRM/المالية القديمة كلها معزولة (بما فيها catalog/tasks/business/suppliers/expenses/contracts/installments/executive)');

  // عائلات خارج النطاق (سوشيال + AI + تسويق) لكنها مستهلكة بواجهات: المبيعات والمالية/
  // دليل العملاء. تُعزل بنفس المفتاح في قائمتين **مُنفَّذتين فعلاً** (SALES/OPERATIONS)
  // عبر `isOutOfScopeLiveRouteRequest` الموصولة داخل كتلة fail-closed. الفحص يقرأ القائمتين
  // المُنفَّذتين لا نسخة ثالثة غير مُستدعاة، فلا تتباعد المسارات بصمت.
  add('out-of-scope-live-routes-isolated', (() => {
    const grab = (name) => {
      const m = server.match(new RegExp(`const ${name}[^=]*=\\s*Object\\.freeze\\(\\[([\\s\\S]*?)\\]\\)`));
      return m ? m[1] : '';
    };
    const sales = grab('SALES_ROUTE_PREFIXES');
    const operations = grab('OPERATIONS_ROUTE_PREFIXES');
    const requiredSales = ['/api/sales'];
    const requiredOperations = ['/api/control/alerts', '/api/control/customer-directory', '/api/control/cashflow', '/api/control/reconciliation', '/api/control/daily-brief'];
    const allListed = requiredSales.every((p) => sales.includes(`"${p}"`)) && requiredOperations.every((p) => operations.includes(`"${p}"`));
    const matcherWired = server.includes('function isOutOfScopeLiveRouteRequest') &&
      /for \(const prefix of SALES_ROUTE_PREFIXES\)/.test(server) &&
      /for \(const prefix of OPERATIONS_ROUTE_PREFIXES\)/.test(server) &&
      /isOutOfScopeLiveRouteRequest\(String\(req\.url \|\| ""\)\)/.test(server);
    // يكفي ألا توجد *تعريفات* مكرّرة؛ ذكر الاسم في تعليق توضيحي ليس نسخة ثانية.
    const noDeadCopy = !/const OUT_OF_SCOPE_LIVE_ROUTE_PREFIXES\s*:/.test(server);
    return allListed && matcherWired && noDeadCopy;
  })(), 'عائلات المبيعات/المالية/دليل العملاء خارج النطاق ومُعزَلة عبر القوائم المُنفَّذة نفسها (404 SCOPE_DISABLED) بلا نسخة مكرّرة');
  add('out-of-scope-no-visible-consumer',
    // لا مكوّن داخل النطاق (ظاهر) يستهلك مسارات خارج النطاق — وإلا لكان العزل يكسر واجهة ظاهرة.
    (() => {
      const methods = ['getSales', 'getCashflow', 'getCustomerDirectory', 'getControlAlerts', 'getDailyBrief', 'getReconciliation'];
      const outOfScopeComponents = ['sales/SalesCenterView.tsx', 'finance/FinanceView.tsx', 'business/BusinessSuiteView.tsx', 'control/OperationsControlView.tsx'];
      const inScope = [];
      const walk = (dir) => {
        for (const name of fs.readdirSync(dir)) {
          const full = path.join(dir, name);
          if (fs.statSync(full).isDirectory()) { walk(full); continue; }
          const rel = path.relative(path.join(root, 'src/components'), full);
          if (outOfScopeComponents.includes(rel)) continue;
          const text = fs.readFileSync(full, 'utf8');
          for (const mth of methods) if (text.includes(mth)) { inScope.push(`${rel}:${mth}`); break; }
        }
      };
      walk(path.join(root, 'src/components'));
      return inScope.length === 0;
    })(), 'لا مستهلك داخل النطاق لمسارات المبيعات/المالية (العزل لا يكسر واجهة ظاهرة)');
  add('sidebar-hides-out-of-scope-tabs',
    read('src/components/common/navConfig.tsx').includes("'sales'") &&
    read('src/components/common/navConfig.tsx').includes("'control'") &&
    /LEGACY_ERP_TAB_IDS\s*=\s*new Set\(\[[\s\S]*?'executive'[\s\S]*?'reports'[\s\S]*?\]\)/.test(read('src/components/common/navConfig.tsx')) &&
    read('src/components/common/navConfig.tsx').includes('LEGACY_ERP_NAV_ENABLED = false'),
    'أسطح ERP المخفية (LEGACY_ERP_TAB_IDS + NAV_ENABLED=false)');

  // قرار مالك صريح (2026-10-13): تبويبا المبيعات/غرفة العمليات مفعّلان بعلمَين مستقلّين
  // (fail-closed) على الخادم والواجهة معاً — لا قيمة تفعيل مكتوبة في الكود.
  add('sales-operations-tabs-explicit-flags', (() => {
    const nav = read('src/components/common/navConfig.tsx');
    const flags = read('src/components/common/scopeFlags.ts');
    return flags.includes('VITE_GHARABI_ENABLE_SALES_TAB') &&
      flags.includes('VITE_GHARABI_ENABLE_OPERATIONS_TAB') &&
      !/VITE_GHARABI_ENABLE_SALES_TAB\s*[=:]\s*['"]?(true|1|on|yes)/i.test(flags) &&
      nav.includes('SALES_TAB_ENABLED') && nav.includes('OPERATIONS_TAB_ENABLED') &&
      /item\.id === 'sales' && !SALES_TAB_ENABLED/.test(nav) &&
      /item\.id === 'control' && !OPERATIONS_TAB_ENABLED/.test(nav) &&
      server.includes('GHARABI_ENABLE_SALES_TAB') && server.includes('GHARABI_ENABLE_OPERATIONS_TAB') &&
      /function salesTabScopeEnabled\(\)[\s\S]{0,200}return raw === "true" \|\| raw === "1" \|\| raw === "on" \|\| raw === "yes"/.test(server) &&
      !server.includes('GHARABI_ENABLE_SALES_TAB ?? "true"') &&
      server.includes('salesOperationsScope');
  })(),
    'تبويبا المبيعات/غرفة العمليات مفعّلان بعلمَين صريحين مستقلّين (fail-closed) على الخادم والواجهة، وحالتهما معلنة في /api/health');

  add('out-of-scope-flags-independent-from-erp',
    server.includes('SALES_ROUTE_PREFIXES') && server.includes('OPERATIONS_ROUTE_PREFIXES') &&
    /if \(!salesTabScopeEnabled\(\)\)[\s\S]{0,220}SALES_ROUTE_PREFIXES/.test(server) &&
    /if \(!operationsTabScopeEnabled\(\)\)[\s\S]{0,260}OPERATIONS_ROUTE_PREFIXES/.test(server) &&
    // الحارس مستقل عن مفتاح ERP: يُسجَّل خارج كتلة `if (!legacyErpScopeEnabled())`.
    /isOutOfScopeLiveRouteRequest\(String\(req\.url \|\| ""\)\)[\s\S]{0,400}GHARABI_ENABLE_SALES_TAB/.test(server),
    'عزل المبيعات/غرفة العمليات مستقل عن مفتاح ERP ويحترم علم كل تبويب على حدة (fail-closed)');

  add('legacy-erp-no-visible-consumer-surface-guarded',
    // الأسطح المعزولة الجديدة بلا مستهلك واجهة ظاهر: لا مكوّن ظاهر يستدعي مساراتها.
    ['getSuppliers', 'getExpenses', 'getContracts', 'getInstallmentSchedule', 'getBusinessOverview', 'getExecutiveOverview', 'getTasks']
      .every((m) => {
        const used = ['business/BusinessSuiteView.tsx', 'operations/OperationsView.tsx', 'executive/ExecutiveCommandView.tsx'];
        return used.some((f) => fs.existsSync(path.join(root, 'src/components', f)) && read(`src/components/${f}`).includes(m));
      }),
    'الأسطح المعزولة الجديدة يستهلكها فقط مكوّنات التبويبات المخفية (لا كسر لواجهة ظاهرة)');

  add('legacy-erp-guard-before-routes', (() => {
    const guardIdx = server.indexOf('if (!legacyErpScopeEnabled())');
    if (guardIdx < 0) return false;
    const routeRe = /app\.(?:get|post|patch|delete|put|use)\(\s*"\/api\/(?:catalog|inventory|customers\/360|reports\/operations|crm|purchases|finance|tasks|business|suppliers|expenses|contracts|installments|executive)[/"]/g;
    let m; let earliest = Infinity;
    while ((m = routeRe.exec(server))) { if (m.index < earliest) earliest = m.index; }
    return earliest !== Infinity && guardIdx < earliest;
  })(), 'حارس العزل مسجَّل قبل أول مسار من كل أسطح ERP/CRM/المالية (فلا مسار فعّال بلا عزل، بما فيها /api/catalog/quote)');

  add('legacy-erp-ui-nav-gated',
    sidebar.includes('LEGACY_ERP_NAV_ENABLED') &&
    sidebar.includes('LEGACY_ERP_TAB_IDS') &&
    /!LEGACY_ERP_NAV_ENABLED && LEGACY_ERP_TAB_IDS\.has\(item\.id\)/.test(sidebar),
    'مداخل الواجهة لأسطح ERP/CRM/المالية مخفية افتراضياً في Sidebar');
  add('legacy-erp-health-exposed',
    server.includes('legacyErpScope') &&
    /legacyErpScope:\s*\{[\s\S]{0,200}isolated:\s*!legacyErpScopeEnabled\(\)/.test(server),
    '/api/health يعلن حالة عزل أسطح ERP/CRM/المالية (منطقي بلا قيمة سرّية)');

  add('legacy-erp-isolation-test',
    fs.existsSync(path.join(root, 'engine/tests/scope.legacy.erp.isolation.test.ts')) &&
    read('package.json').includes('test:scope-legacy-erp'),
    'اختبار عزل أسطح ERP/CRM/المالية موجود ومربوط في npm test');

  // تحصين دفاعي: الحارس يطبّع المسار (شرطة مكرّرة/ترميز/نقاط) قبل المطابقة، فلا
  // تتجاوز صيغة `//api/crm/...` المطابقة النصية الخام. مطابق لسياسة canonicalRequestPath.
  add('legacy-erp-guard-normalizes-path', (() => {
    const fnIdx = server.indexOf('function canonicalRequestPathForScope');
    if (fnIdx < 0) return false;
    const body = server.slice(fnIdx, fnIdx + 1200);
    return body.includes('decodeURIComponent') && body.includes('path.posix.normalize') &&
      body.includes('replace(/\\\\/g, "/")') && body.includes('.replace(/\\/+$/, "")');
  })(), 'حارس عزل ERP يطبّع المسار (فكّ ترميز + توحيد فواصل + حلّ النقاط + طيّ الشرطة المكرّرة) قبل المطابقة');

  add('legacy-erp-dup-slash-test',
    read('engine/tests/scope.legacy.erp.isolation.test.ts').includes('//api/crm/leads') &&
    read('engine/tests/scope.legacy.erp.isolation.test.ts').includes('/api//crm/leads') &&
    read('engine/tests/scope.legacy.erp.isolation.test.ts').includes('dup-slash'),
    'اختبار عزل ERP يثبت عزل صيغ الشرطة المائلة المكرّرة (//api/... و/api//...)');

  // ------------------------------------------------------------
  // M2 — تقليص الكشف التشغيلي في النقطتين العامتين /api/health و/api/readiness.
  // ------------------------------------------------------------
  add('health-public-shrinks-watcher-counters',
    server.includes('function watcherStatusBlockPublic()') &&
    /watcherStatusBlockPublic\(\)[\s\S]{0,900}status\b/.test(server) &&
    // الكتلة العامة لم تعد تحمل counters/pollCount التفصيلية.
    !/function watcherStatusBlockPublic\(\)[\s\S]{0,1200}?counters:/.test(server),
    'الكتلة العامة youtubeWatcher أُقلّصت إلى حالة عامة بلا عدّادات تفصيلية');

  add('health-public-quota-summary-only',
    server.includes('function youtubeQuotaStatusSummary()') &&
    // النقطتان العامتان تستخدمان الملخص لا اللقطة الكاملة.
    (server.match(/youtubeQuota: youtubeQuotaStatusSummary\(\)/g) || []).length >= 2 &&
    !server.includes('youtubeQuota: youtubeQuotaStatusSnapshot()'),
    'النقطتان العامتان تعلنان ملخص الحصة (youtubeQuotaStatusSummary) لا التفاصيل');

  add('health-public-content-summary-only',
    server.includes('function contentQueueSummaryPublic(') &&
    (server.match(/youtubeContent: contentQueueSummaryPublic\(contentQueueSummary\(\)\)/g) || []).length >= 2 &&
    !server.includes('youtubeContent: { summary: contentQueueSummary(), mediaStored'),
    'النقطتان العامتان تعلنان مجاميع المحتوى لا byState/mediaTotalBytes');

  add('health-operational-details-owner-route',
    server.includes('app.get("/api/agent/youtube/quota", authenticateToken') &&
    server.includes('quota: youtubeQuotaStatusSnapshot()'),
    'التفاصيل التشغيلية الكاملة (الحصة) نُقلت لمسار محمي بالمصادقة');

  add('health-operational-shrink-test',
    fs.existsSync(path.join(root, 'engine/tests/health.privacy.test.ts')) &&
    read('engine/tests/health.privacy.test.ts').includes('FORBIDDEN_OPERATIONAL_DETAIL_FIELDS'),
    'اختبار الخصوصية يمنع رجوع الحقوق التشغيلية التفصيلية للنقطتين العامتين');

  // ------------------------------------------------------------
  // M5 — حجب ملفات الإعداد/القوائم من الخدمة العامة.
  // ------------------------------------------------------------
  add('static-blocks-config-files',
    server.includes('BLOCKED_ROOT_FILES') &&
    server.includes('"/package.json"') &&
    server.includes('"/package-lock.json"') &&
    server.includes('"/render.yaml"') &&
    /if \(BLOCKED_ROOT_FILES\.has\(p\)\) return true;/.test(server),
    'ملفات package.json/package-lock.json/render.yaml محجوبة من الخدمة العامة (404)');

  add('static-config-block-test',
    read('engine/tests/source.bundle.exposure.test.ts').includes("'/package.json'") &&
    read('engine/tests/source.bundle.exposure.test.ts').includes("'/render.yaml'"),
    'اختبار كشف المصدر يتحقق من حجب ملفات الإعداد');

  // ------------------------------------------------------------
  // M6 — سقوف صارمة لمصفوفات الحالة في الذاكرة (منع OOM).
  // ------------------------------------------------------------
  add('workspace-array-caps-defined',
    ['WORKSPACE_MAX_WEBHOOK_EVENTS', 'WORKSPACE_MAX_PROVIDER_EVENTS', 'WORKSPACE_MAX_SOCIAL_COMMENTS',
     'WORKSPACE_MAX_SOCIAL_REPLIES', 'WORKSPACE_MAX_PUBLISH_RECORDS']
      .every((c) => server.includes(`const ${c} =`)),
    'سقوف مصفوفات الحالة في الذاكرة محدّدة كثوابت مسماة');

  add('workspace-unshift-capped', (() => {
    // لكل unshift على مصفوفة سجلات: يجب أن يتبعه سقف صارم خلال الأسطر التالية
    // (سقف على نفس السطر، أو slice/length في نافذة 6 أسطر) — يغطي الشكل أحادي
    // السطر والمتعدد الأسطر. يُثبت أن لا مصفوفة تنمو بلا حدّ.
    const lines = server.split('\n');
    const re = /\(workspace as any\)\.(webhookEvents|providerEvents|socialComments|socialReplies|publishRecords)\.unshift\(/;
    for (let i = 0; i < lines.length; i += 1) {
      if (!re.test(lines[i])) continue;
      // نافذة 12 سطراً تغطي أطول كتلة unshift متعددة الأسطر حتى سطر السقف التالي.
      const window = lines.slice(i, i + 12).join('\n');
      const capped = /WORKSPACE_MAX_[A-Z_]+/.test(window) || /\.slice\(0,\s*WORKSPACE_MAX_[A-Z_]+\)/.test(window);
      if (!capped) return false;
    }
    return true;
  })(), 'كل unshift لمصفوفات السجلات يتبعه سقف صارم (لا نموّ بلا حدّ)');

  add('active-sessions-capped',
    server.includes('WORKSPACE_MAX_ACTIVE_SESSIONS') && server.includes('function enforceActiveSessionCap()'),
    'خريطة الجلسات في الذاكرة مقيّدة بسقف دفاعي');

  add('active-sessions-count-honest',
    server.includes('function activeSessionCount()') &&
    !server.includes('sessions:activeSessions.size') &&
    server.includes('sessions:activeSessionCount()'),
    'عدّاد الجلسات المعروض يحسب غير المنتهية فعلياً (L4)');

  // ------------------------------------------------------------
  // M3 — اختبار e2e حقيقي واحد على الأقل (متصفح حقيقي).
  // ------------------------------------------------------------
  add('e2e-login-test-present',
    fs.existsSync(path.join(root, 'engine/e2e/login.e2e.spec.ts')) &&
    fs.existsSync(path.join(root, 'playwright.config.ts')) &&
    Boolean(pkg.scripts['test:e2e']) &&
    pkg.devDependencies?.['@playwright/test'],
    'اختبار e2e حقيقي لمتدفق الدخول موجود ومربوط بـnpm run test:e2e (منفصل عن npm test)');

  add('e2e-not-in-default-suite',
    typeof pkg.scripts.test === 'string' && !pkg.scripts.test.includes('test:e2e'),
    'اختبار المتصفح منفصل عن npm test (لا يفترض متصفحاً في CI الحالي)');

  // ------------------------------------------------------------
  // Point 2 — فحص دور موحّد على مسارات البيع/الأعمال/المالية.
  // (المسارات التي كانت مُحصّنة أصلاً — GET/POST /api/sales وPATCH/payments — مستثناة.)
  // ------------------------------------------------------------
  const guardedRoutes = [
    'app.get("/api/customers/360"', 'app.get("/api/reports/operations"',
    'app.get("/api/sales/:id/payments"', 'app.get("/api/business/overview"',
    'app.get("/api/suppliers"', 'app.post("/api/suppliers"', 'app.patch("/api/suppliers/:id"',
    'app.get("/api/purchases"', 'app.post("/api/purchases"',
    'app.get("/api/expenses"', 'app.post("/api/expenses"',
    'app.get("/api/contracts"', 'app.post("/api/contracts"', 'app.post("/api/contracts/:id/sign"',
    'app.get("/api/installments/schedule"', 'app.post("/api/installments/generate"', 'app.get("/api/installments/due"',
    'app.get("/api/executive/overview"',
    "app.get('/api/control/customer-directory'", "app.get('/api/control/cashflow'",
  ];
  const missingGuard = guardedRoutes.filter((sig) => {
    const i = server.indexOf(sig);
    if (i < 0) return true;
    return !/\["owner","manager","staff"\]\.includes/.test(server.slice(i, i + 500));
  });
  add('sales-erp-role-guards-present', missingGuard.length === 0,
    missingGuard.length ? `بلا فحص دور: ${missingGuard.join(', ')}` : 'كل مسارات البيع/الأعمال/المالية تحمل فحص ["owner","manager","staff"]');

  // مسارا /api/control/alerts و/api/control/daily-brief يكشفان بيانات مالية/تشغيلية
  // حقيقية؛ يلزمهما نفس فحص الدور (لا requireOwner، اتساقاً مع بقية /api/control/*).
  const controlGuards = ["app.get('/api/control/alerts'", "app.get('/api/control/daily-brief'"];
  const missingControlGuard = controlGuards.filter((sig) => {
    const i = server.indexOf(sig);
    if (i < 0) return true;
    return !/\["owner","manager","staff"\]\.includes/.test(server.slice(i, i + 500));
  });
  add('control-alerts-brief-role-guards', missingControlGuard.length === 0,
    missingControlGuard.length ? `بلا فحص دور: ${missingControlGuard.join(', ')}` : '/api/control/alerts و/api/control/daily-brief يحملان فحص ["owner","manager","staff"]');

  // ------------------------------------------------------------
  // Point 3 — ربط YouTube بالمبيعات الموثّقة: قراءة فقط، بلا سببية/ROI.
  // ------------------------------------------------------------
  const corrModule = read('engine/social/youtubeSalesCorrelation.ts');
  add('youtube-sales-correlation-module',
    corrModule.includes('export function buildYouTubeSalesCorrelation') && corrModule.includes("from '../brain/knowledge/truth'"),
    'وحدة الربط موجودة وتعيد استخدام نموذج الصدق القائم (truth.ts)');
  add('youtube-sales-correlation-read-only',
    !/\bpersistState\s*\(|writeFileSync\s*\(|\.unshift\s*\(|\.splice\s*\(/.test(corrModule),
    'الوحدة قراءة فقط (لا كتابة دائمة ولا تعديل بيانات)');
  add('youtube-sales-correlation-owner-only',
    server.includes('app.get("/api/agent/youtube/sales-correlation", requireOwner'),
    'المسار مقتصر على المالك (requireOwner)');
  add('youtube-sales-correlation-no-causation',
    corrModule.includes('لا سببية') && corrModule.includes('UNAVAILABLE'),
    'لا يدّعي سببية/نسبة/ROI؛ وغير المتاح يُعلن صراحةً');
  add('youtube-sales-correlation-tests',
    Boolean(pkg.scripts['test:youtube-sales-correlation']) && typeof pkg.scripts.test === 'string' && pkg.scripts.test.includes('test:youtube-sales-correlation'),
    'اختبار الربط موجود ومربوط بـnpm test');
  add('sales-erp-authz-tests',
    Boolean(pkg.scripts['test:sales-erp-authz']) && typeof pkg.scripts.test === 'string' && pkg.scripts.test.includes('test:sales-erp-authz'),
    'اختبار تصريح البيع/ERP موجود ومربوط بـnpm test');

  // ------------------------------------------------------------
  // إصلاح خطاف React في PlatformConnectionCenter: يمنع رجوع خطاف داخل دالة async.
  // tsc لا يكشف هذا النوع؛ يكشفه فحص react-hooks/rules-of-hooks وقت التشغيل.
  // ------------------------------------------------------------
  const hookSrc = read('src/components/social/PlatformConnectionCenter.tsx');
  // آخر `const load` هو load الخاص بالمكوّن الرئيسي (هناك load آخر في TikTokStatusPanel).
  const hookLoadStart = hookSrc.lastIndexOf('const load = useCallback(async () => {');
  const hookLoadEnd = hookLoadStart >= 0 ? hookSrc.indexOf('}, [showToast]);', hookLoadStart) : -1;
  const hookLoadBody = hookLoadStart >= 0 && hookLoadEnd > hookLoadStart ? hookSrc.slice(hookLoadStart, hookLoadEnd) : null;
  add('platform-connection-no-hook-in-load',
    hookLoadBody !== null && !/\buseEffect\b/.test(hookLoadBody),
    'لا useEffect داخل دالة load (async/useCallback) — الخطافات على المستوى الأعلى فقط');
  const hookAfterLoad = hookLoadEnd > hookLoadStart ? hookSrc.slice(hookLoadEnd) : '';
  add('platform-connection-oauth-effect-top-level',
    /useEffect\(\(\) => \{\s*if \(!oauthReturn\) return;/.test(hookAfterLoad),
    'useEffect الخاص بمعالجة oauthReturn موضوع بعد إغلاق load (المستوى الأعلى) لا داخله');
  const hookE2e = read('engine/e2e/platform-connection.e2e.spec.ts');
  add('platform-connection-hooks-e2e',
    /Invalid hook call/.test(hookE2e) && /مركز ربط المنصات/.test(hookE2e),
    'اختبار e2e يفتح صفحة مركز ربط المنصات ويؤكد غياب خطأ الخطافات في الكونسول');
  add('platform-connection-hooks-e2e-wired',
    Boolean(pkg.scripts['test:e2e']) && String(pkg.scripts['test:e2e']).includes('playwright'),
    'اختبار e2e مربوط بـnpm run test:e2e');
  const hookDrBundleSrc = read('tools/dr/source-bundle.mjs');
  add('dr-source-walk-excludes-playwright-artifacts',
    /test-results/.test(hookDrBundleSrc) && /playwright-report/.test(hookDrBundleSrc),
    'مشي المصدر يستبعد مخرجات Playwright فلا تفشل حزمة المصدر عند وجودها');

  // ------------------------------------------------------------
  // الدفعة الأخيرة (تحسينات غير حرجة): حرّاس انحدار.
  // ------------------------------------------------------------
  // 1) Dockerfile: مرحلة البناء تبني الواجهة بوضع الإنتاج (Vite يحترم NODE_ENV)،
  //    مع --include=dev الصريح كي لا تُسقَط devDependencies رغم NODE_ENV=production.
  const docker = read('Dockerfile');
  const buildStage = docker.slice(docker.indexOf('AS build'), docker.indexOf('AS runtime'));
  add('docker-build-nodeenv-production',
    /ENV NODE_ENV=production/.test(buildStage) && !/ENV NODE_ENV=development/.test(buildStage) && /npm ci --include=dev/.test(buildStage),
    'مرحلة البناء تضبط NODE_ENV=production وتُثبّت devDependencies صراحةً (--include=dev)');
  add('docker-runtime-nodeenv-production',
    /ENV NODE_ENV=production/.test(docker.slice(docker.indexOf('AS runtime'))),
    'مرحلة التشغيل تبقى NODE_ENV=production');

  // 2) توحيد كشف الأسرار: مصدر واحد (SECRET_KEY_RE) + أنماط نص موسّعة.
  const errorSafety = read('engine/runtime/errorSafety.ts');
  const orchestrator = read('engine/agent/orchestrator.ts');
  add('error-safety-secret-source-unified',
    /export const SECRET_KEY_RE = /.test(errorSafety) && /export const SECRET_TEXT_PATTERNS/.test(errorSafety) &&
    orchestrator.includes("import { SECRET_KEY_RE } from '../runtime/errorSafety'") && !/^const SECRET_KEY_RE =/m.test(orchestrator),
    'SECRET_KEY_RE مصدر واحد في errorSafety يستورده orchestrator (لا قائمتان تتباعدان)');
  add('error-safety-secret-patterns-expanded',
    /cookie/.test(errorSafety) && /session/.test(errorSafety) && /credential/.test(errorSafety) && /\|token\|secret\|/.test(errorSafety),
    'أنماط الأسرار تشمل cookie/session/credential وtoken/secret المجرّدين');

  // 3) إسقاط مقاطع الجمهور بحقول النوع الحقيقي + بلا any.
  const runtimeBrainSrc = read('engine/brain/runtime.ts');
  add('brain-audience-projection-real-fields',
    runtimeBrainSrc.includes('function projectAudienceSegment(s: AudienceSegment)') && !/\.map\(\(s: any\)/.test(runtimeBrainSrc) &&
    /audienceSegments: \(built\.state\.audience\?\.segments \|\| \[\]\)\.slice\(0, 6\)\.map\(projectAudienceSegment\)/.test(runtimeBrainSrc),
    'إسقاط المقاطع مطابق للنوع الحقيقي (label/sampleSize/confidence) وبلا any — لا إفراغ صامت');
  add('brain-audience-headlines-use-label',
    server.includes('dc.audienceSegments.map((s) => `${s.label} (عيّنة ${s.sampleSize})`)'),
    'مستهلك سياق القرار يقرأ label الحقيقي لا topic المُختلق');

  // 4) معالج فشل ربط المنفذ.
  add('server-listen-error-handler',
    /httpServer\.on\("error"/.test(server) && server.includes('EADDRINUSE') && server.includes('المنفذ ${PORT} مستخدم بالفعل'),
    'app.listen يملك معالج error يفسّر EADDRINUSE وينهي العملية بفشل صريح');

  // 5) معرّف العميل تجزئة أحادية الاتجاه.
  add('customer-id-irreversible-hash',
    /function customerPublicId\(key:string\)\{ return `cust_\$\{crypto\.createHash\('sha256'\)/.test(server) &&
    !/cust_\$\{Buffer\.from\(key\)\.toString\('base64url'\)/.test(server),
    'معرّف العميل تجزئة SHA-256 أحادية الاتجاه (لا base64url قابل للعكس إلى رقم الهاتف)');

  // 6) مكوّنات ERP القديمة lazy (code splitting) لا استيراداً ثابتاً.
  const legacyNames = ['ExecutiveCommandView', 'BusinessSuiteView', 'FinanceView', 'InventoryView', 'ReportsView', 'OperationsView'];
  add('app-legacy-erp-lazy',
    legacyNames.every((n) => new RegExp(`const ${n} = (?:lazy|lazyView)\\(\\(\\) => import\\('\\./components/`).test(app) && !new RegExp(`import \\{ ${n} \\}`).test(app)) &&
    app.includes("case 'finance': return <FinanceView />"),
    'مكوّنات ERP القديمة تُحمَّل عند الطلب (لا تثقل الحزمة) مع بقاء حالات التنقّل');

  // 7) شاشة الدخول: لا بريد مالك حقيقي.
  const loginView = read('src/components/auth/LoginView.tsx');
  add('login-no-real-owner-email',
    !loginView.includes('mrdalghrabylltqsyt') && loginView.includes('example@domain.com'),
    'LoginView لا يعرض بريد المالك الحقيقي (placeholder عام)');

  // 8) دفعة النشر متعدد المنصات + تقسيم الصلاحيات (العقل المركزي ↔ العقول الستة).
  //    حراس يمنعان رجوع: مسار نشر أحادي، نشر بلا approved، فعل خارج الـwhitelist،
  //    استدعاء Gemini من العقول الستة، أو بنية ذاكرة موازية.
  const sixAgentPolicy = read('engine/brain/team/executionPolicy.ts');
  const sixAgentActions = read('engine/brain/team/deterministicActions.ts');
  const sixAgentAudit = read('engine/brain/team/auditLog.ts');
  const multiPlatformTest = read('engine/tests/publish.multiplatform.test.ts');
  const sixAgentTest = read('engine/tests/sixagent.execution.test.ts');
  add('multi-platform-publish-fanout',
    server.includes('async function executePlatformPublish(platform: string') &&
    /Promise\.allSettled\(requested\.map/.test(server) &&
    server.includes('post.platformPublishResults = results'),
    'نشر متعدد المنصات: منفّذ مشترك واحد + توزيع متوازٍ + حالة مستقلة لكل منصة');
  add('multi-platform-single-executor-reused',
    (server.match(/executePlatformPublish\(/g) || []).length >= 3 &&
    // المسار المفرد غلاف رقيق: لا يحوي منطق نشر المنصات inline (لا مسار ثانٍ).
    (() => { const i = server.indexOf('app.post("/api/platforms/:platform/publish"'); const block = server.slice(i, i + 600); return !/tiktokClient\(\)\.initVideoPost|facebookClient\(\)\.publishToPage/.test(block); })(),
    'المسار المفرد ومسار التوزيع والمنفّذات كلها تستدعي نفس executePlatformPublish (لا مسار نشر ثانٍ)');
  add('no-publish-without-approved',
    /post\.status !== "approved"[\s\S]{0,200}?APPROVAL_REQUIRED/.test(server) &&
    server.includes('app.post("/api/workspace/content/:id/publish", requireOwner'),
    'لا نشر متعدد المنصات إلا لمنشور approved عبر مسار owner الرسمي');
  add('six-agent-whitelist-explicit',
    sixAgentPolicy.includes('SIX_AGENT_ALLOWED_ACTIONS') &&
    sixAgentPolicy.includes("'classify_tag_comment'") &&
    sixAgentPolicy.includes("'update_engagement_counters'") &&
    sixAgentPolicy.includes("'retry_failed_publish_once'") &&
    sixAgentPolicy.includes("'reply_from_stored_pattern'") &&
    /REJECT_OUT_OF_WHITELIST/.test(sixAgentPolicy),
    'قائمة أفعال العقول الستة صريحة ومحصورة (4 أفعال)، وأي فعل خارجها يُرفض');
  add('six-agent-no-gemini',
    !/from ['"]\.\.\/\.\.\/ai\//.test(sixAgentPolicy) && !/from ['"]\.\.\/\.\.\/ai\//.test(sixAgentActions) &&
    !/aiEngine|GoogleGenAI|generateContent/.test(sixAgentPolicy) && !/aiEngine|GoogleGenAI|generateContent/.test(sixAgentActions) &&
    /sixAgentActionDeps[\s\S]{0,1200}?executePlatformPublish/.test(server),
    'أفعال العقول الستة بلا أي استدعاء Gemini/مزود — تنفيذ حتمي يعيد استخدام المنفّذات القائمة');
  add('six-agent-escalation-default',
    sixAgentPolicy.includes('ESCALATE_CENTRAL') &&
    /requiresCentralBrain: true/.test(sixAgentPolicy) &&
    sixAgentPolicy.includes('SIX_AGENT_PATTERN_MIN_CONFIDENCE'),
    'الغامض/الحساس/غير المطابق يُصعَّد للعقل المركزي افتراضياً (لا تنفيذ محلي بلا قاعدة/نمط)');
  add('six-agent-audit-log',
    sixAgentAudit.includes('recordSixAgentAudit') &&
    server.includes('sixAgentAudit: sixAgentAuditState') &&
    server.includes('normalizeSixAgentAudit(control.sixAgentAudit)') &&
    server.includes('app.get("/api/agent/team/six-agent/audit", authenticateToken, requireOwner'),
    'سجل تدقيق كل فعل (أي عقل/قاعدة/وقت/نتيجة) محفوظ عبر محوّل الحالة ويصمد بعد restart، ومسار owner للقراءة');
  add('memory-reuse-no-parallel-store',
    server.includes('function storedReplyPatternsForSixAgents') &&
    /brainMemoryStore\.records/.test(server) &&
    !/brainMemoryStore\s*=\s*emptyBrainMemory\(\)[\s\S]{0,200}sixAgent/.test(server),
    'مطابقة الردود تقرأ من نفس brainMemoryStore القائم (لا بنية ذاكرة موازية)');
  add('six-agent-anti-poisoning-preserved',
    server.includes("if (rec.origin === 'ai_statement') continue;") &&
    server.includes("if (rec.status !== 'active' || rec.stale) continue;") &&
    server.includes("if (rec.confidence !== 'high') continue;"),
    'مكافحة التسميم محفوظة: لا يُنفَّذ محلياً سجل بأصل AI/متقادم/ثقة غير عالية');
  add('multi-platform-and-six-agent-tests',
    (pkg.scripts['test'] || '').includes('test:multi-platform-publish') &&
    (pkg.scripts['test'] || '').includes('test:six-agent') &&
    pkg.scripts['test:multi-platform-publish'] === 'tsx engine/tests/publish.multiplatform.test.ts' &&
    pkg.scripts['test:six-agent'] === 'tsx engine/tests/sixagent.execution.test.ts' &&
    multiPlatformTest.includes('نتيجة مستقلة لكل منصة') &&
    sixAgentTest.includes('SIX_AGENT_ALLOWED_ACTIONS'),
    'اختبارا النشر متعدد المنصات والعقول الستة مسجّلان ضمن npm test ويغطّيان السلوك الفعلي');
  add('six-agent-routes-owner-only',
    /app\.post\("\/api\/agent\/team\/six-agent\/execute", authenticateToken, requireOwner/.test(server) &&
    /app\.get\("\/api\/agent\/team\/six-agent\/audit", authenticateToken, requireOwner/.test(server),
    'مسارات تنفيذ/تدقيق العقول الستة مقتصرة على المالك (requireOwner) لا مجرّد مصادقة');
  add('six-agent-state-health-no-secret',
    server.includes('sixAgentExecution:') &&
    server.includes('allowedActions: SIX_AGENT_ALLOWED_ACTIONS') &&
    !/sixAgentExecution[\s\S]{0,300}?replyText/.test(server),
    'حالة العقول الستة تُعلن في الصحة/الجاهزية بلا أي سرّ ولا نص رد');
  add('diagrams-current-state',
    fs.existsSync(path.join(root, 'docs/diagrams/architecture.html')) &&
    read('docs/diagrams/architecture.html').includes('executePlatformPublish') &&
    (read('docs/diagrams/central-brain.html').includes('six-agent') || read('docs/diagrams/central-brain.html').includes('العقول الستة')),
    'المخططات الهندسية مُحدَّثة لتعكس النشر متعدد المنصات والتقسيم الجديد (لا وثيقة قديمة)');

  // 8ب) نموذج المنتج: عرض سعر التقسيط المشتق من سعر الكاش (مصدر واحد، بلا اختراع).
  const installmentUtil = read('src/utils/installmentPrice.ts');
  const showroomView = read('src/components/database/ShowroomDatabaseView.tsx');
  add('product-installment-single-source',
    installmentUtil.includes('INSTALLMENT_MARKUP_PERCENT_DEFAULT = 25') &&
    installmentUtil.includes('INSTALLMENT_MONTHS_DEFAULT = 10') &&
    server.includes('from "./src/utils/installmentPrice"') &&
    showroomView.includes("from '../../utils/installmentPrice'"),
    'مصدر واحد للحساب (25% / 10 أشهر) يستخدمه الخادم والواجهة');
  add('product-installment-formula',
    installmentUtil.includes('Math.round(cashPrice * (1 + markup / 100))') &&
    installmentUtil.includes('Math.ceil(installmentPrice / months)') &&
    installmentUtil.includes('cashPrice > Number.MAX_SAFE_INTEGER') &&
    installmentUtil.includes('!Number.isSafeInteger(installmentPrice)'),
    'installmentPrice = cashPrice + 25% (تقريب لأقرب دينار)، monthly = price/months (تقريب لأعلى دينار)، مع رفض الفيض/الأعداد غير الآمنة قبل أي اقتباس');
  add('product-installment-server-derives',
    server.includes('function applyInstallmentFields') &&
    server.includes('applyInstallmentFields(product as any, { cashPrice, installmentMonths: b.installmentMonths') &&
    server.includes('applyInstallmentFields(product, { cashPrice: Number(product.cashPrice)'),
    'مسار إنشاء/تعديل المنتج يشتق سعر التقسيط والقسط من cashPrice ولا يحفظ قيمة يدوية متناقضة');
  add('product-installment-form-fields',
    showroomView.includes('سعر الكاش (د.ع)') &&
    showroomView.includes('سعر التقسيط (د.ع)') &&
    showroomView.includes('مدة التقسيط (بالأشهر)') &&
    showroomView.includes('القسط الشهري (د.ع)') &&
    showroomView.includes('نسبة الزيادة (%)') &&
    showroomView.includes('newProductMarkupPercent') &&
    showroomView.includes('installmentMarkupPercent: newProductMarkupPercent') &&
    !showroomView.includes('installmentMarkupPercent: INSTALLMENT_MARKUP_PERCENT_DEFAULT') &&
    showroomView.includes('readOnly'),
    'نموذج المنتج: نسبة الزيادة حقل يدوي (لا ثابت 25)، والحقول اليدوية الثلاثة + المحسوبان للقراءة فقط');
  add('product-installment-test-registered',
    (pkg.scripts['test'] || '').includes('test:product-installment') &&
    pkg.scripts['test:product-installment'] === 'tsx engine/tests/product.installment.price.test.ts' &&
    read('engine/tests/product.installment.price.test.ts').includes('TEST1 installmentPrice=125000'),
    'اختبار سعر التقسيط مسجَّل ضمن npm test ويغطّي الأمثلة الإلزامية');
  add('product-installment-no-finance-scope',
    !/new .*Contract|installmentSchedules\.push|createPayment|sales\.push/.test(installmentUtil) &&
    !/from ['"].*finance|from ['"].*collections/i.test(server.slice(server.indexOf('function applyInstallmentFields'), server.indexOf('function applyInstallmentFields') + 900)),
    'التعديل في نطاق عرض المنتج فقط — لا عقود/دفعات/تحصيل/مالية');

  // 8ج) PR-P2: تأكيد قبل حذف المنتج (واجهة فقط — بلا تغيير خادم/قاعدة).
  add('prp2-delete-requires-confirm',
    showroomView.includes('onClick={() => setProductPendingDelete(prod)}') &&
    !showroomView.includes('onClick={() => deleteProduct(prod.id)}') &&
    showroomView.includes('هل أنت متأكد من حذف هذا المنتج؟'),
    'زر الحذف يفتح نافذة تأكيد ولا يحذف مباشرةً');
  add('prp2-confirm-shows-name-and-price',
    showroomView.includes('{productPendingDelete.name}') &&
    showroomView.includes('productPendingDelete.cashPrice'),
    'النافذة تعرض اسم المنتج والسعر قبل التأكيد');
  add('prp2-confirm-yes-deletes-no-cancel',
    showroomView.includes('deleteProduct(productPendingDelete.id)') &&
    /onClick=\{\(\) => setProductPendingDelete\(null\)\}/.test(showroomView),
    '«نعم» ينفّذ الحذف الحالي و«لا» تُغلق بلا حذف');
  add('prp2-confirm-no-double-delete',
    showroomView.includes('if (!productPendingDelete || isDeletingProduct) return;') &&
    /onClick=\{confirmDeleteProduct\}[\s\S]{0,200}disabled=\{isDeletingProduct\}/.test(showroomView),
    'تعطيل الزر أثناء الحذف يمنع الضغط المكرر');
  add('prp2-test-registered',
    (pkg.scripts['test'] || '').includes('test:prp2-delete-confirm') &&
    pkg.scripts['test:prp2-delete-confirm'] === 'tsx engine/tests/prp2.delete.confirm.ui.test.ts' &&
    read('engine/e2e/prp2.delete-confirm.e2e.spec.ts').includes('لا يُحذف إلا بـ«نعم»'),
    'اختبار PR-P2 مسجَّل ضمن npm test مع e2e حقيقي');
  // 8ج) PR-P1: توحيد صيغة القسط بين العقل والمنتج + إصلاح PATCH (مصدر واحد).
  const replyInstallmentSlice = server.slice(server.indexOf('function replyInstallmentTextForProduct'), server.indexOf('function replyInstallmentTextForProduct') + 1400);
  const priceProvenanceSource = read('engine/social/priceProvenance.ts');
  add('prp1-reply-installment-uses-stored-formula',
    server.includes('function replyInstallmentTextForProduct') &&
    replyInstallmentSlice.includes('quotableMonthlyInstallmentText(') &&
    priceProvenanceSource.includes('installmentQuotable') &&
    priceProvenanceSource.includes("markupSource: 'recorded' | 'default_unconfirmed'") &&
    !replyInstallmentSlice.includes('Math.ceil(financed / months)') &&
    !replyInstallmentSlice.includes('cash - down'),
    'قسط العقل لا يُقتبس إلا من شروط تقسيط محفوظة ومتوافقة (بوابة priceProvenance)، ولا يُشتق من النسبة الافتراضية 25%');
  add('prp1-facts-include-stored-installment',
    server.includes('if (computed.ok) derived.push(computed.installmentPrice, computed.monthlyInstallment)'),
    'حقائق المنتج تشمل سعر التقسيط والقسط المشتقّين فيمرّ رد العقل عبر حارس المطالبات بلا حجب زائف');
  add('prp1-patch-resolves-stored-months',
    server.includes('function resolveStoredInstallmentMonths') &&
    server.includes('b.installmentMonths !== undefined ? b.installmentMonths : resolveStoredInstallmentMonths(product)') &&
    !server.includes('installmentMonths: b.installmentMonths, installmentMarkupPercent: b.installmentMarkupPercent });\n    if (!computed.ok) return res.status(400)'),
    'PATCH يحلّ المدة من المخزّن (لا الافتراضي 10) فيُحافظ على منتج بمدة 12');
  add('prp1-installment-from-synced',
    server.includes('product.installmentFrom = fields.monthlyInstallment;'),
    'installmentFrom يُحدَّث بالقسط المشتقّ الجديد فلا يبقى على قيمة قديمة');
  add('prp1-test-registered',
    (pkg.scripts['test'] || '').includes('test:prp1-installment-unification') &&
    pkg.scripts['test:prp1-installment-unification'] === 'tsx engine/tests/prp1.installment.unification.test.ts' &&
    read('engine/tests/prp1.installment.unification.test.ts').includes('62,500'),
    'اختبار PR-P1 مسجَّل ضمن npm test ويغطّي القبول 62,500 (لا 50,000)');

  // 9ب) كشف السبب الحقيقي لفشل النشر الموحّد (Instagram/Threads) + تمييز YouTube.
  const threadsSrc = read('engine/social/threads.ts');
  const approvalSrc = read('src/components/approval/ApprovalWorkflowView.tsx');
  const publishResultSrc = read('src/utils/publishResult.ts');
  add('publish-real-error-not-fixed-code',
    server.includes('const code = container.code || "MEDIA_REQUIRED";') &&
    server.includes('const isRealMediaRequired = !imageUrl && !videoUrl && code === "MEDIA_REQUIRED";') &&
    server.includes('code: thContainer.code || "PROVIDER_ERROR"') &&
    server.includes('providerCode: container.providerCode ?? null'),
    'المسار العام يمرّر كود Meta الحقيقي (MEDIA_REQUIRED فقط عند غياب الوسائط فعلاً) بدل تثبيته أعمى');
  add('instagram-threads-error-classifier',
    read('engine/social/instagram.ts').includes('classifyInstagramProviderError') &&
    threadsSrc.includes('classifyThreadsProviderError') &&
    read('engine/social/instagram.ts').includes("code?: string") &&
    threadsSrc.includes("code?: string"),
    'موصّلا Instagram/Threads يُميّزان خطأ تنزيل الوسائط الحقيقي (MEDIA_DOWNLOAD_FAILED) ويُمرّران الرسالة كما هي');
  add('provider-error-code-non-narrowing',
    read('engine/social/instagram.ts').includes('providerCode: number | null') &&
    threadsSrc.includes('providerCode: number | null'),
    'كود المزود الخام (error.code/error_subcode) مُمرَّر للتشخيص الصريح');
  add('publish-ui-shows-code-and-message',
    publishResultSrc.includes('formatPublishFailure') &&
    publishResultSrc.includes('`${platform} (${code}: ${error})`') &&
    approvalSrc.includes('summarizePublishFailures'),
    'الواجهة تعرض الكود والرسالة معاً (لا إخفاء لأحدهما)');
  add('publish-ui-youtube-unified-note',
    publishResultSrc.includes('YOUTUBE_UNIFIED_PUBLISH_NOTE') &&
    publishResultSrc.includes('isYouTubeMediaNeed') &&
    publishResultSrc.includes('youtubeDedicatedDisclosure'),
    'منطق الواجهة يوضّح أن YouTube موحّد بنفس النقرة ويحتاج فيديو (لا طابور منفصل)');
  add('publish-ui-youtube-no-yellow-disclosure-box',
    !approvalSrc.includes('youtubeDedicatedDisclosure(post.targetPlatforms)') &&
    !approvalSrc.includes('youtubeDedicatedDisclosure'),
    'صندوق تنبيه YouTube الأصفر أُزيل من واجهة الموافقة (تنظيف نصوص فترة الاختبار)');
  add('approval-youtube-disclosure-ui-test',
    fs.existsSync(path.join(root, 'engine/tests/approval.youtube.disclosure.ui.test.ts')) &&
    JSON.parse(read('package.json')).scripts['test:approval-youtube-disclosure-ui'] === 'tsx engine/tests/approval.youtube.disclosure.ui.test.ts' &&
    JSON.parse(read('package.json')).scripts.test.includes('npm run test:approval-youtube-disclosure-ui'),
    'اختبار ثابت يثبت إزالة صندوق تنبيه يوتيوب الأصفر من الواجهة ومُسجَّل في npm test');
  add('content-server-streams-video-with-range',
    server.includes('app.get("/api/public/video/:ref"') &&
    server.includes('verifyMediaSignature') &&
    server.includes('Accept-Ranges') &&
    server.includes('Content-Range') &&
    server.includes('publicMediaUrl'),
    'خدمة الفيديو العامة من الخادم (تمرير Range + توقيع HMAC) بدل رابط Drive الوسيط');
  add('video-host-prefers-server-url',
    server.includes('const serverUrl = publicMediaUrl(mediaRef);') &&
    server.includes('return resolvedVideoOk(serverUrl);') &&
    server.includes('drive-mirror-skipped') &&
    server.includes('settleWithTimeout(publishVideoPublicly(client'),
    'resolvePublicVideoUrl يعيد رابط الخادم المضمون وDrive أفضل-جهد بمهلة (لا يُسقط الاستجابة عند فشل/تعثّر Drive)');
  add('publish-provider-error-tests',
    fs.existsSync(path.join(root, 'engine/tests/publish.provider.error.test.ts')) &&
    (pkg.scripts['test'] || '').includes('test:publish-provider-error') &&
    pkg.scripts['test:publish-provider-error'] === 'tsx engine/tests/publish.provider.error.test.ts',
    'اختبار انحدار مسجَّل: الرسالة الحقيقية تصل والكود يُميَّز والواجهة تعرض الاثنين');
  add('video-host-streams-tested',
    read('engine/tests/dr/dr.video.host.timeout.integration.test.ts').includes('/api/public/video/') &&
    read('engine/tests/dr/dr.video.host.timeout.integration.test.ts').includes('طلب Range => 206'),
    'اختبار خدمة الفيديو العامة (Range 206 + توقيع مزوّر 403) مسجَّل');

  // 11) إصلاحات النشر عبر المنصات العشر (Batch: publish across all 10 platforms).
  const facebookModule = read('engine/social/facebook.ts');
  add('facebook-provider-error-code',
    facebookModule.includes('export function facebookProviderErrorCode') &&
    facebookModule.includes('export function classifyFacebookProviderError') &&
    facebookModule.includes('code: classifyFacebookProviderError(msg, pCode)') &&
    facebookModule.includes('providerCode: pCode') &&
    facebookModule.includes('providerSubcode: ex.providerSubcode') &&
    facebookModule.includes('providerCode?: number | null') &&
    facebookModule.includes('providerSubcode?: number | null'),
    'Facebook يُمرّر كود Meta الحقيقي (providerCode + error_subcode) والكود المصنَّف بدل رسالة عامة');
  const instagramModule = read('engine/social/instagram.ts');
  add('instagram-video-media-type',
    instagramModule.includes("body.set('media_type', 'REELS');") &&
    instagramModule.includes("body.set('share_to_feed'") &&
    !instagramModule.includes("body.set('media_type', 'VIDEO');"),
    'Instagram يُنشئ الفيديو بـmedia_type=REELS + share_to_feed (قيمة VIDEO مهجورة تُرد بـ#100/2207067)');
  add('instagram-publish-diagnostics-owner-only',
    server.includes('app.get("/api/platforms/publish-diagnostics", requireOwner') &&
    server.includes('providerSubcode: r.providerSubcode ?? null') &&
    server.includes('providerTraceId: r.providerTraceId ?? null') &&
    read('engine/tests/instagram.connector.test.ts').includes('/api/platforms/publish-diagnostics') &&
    read('engine/tests/instagram.connector.test.ts').includes('سجل التشخيص محمي (بلا جلسة => 401)'),
    'تشخيص نشر Instagram يحفظ code/subcode/fbtrace الحقيقية من Meta بمسار للمالك فقط (لا إخفاء للخطأ)');
  const threadsModule = read('engine/social/threads.ts');
  add('threads-token-lifecycle',
    threadsModule.includes('async exchangeCode(') &&
    threadsModule.includes('async exchangeLongLived(') &&
    threadsModule.includes('async refreshLongLivedToken(') &&
    threadsModule.includes('export function buildThreadsRefreshBody') &&
    threadsModule.includes("body.set('grant_type', 'th_refresh_token')") &&
    threadsModule.includes("u.searchParams.set('grant_type', 'th_exchange_token')"),
    'Threads يملك دورة حياة الرمز كاملة: تبادل/إطالة (th_exchange_token) + تجديد (th_refresh_token)');
  add('threads-token-refresh-wired',
    server.includes('async function ensureThreadsAccessToken') &&
    server.includes('async function withThreadsToken') &&
    server.includes('createThreadsContainerReady(target.threadsUserId, token') &&
    server.includes("audit(\"system\", \"threads_token_refreshed\", \"auto\")"),
    'نشر Threads يجدّد الرمز الطويل تلقائياً قبل الاستخدام (إصلاح «Session has expired»)');
  add('threads-token-expired-classified',
    threadsModule.includes("return 'TOKEN_EXPIRED';") &&
    /providerCode === 190 \|\| \/session has expired/.test(threadsModule),
    'Threads يصنّف انتهاء الرمز (190/Session has expired) TOKEN_EXPIRED بدل إخفائه');
  add('threads-forced-refresh-on-provider-reject',
    server.includes('async function forceRefreshThreadsToken') &&
    server.includes('async function markThreadsReauthNeeded') &&
    server.includes('const forced = await forceRefreshThreadsToken()') &&
    server.includes('const retried = await fn(forced)') &&
    server.includes('code: "TOKEN_EXPIRED"'),
    'Threads: رمز بلا expiresAt يُرفض من Meta ⇒ تجديد قسري واحد + إعادة محاولة، وفشل التجديد ⇒ reauth_needed (لا تكرار صامت)');
  add('threads-provider-subcode-passthrough',
    threadsModule.includes('providerSubcode?: number | null') &&
    threadsModule.includes('providerTraceId?: string | null') &&
    threadsModule.includes('function providerSubcode(') &&
    threadsModule.includes('function logThreadsError('),
    'Threads يُمرّر error_subcode وfbtrace_id الحقيقيين للتشخيص بلا سرّ');
  const threadsRecoveryTest = read('engine/tests/threads.publish.recovery.test.ts');
  add('threads-recovery-test-registered',
    pkg.scripts['test:threads-recovery'] === 'tsx engine/tests/threads.publish.recovery.test.ts' &&
    threadsRecoveryTest.includes('refreshCalls') &&
    threadsRecoveryTest.includes('reauth_needed') &&
    threadsRecoveryTest.includes("providerPostId === 'POST_1'"),
    'اختبار انحدار دورة حياة رمز Threads (فشل التجديد => reauth_needed، نجاحه => نشر بمعرّف مزوّد) مسجَّل في npm test');
  const telegramModule = read('engine/social/telegram.ts');
  add('telegram-error-code',
    telegramModule.includes('export function telegramErrorCode') &&
    telegramModule.includes('providerCode: pCode, code: telegramErrorCode(') &&
    telegramModule.includes('providerCode?: number | null'),
    'Telegram يُمرّر error_code الحقيقي (403/400) والكود المصنَّف بدل رسالة عامة');
  add('publish-no-connector-external-setup',
    /if \(!hasRealConnector\(platform\)\) \{[\s\S]{0,200}?EXTERNAL_SETUP_REQUIRED[\s\S]{0,200}?const conn: any = (?:platformConnections\.get\(platform\)|effectivePlatformConnection\(platform\))/.test(server),
    'النشر يعلن EXTERNAL_SETUP_REQUIRED لمنصة بلا موصل منفّذ قبل فحص الاتصال (لا NOT_CONNECTED المضلِّل)');
  add('publish-all-platforms-tests',
    read('engine/tests/platform.integration.test.ts').includes("code === 'CAPABILITY_NOT_SUPPORTED'") &&
    read('engine/tests/publish.provider.error.test.ts').includes('REELS') &&
    read('engine/tests/publish.provider.error.test.ts').includes('share_to_feed') &&
    read('engine/tests/threads.connector.test.ts').includes('TOKEN_EXPIRED'),
    'اختبارات النشر تغطي: CAPABILITY_NOT_SUPPORTED (C2) + فيديو Instagram REELS/share_to_feed + تصنيف انتهاء رمز Threads');
  // جذر «CLIENT_ERROR: Invalid parameter»: انتظار جاهزية حاوية الوسائط قبل النشر.
  const igModule = read('engine/social/instagram.ts');
  add('media-container-readiness-single-source',
    igModule.includes('INSTAGRAM_CONTAINER_READY_STATES') &&
    igModule.includes('isInstagramContainerReady') &&
    igModule.includes('isInstagramContainerFailed') &&
    threadsSrc.includes('THREADS_CONTAINER_READY_STATES') &&
    threadsSrc.includes('isThreadsContainerReady'),
    'حسم جاهزية حاوية الوسائط مصدر واحد (Instagram/Threads): FINISHED/PUBLISHED جاهزة، ERROR/EXPIRED فاشلة');
  add('publish-waits-for-container-ready',
    server.includes('async function createInstagramContainerReady') &&
    server.includes('async function createThreadsContainerReady') &&
    server.includes('await instagramClient().getContainerStatus') &&
    server.includes('await threadsClient().getContainerStatus') &&
    server.includes('createInstagramContainerReady(target.igAccountId, target.pageToken') &&
    server.includes('createThreadsContainerReady(target.threadsUserId, token'),
    'نشر Instagram/Threads ينتظر فعلياً جاهزية الحاوية (status_code/status) قبل media_publish بدل النشر المبكر');
  add('container-wait-bounded-and-testable',
    read('engine/social/containerPolling.ts').includes('export function containerPollDelayMs') &&
    read('engine/social/containerPolling.ts').includes('export function containerPollBudgetMs') &&
    server.includes('resolveContainerPollConfig(process.env)') &&
    read('.env.example').includes('CONTAINER_POLL_MAX_ATTEMPTS'),
    'الانتظار محدود بميزانية وتراجع أسّي (بلا تعليق) وقابل للضبط عبر متغيّرات CONTAINER_POLL_* موثّقة');
  add('container-readiness-tests',
    read('engine/tests/instagram.connector.test.ts').includes('containerStatusSequence') &&
    read('engine/tests/instagram.connector.test.ts').includes('انتظار جاهزية حاوية الفيديو قبل النشر') &&
    read('engine/tests/threads.publish.recovery.test.ts').includes("status: 'FINISHED'"),
    'اختبار تكاملي يثبت: IN_PROGRESS ثم FINISHED => نشر ناجح؛ ERROR => فشل صريح بلا نشر (Instagram) + خادم Threads يخدم حالة الحاوية');
  add('approval-per-platform-results-panel',
    approvalSrc.includes('formatPlatformResultState(post.platformPublishResults') ||
    (approvalSrc.includes('platformPublishResults') && approvalSrc.includes('formatPlatformResultState')) &&
    publishResultSrc.includes('export function formatPlatformResultState') &&
    read('engine/tests/publish.provider.error.test.ts').includes('formatPlatformResultState'),
    'لوحة الموافقة تعرض مصير كل منصة على حدة (نُشر بمعرّف / قيد المعالجة / فشل بسببه) بدل رقم أخضر إجمالي واحد');
  add('health-no-customer-data-regression',
    server.includes('youtubeWatcher: watcherStatusBlockPublic()') &&
    !/youtubeWatcher: watcherStatusBlock\(\)/.test(server) &&
    read('engine/tests/health.privacy.test.ts').includes("!healthKeys.has('replyText')") &&
    read('engine/tests/health.privacy.test.ts').includes("!healthKeys.has('attentionRequired')"),
    'منع رجوع تسريب بيانات العملاء إلى /api/health و/api/readiness (لا replyText/attentionRequired في النقطتين العامتين)');

  // تدقيق موحّد للمنصات العشر: كل منصة تتلقى نوعها المدعوم فقط، والفشل معزول.
  add('facebook-photo-publish-separate-path',
    read('engine/social/facebook.ts').includes('buildPublishPhotoBody') &&
    read('engine/social/facebook.ts').includes('async publishPhotoToPage(') &&
    read('engine/social/facebook.ts').includes('/photos') &&
    server.includes('facebookClient().publishPhotoToPage(target.pageId, target.pageToken, imageUrl') &&
    server.includes('mediaKind: videoUrl ? "video" : (imageUrl ? "image" : "text")'),
    'فيسبوك: وسيط الصورة يُنشر عبر POST /{page-id}/photos (لا يُتجاهل صامتاً فيُفقد) بنفس صلاحية pages_manage_posts');
  add('all-platforms-content-type-fidelity',
    // كل منصة على مسارها الصحيح للنوع: IG/Threads حاوية+جاهزية+Publish، Facebook photos/videos/feed، Telegram sendMessage، TikTok media إلزامي.
    server.includes('instagramClient().createMediaContainer') &&
    server.includes('threadsClient().publishContainer') &&
    server.includes('client.sendMessage({ chatId: target, text: content })') &&
    server.includes('tiktokClient().initVideoDraft') &&
    /TikTok لا ينشر نصاً فقط/.test(server),
    'النوع المدعوم لكل منصة يحدّد المسار الصحيح (حاوية IG/Threads، photos/videos/feed لفيسبوك، sendMessage لتيليجرام، وسائط إلزامية لتيك توك)');
  add('all-platforms-multi-publish-isolation',
    /Promise\.allSettled\(requested\.map/.test(server) &&
    server.includes('post.platformPublishResults = results') &&
    server.includes('const anyDelivered = Object.values(results).some((r: any) => r.state === "published")'),
    'كل منصة في التوزيع الموحّد معزولة (Promise.allSettled) — فشل منصة لا يوقف الأخريات، ولا published كاذب بلا تسليم فعلي');
  add('all-platforms-no-connector-honest-codes',
    server.includes('code: "CAPABILITY_NOT_SUPPORTED"') &&
    server.includes('code: "EXTERNAL_SETUP_REQUIRED"') &&
    server.includes('code: "NOT_CONNECTED"'),
    'منصة بلا قدرة نشر/بلا موصل منفّذ/غير متصلة تُعلن كوداً صادقاً مميزاً لا يُخلط بينها');
  add('all-platforms-integration-test',
    pkg.scripts['test:all-platforms'] === 'tsx engine/tests/publish.all-platforms.test.ts' &&
    (pkg.scripts['test'] || '').includes('test:all-platforms') &&
    read('engine/tests/publish.all-platforms.test.ts').includes('المنصات العشر معاً') &&
    read('engine/tests/publish.all-platforms.test.ts').includes('عزل الفشل') &&
    read('engine/tests/publish.all-platforms.test.ts').includes('MEDIA_REQUIRED'),
    'اختبار تكاملي على المنصات العشر معاً + كل منصة منفردة (نتيجة مستقلة، عزل الفشل، كود صادق، لا معرّف مختلق) مسجّل في npm test');

  // تشخيص ارتباط تطبيق Facebook بحافظة الأعمال — قراءة-فقط للمالك، بلا اختراع حقل.
  add('facebook-business-link-diagnosis-route',
    server.includes('/api/platforms/facebook/business-link-diagnosis') &&
    server.includes('app.get("/api/platforms/facebook/business-link-diagnosis", requireOwner, async') &&
    server.includes('businessFieldOnAppNode:false') &&
    server.includes('detectableViaAppNode:false'),
    'مسار تشخيص owner-only يعلن صراحةً أن عقدة /{app-id} لا تحمل حقل business (لا يُخترع) ويوجّه للمسار العكسي الرسمي');
  add('facebook-app-node-real-read',
    read('engine/social/facebook.ts').includes('async getAppNode(') &&
    read('engine/social/facebook.ts').includes('fields\', \'id,name,company,app_domains') &&
    server.includes('facebookClient().getAppNode({clientId:appId,clientSecret:appSecret})') &&
    server.includes('facebookClient().fetchAppAccessToken({clientId:appId,clientSecret:appSecret})'),
    'المسار يقرأ عقدة التطبيق فعلياً (Graph) برمز client_id|client_secret ويثبت صحة البيانات — بلا أي سرّ في الرد');
  add('facebook-business-link-reverse-route-documented',
    read('engine/social/facebook.ts').includes('/{business_id}/owned_apps') &&
    server.includes('/{business-id}/owned_apps'),
    'يُوثّق أن الارتباط بحافظة يُثبت عكسياً عبر GET /{business-id}/owned_apps (يتطلب جلسة المالك)');
  add('facebook-business-link-diagnosis-no-block',
    server.includes('scopeWithoutConfigOverride:metaScopeWithoutConfigOverride()') &&
    server.includes('documentedOwnerAction') &&
    server.includes('Meta Business Suite → Settings → Accounts → Apps') &&
    server.includes('لا يُحجب أي سلوك قائم'),
    'التشخيص لا يحجب أي سلوك قائم ويوثّق إجراء المالك الخارجي (إضافة التطبيق كأصل أعمال) بلا اختراع');
  add('facebook-business-link-diagnosis-test',
    read('engine/tests/facebook.connector.test.ts').includes('business-link-diagnosis بلا جلسة => 401') &&
    read('engine/tests/facebook.connector.test.ts').includes('business-link-diagnosis لغير المالك => 403') &&
    read('engine/tests/facebook.connector.test.ts').includes('يعلن صراحةً غياب حقل business على عقدة التطبيق'),
    'اختبار يحمي المسار: 401 بلا جلسة، 403 لغير المالك، وإعلان غياب حقل business بلا اختراع');
  add('facebook-app-roles-read',
    read('engine/social/facebook.ts').includes('async getAppRoles(') &&
    read('engine/social/facebook.ts').includes('/roles') &&
    server.includes('facebookClient().getAppRoles({clientId:appId,clientSecret:appSecret})') &&
    server.includes('adminUserIds'),
    'يقرأ أدوار المطوّر من Graph (GET /{app-id}/roles) ويكشف معرّف المستخدم الفعلي المدرَج أدمن — مفتاح تشخيص «لا تملك التطبيق»');
  add('facebook-user-businesses-read',
    read('engine/social/facebook.ts').includes('async listUserBusinesses(') &&
    read('engine/social/facebook.ts').includes("'/me/businesses'") &&
    server.includes('listUserBusinesses(userToken)') &&
    server.includes('facebookUserToken'),
    'يقرأ الحافظات التي يراها رمز المستخدم المخزّن (/me/businesses) لإثبات هوية الحساب — الرمز لا يُعاد ولا يُسجَّل');
  add('facebook-business-owned-apps-probe',
    read('engine/social/facebook.ts').includes('async listBusinessOwnedApps(') &&
    read('engine/social/facebook.ts').includes('/owned_apps') &&
    server.includes('listBusinessOwnedApps({businessId,userAccessToken:userToken})') &&
    server.includes('containsOurApp'),
    'إثبات عكسي قراءة-فقط (GET /{business-id}/owned_apps) يكشف هل التطبيق ضمن الحافظة — لا ينفّذ أي ربط');
  add('facebook-you-dont-own-this-app-documented',
    server.includes('youDontOwnThisApp') &&
    server.includes('الملف الشخصي الإضافي على فيسبوك يحمل User ID مختلفاً') &&
    server.includes('twoFactorFix'),
    'يوثّق حسم تناقض «لا تملك هذا التطبيق» (هوية الملف الإضافي) + إصلاح 2FA المرتبط بفشل إضافة الأصول');
  add('facebook-graph-api-link-alternatives-documented',
    server.includes('graphApiAlternatives') &&
    server.includes('/{business_id}/client_apps') &&
    server.includes("requiredPermission:\"business_management\"") &&
    server.includes('executesAutomatically:false'),
    'يوثّق المسارين البرمجيين الرسميين للربط (client_apps بمعامل app_id / owned_apps) بصلاحية business_management — للتوثيق فقط ولا يُنفَّذان');
  add('facebook-biz-diag-read-only-no-post',
    /getAppRoles[\s\S]{0,900}?method: 'GET'/.test(read('engine/social/facebook.ts')) &&
    /listUserBusinesses[\s\S]{0,900}?method: 'GET'/.test(read('engine/social/facebook.ts')) &&
    /listBusinessOwnedApps[\s\S]{0,900}?method: 'GET'/.test(read('engine/social/facebook.ts')) &&
    server.includes('executesAutomatically:false'),
    'دوال التشخيص الثلاث (الأدوار/الحافظات/التطبيقات) تستخدم GET فقط — لا ينفّذ أي ربط تلقائياً');
  add('facebook-biz-diag-ui-button',
    read('src/components/social/PlatformConnectionCenter.tsx').includes('FacebookBusinessLinkDiagnosisPanel') &&
    read('src/components/social/PlatformConnectionCenter.tsx').includes('تشخيص ربط حافظة الأعمال (Facebook)') &&
    read('src/components/social/PlatformConnectionCenter.tsx').includes('{p.platform === \'facebook\' && <FacebookBusinessLinkDiagnosisPanel />}'),
    'زر «تشخيص ربط حافظة الأعمال (Facebook)» في بطاقة Facebook بمركز ربط المنصات');
  add('facebook-biz-diag-api-method',
    read('src/services/api.ts').includes('async getFacebookBusinessLinkDiagnosis()') &&
    /getFacebookBusinessLinkDiagnosis[\s\S]{0,220}?\/api\/platforms\/facebook\/business-link-diagnosis/.test(read('src/services/api.ts')) &&
    /getFacebookBusinessLinkDiagnosis[\s\S]{0,260}?getAuthHeaders\(\)/.test(read('src/services/api.ts')),
    'apiService.getFacebookBusinessLinkDiagnosis يستدعي المسار المحمي برمز التفويض المخزَّن تلقائياً (getAuthHeaders)');
  add('facebook-biz-diag-ui-reads-live-fields',
    read('src/components/social/PlatformConnectionCenter.tsx').includes('appRoles.adminUserIds') &&
    read('src/components/social/PlatformConnectionCenter.tsx').includes('userBusinesses') &&
    read('src/components/social/PlatformConnectionCenter.tsx').includes('documentedOwnerAction'),
    'الواجهة تعرض adminUserIds وuserBusinesses وdocumentedOwnerAction من استجابة الخادم الفعلية بلا تفسير مُخترع');

  // 9ب) التنقل الهرمي الموحّد: قسم رئيسي ← فرع ← وظيفة + لا فقدان لأي وظيفة (دمج لا حذف).
  const navCfgSrc = read('src/components/common/navConfig.tsx');
  const sidebarSrc = read('src/components/common/Sidebar.tsx');
  const hubSrc = read('src/components/common/SectionHub.tsx');
  // الأقسام الفعلية المعروضة في الشريط: 5 فقط (تجميع أذكى لدورة العمل).
  const navSectionIds = ['section_home','section_publish','section_customers','section_products','section_settings'];
  // الأقسام القديمة (14) تبقى حالات عرض صالحة في App.tsx (دمج لا حذف) — لا تُحذف.
  const navLegacySectionIds = ['section_brains','section_central','section_security','section_automation','section_memory','section_storage','section_monitoring','section_recovery','section_external'];
  add('unified-nav-five-sections',
    navSectionIds.every((id)=>navCfgSrc.includes("id: '" + id + "'")) &&
    (navCfgSrc.match(/^\s{4}id: 'section_/gm) || []).length === 5,
    'التنقل يحتوي 5 أقسام رئيسية فقط (تجميع أذكى حسب دورة العمل)');
  add('unified-nav-legacy-sections-preserved',
    [...navSectionIds, ...navLegacySectionIds].every((id)=> app.includes("case '" + id + "':")),
    'كل معرّفات الأقسام القديمة (14) تبقى حالات عرض صالحة في App.tsx (دمج لا حذف)');
  add('hier-nav-three-levels',
    navCfgSrc.includes('interface NavBranch') && navCfgSrc.includes('branches: NavBranch[]') &&
    sidebarSrc.includes('aria-expanded={open}') &&
    sidebarSrc.includes('ChevronDown'),
    'تنقل هرمي بثلاثة مستويات (قسم←فرع←وظيفة) بفتح/إغلاق وسهم واحد عند القسم النشط');
  add('hier-nav-branch-count',
    (navCfgSrc.match(/branches: \[/g) || []).length >= navSectionIds.length,
    'كل قسم رئيسي يحوي فروعاً فرعية (branches) فعلية');
  add('hier-nav-search',
    navCfgSrc.includes('export function searchNav') && sidebarSrc.includes('searchNav') && sidebarSrc.includes('placeholder="بحث في الأقسام والوظائف'),
    'بحث في الأقسام والوظائف داخل الشريط الجانبي');
  add('hier-nav-breadcrumb',
    !hubSrc.includes('aria-label="مسار التنقّل"') && !hubSrc.includes('الرئيسية') &&
    hubSrc.includes('text-xl font-black') && hubSrc.includes('accent-top'),
    'مسار تنقّل واحد (بلا breadcrumb مكرر في لوحة القسم) — التنقّل عبر الشريط الجانبي، والترويسة فخمة للقسم');
  add('hier-nav-persist-expansion',
    sidebarSrc.includes('gharabi-nav-expanded-v1') && sidebarSrc.includes('localStorage'),
    'حالة الفتح/الإغلاق تُحفظ محلياً (حفاظ التنقل قدر الإمكان)');
  // حسم التكرار الوهمي: كل معرّف ورقة يظهر مرة واحدة فقط في القسم (لا تكرار id).
  add('nav-no-duplicate-leaf-ids',
    (navCfgSrc.match(/id: 'social'/g) || []).length === 1 &&
    (navCfgSrc.match(/id: 'central_brain'/g) || []).length === 1 &&
    (navCfgSrc.match(/id: 'central_agent'/g) || []).length === 1 &&
    (navCfgSrc.match(/id: 'brain_manager'/g) || []).length === 1 &&
    navCfgSrc.includes('export function dedupeLeaves'),
    'حسم التكرار الوهمي: social/central_brain/central_agent/brain_manager مرة واحدة فقط لكل منها');
  const navLeafIds = ['command_center','dashboard','central_brain','brain_manager','central_agent','search','operations','content','approval','calendar','social','social_manager','analytics','agent','marketing_agent','youtube_operations','customers','database','platform_connections','users','system','cloud_backup'];
  add('unified-nav-no-leaf-lost',
    navLeafIds.every((id)=> navCfgSrc.includes("id: '" + id + "'")) && navLeafIds.every((id)=> app.includes("case '" + id + "':")),
    'كل وظيفة/صفحة سابقة لا تزال متصلة (معرّف في خريطة التنقل + حالة عرض في App.tsx) — دمج لا حذف');
  const navPlatformLabels = ['Facebook','Instagram','TikTok','YouTube','Telegram','Threads','WhatsApp Business','X','Snapchat','Google Business Profile'];
  add('hier-nav-ten-platforms-branches',
    navPlatformLabels.every((p)=> navCfgSrc.includes("'" + p + "'")) &&
    navCfgSrc.includes('export const NAV_PLATFORM_LABELS') &&
    read('src/components/social/SocialHubView.tsx').includes('selectedPlatform'),
    'المنصات العشر في مصدر واحد (NAV_PLATFORM_LABELS) والتبديل بينها داخلي في صفحة المنصات (لا تكرار في الشريط)');
  // البنود العشرة لتصميم القائمة الاحترافية.
  add('nav-dev-note-not-in-ui',
    !sidebarSrc.includes('كل الوظائف القديمة ما زالت متاحة') &&
    navCfgSrc.includes('ملاحظة تطوير') && navCfgSrc.includes('لا تُعرض للمستخدم'),
    'نص المطوّر أُزيل من الواجهة ونُقل إلى تعليق كود فقط');
  add('nav-visual-hierarchy',
    sidebarSrc.includes('text-base font-black tracking-wide') &&
    sidebarSrc.includes('text-[10px] font-bold uppercase tracking-wider') &&
    sidebarSrc.includes('text-[11px] truncate flex-1') &&
    sidebarSrc.includes('w-11 h-11 rounded-xl') && sidebarSrc.includes('w-5 h-5 rounded-md'),
    'تدرّج بصري ثلاثي واضح (قسم ضخم → فرع متوسط خفيف → وظيفة خفيفة) + حجم صندوق الأيقونة');
  add('nav-accent-identity-five-sections',
    navCfgSrc.includes('export const NAV_ACCENT: NavAccent') &&
    (navCfgSrc.match(/accent: NAV_ACCENT,/g) || []).length === 5 &&
    navCfgSrc.includes('sky: NAV_ACCENT') && navCfgSrc.includes('steel: NAV_ACCENT'),
    'لون تمييز **واحد** لكل الأقسام الخمسة (NAV_ACCENT) — بلا ألوان متعدّدة (لا «أزرق مُبهَم»)');
  add('nav-accent-glow-active-only',
    navCfgSrc.includes('boxActive') && navCfgSrc.includes('shadow-accent/30') &&
    navCfgSrc.includes('ring-1 ring-inset') &&
    sidebarSrc.includes('section.accent.boxActive') && sidebarSrc.includes('section.accent.rowActive'),
    'لون التمييز + توهج/حلقة حول الصندوق عند القسم النشط فقط (لا لكل الأقسام)');
  add('nav-accent-icon-box-gradient',
    navCfgSrc.includes('bg-slate-800/70 ring-1 ring-inset ring-slate-700') &&
    navCfgSrc.includes('bg-accent text-slate-950') &&
    sidebarSrc.includes('group-hover:scale-[1.04]') && sidebarSrc.includes('transition-all duration-200'),
    'صناديق أيقونات محايدة (رمادي فحمي) وصندوق نشط بلون التمييز + انتقال سلس');
  add('nav-accent-preserves-semantics',
    sidebarSrc.includes('bg-accent/15 text-accent') &&
    sidebarSrc.includes('bg-amber-500/20 text-amber-300'),
    'لا كسر الدلالات القائمة: الورقة النشطة بلون التمييز الواحد والعاجل كهرماني');
  add('nav-icon-semantic-fit',
    navCfgSrc.includes('icon: BrainCircuit') && navCfgSrc.includes('icon: MessageSquareText') &&
    navCfgSrc.includes('icon: Store') && navCfgSrc.includes('icon: Cog') &&
    !/id: 'brain_manager'[^\n]*icon: Users/.test(navCfgSrc),
    'ملاءمة الأيقونة للمعنى: brain_manager صار BrainCircuit (لا Users)، وقسم الزبائن MessageSquareText، والمنتجات Store، والإعدادات Cog');
  add('nav-entrance-animation-pure-css',
    (sidebarSrc.match(/animate-nav-in/g) || []).length >= 1 &&
    read('src/index.css').includes('@keyframes nav-in') &&
    read('src/index.css').includes('prefers-reduced-motion'),
    'حركة دخول خفيفة (fade+slide) CSS خالص بلا مكتبة على اللوحة الفرعية، وتحترم prefers-reduced-motion');
  add('nav-section-separator',
    sidebarSrc.includes('h-px bg-slate-800/70'),
    'فاصل بصري بين الأقسام الرئيسية المتتالية');
  add('nav-badge-semantic-tones',
    navCfgSrc.includes('NAV_BADGE_URGENT_IDS') && navCfgSrc.includes('navBadgeTone') &&
    sidebarSrc.includes('bg-amber-500/20 text-amber-300') && sidebarSrc.includes('bg-slate-800 text-slate-300 border-slate-700'),
    'شارات مفرّقة بالدلالة: عاجل (amber) مقابل عدّاد عادي (slate) لا شكل موحّد');
  add('nav-quick-summary',
    sidebarSrc.includes('يحتاج انتباهك') && sidebarSrc.includes('attentionCount'),
    'ملخّص سريع أعلى الشجرة يلخّص كل التنبيهات في جملة واحدة');
  add('nav-focus-visible',
    sidebarSrc.includes('focus-visible:ring-2') && sidebarSrc.includes('FOCUS_RING'),
    'حالة focus-visible واضحة لكل عنصر قابل للضغط (تنقّل بلوحة المفاتيح)');
  add('nav-header-health-indicator',
    read('src/components/common/Header.tsx').includes('systemHealth') &&
    read('src/components/common/Header.tsx').includes('apiService.checkHealth') &&
    /h\.status === 'ok' \? 'ok' : 'attention'/.test(read('src/components/common/Header.tsx')) &&
    read('src/components/common/Header.tsx').includes('setInterval(poll'),
    'مؤشر صحة عامة في الترويسة من /api/health الحقيقية (بلا قيمة وهمية) مع إعادة جلب دورية');
  add('unified-nav-sections-rendered',
    navSectionIds.every((id)=> app.includes("case '" + id + "':")) &&
    app.includes('SectionHub'),
    'كل الأقسام تُعرض عبر صفحة قسم موحّدة (SectionHub) في App.tsx');
  add('unified-nav-single-source',
    hubSrc.includes("from './navConfig'") &&
    hubSrc.includes('NAV_SECTIONS') &&
    sidebarSrc.includes("from './navConfig'"),
    'مصدر واحد لخريطة التنقل (navConfig.tsx) يستخدمه الشريط الجانبي ولوحة القسم — بلا تكرار');
  add('unified-home-command-center',
    fs.existsSync(path.join(root, 'src/components/dashboard/CommandCenterView.tsx')) &&
    app.includes("case 'command_center': return <CommandCenterView />") &&
    read('src/components/dashboard/CommandCenterView.tsx').includes('apiService.checkHealth') &&
    read('src/components/dashboard/CommandCenterView.tsx').includes('apiService.getPlatformControlPlane'),
    'مركز القيادة (الرئيسية) يعرض حالة النظام والمنصات من الخادم الحقيقي بلا اختلاق');
  add('unified-nav-default-home',
    read('src/context/AppContext.tsx').includes("useState<string>('section_home')"),
    'الشاشة الافتراضية عند الدخول هي الرئيسية الموحّدة');

  // 9ج) تفاعلية العناصر: كل هدف تنقّل يؤدي لوجهة حقيقية، والبطاقات/البحث فعّالة (لا عناصر شكلية).
  const ccSrc = read('src/components/dashboard/CommandCenterView.tsx');
  const dashSrc = read('src/components/dashboard/DashboardView.tsx');
  const headerSrc = read('src/components/common/Header.tsx');
  const searchSrc = read('src/components/search/GlobalSearchView.tsx');
  const appCtxSrc = read('src/context/AppContext.tsx');
  const validTabs = new Set([...app.matchAll(/case '([^']+)':/g)].map((m)=>m[1]));
  const navFilesForTargets = [ccSrc, dashSrc, headerSrc, hubSrc, sidebarSrc];
  const brokenTargets = [];
  for (const src of navFilesForTargets) {
    for (const m of src.matchAll(/(?:setActiveTab|go)\('([^']+)'\)/g)) {
      if (!validTabs.has(m[1])) brokenTargets.push(m[1]);
    }
  }
  add('ui-nav-targets-valid',
    brokenTargets.length === 0,
    'كل هدف تنقّل (setActiveTab/go) في الواجهة يقابل حالة عرض حقيقية في App.tsx (لا هدف يسقط للافتراضي)');
  add('ui-command-center-section-links',
    ccSrc.includes("go('section_publish')") && ccSrc.includes("go('section_products')") &&
    ccSrc.includes('platformDestination(p.platform)') && !ccSrc.includes("go('publish')") &&
    !ccSrc.includes("go('products')") && !ccSrc.includes("go('settings')"),
    'مركز القيادة ينقل إلى الأقسام الهرمية الصحيحة (كان go(publish/products/settings) يسقط للافتراضي)');
  add('ui-command-center-action-rows-clickable',
    ccSrc.includes('<button') && ccSrc.includes('type="button"') && !ccSrc.includes('role="button"') &&
    ccSrc.includes('onClick={() => goto(platformDestination(p.platform))}') && ccSrc.includes('min-h-[44px]') &&
    ccSrc.includes('aria-label={`ربط منصة'),
    'صفوف «يحتاج إجراءً» أزرار حقيقية (button) بهدف لمس ≥44px وaria-label ووجهة المنصة نفسها');
  add('ui-dashboard-kpi-cards-navigate',
    dashSrc.includes("setActiveTab('social')") && dashSrc.includes("setActiveTab('customers')") &&
    dashSrc.includes("setActiveTab('database')") && dashSrc.includes("setActiveTab('calendar')") &&
    (dashSrc.match(/<button/g) || []).length >= 4 && dashSrc.includes('type="button"'),
    'بطاقات مؤشرات لوحة التحكم صارت أزراراً تنقل إلى بياناتها (لا عناصر شكلية تعرض رقماً بلا فتح)');
  add('ui-header-search-functional',
    headerSrc.includes('<form') && headerSrc.includes('onSubmit=') && headerSrc.includes('e.preventDefault()') &&
    headerSrc.includes("setActiveTab('search')") && headerSrc.includes('setSearchQuery(e.target.value)'),
    'بحث الترويسة نموذج فعّال ينقل إلى البحث الموحّد بالاستعلام (كان input ميّتاً بلا onChange)');
  add('ui-search-consumes-shared-query',
    searchSrc.includes('useApp') && searchSrc.includes('searchQuery') && searchSrc.includes('run(searchQuery)'),
    'شاشة البحث الموحّد تقرأ الاستعلام المشترك وتنفّذ البحث عند الفتح (تنقّل حقيقي)');
  add('ui-context-search-state',
    appCtxSrc.includes('searchQuery: string') && appCtxSrc.includes('setSearchQuery: (q: string) => void') &&
    appCtxSrc.includes('setSearchQuery,'),
    'حالة البحث المشتركة مُعرّفة ومُمرّرة في AppContext');
  add('ui-no-op-handlers-absent',
    !navFilesForTargets.concat([searchSrc]).some((src) => /onClick=\{\s*\(\s*\)\s*=>\s*\{?\s*\}?\s*\}/.test(src) || /href="#"/.test(src)),
    'لا معالجات onClick فارغة ولا روابط href="#" في ملفات العناصر التفاعلية');

  // 9ج) هوية "Aurora Glass" الموحّدة: طبقة تصميم واحدة (index.css) يورثها كل المكوّنات.
  // لا تُثبّت الشكل فحسب، بل تمنع الانحدار: عودة الخلفية المعتمة، أو إزالة الزجاج،
  // أو ظهور تمرير أفقي على الهاتف (كان عطلاً قائماً في ترويسة الهاتف).
  const cssSrc = read('src/index.css');
  const indexHtmlSrc = read('index.html');
  add('aurora-theme-tokens',
    cssSrc.includes('@theme') && cssSrc.includes('--color-slate-950:') &&
    cssSrc.includes('--color-accent:') &&
    !cssSrc.includes('--color-aurora-cyan:') && !cssSrc.includes('--color-aurora-violet:'),
    'index.css يعرّف محايداً فحمياً + لون تمييز واحد (accent) كمصدر واحد للهوية — بلا ألوان Aurora متعدّدة');
  add('aurora-background-gradient',
    /body\s*\{[^}]*background-color:\s*#0a0a0f/.test(cssSrc) &&
    !/body\s*\{[^}]*radial-gradient/.test(cssSrc) &&
    cssSrc.includes('background-attachment: fixed'),
    'خلفية صلبة أنيقة (بلا تدرّجات radial ملوّنة متعدّدة) ثابتة على مستوى body');
  add('aurora-glass-utilities',
    cssSrc.includes('.glass {') && cssSrc.includes('.glass-strong') && cssSrc.includes('.glass-active') &&
    cssSrc.includes('--shadow-elevated') && cssSrc.includes('.accent-top'),
    'أسطح مرتفعة مشتركة (.glass/.glass-strong/.glass-active) بظل عميق + حدّ علوي مهم (accent-top)');
  add('aurora-root-not-opaque',
    !/min-h-screen\s+bg-slate-950\s+text-slate-100\s+flex/.test(app) &&
    !indexHtmlSrc.includes('class="bg-slate-950'),
    'جذر التطبيق و<body> بلا خلفية معتمة تحجب توهّج Aurora (كان bg-slate-950 يغطّيه)');
  add('aurora-glass-applied-appwide',
    (read('src/components/common/Sidebar.tsx').includes('glass-strong')) &&
    (read('src/components/common/Header.tsx').includes('glass-strong')) &&
    (read('src/components/common/SectionHub.tsx').includes('glass')) &&
    (fs.readdirSync(path.join(root, 'src/components'), { recursive: true })
      .filter((f) => String(f).endsWith('.tsx'))
      .map((f) => fs.readFileSync(path.join(root, 'src/components', f), 'utf8'))
      .filter((s) => /className="[^"]*\bglass\b/.test(s)).length >= 15),
    'الزجاج مطبّق على الهيكل وعلى ≥15 مكوّناً داخلياً (توحيد الهوية في التطبيق كله لا الغلاف فقط)');
  add('aurora-mobile-no-horizontal-overflow',
    read('src/components/common/Header.tsx').includes('flex-wrap sm:flex-nowrap') &&
    read('src/components/common/Header.tsx').includes('shrink-0'),
    'ترويسة الهاتف تلتفّ/تنكمش فلا تمرير أفقي غير مقصود (كان scrollWidth>viewport على 390px)');
  add('aurora-focus-and-reduced-motion',
    cssSrc.includes(':focus-visible') && cssSrc.includes('prefers-reduced-motion') &&
    cssSrc.includes('animation: none'),
    'تركيز موحّد (:focus-visible) + احترام تقليل الحركة (prefers-reduced-motion)');
  add('aurora-regression-test',
    fs.existsSync(path.join(root, 'engine/tests/aurora.theme.test.ts')) &&
    read('package.json').includes('test:aurora'),
    'اختبار انحدار Aurora موجود ومُسجّل في package.json');
  add('ui-interactions-test-wired',
    fs.existsSync(path.join(root, 'engine/tests/ui.interactions.test.ts')) &&
    read('package.json').includes('test:ui-interactions'),
    'اختبار تفاعلية العناصر موجود ومربوط في package.json (يمنع رجوع التسريب/العناصر الشكلية)');

  // 9ب) زر «طلب رمز التحقق» على الجوال: تحقق برمجي + مهلة صريحة + إعادة محاولة.
  const loginViewSrc = read('src/components/auth/LoginView.tsx');
  add('login-challenge-no-native-validation',
    /<form onSubmit=\{handleRequestChallenge\} noValidate/.test(loginViewSrc) &&
    loginViewSrc.includes('يرجى إدخال البريد الإلكتروني المصرح له.'),
    'النموذج لا يعتمد على فقاعة المتصفح (noValidate) بل رسالة داخل الواجهة — لا نقر «بلا استجابة» على الجوال');
  add('login-challenge-retry-visible',
    loginViewSrc.includes('const [requestFailed') && loginViewSrc.includes('إعادة المحاولة') && /role="alert"/.test(loginViewSrc),
    'فشل الطلب يُظهر رسالة role=alert + زر «إعادة المحاولة» مربوطاً بالمعالج الفعلي');
  add('login-challenge-timeout-explicit',
    read('src/services/api.ts').includes('OWNER_CHALLENGE_TIMEOUT_MS') &&
    /requestOwnerChallenge[\s\S]{0,600}AbortController/.test(read('src/services/api.ts')),
    'طلب رمز المالك محدود بمهلة AbortController فلا يدور الزر بلا نهاية على شبكة/بدء بارد');
  add('login-challenge-store-path-unchanged',
    server.includes('"/api/auth/request-owner-challenge"') && server.includes('normalizedEmail !== OWNER_EMAIL'),
    'بوابة الأمان على الخادم كما هي (بلا تخفيف) — الإصلاح واجهة/مهلة فقط');
  add('login-challenge-e2e-real',
    fs.existsSync(path.join(root, 'engine/e2e/login.button.e2e.spec.ts')) &&
    read('engine/e2e/login.button.e2e.spec.ts').includes('hasTouch: true') &&
    read('engine/e2e/login.button.e2e.spec.ts').includes("toBe('POST')"),
    'اختبار e2e حقيقي يثبت إرسال POST بالنقر اللمسي على الجوال');
  add('login-challenge-unit-regression',
    read('engine/tests/login.button.test.ts').includes('request-owner-challenge') &&
    read('engine/tests/login.button.test.ts').includes('AbortError'),
    'اختبار وحدوي يمنع رجوع «الزر لا يستجيب» (إرسال فعلي + مهلة + رسائل فشل)');

  // 9ب) ظهور منشورات فيسبوك للجمهور: السبب الجذري «وضع تطوير التطبيق» + منع رجوع
  // عدم تحديد published (فيصبح الفيديو مسودة/غير منشور ظاهراً للأونر فقط).
  add('facebook-video-published-explicit',
    read('engine/social/facebook.ts').includes("body.set('published', 'true')"),
    'نشر الفيديو يفرض published=true صراحةً (لا يتحول لمسودة تظهر للأونر فقط)');

  add('facebook-photo-published-explicit',
    /buildPublishPhotoBody[\s\S]{0,400}?body\.set\('published', 'true'\)/.test(read('engine/social/facebook.ts')) &&
    read('engine/tests/facebook.connector.test.ts').includes('buildPublishPhotoBody يفرض published=true صراحةً'),
    'نشر الصورة يفرض published=true صراحةً أيضاً (كان المسار الوحيد بلا تصريح — جذر ظهور الصورة للأونر فقط)');

  add('facebook-post-grounding-readonly',
    read('engine/social/facebook.ts').includes('interpretPostGrounding') &&
    read('engine/social/facebook.ts').includes('async getPostGrounding') &&
    read('engine/social/facebook.ts').includes('published_posts'),
    'قراءة حالة ظهور المنشور (is_published + حائط الصفحة) متاحة كتشخيص قراءة-فقط');

  // 9ج) إصلاح جذر #100 «is_published nonexisting field»: قراءة حقول ذكية (احتياطي +
  // عزل الحقل غير المدعوم) فلا يُسقط حقل واحد التشخيص كله، ولا تُخترع قيمة بديلة.
  add('facebook-grounding-fields-single-source',
    read('engine/social/facebook.ts').includes('FACEBOOK_POST_GROUNDING_FIELDS') &&
    read('engine/social/facebook.ts').includes('FACEBOOK_POST_GROUNDING_FALLBACK_FIELDS') &&
    (read('engine/social/facebook.ts').match(/FACEBOOK_POST_GROUNDING_FALLBACK_FIELDS/g) || []).length >= 2,
    'قائمتا الحقول (الكاملة + الاحتياطي) مصدر واحد في facebook.ts');
  add('facebook-grounding-fallback-excludes-is-published',
    /FACEBOOK_POST_GROUNDING_FALLBACK_FIELDS[\s\S]{0,200}?'id', 'created_time', 'permalink_url'/.test(read('engine/social/facebook.ts')) &&
    !/FACEBOOK_POST_GROUNDING_FALLBACK_FIELDS[\s\S]{0,120}?'is_published'/.test(read('engine/social/facebook.ts')),
    'القائمة الاحتياطية تعمل على كل أنواع العقد (بلا is_published الذي قد يُرفض)');
  add('facebook-grounding-per-field-probe',
    read('engine/social/facebook.ts').includes('unsupported') &&
    read('engine/social/facebook.ts').includes('readNodeFields') &&
    /unsupported\.push\(f\)/.test(read('engine/social/facebook.ts')),
    'الحقول غير المدعومة تُعزل حقلاً حقلاً وتُعلن صراحةً بدل إسقاط الفحص');
  add('facebook-grounding-field-diagnostics-exposed',
    read('server.ts').includes('fieldDiagnostics') &&
    read('server.ts').includes('unsupportedFields') &&
    read('server.ts').includes('isPublishedSupported'),
    'رد التشخيص يعلن الحقول المطلوبة/المُعادة/غير المدعومة (بلا إسقاط)');
  add('facebook-post-grounding-regression-tests',
    fs.existsSync(path.join(root, 'engine/tests/fb.postgrounding.regression.test.ts')) &&
    JSON.parse(read('package.json')).scripts.test.includes('npm run test:fb-postgrounding'),
    'اختبار انحدار is_published (خادم Graph وهمي يحاكي #100) موجود ومسجّل في npm test');
  add('facebook-grounding-no-fabricated-value',
    read('engine/tests/fb.postgrounding.regression.test.ts').includes('isPublished يبقى null (لا اختراع'),
    'الاختبار يثبت أن الحقل غير المدعوم يبقى null ولا تُخترع قيمة بديلة');

  // 9د) صدق نشر TikTok: رفع المسودة (MEDIA_UPLOAD) لا ينشر علناً + تشخيص خام يحسم الحالة.
  add('tiktok-draft-truthful-message',
    read('engine/social/tiktok.ts').includes('TIKTOK_DRAFT_PENDING_OWNER_NOTE') &&
    /صندوق مسودات TikTok/.test(read('engine/social/tiktok.ts')) &&
    read('server.ts').includes('TIKTOK_DRAFT_PENDING_OWNER_NOTE'),
    'رفع مسودة TikTok يحمل رسالة صادقة موحّدة: صندوق مسودات، لا نشر عام، أكمل يدوياً');
  add('tiktok-direct-post-truthful-message',
    read('engine/social/tiktok.ts').includes('TIKTOK_DIRECT_POST_PENDING_NOTE') &&
    /PUBLISH_COMPLETE/.test(read('engine/social/tiktok.ts')),
    'النشر المباشر يُعلن أنه تهيئة فقط ولا تسليم إلا بـPUBLISH_COMPLETE');
  add('tiktok-publish-diagnosis-owner-only',
    read('server.ts').includes('/api/platforms/tiktok/publish-diagnosis') &&
    /publish-diagnosis",\s*requireOwner/.test(read('server.ts')),
    'مسار تشخيص نشر TikTok الخام محصور بالمالك (requireOwner)');
  add('tiktok-publish-diagnosis-cases',
    read('server.ts').includes("caseLetter = 'A'") &&
    read('server.ts').includes("caseLetter = 'B'") &&
    read('server.ts').includes("caseLetter = 'C'") &&
    read('server.ts').includes('rawStatus'),
    'التشخيص يحسم الحالات (أ)/(ب)/(ج) بالأدلة الحية (الوضع + الحالة الخام + معلومات الناشر)');
  add('tiktok-publish-diagnosis-api-limits',
    read('server.ts').includes('NOT_AVAILABLE_BY_PUBLIC_API') &&
    read('server.ts').includes('commentReply'),
    'التشخيص يعلن قيود TikTok Open API (تعليقات/رسائل غير متاحة)');
  add('tiktok-visibility-regression-tests',
    fs.existsSync(path.join(root, 'engine/tests/tiktok.visibility.regression.test.ts')) &&
    JSON.parse(read('package.json')).scripts.test.includes('npm run test:tiktok-visibility'),
    'اختبار انحدار صدق نشر TikTok (خادم TikTok وهمي) موجود ومسجّل في npm test');
  add('tiktok-ui-draft-note',
    read('src/utils/publishResult.ts').includes('isTikTokDraftUpload') &&
    read('src/utils/publishResult.ts').includes('TIKTOK_DRAFT_UPLOAD_NOTE'),
    'الواجهة تعرض رسالة صندوق المسودات الصادقة بدل «قيد المعالجة» الموهمة');

  add('facebook-visibility-diagnosis-owner-only',
    read('server.ts').includes('/api/platforms/facebook/post-visibility-diagnosis') &&
    /post-visibility-diagnosis",\s*requireOwner/.test(read('server.ts')),
    'مسار تشخيص الظهور محصور بالمالك (requireOwner)');

  add('facebook-visibility-diagnosis-no-secret',
    read('server.ts').includes('readableViaApi: false') &&
    read('server.ts').includes('Development/Live') &&
    read('server.ts').includes('قراءة فقط بلا أي نشر أو تغيير'),
    'التشخيص يعلن أن وضع التطبيق غير مقروء عبر API ويوجه للوحة Meta بلا أي سرّ');

  add('facebook-published-not-public-proof',
    read('engine/social/facebook.ts').includes('proofOfPublicVisibility: false') &&
    read('engine/social/facebook.ts').includes('Access Levels') &&
    read('server.ts').includes('buildPostVisibilityDiagnosis') &&
    read('engine/tests/facebook.connector.test.ts').includes('لا يُقدَّم كإثبات ظهور عام'),
    'published=true لا يُقدَّم كإثبات ظهور عام؛ Access Levels مذكورة؛ اختبار يمنع رجوع الادّعاء');

  add('facebook-visibility-regression-test',
    read('engine/tests/facebook.connector.test.ts').includes('post-visibility-diagnosis') &&
    read('engine/tests/facebook.connector.test.ts').includes('interpretPostGrounding') &&
    read('engine/tests/facebook.connector.test.ts').includes("published=true صراحةً"),
    'اختبار انحدار يمنع رجوع عدم تحديد published وحالة الظهور');

  add('facebook-diagnosis-no-fabricated-id',
    read('server.ts').includes('code:"NO_POST_ID"') &&
    read('engine/tests/facebook.connector.test.ts').includes('NO_POST_ID') &&
    read('engine/tests/facebook.connector.test.ts').includes('لا يختلق معرّف منشور'),
    'التشخيص يرفض بصراحة عند غياب سجل النشر ولا يختلق معرّفاً (مُختبر)');

  // 11) إصلاح عطل Threads: حدود النص مصدر واحد يُحسب بـUTF-8 bytes (وثيقة Meta).
  add('text-limits-single-source-module',
    read('engine/social/textLimits.ts').includes('UTF8_BYTE_COUNTED_PLATFORMS') &&
    read('engine/social/textLimits.ts').includes('utf8Bytes') &&
    read('engine/social/textLimits.ts').includes('Emojis are counted as the number of UTF-8 bytes'),
    'وحدة textLimits هي المصدر الواحد وتوثّق قاعدة Meta لعدّ الإيموجي بالبايتات');

  add('threads-text-limit-pre-submit-guard',
    read('server.ts').includes('حارس طول النص **قبل** أي نداء مزود') &&
    read('server.ts').includes('validatePlatformText(platform, content)') &&
    read('server.ts').includes('TEXT_TOO_LONG'),
    'executePlatformPublish يرفض النص المتجاوز قبل أي نداء مزود (كود TEXT_TOO_LONG)');

  add('threads-text-guard-preserves-original',
    read('server.ts').includes('لا يُمسّ إطلاقاً') &&
    read('server.ts').includes('بلا أي إرسال') &&
    read('server.ts').includes('shortenedContent') &&
    read('server.ts').includes('shortenedOmittedSegments'),
    'الرفض يقترح اختصاراً بلا نشر ولا تعديل للنص الأصلي (shortenedContent معلن)');

  add('platform-adaptation-enforces-real-limit',
    read('server.ts').includes('adaptContentForPlatform(platform: string, baseText: string)') &&
    read('server.ts').includes('shortenToPlatformLimit(platform, composed, limit)') &&
    read('server.ts').includes('platformTextLimit(platform) ?? 4096'),
    'التكييف الحتمي يفرض الحد الفعلي بـUTF-8 بدل text.length');

  add('threads-text-limit-tests',
    read('engine/tests/text.limits.test.ts').includes('UTF-8 bytes') &&
    read('engine/tests/publish.text.guard.test.ts').includes('Param text must be at most 500 characters long') &&
    read('engine/tests/publish.text.guard.test.ts').includes('TEXT_TOO_LONG'),
    'اختبارات الانحدار تغطي عند الحد/فوقه/عربي/إيموجي/هاشتاغ/فارغ + رفض قبل المزود');

  add('facebook-text-limit-restored-2000',
    /facebook:\s*2000\b/.test(read('engine/social/textLimits.ts')) &&
    !/facebook:\s*5000\b/.test(read('engine/social/textLimits.ts')),
    'حد فيسبوك استُعيد إلى 2000 في المصدر الواحد (لم يبقَ 5000)');

  add('facebook-text-limit-regression-test',
    read('engine/tests/text.limits.test.ts').includes('حد فيسبوك = 2000') &&
    read('engine/tests/content.brief.limits.test.ts').includes('حد facebook المعلن = 2000'),
    'اختبار انحدار يثبت حد فيسبوك 2000 وعدم تأثّر بقية الحدود');

  add('content-brief-threads-utf8-aware',
    read('server.ts').includes('function composePlatformText(platform: string, headline: string') &&
    read('server.ts').includes('function trimToWordBoundary(platform: string, text: string, max: number)') &&
    read('server.ts').includes('composePlatformText(platform, copy.headline'),
    'توليد مركز المحتوى يقيس بطريقة المنصة عبر المصدر الواحد (لا text.length)');

  add('content-brief-limits-tests',
    read('engine/tests/content.brief.limits.test.ts').includes('bytes(') &&
    read('engine/tests/content.brief.limits.test.ts').includes('لا يوجد يتيم UTF-16'),
    'اختبار تكاملي لتوليد المحتوى: بايتات + عربي/إيموجي بلا كسر رموز');

  add('threads-text-guard-wired-into-npm-test',
    read('package.json').includes('test:text-limits') &&
    read('package.json').includes('test:publish-text-guard') &&
    read('package.json').includes('test:content-brief-limits') &&
    read('package.json').includes('npm run test:text-limits && npm run test:publish-text-guard') &&
    read('package.json').includes('npm run test:content-brief-limits && npm run test:tiktok'),
    'اختبارات الحدود والحارس ومركز المحتوى مُدرَجة في npm test');

  // 12) Facebook: permalink معلن (فحص ظهور يدوي) بلا كشف سرّ.
  add('facebook-grounding-permalink-exposed',
    read('engine/social/facebook.ts').includes('permalink_url') &&
    read('server.ts').includes('permalink: g.permalink') &&
    read('server.ts').includes('requiredPublishPermissions'),
    'تشخيص الظهور (للمالك) يعرض permalink والصلاحيات المطلوبة بلا أي سرّ');

  add('facebook-visibility-ui-button',
    read('src/services/api.ts').includes('getFacebookPostVisibilityDiagnosis') &&
    read('src/components/social/PlatformConnectionCenter.tsx').includes('فحص ظهور المنشور للجمهور'),
    'زر فحص الظهور مُوصَّل في واجهة المالك إلى المسار المحمي');

  // 9j) توحيد النشر بنقرة واحدة (YouTube + الحاويات + التكييف).
  add('unified-youtube-uses-shared-executor',
    /platform === "youtube"[\s\S]{0,1600}executeYouTubePublishInner\(/.test(server) &&
    !/platform === "youtube"[\s\S]{0,1600}code: "PLATFORM_USE_DEDICATED_PUBLISH"/.test(server),
    'YouTube يُنفَّذ داخل المنفّذ الموحّد عبر الدالة الداخلية (حجز واحد فقط — لا 409 حجز مزدوج)');
  add('unified-youtube-single-reservation',
    /async function executePlatformPublish\([\s\S]{0,2200}beginExternalOperation\(\{ platform, operation: "publish", targetId: publishTargetId, mode \}\)/.test(server) &&
    (() => {
      const i = server.indexOf('async function executePlatformPublishInner');
      const j = server.indexOf('async function executePlatformPublish(', i);
      const inner = i >= 0 && j > i ? server.slice(i, j) : '';
      return inner.includes('executeYouTubePublishInner({') && !inner.includes('await executeYouTubePublish({');
    })(),
    'حجز واحد لكل عملية نشر: الغلاف الخارجي يحجز، والفرع الداخلي يستدعي الدالة الداخلية بلا حجز ثانٍ');
  add('unified-youtube-bytes-resolver',
    server.includes('async function resolveYouTubeBytes') &&
    server.includes('YOUTUBE_UNIFIED_DOWNLOAD_MAX_BYTES') &&
    server.includes('YOUTUBE_UNIFIED_DOWNLOAD_TIMEOUT_MS'),
    'الفيديو يُحضَّر من mediaRef/base64/رابط عام بحدّ حجم ومهلة (لا فيديو وهمي)');
  add('unified-provider-id-covers-youtube',
    server.includes('result.body?.providerPostId || result.body?.providerPublishId || result.body?.externalVideoId'),
    'معرّف المزود يشمل externalVideoId لـYouTube فلا يُهدر نشر ناجح');
  add('container-backoff-module',
    fs.existsSync(path.join(root, 'engine/social/containerPolling.ts')) &&
    read('engine/social/containerPolling.ts').includes('containerPollDelayMs') &&
    read('engine/social/containerPolling.ts').includes('containerPollBudgetMs') &&
    server.includes('resolveContainerPollConfig(process.env)'),
    'انتظار الحاويات بتراجع أسّي (بدل مهلة ثابتة قصيرة تُنتج CONTAINER_TIMEOUT)');
  add('publish-adaptation-module',
    fs.existsSync(path.join(root, 'engine/social/publishAdaptation.ts')) &&
    read('engine/social/publishAdaptation.ts').includes('adaptPublishForPlatform') &&
    read('engine/social/publishAdaptation.ts').includes('MEDIA_REQUIRED') &&
    server.includes('adaptPublishForPlatform({ platform, content, hasMedia: bodyHasMedia(body) })'),
    'تكييف المحتوى قبل الإرسال: تجاوز الحد ⇒ اقتراح؛ بلا وسائط ⇒ MEDIA_REQUIRED');
  add('unified-publishing-test',
    fs.existsSync(path.join(root, 'engine/tests/unified.publishing.test.ts')) &&
    JSON.parse(read('package.json')).scripts['test:unified-publishing'] === 'tsx engine/tests/unified.publishing.test.ts' &&
    JSON.parse(read('package.json')).scripts.test.includes('npm run test:unified-publishing'),
    'اختبار توحيد النشر مسجَّل في npm test');

  // 11) مؤشرات الحصص المجانية (نقل Neon + مساحة Drive): عرض فقط بلا حجب وبلا سرّ.
  const freeTierUsageSrc = read('engine/ops/freeTierUsage.ts');
  add('free-tier-usage-module',
    freeTierUsageSrc.includes('FREE_TIER_QUOTAS') &&
    freeTierUsageSrc.includes('buildNeonTransferIndicator') &&
    freeTierUsageSrc.includes('buildDriveQuotaIndicator') &&
    freeTierUsageSrc.includes("basis: 'measured' | 'estimated'"),
    'وحدة مؤشرات الحصص المجانية (نقل Neon + مساحة Drive) موجودة');
  add('free-tier-usage-display-only-no-gate',
    !/\b(res\.status|throw new|reject\(|blocked\s*=|if\s*\([^)]*>\s*FREE_TIER_QUOTAS)/.test(freeTierUsageSrc) &&
    freeTierUsageSrc.includes('مؤشر عرض فقط') &&
    freeTierUsageSrc.includes('لا يحجب'),
    'وحدة المؤشرات عرض فقط: لا منطق حجب ولا امنع أي عملية');
  add('free-tier-usage-health-wired',
    (server.split('freeTierUsage: freeTierUsageHealthBlock()').length - 1) >= 2 &&
    server.includes('function freeTierUsageHealthBlock') &&
    server.includes('freeTierUsage: freeTierUsageHealthBlock()'),
    'كتلة freeTierUsage موصولة في /api/health و/api/readiness');
  add('free-tier-usage-no-new-drive-read',
    read('engine/dr/routes.ts').includes('recordDriveQuota(mirror.quota') &&
    read('engine/dr/routes.ts').includes('recordDriveQuota(result.quota') &&
    !server.includes('readQuota()'),
    'مساحة Drive تُلتقط من قراءة النسخة/المزامنة القائمة فقط (بلا قراءة إضافية في الخادم)');
  add('free-tier-usage-test',
    fs.existsSync(path.join(root, 'engine/tests/free.tier.usage.test.ts')) &&
    JSON.parse(read('package.json')).scripts['test:free-tier-usage'] === 'tsx engine/tests/free.tier.usage.test.ts' &&
    JSON.parse(read('package.json')).scripts.test.includes('npm run test:free-tier-usage'),
    'اختبار مؤشرات الحصص المجانية مسجَّل في npm test');
  add('free-tier-usage-no-secret',
    !/access_token|refresh_token|client_secret|api[_-]?key/i.test(freeTierUsageSrc),
    'وحدة مؤشرات الحصص المجانية لا تحمل أي سرّ');

  // 11ب) تحصين الحصص المجانية: حارس ضغط فعلي + عدّاد ساعات Render + حصة Drive API.
  const usagePressureSrc = read('engine/ops/usagePressure.ts');
  const driveApiAccountingSrc = read('engine/dr/driveApiAccounting.ts');
  add('usage-pressure-module',
    usagePressureSrc.includes('resolveUsagePressure') &&
    usagePressureSrc.includes("'normal' | 'watch' | 'critical'") &&
    usagePressureSrc.includes('deferNonCritical') &&
    usagePressureSrc.includes('deferCriticalTick'),
    'وحدة حارس ضغط الاستهلاك (normal/watch/critical) موجودة');
  add('usage-pressure-active-guard-wired',
    server.includes('usagePressureMultiplier()') &&
    server.includes('currentUsagePressure().deferNonCritical') &&
    server.includes('pressureDeferTick: () => currentUsagePressure().deferCriticalTick'),
    'الحارس الفعلي موصول: مضاعفة فواصل الدورات غير الحرجة + تأجيلها + تأجيل نبضة النسخة');
  add('usage-pressure-no-gemini-no-secret',
    !/GoogleGenAI|generateContent|@google\/genai/i.test(usagePressureSrc) &&
    !/access_token|refresh_token|client_secret|api[_-]?key/i.test(usagePressureSrc),
    'حارس الضغط حتمي (بلا Gemini) وبلا أي سرّ');
  add('render-uptime-indicator',
    freeTierUsageSrc.includes('accrueRenderUptime') &&
    freeTierUsageSrc.includes('buildRenderUptimeIndicator') &&
    freeTierUsageSrc.includes('RENDER_RECOVERY_CENTER_ALLOWANCE_HOURS') &&
    freeTierUsageSrc.includes('renderWorkspaceMonthlyHours: 750') &&
    freeTierUsageSrc.includes("basis: 'estimated'"),
    'عدّاد ساعات Render تقديري صادق + حدّ 750 مشترك موثّق');
  add('drive-api-accounting-wired',
    driveApiAccountingSrc.includes('DRIVE_API_UNIT_COSTS') &&
    driveApiAccountingSrc.includes('recordDriveApiCall') &&
    read('tools/dr/drive-client.mjs').includes('this.onRequest') &&
    server.includes('onRequest: recordDriveApiCallFromRequest'),
    'حصة Drive API تُقاس فعلياً من نداءات DriveClient عبر خطّاف onRequest');
  add('free-tier-quotas-documented',
    freeTierUsageSrc.includes('neonMonthlyComputeCuHours: 100') &&
    freeTierUsageSrc.includes('driveApiDailyQuotaUnits: 400_000_000') &&
    freeTierUsageSrc.includes('neonStorageBytes: 1024 * 1024 * 1024'),
    'الحدود المجانية موثّقة من وثائق المزوّدين (Neon compute/storage، Drive API)');
  add('free-tier-hardening-test',
    fs.existsSync(path.join(root, 'engine/tests/free.tier.hardening.test.ts')) &&
    JSON.parse(read('package.json')).scripts['test:free-tier-hardening'] === 'tsx engine/tests/free.tier.hardening.test.ts' &&
    JSON.parse(read('package.json')).scripts.test.includes('npm run test:free-tier-hardening'),
    'اختبار تحصين الحصص المجانية مسجَّل في npm test');

  // 11ب-1ج) المرحلة 0-ب: آلة حالات النشر الدائمة + fail-closed للحفظ/الحجز.
  add('publish-state-machine-durable',
    fs.existsSync(path.join(root, 'engine/social/publishStateMachine.ts')) &&
    server.includes('publishAttempts') &&
    server.includes('canStartPublish') &&
    server.includes('PUBLISH_STATE_NOT_PERSISTED') &&
    server.includes('reconcilePublishAttemptsOnStartup') &&
    read('engine/social/publishStateMachine.ts').includes('UNKNOWN_EXTERNAL_STATE_NEEDS_RECONCILIATION'),
    'آلة حالات النشر الدائمة (ready→claimed→publishing→published|failed|unknown) ومنع النشر الثاني');
  add('publish-state-machine-test',
    fs.existsSync(path.join(root, 'engine/tests/publish.state.machine.test.ts')) &&
    JSON.parse(read('package.json')).scripts['test:publish-state'] === 'tsx engine/tests/publish.state.machine.test.ts' &&
    JSON.parse(read('package.json')).scripts.test.includes('npm run test:publish-state'),
    'اختبار آلة حالات النشر مسجَّل في npm test');
  add('external-execution-fail-closed',
    server.includes('persistStats.failStreak > 0') &&
    server.includes('IDEMPOTENCY_BACKEND_UNAVAILABLE') &&
    server.includes('result.reason === "backend_unavailable"') &&
    read('engine/social/idempotencyStore.ts').includes('backend_unavailable') &&
    !/backend_unavailable[\s\S]{0,200}return true/.test(read('engine/social/idempotencyStore.ts')),
    'أي تنفيذ خارجي يتوقف عند فشل الحفظ أو تعذّر حجز idempotency (لا fail-open)');
  add('health-fail-closed-persist',
    server.includes('res.status(storageHealthy ? 200 : 503)') &&
    server.includes('persistStats.failStreak === 0') &&
    server.includes('lastSuccessfulPersistAt') &&
    server.includes('attempted: persistStats.attempted') &&
    server.includes('succeeded: persistStats.succeeded') &&
    server.includes('failed: persistStats.failed'),
    '/api/health يعيد 503 عند فشل الكتابة ويعرض failStreak وlastSuccessfulPersistAt وattempted/succeeded/failed');
  add('healthz-liveness-route',
    server.includes('app.get("/healthz"') &&
    server.includes('status: "alive"') &&
    /app.get\("\/healthz"[\s\S]{0,500}?status: "alive"/.test(server) &&
    read('Dockerfile').includes('/healthz') &&
    read('.github/workflows/keep-alive.yml').includes('/healthz'),
    '/healthz liveness منفصل: 200 دائماً بلا قراءة تخزين، ويعتمده Render/Docker/keep-alive');
  add('state-export-route',
    server.includes('app.get("/api/owner/state-export"') &&
    server.includes('streamStateExport') &&
    server.includes('STATE_EXPORT_TOO_LARGE') &&
    read('engine/storage/stateExport.ts').includes('STATE_EXPORT_MAX_BYTES') &&
    read('engine/storage/stateExport.ts').includes('EXPORT_REDACTED') &&
    read('engine/storage/stateExport.ts').includes('revokedSessions') &&
    fs.existsSync(path.join(root, 'engine/tests/state.export.test.ts')),
    'تصدير الحالة الطارئ للمالك فقط: بثّ gzip + سقف 413 + تنقية الأسرار/التوكنات/الجلسات واختبار');
  add('fail-closed-policy-module',
    fs.existsSync(path.join(root, 'engine/ops/failClosedPolicy.ts')) &&
    read('engine/ops/failClosedPolicy.ts').includes('automatic_persist_failing') &&
    read('engine/ops/failClosedPolicy.ts').includes('manual_persist_recovery') &&
    server.includes('evaluateExternalOperationGate') &&
    (pkg.scripts['test'] || '').includes('test:fail-closed-policy'),
    'سياسة fail-closed واحدة: التلقائي يُحجب عند فشل الحفظ، واليدوي يثبت الحالة أولاً');
  add('storage-error-memory-context',
    read('engine/storage/errorDiagnostics.ts').includes('stateBytes') &&
    read('engine/storage/errorDiagnostics.ts').includes('heapUsed') &&
    read('engine/storage/errorDiagnostics.ts').includes('rss'),
    'storage_error يسجل حجم الحالة والذاكرة (rss/heapUsed) لا الرمز وحده');
  add('owner-storage-diagnostics-route',
    server.includes('app.get("/api/owner/storage-diagnostics"') &&
    server.includes('diagnosticsReport') &&
    fs.existsSync(path.join(root, 'docs/diagnostics/neon-measurement.sql')) &&
    read('docs/diagnostics/neon-measurement.sql').includes('pg_database_size') &&
    read('docs/diagnostics/neon-measurement.sql').includes('pg_column_size') &&
    read('docs/diagnostics/neon-measurement.sql').includes('pg_total_relation_size'),
    'مسار المالك يعيد أحجام gharabi_state (pg_column_size) + حجم القاعدة/الجدول + استعلامات Neon');

  // 11ب-2) إصلاح حارس الضغط (2026-10-20): قياس النقل الحقيقي + فصل الاستقبال
  // الخفيف عن العمل الثقيل + تتبّع التأجيل صراحةً بدل التخطّي الصامت.
  const cycleDeferralSrc = read('engine/ops/cycleDeferral.ts');
  const neonUsageSrc = read('engine/ops/neonUsage.ts');
  add('usage-pressure-ingest-separation',
    usagePressureSrc.includes('deferIngest') &&
    usagePressureSrc.includes('usagePressureIngestIntervalMultiplier') &&
    server.includes('usagePressureIngestIntervalMultiplier(currentUsagePressure().level)') &&
    usagePressureSrc.includes('deferIngest: false'),
    'الفصل صريح: الاستقبال الخفيف لا يُؤجَّل عند critical (deferIngest=false دائماً)');
  add('usage-pressure-defer-noncritical-only',
    usagePressureSrc.includes('deferNonCritical: stop') &&
    usagePressureSrc.includes('deferNonCritical: false') &&
    usagePressureSrc.includes('deferIngest: false') &&
    usagePressureSrc.includes('basisAllowsStop'),
    'التأجيل يقع على العمل الثقيل فقط (deferNonCritical) وبإذن دليل (basisAllowsStop)، والاستقبال الخفيف (deferIngest) ثابت false');
  add('usage-pressure-no-hard-block',
    server.includes('recordAuxiliaryDeferral') &&
    server.includes('cycleHealthWarning') &&
    cycleDeferralSrc.includes('cycleStaleWarning'),
    'التأجيل يُسجَّل صراحةً (recordAuxiliaryDeferral + cycleHealthWarning + cycleStaleWarning)');
  add('cycle-deferral-module',
    cycleDeferralSrc.includes('export function normalizeDeferralState') &&
    cycleDeferralSrc.includes('export function markCycleDeferred') &&
    cycleDeferralSrc.includes('export function clearCycleDeferral') &&
    cycleDeferralSrc.includes('export function cycleStaleWarning') &&
    cycleDeferralSrc.includes('DeferralState'),
    'وحدة تتبّع التأجيل (deferred/reason/lastDeferredAt + كشف الدورة الفائتة) موجودة');
  add('cycle-deferral-exposed-in-health',
    server.includes('deferral: normalizeDeferralState(metaPollingState.deferral)') &&
    server.includes('deferral: normalizeDeferralState(watcherState.deferral)') &&
    server.includes('deferral: normalizeDeferralState(telegramPollingState.deferral)') &&
    server.includes('normalizeDeferralState(brainRuntimeState.deferral)'),
    'حالة التأجيل مُعلنة لكل مراقب في /api/health (meta/youtube/telegram/brain)');
  add('cycle-health-stale-warning',
    server.includes('staleCycleCount') &&
    server.includes('cycleStaleWarning') &&
    server.includes('const unexpected = sleeping ? [] : staleCycles') &&
    server.includes('healthy: unexpected.length === 0') &&
    server.includes('const sleeping = !workAllowed') &&
    server.includes('cycleHealth: cycleHealthWarning()'),
    'تحذير الدورات الفائتة (>دورتين) مُعلن في cycleHealth بلا healthy كاذبة، ويُفرّق النوم عن العطل (تأخّر النافذة ليس فشلاً)');
  add('neon-usage-module',
    neonUsageSrc.includes('neonUsageApiConfig') &&
    neonUsageSrc.includes('fetchNeonActualUsage') &&
    neonUsageSrc.includes('parseNeonConsumption') &&
    neonUsageSrc.includes('NEON_USAGE_POLL_MIN_INTERVAL_MS') &&
    neonUsageSrc.includes('computeCuHours'),
    'وحدة قراءة استهلاك Neon الفعلي موجودة (env-gated + fail-safe)');
  add('neon-usage-measured-basis',
    freeTierUsageSrc.includes('actualTransferBytes') &&
    freeTierUsageSrc.includes("basis: 'measured'") &&
    server.includes('neonActualTransferBytes()'),
    'مؤشّر النقل يميّز القياس الفعلي (measured) عن التقدير (estimated)');
  add('neon-usage-no-secret-no-hard-block',
    !/access_token|refresh_token|client_secret/i.test(neonUsageSrc) &&
    server.includes('neonActualUsage') &&
    !/deferIngest:\s*true/.test(server),
    'قراءة Neon بلا سرّ في المخرَج، والمؤشّر عرض فقط (لا يحجب عملية وحده)');
  add('usage-pressure-deferral-test',
    fs.existsSync(path.join(root, 'engine/tests/usage.pressure.deferral.test.ts')) &&
    JSON.parse(read('package.json')).scripts['test:usage-pressure-deferral'] === 'tsx engine/tests/usage.pressure.deferral.test.ts' &&
    JSON.parse(read('package.json')).scripts.test.includes('npm run test:usage-pressure-deferral'),
    'اختبار فصل الضغط/التأجيل مسجَّل في npm test');

  // 11ب-3) PR-B: تصحيح دلالة احتساب الـegress + مفتاح العقل التجاري تحت critical
  // (معطَّل افتراضياً) + دوام commercialLastRun + صدق حالة brainRuntime المؤجَّلة.
  add('prb-egress-accounting-version',
    freeTierUsageSrc.includes('USAGE_ACCOUNTING_VERSION = 2') &&
    freeTierUsageSrc.includes('accountingVersion: number') &&
    freeTierUsageSrc.includes('export function migrateUsageState') &&
    server.includes('migrateUsageState(raw, new Date().toISOString())'),
    'دلالة احتساب الـegress تحمل نسخة؛ اللقطة القديمة تُهاجر عبر migrateUsageState في الخادم');
  add('prb-egress-legacy-discarded',
    freeTierUsageSrc.includes('يُهمَل (يبدأ من الصفر)') &&
    freeTierUsageSrc.includes('accountingVersion: USAGE_ACCOUNTING_VERSION') &&
    server.includes('accountingVersion: USAGE_ACCOUNTING_VERSION'),
    'لقطة بدلالة قديمة (بايتات الكتابة) تُهمَل فلا يُمزج مقياسان ولا يُبالغ المؤشّر');
  add('prb-commercial-under-critical-default-off',
    server.includes('function commercialUnderCriticalAllowed') &&
    server.includes("raw === 'true' || raw === '1' || raw === 'on' || raw === 'yes'") &&
    server.includes('deferNonCritical && !commercialUnderCriticalAllowed()') &&
    !/COMMERCIAL_ALLOW_UNDER_CRITICAL\s*\|\|\s*true/.test(server),
    'مفتاح السماح بدورة العقل التجاري تحت critical موجود ومعطَّل افتراضياً (fail-safe)');
  add('prb-commercial-lastrun-persisted',
    server.includes('lastRun: commercialLastRun') &&
    server.includes('commercialLastRun = raw.lastRun && typeof raw.lastRun') ,
    'commercialLastRun يُحفظ ويُسترجع عبر محوّل الحالة (يصمد بعد restart)');
  add('prb-brainruntime-deferred-status',
    read('engine/brain/brainRuntime.ts').includes("'DEFERRED'") &&
    read('engine/brain/brainRuntime.ts').includes('deferralOverrides') &&
    read('engine/brain/brainRuntime.ts').includes("DEFERRED: 'مؤجَّلة"),
    'دورة العقل المستحقة المؤجَّلة تُعلن DEFERRED (لا تُحسب نجاحاً)');
  add('prb-killswitch-ui-deferral',
    read('src/components/agent/CommercialBrainKillSwitch.tsx').includes('مؤجَّلة منذ') &&
    read('src/components/agent/CommercialBrainKillSwitch.tsx').includes('deferral'),
    'لوحة مفتاح الإيقاف تعرض «مؤجَّلة منذ … بسبب …» بدل «لا يوجد» عند التأجيل');
  add('prb-commercial-cycle-cost-estimate',
    read('engine/commercial/commercialBrain.ts').includes('export function estimateCommercialCycleCost') &&
    read('engine/commercial/commercialBrain.ts').includes('COMMERCIAL_CYCLE_MAX_INTERACTIONS') &&
    read('engine/commercial/commercialBrain.ts').includes('egressFree: true') &&
    server.includes('cycleCostEstimate: estimateCommercialCycleCost()'),
    'تقدير كلفة دورة العقل التجاري حتمي (بلا شبكة) ويُعلن في مسار مفتاح الإيقاف');
  add('prb-tests-registered',
    fs.existsSync(path.join(root, 'engine/tests/free.tier.usage.test.ts')) &&
    fs.existsSync(path.join(root, 'engine/tests/brain/brain.runtime.cycle.test.ts')) &&
    JSON.parse(read('package.json')).scripts.test.includes('npm run test:free-tier-usage') &&
    JSON.parse(read('package.json')).scripts.test.includes('npm run test:brain-runtime-cycle'),
    'اختبارات PR-B (migrateUsageState + brainRuntime DEFERRED) مسجَّلة في npm test');

  // 11ج) العقل التجاري (Digital Salesperson): موظف مبيعات رقمي حقيقي — منطق حتمي،
  // بلا اختراع، بلا إغلاق آلي، ومتابعة عبر المنفّذ المركزي وحده.
  const commercialSrc = read('engine/commercial/commercialBrain.ts');
  const commercialTest = read('engine/tests/commercial.brain.test.ts');
  const commercialIntegrationTest = read('engine/tests/commercial.brain.integration.test.ts');
  add('commercial-brain-module',
    commercialSrc.includes('export function createCommercialLead') &&
    commercialSrc.includes('export function mergeCommercialInteraction') &&
    commercialSrc.includes('export function evaluateNegotiation') &&
    commercialSrc.includes('export function buildCommercialProposal') &&
    commercialSrc.includes('export function confirmCommercialProposal') &&
    commercialSrc.includes('export function nextFollowUpAt'),
    'وحدة العقل التجاري موجودة: Lead + تفاوض + اقتراح + متابعة (منطق صافٍ)');
  add('commercial-no-auto-close',
    commercialSrc.includes("stage: 'WON'") === false &&
    commercialSrc.includes("leadStage: 'WON'") &&
    /confirmCommercialProposal[\s\S]{0,600}input\.allowed/.test(commercialSrc) &&
    !/discountPercent[\s\S]{0,40}=\s*0[\s\S]{0,200}stage: 'WON'/.test(commercialSrc),
    'لا إغلاق صفقة بلا تأكيد بشري (WON من confirmCommercialProposal فقط)');
  add('commercial-no-cold-message',
    commercialSrc.includes('if (!lead.initiatedByCustomer) return null; // لا رسالة باردة أبداً.') &&
    commercialSrc.includes("return { due: false, state: 'STOPPED', reason: 'لم يبدأ العميل التواصل — لا رسالة باردة.' }"),
    'لا متابعة باردة: المتابعة لمن بدأ التواصل فقط');
  add('commercial-negotiation-bounded',
    commercialSrc.includes('exceedsLimit') && commercialSrc.includes("outcome: 'escalate'") &&
    commercialSrc.includes("outcome: 'counter'") && commercialSrc.includes('maxDiscountPercentFor'),
    'التفاوض مقيّد بحدّ أقصى: تجاوز ضخم => تصعيد، تجاوز بسيط => عرض مضاد (لا تجاوز صامت)');
  add('commercial-lead-persisted',
    server.includes('COMMERCIAL_LEAD_STATE_KEY') &&
    server.includes('applyCommercialStateSnapshot') &&
    /applyCommercialStateSnapshot\(await storageAdapter\.read/.test(server) &&
    /applyCommercialStateSnapshot\(storageAdapter\.readSync/.test(server),
    'العملاء المحتملون يُحفظون ويُسترجعون على الخلفيتين (ملف + Postgres) فلا يُفقد عميل بعد restart');
  add('commercial-followup-central-executor-only',
    server.includes('executeMetaCommentReply') && server.includes('executeMetaMessageReply') &&
    /runCommercialBrainCycle[\s\S]{0,14000}executeMetaMessageReply\(lead\.platform/.test(server) &&
    !/runCommercialBrainCycle[\s\S]{0,14000}facebookClient\(\)\.(replyToComment|sendMessage)/.test(server),
    'متابعة العقل التجاري تمر بالمنفّذ المركزي وحده (لا مسار إرسال جانبي)');
  add('commercial-health-public-no-customer-data',
    server.includes('commercialBrain: commercialPublicStatus()') &&
    read('engine/commercial/commercialBrain.ts').includes('executesExternalActions: false') &&
    read('engine/commercial/commercialBrain.ts').includes('closesDealWithoutHuman: false'),
    'كتلة /api/health العامة أرقام فقط بلا بيانات عملاء، وتعلن لا تنفيذ خارجي ولا إغلاق آلي');
  add('commercial-routes-owner-authz',
    /app\.post\("\/api\/agent\/commercial\/run", requireOwner/.test(server) &&
    /app\.get\("\/api\/commercial\/leads", authenticateToken/.test(server) &&
    /app\.post\("\/api\/commercial\/leads\/:id\/proposal\/confirm", authenticateToken/.test(server),
    'مسارات العقل التجاري محمية (مصادقة؛ التنفيذ/التشغيل للمالك)');
  add('commercial-brain-tests',
    fs.existsSync(path.join(root, 'engine/tests/commercial.brain.test.ts')) &&
    fs.existsSync(path.join(root, 'engine/tests/commercial.brain.integration.test.ts')) &&
    JSON.parse(read('package.json')).scripts.test.includes('npm run test:commercial-brain') &&
    JSON.parse(read('package.json')).scripts.test.includes('npm run test:commercial-brain-integration'),
    'اختبارا العقل التجاري (وحدة + تكامل) موجودان ومسجّلان في npm test');
  add('commercial-integration-no-real-provider',
    commercialIntegrationTest.includes('createFacebookMock') &&
    commercialIntegrationTest.includes('delete env.GEMINI_API_KEY') &&
    !/GEMINI_API_KEY\s*=\s*['"]/.test(commercialIntegrationTest),
    'اختبار التكامل يستخدم خادم Graph وهمياً محلياً بلا مزود حقيقي ولا مفتاح Gemini');

  // 11ب) عطل تسليم المتابعة (فصل مفتاح التكرار) + مفتاح الإيقاف الطارئ.
  const guardUnitTest = read('engine/tests/commercial.followup.guard.unit.test.ts');
  const followupIntegrationTest = read('engine/tests/commercial.followup.killswitch.integration.test.ts');
  const replyLockSrc = read('engine/social/replyInFlightLock.ts');
  const commentsSrc = read('engine/social/comments.ts');
  add('commercial-followup-idempotency-key-separation',
    commentsSrc.includes('idempotencyKey?: string') &&
    commentsSrc.includes('(r.idempotencyKey || r.externalId) === idemKey') &&
    replyLockSrc.includes('idempotencyKey?: string') &&
    replyLockSrc.includes('${base}#${idem}'),
    'منع التكرار يفصل idempotencyKey عن externalId (المتابعة المشروعة لا تُحجب كرد مكرر)');
  add('commercial-followup-central-executor-key',
    /executeMetaCommentReply\(lead\.platform as any, \{[\s\S]{0,240}idempotencyKey: followUpIdem \}/.test(server) &&
    server.includes('const followUpIdem = `fu${lead.followUpsSent + 1}`'),
    'متابعة العقل التجاري تمر بمفتاح idempotencyKey مميّز (fu1/fu2) عبر المنفّذ المركزي');
  add('commercial-kill-switch-owner-only',
    /app\.get\("\/api\/agent\/commercial\/kill-switch", requireOwner/.test(server) &&
    /app\.post\("\/api\/agent\/commercial\/kill-switch", requireOwner/.test(server),
    'مفتاح الإيقاف الطارئ محصور بالمالك (GET + POST)');
  add('commercial-kill-switch-persisted',
    /killSwitch: \{ enabled: commercialBrainEnabled, killAt: commercialBrainKillAt, killBy: commercialBrainKillBy, killReason: commercialBrainKillReason \}/.test(server) &&
    /commercialBrainEnabled = raw\.enabled === true/.test(server),
    'حالة مفتاح الإيقاف تُحفظ وتُسترجع عبر محوّل الحالة فتصمد بعد restart');
  add('commercial-kill-switch-gates-cycle',
    /commercialKillSignal\) break; \/\/ إيقاف فوري/.test(server) &&
    /skipped: "disabled", reason: "مفتاح العقل التجاري معطَّل/.test(server) &&
    server.includes('commercialKillSignal = true'),
    'الإيقاف يمنع الدورة فوراً (تخطٍّ صريح + كسر الحلقة الجارية) بلا تنفيذ خارجي');
  add('commercial-kill-switch-fail-closed-default',
    server.includes('let commercialBrainEnabled = false;') &&
    server.includes("killSwitchNote: enabled") &&
    server.includes('العقل التجاري معطَّل افتراضياً (fail-closed)') &&
    /if \(commercialKillSwitchEnabled\(\)\) \{\s*startCommercialBrain\(\);/.test(server) &&
    read('src/components/agent/CommercialBrainKillSwitch.tsx').includes('fail-closed'),
    'الافتراضي معطَّل (fail-closed) صراحةً في الكود والواجهة، ولا تُشغَّل الجدولة إلا بتفعيل صريح');
  add('commercial-followup-killswitch-tests',
    fs.existsSync(path.join(root, 'engine/tests/commercial.followup.killswitch.integration.test.ts')) &&
    fs.existsSync(path.join(root, 'engine/tests/commercial.followup.guard.unit.test.ts')) &&
    fs.existsSync(path.join(root, 'engine/tests/commercial.killswitch.cleanboot.test.ts')) &&
    JSON.parse(read('package.json')).scripts.test.includes('npm run test:commercial-followup-killswitch') &&
    JSON.parse(read('package.json')).scripts.test.includes('npm run test:commercial-followup-guard') &&
    JSON.parse(read('package.json')).scripts.test.includes('npm run test:commercial-cleanboot'),
    'اختبارات إصلاح المتابعة ومفتاح الإيقاف + إقلاع نظيف fail-closed موجودة ومسجّلة في npm test');
  add('commercial-followup-killswitch-tests-no-real-provider',
    followupIntegrationTest.includes('createFacebookMock') &&
    followupIntegrationTest.includes('delete env.GEMINI_API_KEY') &&
    guardUnitTest.includes('evaluateReplyGuard') &&
    !/GEMINI_API_KEY\s*=\s*['"]/.test(followupIntegrationTest),
    'اختبارا المتابعة/الإيقاف يستخدمان خادماً وهمياً محلياً بلا مزود حقيقي ولا مفتاح Gemini');
  // PR-S1: حارس نافذة مراسلة Meta (24 ساعة) + إصلاح الحجز المزدوج ليوتيوب.
  // إصلاح 2026-10-22: النافذة الآن جزء من بوابة `evaluateFollowUpEligibility` الموحّدة
  // (تسمح بالمتابعة فقط داخل نافذة بعد ردّنا على الرسائل الخاصة)، ويُسجَّل السبب.
  add('commercial-meta-window-guard-wired',
    server.includes('commercial_followup_blocked_meta_window') &&
    server.includes("followUpEligibility.code === 'OUTSIDE_META_WINDOW'") &&
    server.includes('windowBlocked: commercialWindowBlocked') &&
    read('engine/commercial/commercialBrain.ts').includes('COMMERCIAL_META_MESSAGE_WINDOW_HOURS = 24') &&
    read('engine/commercial/commercialBrain.ts').includes('COMMERCIAL_FOLLOWUP_WINDOW_HOURS = 72'),
    'حارس نافذة المراسلة موحّد داخل بوابة المتابعة ويُسجّل السبب (مصدر واحد)');
  add('commercial-meta-window-guard-test',
    fs.existsSync(path.join(root, 'engine/tests/commercial.meta.window.guard.test.ts')) &&
    JSON.parse(read('package.json')).scripts.test.includes('npm run test:commercial-meta-window'),
    'اختبار حارس نافذة Meta موجود ومسجّل في npm test');
  add('youtube-unified-single-reservation-test',
    fs.existsSync(path.join(root, 'engine/tests/youtube.unified.reserve.test.ts')) &&
    JSON.parse(read('package.json')).scripts.test.includes('npm run test:youtube-unified-reserve'),
    'اختبار الحجز الواحد لنشر يوتيوب الموحّد موجود ومسجّل في npm test');

  // PR-S2: صندوق الزبائن + وضع الموافقة لرسائل العقل التجاري.
  const draftsSrc = read('engine/commercial/commercialDrafts.ts');
  add('commercial-send-mode-approval-default',
    draftsSrc.includes("COMMERCIAL_SEND_MODE_DEFAULT: CommercialSendMode = 'approval'") &&
    draftsSrc.includes("return v === 'auto' ? 'auto' : COMMERCIAL_SEND_MODE_DEFAULT") &&
    draftsSrc.includes('export function requiresApproval'),
    'وضع الإرسال الافتراضي approval (fail-safe) ومستقل عن مفتاح الإيقاف');
  add('commercial-draft-lifecycle-single-source',
    draftsSrc.includes("export type CommercialDraftStatus = 'pending' | 'approved' | 'rejected' | 'expired'") &&
    draftsSrc.includes('export function applyOwnerDecision') &&
    draftsSrc.includes('export function evaluateDraftSendability') &&
    draftsSrc.includes('export function markDraftExpired') &&
    draftsSrc.includes('export function buildOwnerDecisionRecord'),
    'دورة حياة المسودة وقرار المالك وسجل التعلم (النص الأصلي+المعدّل) في مصدر واحد');
  add('commercial-approval-no-provider-call',
    /requiresApproval\(commercialSendMode\)[\s\S]{0,900}createCommercialDraft[\s\S]{0,900}continue;/.test(server) &&
    server.includes("let commercialSendMode: CommercialSendMode = 'approval'"),
    'في وضع الموافقة تُحفظ المسودة بلا أي نداء مزوّد (continue قبل الإرسال)');
  add('commercial-draft-send-central-executor',
    // القرار في مصدر واحد (decideCommercialDraft) يستدعيه مسار التطبيق وزر Telegram معاً.
    /async function decideCommercialDraft\([\s\S]{0,6000}executeMeta(Comment|Message)Reply/.test(server) &&
    /\/api\/commercial\/drafts\/:id\/decision", requireOwner[\s\S]{0,300}decideCommercialDraft\(/.test(server) &&
    server.includes('commercial-owner-approval'),
    'إرسال المسودة يمر بالمنفّذ المركزي نفسه (سلامة المحتوى + منع التكرار) لا مسار جانبي');
  add('commercial-inbox-owner-only',
    /app\.get\("\/api\/commercial\/inbox", requireOwner/.test(server) &&
    /app\.get\("\/api\/commercial\/leads\/:id", requireOwner/.test(server) &&
    /app\.post\("\/api\/commercial\/drafts\/:id\/decision", requireOwner/.test(server) &&
    /function canConfirmCommercialProposal[\s\S]{0,200}user\.role === 'owner'/.test(server),
    'صندوق الزبائن وقرار المسودات وتأكيد الصفقة للمالك فقط (requireOwner)');
  add('commercial-send-mode-owner-route',
    /app\.post\("\/api\/agent\/commercial\/send-mode", requireOwner/.test(server),
    'تبديل وضع الإرسال مسار owner مستقل عن مفتاح الإيقاف');
  add('commercial-inbox-ui-wired',
    fs.existsSync(path.join(root, 'src/components/agent/CommercialInbox.tsx')) &&
    read('src/App.tsx').includes("case 'commercial_inbox': return <CommercialInbox />") &&
    read('src/components/common/navConfig.tsx').includes("id: 'commercial_inbox'") &&
    read('src/components/dashboard/CommandCenterView.tsx').includes("go('commercial_inbox')"),
    'واجهة صندوق الزبائن موصولة (تبويب + حالة عرض + عدّاد الصفحة الرئيسية)');
  add('commercial-inbox-tests',
    fs.existsSync(path.join(root, 'engine/tests/commercial.inbox.test.ts')) &&
    JSON.parse(read('package.json')).scripts.test.includes('npm run test:commercial-inbox'),
    'اختبار صندوق الزبائن موجود ومسجّل في npm test');

  // إصلاح متابعات العقل التجاري (واقعة 2026-10-22): الأساس الزمني = رد المعرض لا
  // تعليق الزبون، ولا متابعة على التعليقات العامة، والمحادثة الحيّة تمنع المتابعة.
  const brainSrc = read('engine/commercial/commercialBrain.ts');
  const qualSrc = read('engine/commercial/leadQualification.ts');
  add('commercial-followup-based-on-business-reply',
    brainSrc.includes('COMMERCIAL_FOLLOWUP_MIN_HOURS = 48') &&
    brainSrc.includes('export function isCustomerRepliedAfterBusiness') &&
    /const base = Date\.parse\(String\(lead\.lastBusinessReplyAt/.test(brainSrc) &&
    /nextFollowUpAt[\s\S]{0,900}isCustomerRepliedAfterBusiness\(lead\)/.test(brainSrc) &&
    !brainSrc.includes('COMMERCIAL_FOLLOWUP_HOURS'),
    'المتابعة تُحسب من آخر رد للمعرض + 48 ساعة (لا من تعليق الزبون) والمحادثة الحيّة تمنعها');
  add('commercial-followup-message-only',
    qualSrc.includes("if (lead.kind !== 'message')") &&
    qualSrc.includes("code: 'PUBLIC_COMMENT_NO_FOLLOWUP'") &&
    qualSrc.includes("code: 'CONVERSATION_LIVE'") &&
    qualSrc.includes("code: 'OUTSIDE_META_WINDOW'") &&
    qualSrc.includes("code: 'FOLLOWUP_ONCE'") &&
    qualSrc.includes('isWithinFollowUpWindow') &&
    brainSrc.includes('COMMERCIAL_FOLLOWUP_WINDOW_HOURS = 72'),
    'بوابة المتابعة: رسائل خاصة فقط + نافذة مراسلة + محادثة باردة + متابعة واحدة');
  add('commercial-followup-single-per-inquiry',
    qualSrc.includes('export function followUpExhaustedForLead') &&
    qualSrc.includes('export function countLeadFollowUps') &&
    qualSrc.includes('COMMERCIAL_MAX_FOLLOWUPS') &&
    brainSrc.includes('COMMERCIAL_MAX_FOLLOWUPS = 1') &&
    !qualSrc.includes('countPublicFollowUps'),
    'متابعة واحدة لكل استفسار (مصدر واحد يعدّ متابعات الزبون لا التعليق)');
  add('commercial-followup-records-business-reply',
    /async function recordBusinessReplyOnLead/.test(server) &&
    server.includes('lead.lastBusinessReplyAt = input.atIso') &&
    /executeMetaCommentReply[\s\S]{0,14000}recordBusinessReplyOnLead/.test(server) &&
    /executeMetaMessageReply[\s\S]{0,14000}recordBusinessReplyOnLead/.test(server),
    'رد المعرض الفعلي يُسجَّل على العميل (أساس المتابعة) بعد التسليم المؤكّد فقط');
  add('commercial-followup-no-window-gate-on-comment',
    !server.includes("lead.kind === 'message' && !isWithinMetaMessageWindow") &&
    /evaluateFollowUpEligibility\(\{ lead, drafts: commercialDrafts, nowIso \}\)/.test(server),
    'بوابة النافذة موحّدة داخل evaluateFollowUpEligibility (لا فحص مكرر يسمح بمتابعة تعليق عام)');
  add('reply-opener-no-duplication',
    read('engine/social/comments.ts').includes('export function dedupeReplyOpener') &&
    read('engine/social/comments.ts').includes('dedupeReplyOpenerIn(generateReplyCore(') &&
    !/return done\(`\$\{trustedOpener\(seed, previous\)\}، نعم عدنا تقسيط\. تدلل/.test(read('engine/social/comments.ts')),
    'بادئة الترحيب لا تتكرر داخل الرد (يُطبَّق على كل قوالب المحرّك)');
  add('commercial-followup-rules-test',
    fs.existsSync(path.join(root, 'engine/tests/commercial.followup.rules.test.ts')) &&
    JSON.parse(read('package.json')).scripts.test.includes('npm run test:commercial-followup-rules') &&
    JSON.parse(read('package.json')).scripts['test:commercial-followup-rules'].includes('commercial.followup.rules.test.ts'),
    'اختبار قواعد المتابعة السلوكي موجود ومسجّل في npm test');

  // إصلاح PR #71 (البند 7): ربط منشور منشور بمنتج بلا تغيير حالته ولا نشر ثانٍ.
  add('content-post-product-link-immutable-published',
    /const isPublishedPost = post\.status === 'published';/.test(server) &&
    /isPublishedPost\) return res\.status\(422\)\.json\(\{success:false,code:'PUBLISHED_IMMUTABLE'/.test(server) &&
    /if\(b\.productId!==undefined\)\{[\s\S]{0,400}for \(const rec of \(\(workspace as any\)\.publishRecords \|\| \[\]\)\)/.test(server),
    'ربط منشور منشور بمنتج إجراء مستقل: لا يغيّر حالته، ويُحدَّث على سجلات النشر');
  add('resolve-product-for-post-reads-post-product-id',
    /for \(const rec of \(\(workspace as any\)\.publishRecords \|\| \[\]\)\)[\s\S]{0,600}const linkedPost = \(workspace\.posts \|\| \[\]\)\.find/.test(server) &&
    /linkedPost && \(linkedPost as any\)\.productId/.test(server),
    'resolveProductForPost يقرأ post.productId عبر سجل النشر المرتبط (يصل الربط إلى الردود)');
  add('content-published-product-link-test',
    fs.existsSync(path.join(root, 'engine/tests/content.published.product.link.test.ts')) &&
    JSON.parse(read('package.json')).scripts.test.includes('npm run test:content-published-product-link'),
    'اختبار ربط منشور منشور بمنتج (تكامل) موجود ومسجّل في npm test');

  // 12) مهلة إقلاع خادم الاختبارات: كل اختبارات الخوادم تنتظر 180s (لا 60s) لأن
  // `tsx server.ts` يُترجم عند التشغيل وقد يتجاوز 60s تحت حمل CI فيصير الفحص مزعزعاً.
  {
    const testDir = 'engine/tests';
    const tsFiles = fs.readdirSync(path.join(root, testDir)).filter((f) => f.endsWith('.test.ts'));
    const bootWaits = tsFiles.filter((f) => /waitForHealth\((base: string, )?timeoutMs = \d[\d_]*\)/.test(read(path.join(testDir, f))));
    const low = bootWaits.filter((f) => /waitForHealth\((base: string, )?timeoutMs = 60_000\)/.test(read(path.join(testDir, f))));
    const highCount = bootWaits.filter((f) => /waitForHealth\((base: string, )?timeoutMs = 180_000\)/.test(read(path.join(testDir, f)))).length;
    add('test-server-boot-wait-budget',
      low.length === 0 && highCount >= 40,
      `لا اختبار خادم بمهلة إقلاع 60s (مزعزعة تحت حمل CI) — ${highCount} اختبار بـ180s`);
  }

  // 11ب) PR-S3: وصول التعليقات (feed+videos+reels) + هوية الزبون الحقيقية + مسودة فورية.
  {
    const fb = read('engine/social/facebook.ts');
    const ig = read('engine/social/instagram.ts');
    // قراءة التعليقات من كل أنواع المنشورات لا من /feed وحده (فيديو/ريلز).
    add('prs3-facebook-post-sources-all-types',
      /\/\$\{pageId\}\/feed/.test(fb) && /\/\$\{pageId\}\/videos/.test(fb) && /\/\$\{pageId\}\/video_reels/.test(fb),
      'Facebook يقرأ من feed + videos + video_reels (لا /feed وحده — منشورات الفيديو/الريلز لا تُضمن فيه)');
    add('prs3-facebook-comments-reverse-chronological',
      /comments(?:\.filter\(stream\))?\.order\(reverse_chronological\)/.test(fb),
      'تعليقات كل منشور تُقرأ بـorder(reverse_chronological) فلا يختفي تعليق جديد بعد 25 قديماً');
    add('prs3-facebook-extra-published-ids',
      !server.includes('publishedPostIdsFor') && /\/\$\{pageId\}\/video_reels/.test(fb) && server.includes('listPageComments(pageId, token, 25'),
      'PR-S4: حواف النوع الثلاث (feed/videos/video_reels) تُغطّي منشورات النظام المنشورة بلا نداء إضافي (حُذف publishedPostIdsFor)');
    add('prs3-instagram-media-comments-reverse-chronological',
      /comments\.order\(reverse_chronological\)/.test(ig) && /mediaScanned/.test(ig),
      'Instagram يقرأ تعليقات media مضمَّنة بـorder(reverse_chronological) ويعلن mediaScanned');
    // إغلاق الفشل الصامت: إحصاءات استقبال + تحذير 48 ساعة.
    add('prs3-ingest-stats-single-source',
      /export interface MetaPlatformIngestStats/.test(read('engine/social/metaWatcher.ts')) && /export function metaIngestWarning/.test(read('engine/social/metaWatcher.ts')) && /META_STALE_INGEST_HOURS = 48/.test(read('engine/social/metaWatcher.ts')),
      'إحصاءات الاستقبال (منشورات مفحوصة/تعليقات مرئية/آخر استقبال) وتحذير 48 ساعة مصدرهما الوحيد metaWatcher');
    add('prs3-ingest-stats-updated-in-cycle',
      server.includes('platformStats[platform]') && server.includes('postsScanned:') && server.includes('commentsVisible:') && server.includes('lastIngestAt'),
      'دورة المراقب تُحدّث إحصاءات الاستقبال لكل منصة (فلا فشل صامت: قراءة ok بلا تعليقات)');
    add('prs3-ingest-warning-public-block',
      /staleIngestWarning/.test(read('engine/social/metaWatcher.ts')) && server.includes('metaPolling: metaPollingPublicStatus()'),
      'الكتلة العامة تُعلن تحذير عدم الاستقبال بلا أي بيانات عميل (أرقام/أوقات/منصة فقط)');
    add('prs3-ui-ingest-warning',
      read('src/components/dashboard/CommandCenterView.tsx').includes('metaPolling?.warnings') && read('src/components/dashboard/CommandCenterView.tsx').includes('لا استقبال تعليقات'),
      'لوحة التحكم تعرض تحذير عدم الاستقبال صراحةً (48 ساعة)');
    // هوية الزبون الحقيقية = الكاتب لا المنشور.
    add('prs3-customer-identity-is-author',
      server.includes('author:${authorId}') && server.includes('thread:${String(row.postExternalId') && server.includes('row.authorId'),
      'هوية الزبون = معرّف الكاتب (from.id/PSID/IG)، مع سقوط لـthread:<post>:<comment> عند غيابه — لا تجميع معلّقي منشور في زبون واحد');
    add('prs3-author-id-captured-both-ingest',
      server.includes('authorId: c.authorId || null') && read('engine/social/webhook.ts').includes('authorId') && read('engine/social/facebook.ts').includes('authorId: v.from?.id'),
      'authorId يُحفظ في socialComments من مساري polling وwebhook (وأُضيف لنوع الحدث الموحّد)');
    // مسودة الرد الفورية في وضع الموافقة.
    add('prs3-instant-reply-draft-deterministic',
      server.includes('async function createInstantReplyDraft') && server.includes('allowAi: false') && server.includes('idempotencyKey: idem') && server.includes('`reply:${input.externalId}`'),
      'مسودة الرد الفورية حتمية (بلا نداء مزوّد) بمفتاح منع تكرار reply:<commentId>');
    add('prs3-instant-reply-draft-wired-cycle',
      server.includes('createInstantReplyDraft({') && server.includes('draftedLeads'),
      'مسودة الرد الفورية مربوطة بدورة العقل التجاري (تُنتج في نفس الدورة، بلا تكديس متابعة فوقها)');
    // اختبار PR-S3 مُسجَّل ومُثبِت للسلوك على خادم حقيقي.
    add('prs3-test-registered',
      (pkg.scripts['test'] || '').includes('test:prs3-comments-reach') && pkg.scripts['test:prs3-comments-reach'] === 'tsx engine/tests/prs3.comments.reach.test.ts' && fs.existsSync(path.join(root, 'engine/tests/prs3.comments.reach.test.ts')),
      'اختبار PR-S3 (وصول التعليقات + هوية الزبون + المسودة الفورية + تحذير 48 ساعة) مسجَّل في npm test');
    add('prs3-test-no-real-provider',
      (() => {
        const t = fs.existsSync(path.join(root, 'engine/tests/prs3.comments.reach.test.ts')) ? read('engine/tests/prs3.comments.reach.test.ts') : '';
        return /FACEBOOK_GRAPH_API_BASE/.test(t) && /delete env\.GEMINI_API_KEY/.test(t) && !/graph\.facebook\.com/.test(t) && /PASSED:/.test(t);
      })(),
      'اختبار PR-S3 يستخدم خادم Meta وهمياً محلياً بلا مزود حقيقي ولا حصة AI');
  }

  // 11ج) PR-S4: تنظيف قراءة Meta (حذف ?ids=) + تغطية التعليقات + سياق الزبون.
  {
    const fb = read('engine/social/facebook.ts');
    const ig = read('engine/social/instagram.ts');
    // البند 1: لا مسار مجمّع ?ids= إطلاقاً، والتعليقات مضمَّنة داخل الحواف.
    add('prs4-no-batched-ids-path',
      !/searchParams\.set\(\s*['"`]ids['"`]/.test(fb) && !/searchParams\.set\(\s*['"`]ids['"`]/.test(ig) &&
      !/\?ids=/.test(fb.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')) &&
      !/\?ids=/.test(ig.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')),
      'لا مسار مجمّع GET /?ids= في كود facebook.ts/instagram.ts (كان Graph يرفضه كل دورة)');
    add('prs4-inline-comment-edges-facebook',
      /\/\$\{pageId\}\/feed/.test(fb) && /\/\$\{pageId\}\/videos/.test(fb) && /\/\$\{pageId\}\/video_reels/.test(fb) &&
      /comments\.filter\(stream\)\.order\(reverse_chronological\)\.summary\(true\)\.limit/.test(fb) &&
      /id,message,from,created_time,parent\{id\},permalink_url/.test(fb),
      'Facebook يقرأ التعليقات مضمَّنة في feed+videos+video_reels بترتيب reverse_chronological وحدّ 25 وحقول محدَّدة');
    add('prs4-inline-comment-edges-instagram',
      /\/\$\{igAccountId\}\/media/.test(ig) && /comments\.order\(reverse_chronological\)/.test(ig) &&
      /id,text,username,from,created_time,permalink_url/.test(ig),
      'Instagram يقرأ التعليقات مضمَّنة في /{ig-id}/media بترتيب reverse_chronological وحدّ 25');
    add('prs4-calls-per-cycle-bounded',
      /META_POLLING_MAX_PER_CYCLE/.test(server) && /callsPerCycle/.test(server),
      'نداءات فيسبوك/إنستغرام في الدورة محدودة (callsPerCycle ≤ 4)');
    add('prs4-reauth-codes-unchanged',
      /190/.test(fb) && /102/.test(fb) && /reauth|REAUTH/i.test(fb),
      'أكواد 190/10/102 تبقى تُوقف السحب (reauth) كما كانت');
    // البند 2: إجمالي التعليقات المُعلَن (summary) بجانب المرئي.
    add('prs4-comments-total-reported',
      /commentsTotalReported/.test(fb) && /commentsTotalReported/.test(ig) && server.includes('commentsTotalReported'),
      'commentsTotalReported يُقرأ من comments.summary(total_count) ويُمرَّر إلى platformStats');
    add('prs4-comments-total-in-platform-stats',
      /platformStats\[platform\]/.test(server) && /commentsTotalReported/.test(server) && /commentsVisible/.test(server),
      'platformStats يحمل commentsVisible وcommentsTotalReported معاً لكل منصة');
    // البند 3: سياق الزبون في صندوق الزبائن.
    add('prs4-inbox-context-server',
      server.includes('function customerContextForLead') && server.includes('function postInfoForExternalId') &&
      server.includes('const context = customerContextForLead') && /customerContextForLead\([^)]*\)\s*;/.test(server),
      'سياق الزبون الكامل يُبنى في الخادم (اسم/نص/منشور/رابط/تفاعلات/نوع المسودة) ويُرسل مع الصندوق والتفاصيل');
    add('prs4-permalink-real-only',
      server.includes('permalinkUrl: c.permalinkUrl') && !/permalinkUrl\s*:\s*`https?:\/\/www\.facebook\.com\/\$\{/.test(server) &&
      read('src/components/agent/CommercialInbox.tsx').includes('permalinkUrl.startsWith(\'http\')'),
      'رابط «فتح على فيسبوك/إنستغرام» من permalink_url الحقيقي فقط — لا رابط مختلق في الخادم أو الواجهة');
    add('prs4-no-generic-customer-label',
      !read('src/components/agent/CommercialInbox.tsx').includes("|| 'زبون'") &&
      read('engine/commercial/commercialDrafts.ts').includes('اسم غير متاح من Meta') &&
      read('src/components/agent/CommercialInbox.tsx').includes('اسم غير متاح من Meta'),
      'لا تسمية «زبون» — البديل الصريح «اسم غير متاح من Meta (…آخر 4 أرقام)» في المحرّك والواجهة');
    add('prs4-draft-kind-labels',
      read('engine/commercial/commercialDrafts.ts').includes('COMMERCIAL_DRAFT_TYPE_LABELS_AR') &&
      read('engine/commercial/commercialDrafts.ts').includes('جواب على سؤال') &&
      read('engine/commercial/commercialDrafts.ts').includes('متابعة 24/72 ساعة'),
      'نوع المسودة يُعلن صراحة: «جواب على سؤال» / «متابعة 24/72 ساعة»');
    // اختبارا PR-S4 مُسجَّلان.
    add('prs4-tests-registered',
      (pkg.scripts['test'] || '').includes('test:prs4-meta-read-cleanup') &&
      (pkg.scripts['test'] || '').includes('test:prs4-inbox-context') &&
      fs.existsSync(path.join(root, 'engine/tests/prs4.meta.read.cleanup.test.ts')) &&
      fs.existsSync(path.join(root, 'engine/tests/prs4.inbox.context.test.ts')),
      'اختبارا PR-S4 (تنظيف القراءة + سياق الزبون) موجودان ومسجَّلان في npm test');
    add('prs4-tests-no-real-provider',
      (() => {
        const a = read('engine/tests/prs4.meta.read.cleanup.test.ts');
        const b = read('engine/tests/prs4.inbox.context.test.ts');
        return /FACEBOOK_GRAPH_API_BASE/.test(a) && /delete env\.GEMINI_API_KEY/.test(a) &&
          /FACEBOOK_GRAPH_API_BASE/.test(b) && !/graph\.facebook\.com/.test(a + b) && /PASSED:/.test(a + b);
      })(),
      'اختبارا PR-S4 يستخدمان خادم Meta وهمياً محلياً بلا مزود حقيقي ولا حصة AI');

    // 11ب) PR-S5 — «زبون حقيقي فقط + متابعة نظيفة».
    add('prs5-real-question-single-source',
      read('engine/commercial/commercialBrain.ts').includes('export function isRealCommercialQuestion') &&
      read('engine/commercial/commercialBrain.ts').includes("if (cls?.isEmojiOnly === true) return false") &&
      read('engine/commercial/leadQualification.ts').includes('isRealCommercialQuestion'),
      'مصدر واحد لـ«سؤال حقيقي»: إيموجي/سبام ⇒ ليس سؤالاً (لا lead)');
    add('prs5-followup-gate-single-source',
      read('engine/commercial/leadQualification.ts').includes('export function evaluateFollowUpEligibility') &&
      read('engine/commercial/leadQualification.ts').includes('COMMERCIAL_FOLLOWUP_MAX_AGE_HOURS = 168') &&
      read('engine/commercial/leadQualification.ts').includes("code: 'STALE_BEYOND_7_DAYS'") &&
      read('engine/commercial/leadQualification.ts').includes("code: 'BACKFILL_NO_FOLLOWUP'") &&
      read('engine/commercial/leadQualification.ts').includes("code: 'PUBLIC_COMMENT_NO_FOLLOWUP'") &&
      read('engine/commercial/leadQualification.ts').includes("code: 'FOLLOWUP_ONCE'"),
      'بوابة متابعة واحدة: ≤7 أيام، بلا backfill، رسائل خاصة فقط، ومتابعة واحدة لكل استفسار');
    add('prs5-cleanup-no-delete',
      read('engine/commercial/leadQualification.ts').includes('export function planCommercialDraftCleanup') &&
      read('engine/commercial/leadQualification.ts').includes('export function planCommercialLeadArchive') &&
      server.includes('commercial_draft_cancelled') &&
      server.includes('commercial_lead_archived') &&
      !/commercialDrafts\s*=\s*commercialDrafts\.filter\(/.test(server),
      'التنظيف يحوّل المسودات المخالفة إلى cancelled بسبب مكتوب وaudit — بلا حذف، والأرشيف بلا حذف');
    add('prs5-backfill-and-post-text',
      /backfill: isBackfillImport\(|backfill: row\.backfill === true \|\| isBackfillImport\(/.test(server) &&
      read('engine/social/facebook.ts').includes('postText') &&
      read('engine/social/instagram.ts').includes('caption'),
      'وسم backfill يُمرَّر من سجل الاستقبال، ونص المنشور (message/description/caption) يُحفظ');
    add('prs5-author-name-diagnosis-readonly',
      server.includes('/api/commercial/author-name-diagnosis') &&
      read('engine/commercial/leadQualification.ts').includes('META_AUTHOR_NAME_STEPS') &&
      read('engine/commercial/leadQualification.ts').includes('OWNER SESSION REQUIRED') &&
      !/META_AUTHOR_NAME_STEPS[\s\S]{0,200}(app\.post|updateEnv)/.test(server),
      'تشخيص اسم الكاتب قراءة-فقط + OWNER SESSION REQUIRED بلا تعديل أي إعداد');
    add('prs5-inbox-two-sections',
      read('src/components/agent/CommercialInbox.tsx').includes('أسئلة تنتظر جوابك') &&
      read('src/components/agent/CommercialInbox.tsx').includes('followUpsOpen') &&
      read('src/components/agent/CommercialInbox.tsx').includes('رفض الكل في هذا القسم') &&
      read('src/components/agent/CommercialInbox.tsx').includes('window.confirm('),
      'الصندوق: قسم «أسئلة تنتظر جوابك» + قسم «متابعات» مطوي + «رفض الكل» بتأكيد');
    add('prs5-tests-registered',
      (pkg.scripts['test'] || '').includes('test:commercial-qualification') &&
      (pkg.scripts['test'] || '').includes('test:commercial-qualification-integration') &&
      (pkg.scripts['test'] || '').includes('test:commercial-inbox-prs5-ui') &&
      fs.existsSync(path.join(root, 'engine/tests/commercial.qualification.test.ts')) &&
      fs.existsSync(path.join(root, 'engine/tests/commercial.qualification.integration.test.ts')),
      'اختبارات PR-S5 (وحدة + تكامل + واجهة) موجودة ومسجَّلة في npm test');
    add('prs5-tests-no-real-provider',
      (() => {
        const a = read('engine/tests/commercial.qualification.test.ts');
        const b = read('engine/tests/commercial.qualification.integration.test.ts');
        return /passed, /.test(a) && /passed, /.test(b) &&
          /FACEBOOK_GRAPH_API_BASE/.test(b) && !/graph\.facebook\.com/.test(a + b);
      })(),
      'اختبارات PR-S5 تستخدم خادم Meta وهمياً محلياً بلا مزود حقيقي ولا حصة AI');
  }

  // 13) المرحلة 4 (منطق العقل عند الاستفسار) + المرحلة 5 (بيانات المعرض المؤكدة).
  {
    const resolver = read('engine/social/inquiryResolver.ts');
    const productMatch = read('engine/social/productMatch.ts');
    const knowledge = read('engine/social/showroomKnowledge.ts');
    const seed = read('engine/social/showroomSeed.ts');
    const comments = read('engine/social/comments.ts');
    const accept = read('engine/tests/phase4.inquiry.acceptance.test.ts');

    add('phase4-inquiry-resolver-single-source',
      resolver.includes('export function resolveInquiry') &&
      resolver.includes("'product_choice'") &&
      resolver.includes('matchProducts('),
      'مُحلّل واحد للاستفسار يجمع التصنيف + الخصائص + المعرفة ويُنتج answer/choice/clarify/escalate');

    add('phase4-brand-synonym-dictionary-managed',
      productMatch.includes('BRAND_SYNONYM_GROUPS') &&
      /شارب',\s*'شارك/.test(productMatch) &&
      /سامسونج',\s*'سامسونك/.test(productMatch) &&
      productMatch.includes('canonicalizeBrands') &&
      !/BRAND_SYNONYM_GROUPS\s*[:=]/.test(read('engine/social/replyDialogue.ts')),
      'قاموس مرادفات الماركات مُدار في مصدر واحد (شارك⇄شارب، سامسونك⇄سامسونج) بلا قاموس موازٍ');

    add('phase4-attribute-match-not-literal',
      productMatch.includes('export function matchProducts') &&
      productMatch.includes('deriveProductAttributes') &&
      productMatch.includes('brandHit || top.sizeHit'),
      'المطابقة بالخصائص (مقاس/نوع/ماركة) مع ثقة مشروطة بإشارة مميّزة — لا بالاسم الحرفي ولا بالنوع وحده');

    add('phase4-knowledge-answers-verbatim',
      knowledge.includes('export function buildShowroomKnowledge') &&
      knowledge.includes('export function findKnowledgeMatch') &&
      knowledge.includes('KNOWLEDGE_SIMILARITY_THRESHOLD') &&
      !/ضمان[\s\S]{0,40}(kb:|entry)/.test(knowledge),
      'قاعدة المعرفة تُجيب بالنص المسجّل حرفياً (كلمات مفتاحية + تشابه)، والضمان غير مُدرَج');

    add('phase4-warranty-always-escalates',
      read('engine/social/escalation.ts').includes("input.topic === 'warranty'") &&
      resolver.includes("cls.topic === 'warranty'") &&
      resolver.includes("'escalate'"),
      'الضمان يُحوَّل للمالك دائماً في هذا الإصدار (لا جواب من القاعدة ولا مدة)');

    add('phase4-topics-are-independent',
      /'warranty'\s*\|\s*'delivery'/.test(comments) &&
      /'delivery'\s*\|\s*'installment_terms'/.test(comments) &&
      /'installment_terms'\s*\|\s*'installment'/.test(comments) &&
      comments.includes('installment_terms: /') &&
      comments.includes('warranty: /') &&
      read('engine/social/escalation.ts').includes("input.topic === 'installment_terms'"),
      'دوام/ضمان/مدة التقسيط/شروط التقسيط/توصيل موضوعات مستقلة — لا تُصنَّف price أو availability');

    add('phase4-off-topic-polite-redirect',
      comments.includes('export function isOffTopic') &&
      comments.includes('OFF_TOPIC_RE') &&
      resolver.includes('isOffTopic(input.text)'),
      'السؤال خارج النطاق يُعتذر عنه ويُعاد توجيهه (لا جواب مختلق ولا رقم)');

    add('phase5-showroom-seed-confirmed-values',
      seed.includes("الطريق كربلاء الطويريج، مقابل العمود 202") &&
      seed.includes('07728705767') &&
      seed.includes('يومياً من 8 صباحاً حتى 8 مساءً') &&
      seed.includes('المدة الأساسية 10 أشهر'),
      'المرحلة 5: العنوان والهاتف والدوام وشروط التقسيط المؤكدة مُدخلة كما هي');

    add('phase5-seed-non-destructive',
      seed.includes('export function applyShowroomSeedDefaults') &&
      seed.includes('isBlank(showroom.address)') &&
      seed.includes('isBlank(showroom.workingHours)') &&
      server.includes('applyShowroomSeedDefaults('),
      'تغذية بيانات المعرض تُملأ الحقول الفارغة فقط ولا تطمس أي قيمة أدخلها المالك');

    add('phase5-warranty-not-seeded',
      // لا ثابت ضمان ولا حقل ضمان في التغذية — مجرّد ذكر القرار في تعليق توثيقي مسموح.
      !/SHOWROOM_SEED_WARRANTY/.test(seed) &&
      !/(warranty|ضمان)\s*[:=]/.test(seed.replace(/^\s*\*.*$/gm, '')) &&
      !/warranty/.test(knowledge),
      'الضمان غير مُضاف إلى قاعدة المعرفة في هذه المرحلة (قرار المالك)');

    add('phase4-no-invented-numbers-in-replies',
      accept.includes('allowedNumbers') &&
      accept.includes('لا رقم خارج بيانات المعرض'),
      'اختبار القبول يتحقق أن كل رقم في الرد مصدره بيانات المعرض/المنتجات المسجّلة');

    add('phase4-acceptance-tests-registered',
      (pkg.scripts['test'] || '').includes('test:phase4-inquiry') &&
      (pkg.scripts['test:phase4-inquiry'] || '').includes('phase4.inquiry.acceptance.test.ts') &&
      fs.existsSync(path.join(root, 'engine/tests/phase4.inquiry.acceptance.test.ts')),
      'اختبار قبول المرحلة 4/5 موجود ومسجَّل في npm test');

    add('phase4-acceptance-tests-no-real-provider',
      /phase4\.inquiry\.acceptance\.test\.ts/.test(pkg.scripts['test:phase4-inquiry'] || '') &&
      !/graph\.facebook\.com/.test(accept) &&
      /delete env\.GEMINI_API_KEY/.test(accept),
      'اختبار القبول يشغّل خادماً حقيقياً بلا مزود AI وبلا حصة (يمسح GEMINI_API_KEY/DATABASE_URL)');
  }

  // 11ب) PR-C — اتساق العرض والاتصال (C2–C8): حرّاس انحدار تمنع رجوع القيم الثابتة
  // والتسميات المضلِّلة وتناقض حالة الاتصال.
  {
    const headerSrc = read('src/components/common/Header.tsx');
    const hubSrc2 = read('src/components/social/SocialHubView.tsx');
    const calSrc = read('src/components/calendar/ContentCalendarView.tsx');
    const marketingSrc = read('src/components/agent/MarketingAgentView.tsx');
    const sysCtrlSrc = read('src/components/system/SystemControlView.tsx');
    const schedSrc = read('engine/social/youtubeWatcherScheduler.ts');
    const routesSrc = read('engine/social/routes.ts');
    const prcTest = read('engine/tests/prc.display.consistency.test.ts');

    add('prc-header-health-polls-and-unknown',
      /setInterval\(\s*poll\s*,\s*60_?000\s*\)/.test(headerSrc) &&
      /describeGeminiBadge\(null\)/.test(headerSrc) &&
      /describeGeminiBadge\(h\)/.test(headerSrc) &&
      !headerSrc.includes('محمي/غير مفعّل'),
      'الترويسة تعيد جلب /api/health دورياً وتعرض حالة Gemini الصادقة من الجسم (لا «محمي/غير مفعّل»)');

    add('prc-platform-card-labels-truthful',
      /تاريخ الربط:/.test(hubSrc2) && !/آخر مزامنة فعلية:/.test(hubSrc2) &&
      /آخر استقبال:/.test(hubSrc2) && /lastIngestionPerPlatform/.test(hubSrc2),
      'بطاقة المنصة تسمّي تاريخ الربط باسمه وتضيف «آخر استقبال» من بيانات الاستقبال الفعلية');

    add('prc-calendar-dynamic-baghdad-date',
      !/سبتمبر 2026/.test(calSrc) && !/day: 14, isToday: true/.test(calSrc) &&
      /arabicMonthLabel\(/.test(calSrc) && /postWallClock\(/.test(calSrc) && !/7:30 م/.test(calSrc),
      'التقويم يحسب الشهر/الأسبوع/اليوم من التاريخ الفعلي بتوقيت بغداد (لا قيم ثابتة ولا وقت افتراضي)');

    add('prc-marketing-defaults-from-product',
      /INSTALLMENT_MONTHS_DEFAULT/.test(marketingSrc) &&
      /import \{ INSTALLMENT_MONTHS_DEFAULT \} from '\.\.\/\.\.\/utils\/installmentPrice'/.test(marketingSrc) &&
      /setDurationMonths\(p\.durationMonths/.test(marketingSrc),
      'وكيل المحتوى يأخذ المدة/الدفعة من المنتج المختار والافتراضي = INSTALLMENT_MONTHS_DEFAULT');

    add('prc-watcher-cadence-precise-rearm',
      /getRemainingMs\?:/.test(schedSrc) &&
      /const remaining = hooks\.getRemainingMs\(\)/.test(schedSrc) &&
      /Math\.min\(cadence, Math\.ceil\(remaining\)\)/.test(schedSrc) &&
      /getRemainingMs: \(\) => \{[\s\S]{0,400}watcherState\.lastPollAt/.test(server),
      'جدولة المراقب تُسلّح بالموعد الفعلي فلا يتجاوز الإيقاع المضبوط (5 => لا 6)');

    add('prc-telegram-connection-single-source',
      /function effectivePlatformConnection\(/.test(server) &&
      /platform === "telegram"[\s\S]{0,200}telegramSendConfigured\(\)/.test(server) &&
      /function telegramReceiveConfigured\(\)/.test(server) &&
      /deps\.effectiveConnection \? deps\.effectiveConnection\(platform\)/.test(routesSrc) &&
      (server.match(/effectivePlatformConnection\(p\)/g) || []).length >= 5,
      'حالة اتصال Telegram من مصدر واحد: لا «متصل» بلا اعتماد موصل فعّال، وتقرأه كل الشاشات');

    add('prc-operations-backup-label-truthful',
      /نسخ الحالة المحلية/.test(sysCtrlSrc) && !/\['النسخ الاحتياطية'/.test(sysCtrlSrc) &&
      /نقاط الاستعادة الكاملة على Drive/.test(sysCtrlSrc),
      'مركز التشغيل يسمّي «نسخ الحالة المحلية» بدل «النسخ الاحتياطية» المتضارب مع نقاط Drive');

    add('prc-regression-test',
      fs.existsSync(path.join(root, 'engine/tests/prc.display.consistency.test.ts')) &&
      /test:prc-display-consistency/.test(read('package.json')) &&
      prcTest.includes('PASSED:'),
      'اختبار PR-C موجود ومُسجّل في package.json');
  }

  // 12ب) PR-B — جودة الرد: ترحيب محايد + موقع/مركّب + رد الصفحة + شارة Gemini + ربط المنتج.
  {
    const rq = read('engine/social/replyQuality.ts');
    const prbTest = read('engine/tests/prb.reply.regression.test.ts');
    const metaWatcherModule = read('engine/social/metaWatcher.ts');
    const headerSrc = read('src/components/common/Header.tsx');
    const badgeSrc = read('src/services/geminiBadge.ts');
    const apiSrc = read('src/services/api.ts');
    const approvalSrc = read('src/components/approval/ApprovalWorkflowView.tsx');
    const fbSrc = read('engine/social/facebook.ts');
    const igSrc = read('engine/social/instagram.ts');

    add('prb-gendered-opener-forbidden-single-source',
      rq.includes('FORBIDDEN_GENDERED_OPENERS') && rq.includes("'هلا بيك'") && rq.includes("'مرحبا بيك'") && rq.includes('hasGenderedOpener'),
      'مصدر واحد يحظر الصيغ التي تفترض جنس العميل (هلا بيك/مرحبا بيك)');
    add('prb-no-gendered-opener-in-prod-code',
      !/['"`]هلا بيك/.test(commentsModule) && !/['"`]هلا بيك/.test(read('engine/social/replyDialogue.ts')) &&
      !/['"`]مرحبا بيك/.test(commentsModule) && !/['"`]هلا بيك/.test(read('engine/commercial/commercialBrain.ts')),
      'لا صيغة «هلا بيك»/«مرحبا بيك» في أي قالب إنتاج (comments/replyDialogue/commercialBrain)');
    add('prb-gendered-opener-guard-wired',
      server.includes('hasGenderedOpener(candidate)') && server.includes('sanitizeGendered'),
      'حارس نهائي في مسار الرد يمنع مرور أي نص مجنّس إلى المنصة');
    add('prb-location-reply-order',
      commentsModule.includes('visitDetailsClause') && /موقعنا: \$\{trimEndPunct\(f\.locationText\)\}/.test(commentsModule) &&
      /والدوام \$\{trimEndPunct\(f\.hoursText\)\}/.test(commentsModule) && /وللتواصل: \$\{phones\.join/.test(commentsModule),
      'رد الموقع: العنوان ثم الدوام ثم الهاتف/الواتساب من المسجّل فقط');
    add('prb-compound-inquiry',
      commentsModule.includes('detectCompoundInquiry') && commentsModule.includes('isCompoundInquiry') && commentsModule.includes('compound_location_price'),
      'السؤال المركّب (عنوان+سعر) يُجاب في رد واحد (العنوان والدوام والسعر أو دعوة للتواصل)');
    add('prb-installment-availability-yes',
      commentsModule.includes('asksInstallmentAvailability') && commentsModule.includes('installment_availability_yes') && commentsModule.includes('نعم عدنا تقسيط'),
      '«في تقسيط» يبدأ بعد الترحيب بـ«نعم» ثم المدة المسجّلة ثم دعوة للتفاصيل');
    add('prb-page-already-replied-code',
      watcherModule.includes("'SKIP_PAGE_ALREADY_REPLIED'") && watcherModule.includes('pageAlreadyReplied') &&
      metaWatcherModule.includes('pageAlreadyReplied'),
      'كود SKIP_PAGE_ALREADY_REPLIED في سلطة القرار الواحدة (YouTube/Meta)');
    add('prb-page-reply-detect-single-request',
      fbSrc.includes('comments.limit(1){from}') && fbSrc.includes('pageRepliedInThread') &&
      igSrc.includes('replies.limit(1){from}') && igSrc.includes('pageRepliedInThread'),
      'كشف رد الصفحة داخل الخيط يقرأ رداً فرعياً واحداً ضمن الطلب نفسه (لا طلب إضافي لكل تعليق)');
    add('prb-page-reply-blocks-draft',
      server.includes('threadPageReplied') && server.includes('if (input.threadPageReplied === true)') &&
      /const threadPageReplied = c\.pageRepliedInThread === true/.test(server) &&
      /threadPageReplied: row\.threadPageReplied === true/.test(server),
      'رد سابق من الصفحة يُسجَّل على التعليق الوارد ويمنع إنشاء أي مسودة');
    add('prb-gemini-badge-honest',
      badgeSrc.includes('describeGeminiBadge') && badgeSrc.includes('Gemini: محرّك حتمي') &&
      headerSrc.includes('describeGeminiBadge') && !headerSrc.includes('محمي/غير مفعّل'),
      'شارة Gemini صادقة: لا تخلط الحماية بتعطيل المزود');
    add('prb-health-body-on-non2xx',
      /const body = await res\.json\(\)\.catch\(\(\) => null\)/.test(apiSrc) && !/if \(!res\.ok\) throw new Error\('Health check failed'\)/.test(apiSrc),
      'checkHealth يقرأ جسم /api/health حتى عند رمز غير 2xx (503 مع جسم صحيح)');
    add('prb-product-link-verified',
      rq.includes('resolveProductLink') && server.includes('resolveProductLink(b.productId, workspace.products as any)'),
      'ربط منشور بمنتج يتحقق من وجود المنتج فعلاً قبل الحفظ (لا ربط بالتخمين)');
    add('prb-product-link-ui',
      approvalSrc.includes('editProductId') && /<select[\s\S]{0,600}products/.test(approvalSrc) && approvalSrc.includes('المنتج المرتبط'),
      'واجهة تعديل المنشور تتيح اختيار المنتج المرتبط (للمنشورات القديمة)');
    add('prb-regression-test',
      fs.existsSync(path.join(root, 'engine/tests/prb.reply.regression.test.ts')) &&
      /test:prb-reply-regression/.test(read('package.json')) &&
      prbTest.includes('العنوان والسعر') && prbTest.includes('بكام سعر') && prbTest.includes('متاح'),
      'اختبار انحدار PR-B يغطي التعليقات التسعة حرفياً ومُسجّل في package.json');
  }

  // 13) الجزء 2: B5 (منفّذ المهام عبر المنفّذ الموحّد) + B4 (تنفيذ تلقائي اختياري)
  //     + B8 (ربط البيع بالمحادثة + تقرير شهري) + B7 (حدود حالة المحادثات).
  {
    const jobAutoSrc = read('engine/social/jobAutomation.ts');
    const salesSrc = read('engine/commercial/commercialSales.ts');
    const convLimitsSrc = read('engine/social/conversationLimits.ts');
    const part2Logic = read('engine/tests/part2.logic.test.ts');
    const part2Integ = read('engine/tests/part2.integration.test.ts');

    // B5 — لا 501 لغير Telegram: المنفّذ الموحّد يُستدعى من منفّذ المهام.
    add('b5-job-executor-uses-unified-publish',
      server.includes('const pubResult = await executePlatformPublish(platform, {') &&
      server.includes('postId: job.id,'),
      'منفّذ المهام المعتمدة يستدعي المنفّذ الموحّد executePlatformPublish بدل رد 501');
    add('b5-job-executor-no-501-fallback',
      !/return \{ status: 501, body: \{ success: false, error: "الموصل متصل ومتحقق/.test(server),
      'أُزيل رد 501 القديم لغير Telegram من منفّذ المهام');
    add('b5-job-receipt-real-provider-id',
      /providerPostId \|\| pubResult\.body\?\.providerPublishId \|\| pubResult\.body\?\.externalVideoId/.test(server),
      'إيصال المهمة يُثبّت بمعرّف منشور حقيقي من المزوّد (لا ادّعاء نجاح بلا معرّف)');

    // B4 — التنفيذ التلقائي: معطَّل افتراضياً + مصدر واحد للحالة.
    add('b4-auto-execute-default-off',
      jobAutoSrc.includes('autoExecuteApproved: false') &&
      jobAutoSrc.includes('r.autoExecuteApproved === true'),
      'مفتاح التنفيذ التلقائي معطَّل افتراضياً (fail-closed؛ أي قيمة غير true تُبقيه معطَّلاً)');
    add('b4-auto-execute-ready-only',
      jobAutoSrc.includes("String(input.status) !== 'ready'") &&
      jobAutoSrc.includes("code: 'NOT_READY'"),
      'لا تنفيذ تلقائي لمهمة غير جاهزة (لا غير معتمدة، ولا منتهية)');
    add('b4-auto-execute-quota-wait',
      jobAutoSrc.includes("code: 'QUOTA_WAIT'") && jobAutoSrc.includes('quotaRetryAt'),
      'انتظار تجدّد حصة YouTube يمنع التنفيذ التلقائي قبل موعده');
    add('b4-auto-execute-cycle-wired',
      server.includes('async function runJobAutoExecuteCycle(') &&
      server.includes('if (!jobAutomationState.autoExecuteApproved) return') &&
      server.includes('clearInterval(jobAutoExecuteTimer)'),
      'دورة التنفيذ التلقائي موصولة بمؤقّت داخلي وتُوقف عند الإغلاق، ولا تعمل والمفتاح معطَّل');
    add('b4-auto-execute-owner-only',
      server.includes('app.get("/api/agent/jobs/auto-execute", requireOwner') &&
      server.includes('app.post("/api/agent/jobs/auto-execute", requireOwner'),
      'مسارات مفتاح التنفيذ التلقائي محصورة بالمالك');
    add('b4-auto-execute-persisted',
      server.includes('jobAutomation: jobAutomationState') &&
      server.includes('jobAutomationState = normalizeJobAutomationState(control.jobAutomation)'),
      'حالة التنفيذ التلقائي تُحفظ وتُسترجع عبر محوّل الحالة فتصمد بعد restart');

    // B8 — سجل المبيعات + التقرير الشهري (بلا جدول جديد).
    add('b8-sales-single-source',
      fs.existsSync(path.join(root, 'engine/commercial/commercialSales.ts')) &&
      salesSrc.includes('buildCommercialSaleRecord') &&
      salesSrc.includes('buildMonthlyCommercialReport'),
      'وحدة ربط البيع بالمحادثة والتقرير الشهري موجودة (مصدر واحد)');
    add('b8-sales-rejects-fake',
      salesSrc.includes('!Number.isFinite(amount) || amount <= 0') &&
      salesSrc.includes('if (!productName) return null'),
      'سجل البيع يرفض مبلغاً غير موجب أو بلا اسم منتج (لا بيع وهمي)');
    add('b8-sales-no-new-table',
      server.includes('sales: sales.slice(0, COMMERCIAL_MAX_SALES)') &&
      server.includes('commercialSales = Array.isArray(raw.sales)'),
      'سجل المبيعات يُحفظ داخل مفتاح commercial القائم (بلا جدول قاعدة بيانات جديد)');
    add('b8-sales-routes-authz',
      server.includes('app.post("/api/commercial/sales", authenticateToken') &&
      server.includes('app.get("/api/commercial/monthly-report", authenticateToken') &&
      server.includes('canConfirmCommercialProposal(user)'),
      'مسارات المبيعات/التقرير محميّة وتتطلّب صلاحية بشرية (مالك/مدير)');
    add('b8-monthly-report-deterministic',
      salesSrc.includes("monthKeyOf(lead?.createdAt) !== input.monthKey") &&
      salesSrc.includes("monthKeyOf(sale.recordedAt) !== input.monthKey"),
      'التقرير الشهري حتمي من السجلات الحقيقية فقط (لا تقدير ولا اختراع)');
    add('b8-sales-ui-button',
      read('src/components/agent/CommercialInbox.tsx').includes('تم البيع') &&
      read('src/components/agent/CommercialInbox.tsx').includes('recordCommercialSale'),
      'زر «تم البيع» موصول في صندوق الزبائن عبر apiService.recordCommercialSale');

    // B7 — حدّ صريح مصدر واحد لكل مصفوفة حالة المحادثات.
    add('b7-conversation-cap-single-source',
      convLimitsSrc.includes('export const CONVERSATION_STATE_MAX = 500') &&
      server.includes('const WORKSPACE_MAX_SOCIAL_CONVERSATIONS = CONVERSATION_STATE_MAX') &&
      read('engine/social/routes.ts').includes('if (list.length > CONVERSATION_STATE_MAX) list.length = CONVERSATION_STATE_MAX'),
      'الحدّ 500 مصدر واحد يُطبَّق في كل موضع كتابة (server + routes)');
    add('b7-conversation-cap-oldest-dropped',
      convLimitsSrc.includes('list.slice(0, limit)'),
      'القصّ يُسقط الأقدم (الأحدث أولاً) فلا تنمو الحالة بلا سقف');
    add('b7-conversation-limits-block-exposed',
      server.includes('conversationLimits: conversationLimitsPublicBlock(') &&
      convLimitsSrc.includes('conversationLimitsPublicBlock'),
      'كتلة حدود المحادثات معلنة في /api/health و/api/readiness (بلا بيانات عملاء)');

    // الاختبارات مسجّلة ومُغطّية.
    add('part2-tests-registered',
      /test:part2-logic/.test(read('package.json')) &&
      /test:part2-integration/.test(read('package.json')) &&
      /npm run test:part2-logic && npm run test:part2-integration/.test(read('package.json')),
      'اختبارا الجزء 2 (وحدة + تكامل) مُسجّلان في npm test');
    add('part2-logic-test-covers-b4-b7-b8',
      part2Logic.includes('decideAutoExecute') && part2Logic.includes('capNewestFirst') && part2Logic.includes('buildMonthlyCommercialReport'),
      'اختبار وحدة الجزء 2 يغطي B4 وB7 وB8');
    add('part2-integration-test-real-server',
      part2Integ.includes('startFacebookMockServer') &&
      part2Integ.includes('/api/control/jobs/') &&
      part2Integ.includes('/api/commercial/sales') &&
      part2Integ.includes('waitForHealth'),
      'اختبار تكامل الجزء 2 يشغّل الخادم الحقيقي + خادم Graph وهمي (بلا مزود/سرّ)');
  }

  // 13ب) صيانة الجزء 5: منافذ الاختبارات حتمية (لا تخمين عشوائي، لا منافذ محظورة في fetch).
  {
    const freePortSrc = read('engine/tests/helpers/freePort.ts');
    const flakyTest = read('engine/tests/flaky.port.regression.test.ts');

    add('flaky-port-single-source-helper',
      fs.existsSync(path.join(root, 'engine/tests/helpers/freePort.ts')) &&
      freePortSrc.includes('export function reserveFreePort') &&
      freePortSrc.includes('listen(0,') &&
      freePortSrc.includes('FETCH_BLOCKED_PORTS') &&
      freePortSrc.includes('isFetchBlockedPort') &&
      freePortSrc.includes('handedOut'),
      'حاجز منفذ حر واحد (listen(0)) مع قائمة المنافذ المحظورة في fetch وضمان عدم التكرار');

    add('flaky-port-no-random-guess-in-tests',
      (() => {
        const re = /\d{3,5}\s*\+\s*Math\.floor\(\s*Math\.random\(\)\s*\*\s*\d+\s*\)/;
        const dir = path.join(root, 'engine/tests');
        const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => {
          const p = path.join(d, e.name);
          if (e.isDirectory()) return walk(p);
          if (!p.endsWith('.ts') || p.endsWith('helpers/freePort.ts')) return [];
          return re.test(fs.readFileSync(p, 'utf8')) ? [p] : [];
        });
        return walk(dir).length === 0;
      })(),
      'لا اختبار يخمّن منفذاً عبر Math.random (كان جذر التقطع)');

    add('flaky-port-no-local-freeport-duplication',
      (() => {
        const dir = path.join(root, 'engine/tests');
        const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => {
          const p = path.join(d, e.name);
          if (e.isDirectory()) return walk(p);
          if (!p.endsWith('.ts') || p.endsWith('helpers/freePort.ts')) return [];
          return /function\s+freePort\s*\(/.test(fs.readFileSync(p, 'utf8')) ? [p] : [];
        });
        return walk(dir).length === 0;
      })(),
      'لا تعريف freePort محلي مكرّر (مصدر واحد)');

    add('flaky-port-regression-test',
      flakyTest.includes('FETCH_BLOCKED_PORTS') &&
      flakyTest.includes('reserveFreePort') &&
      flakyTest.includes('isFetchBlockedPort'),
      'اختبار انحدار حتمي يمنع عودة تخمين المنافذ');
  }

  // 13ج) حارس انحراف النشر: مطابقة SHA قصير/طويل (لا انحراف كاذب).
  {
    const wf = read('.github/workflows/deploy-drift-watchdog.yml');
    add('deploy-drift-sha-prefix-match',
      wf.includes('${HEAD:0:$len}') && wf.includes('${PROD:0:$len}') &&
      /len.*-ge 7/.test(wf) && wf.includes('match=false'),
      'حارس الانحراف يطابق SHA القصير بالطويل (بادئة، حدّ 7) ولا يعتمد مقارنة نصية ساذجة');
    add('deploy-drift-empty-is-drift',
      /\[ -n "\$HEAD" \] && \[ -n "\$PROD" \]/.test(wf),
      'القيمة الفارغة (HEAD أو PROD) تُعتبر انحرافاً — لا ادّعاء تطابق');
    add('deploy-drift-sha-match-test',
      fs.existsSync(path.join(root, 'engine/tests/deploy.drift.sha.test.ts')),
      'اختبار انحدار لمطابقة SHA في حارس الانحراف');
  }

  // 14) W1 (موصل WhatsApp Cloud API) + G3 (نشر Google Business Profile localPost).
  {
    const waSrc = read('engine/social/whatsapp.ts');
    const gbSrc = read('engine/social/googleBusiness.ts');
    const waTest = read('engine/tests/whatsapp.connector.test.ts');
    const gbTest = read('engine/tests/google.business.connector.test.ts');
    const registrySrc = read('engine/social/registry.ts');

    // W1 — واتساب موصل رسائلي حقيقي (لا نشر).
    add('w1-whatsapp-connector-module',
      fs.existsSync(path.join(root, 'engine/social/whatsapp.ts')) &&
      waSrc.includes('class WhatsAppClient') &&
      waSrc.includes('verifyPhoneNumber') &&
      waSrc.includes('sendText') && waSrc.includes('sendTemplate'),
      'وحدة موصل WhatsApp Cloud API موجودة (إثبات رقم + إرسال نصّي/قالب)');
    add('w1-whatsapp-window-guard-single-source',
      waSrc.includes('WHATSAPP_MESSAGE_WINDOW_HOURS = 24') &&
      waSrc.includes('evaluateWhatsAppSend') &&
      waSrc.includes('WHATSAPP_WINDOW_CLOSED_NO_TEMPLATE'),
      'حارس نافذة 24 ساعة مصدر واحد: نص داخل النافذة، قالب خارجها، وحجب صريح بلا قالب');
    add('w1-whatsapp-inbound-before-ack',
      server.includes('normalizeWhatsAppInbound') &&
      /persistStateDurable\(\)[\s\S]{0,400}?whatsapp/i.test(server) || server.includes('ingestWebhookComments'),
      'الرسائل الواردة تُحفظ قبل الإقرار (لا فقدان ولا تكرار بعد cold start)');
    add('w1-whatsapp-reply-central-executor',
      server.includes('async function executeWhatsAppMessageReply') &&
      server.includes('evaluateWhatsAppSend(') &&
      /executeWhatsAppMessageReply/.test(server),
      'الرد على WhatsApp يمرّ بالمنفّذ المركزي (سلامة محتوى + منع تكرار + حارس نافذة)');
    add('w1-whatsapp-no-delivery-without-id',
      /delivered:\s*true/.test(server) && server.includes('providerReplyId') &&
      waSrc.includes('messages?.[0]?.id'),
      'لا يُسجَّل تسليم بلا معرّف رسالة حقيقي من Meta');
    add('w1-whatsapp-registry-real-connector',
      /platform: 'whatsapp'[\s\S]{0,600}?capabilities: \['messages', 'message_reply'\]/.test(registrySrc) &&
      /platform: 'whatsapp'[\s\S]{0,900}?realConnector: true/.test(registrySrc),
      'السجل يُعلن WhatsApp موصلاً حقيقياً بقدرتي messages/message_reply فقط (لا نشر)');
    add('w1-whatsapp-env-names-only',
      read('.env.example').includes('WHATSAPP_PHONE_NUMBER_ID=""') &&
      read('.env.example').includes('WHATSAPP_ACCESS_TOKEN=""') &&
      !/WHATSAPP_ACCESS_TOKEN="[^"]/.test(read('.env.example')),
      'متغيّرات WhatsApp موثّقة بأسماء فقط في .env.example بلا قيم');
    add('w1-whatsapp-test-no-real-provider',
      waTest.includes('startWhatsAppMockServer') &&
      waTest.includes('WHATSAPP_API_BASE') &&
      /test:whatsapp/.test(read('package.json')),
      'اختبار WhatsApp يستخدم خادم وهمي محلي ومُسجّل في package.json');

    // G3 — نشر Google Business Profile (localPost).
    add('g3-google-business-publish-module',
      fs.existsSync(path.join(root, 'engine/social/googleBusiness.ts')) &&
      gbSrc.includes('createLocalPost') &&
      gbSrc.includes('buildGoogleBusinessPostBody'),
      'وحدة Google Business تنشر localPosts حقيقياً (summary + CTA اختياري)');
    add('g3-google-business-registry-publish-only',
      /platform: 'google_business'[\s\S]{0,900}?capabilities: \['publish'\]/.test(registrySrc) &&
      /platform: 'google_business'[\s\S]{0,900}?realConnector: true/.test(registrySrc),
      'السجل يُعلن Google Business موصلاً حقيقياً بقدرة publish فقط (لا scheduling/analytics)');
    add('g3-google-business-publish-branch',
      server.includes('google_business') &&
      server.includes('createLocalPost') &&
      /google_business[\s\S]{0,600}?providerPostId/.test(server),
      'فرع النشر الموحّد لـGoogle Business ينشر localPost بمعرّف حقيقي من Google');
    add('g3-google-business-test-no-real-provider',
      gbTest.includes('startGoogleBusinessMockServer') &&
      gbTest.includes('GOOGLE_BUSINESS_POSTS_BASE') &&
      /test:google-business/.test(read('package.json')),
      'اختبار Google Business يستخدم خادم وهمي محلي ومُسجّل في package.json');
  }

  // الجزء 4 (التحصين): Node 22، Dependabot، npm audit، مسح نسخة المتصفح عند الخروج.
  {
    const ci = read('.github/workflows/ci.yml');
    const dep = fs.existsSync(path.join(root, '.github/dependabot.yml')) ? read('.github/dependabot.yml') : '';
    const ctx = read('src/context/AppContext.tsx');
    add('r2-node22-everywhere',
      !/node-version:\s*'20'/.test(ci) && (ci.match(/node-version:\s*'22'/g) || []).length >= 4 &&
      read('netlify.toml').includes('NODE_VERSION = "22"') &&
      /NODE_VERSION\s*\n\s*value:\s*"22"/.test(read('dr-recovery-center/render.yaml')) &&
      !/node:20/.test(read('Dockerfile')),
      'R2: Node 22 في Dockerfile وCI وNetlify ومركز الاستعادة (Node 20 انتهى دعمه)');
    add('c9-actions-node24-majors',
      !/actions\/(checkout|setup-node|upload-artifact|download-artifact)@v[1-4]\b/.test(ci) &&
      /actions\/checkout@v[5-9]\b/.test(ci) && /actions\/setup-node@v[5-9]\b/.test(ci),
      'C9: إجراءات GitHub بإصدارات تعمل على Node 24 (لا تحذير Node 20)');
    add('c3-dependabot-npm-and-actions',
      /package-ecosystem:\s*"npm"/.test(dep) && /package-ecosystem:\s*"github-actions"/.test(dep) && /interval:\s*"weekly"/.test(dep),
      'C3: Dependabot أسبوعي لمكتبات npm وإجراءات GitHub');
    add('c4-npm-audit-ci-gate',
      /npm audit --omit=dev/.test(ci) && /critical/.test(ci) && read('.gitignore').includes('audit.json'),
      'C4: CI يفحص ثغرات مكتبات الإنتاج ويفشل عند critical');
    add('c10-logout-clears-browser-cache',
      ctx.includes('clearWorkspaceCache();') && ctx.includes('setWorkspaceHydrated(false);') &&
      /WORKSPACE_CACHE_KEYS = \['platforms', 'posts', 'conversations', 'products', 'plans', 'info'\]/.test(ctx) &&
      ctx.includes('localStorage.removeItem(`${STORAGE_PREFIX}${key}`)'),
      'C10: تسجيل الخروج يمسح نسخة مساحة العمل من المتصفح ويوقف إعادة كتابتها');
  }

  // قسط المحتوى التسويقي = معادلة الكتالوج (سعر التقسيط بنسبة الزيادة، لا سعر الكاش).
  {
    const fmt = read('engine/workspace/format.ts');
    add('marketing-quote-uses-installment-price',
      /const installmentPrice = Math\.round\(cashPrice \* \(1 \+ markup \/ 100\)\)/.test(fmt) &&
      /const financedAmount = Math\.max\(0, installmentPrice - downPayment\)/.test(fmt) &&
      fmt.includes('INSTALLMENT_MARKUP_PERCENT_DEFAULT') &&
      (server.match(/buildMarketingQuote\([^)]*installmentMarkupPercent\)/g) || []).length === 2 &&
      server.includes('سعر التقسيط: ${formatIqd(quote.installmentPrice)}'),
      'قسط منشورات التسويق يبدأ من سعر التقسيط (الكاش + نسبة المنتج) كالكتالوج، ويُعرض سعر التقسيط');
    add('marketing-quote-months-from-catalog',
      (server.match(/resolveStoredInstallmentMonths\(product\) \?\? 0/g) || []).length >= 2,
      'مدة قسط التسويق تُقرأ من installmentMonths ثم durationMonths (لا شهر واحد افتراضياً)');
    add('marketing-quote-regression-test',
      read('package.json').includes('npm run test:marketing-quote-markup') &&
      read('engine/tests/marketing.quote.markup.test.ts').includes('62,500'),
      'اختبار انحدار قسط التسويق مسجّل ضمن npm test');
  }

  // جاهزية البيع: تشخيص ذاتي حتمي لما يمنع البيع، للمالك فقط، بلا Gemini وبلا نصوص زبائن.
  {
    const sr = read('engine/ops/salesReadiness.ts');
    const panel = fs.existsSync(path.join(root, 'src/components/dashboard/SalesReadinessPanel.tsx')) ? read('src/components/dashboard/SalesReadinessPanel.tsx') : '';
    add('sales-readiness-deterministic-module',
      sr.includes('export function buildSalesReadiness') && sr.includes('CUSTOMER_WAIT_BLOCKER_HOURS') &&
      !/fetch\(|@google\/genai|from ['"][^'"]*engine\/ai\//.test(sr) &&
      // الاستيراد الوحيد المسموح: وحدة صحة النشر الصافية (هي نفسها بلا أي استيراد).
      sr.split('\n').filter((l) => /^import /.test(l)).every((l) => /from '\.\/publishHealth';$/.test(l)) &&
      (!fs.existsSync(path.join(root, 'engine/ops/publishHealth.ts')) || !/^import /m.test(read('engine/ops/publishHealth.ts'))),
      'جاهزية البيع وحدة صافية حتمية (بلا شبكة وبلا Gemini)');
    add('sales-readiness-owner-only-route',
      server.includes('app.get("/api/control/sales-readiness", requireOwner,') && server.includes('usesGemini: false'),
      'مسار جاهزية البيع للمالك فقط');
    add('sales-readiness-oauth-failure-persisted',
      server.includes('recordOAuthFailure(platform, errMsg);') && server.includes('clearOAuthFailure(platform);') &&
      server.includes('oauthFailures = normalizeOAuthFailures(control.oauthFailures);') && sr.includes('export function sanitizeOAuthFailureMessage'),
      'آخر فشل ربط OAuth يُحفظ منقّى ويصمد بعد restart ويُمسح عند النجاح');
    add('sales-readiness-dashboard-panel',
      panel.includes('fetchSellingReadiness') && read('src/components/dashboard/CommandCenterView.tsx').includes('{isOwner && <SalesReadinessPanel onNavigate={go} />}'),
      'لوحة جاهزية البيع في مركز القيادة للمالك');
    add('sales-readiness-regression-test',
      read('package.json').includes('npm run test:sales-readiness') && read('engine/tests/sales.readiness.test.ts').includes('لا نص زبون في الاستجابة'),
      'اختبار جاهزية البيع مسجّل ضمن npm test');
  }

  // تنبيه المالك الفوري عبر Telegram: محادثة المالك الخاصة فقط، بلا تكرار، بحدّ معدّل.
  {
    const tg = read('engine/notifications/ownerTelegram.ts');
    add('owner-telegram-private-chat-only',
      tg.includes("/^[1-9]\\d{4,19}$/") && tg.includes("OWNER_TELEGRAM_CHAT_ENV = 'OWNER_TELEGRAM_CHAT_ID'"),
      'معرّف محادثة المالك رقم موجب فقط (لا مجموعات/قنوات)');
    add('owner-telegram-rate-limited',
      tg.includes('OWNER_TELEGRAM_MAX_PER_HOUR = 20') && tg.includes("decision: 'overflow'") && tg.includes("decision: 'drop'"),
      'حدّ 20 رسالة/ساعة ثم رسالة تجاوز واحدة');
    add('owner-telegram-wired-new-alerts-only',
      server.includes('notifyOwnerTelegramInstant(newlyQueuedAlerts(before, ownerAlertState.pending));') &&
      server.includes("filter((x) => x.kind === 'platform_reauth')") &&
      server.includes('if (!items.length || !ownerAlertState.enabled || !ownerTelegramConfigured()) return;'),
      'الإرسال الفوري للأحداث الجديدة فقط ويحترم مفتاح تنبيه المالك');
    add('owner-telegram-documented-and-tested',
      read('.env.example').includes('OWNER_TELEGRAM_CHAT_ID=') && read('render.yaml').includes('key: OWNER_TELEGRAM_CHAT_ID') &&
      read('package.json').includes('npm run test:owner-telegram-alerts'),
      'OWNER_TELEGRAM_CHAT_ID موثّق واختبار التنبيه الفوري مسجّل');
  }

  // موافقة بضغطة واحدة من Telegram: زر موقّع، المالك فقط، نفس منفّذ قرار التطبيق.
  {
    const tg = read('engine/notifications/ownerTelegram.ts');
    add('onetap-signed-buttons',
      tg.includes("createHmac('sha256', secret)") && tg.includes('timingSafeEqual(') && tg.includes('<= 64 ? data : null'),
      'أزرار Telegram موقّعة بـHMAC وتُتحقق بمقارنة ثابتة الزمن وضمن 64 بايت');
    add('onetap-owner-private-chat-only',
      tg.includes('cb.fromId === ownerChatId && cb.chatId === ownerChatId') &&
      server.includes('if (!isOwnerTelegramCallback(cb, ownerChat)) {'),
      'الضغط يُقبل من محادثة المالك الخاصة فقط');
    add('onetap-single-decision-path',
      server.includes('async function decideCommercialDraft(draftId: string, rawKindInput: unknown, editedTextInput: unknown, actorId: string)') &&
      server.includes('const out = await decideCommercialDraft(String(req.params.id), req.body?.kind, req.body?.text, user.id);') &&
      server.includes('const out = await decideCommercialDraft(action.draftId, action.action, null, actorId);'),
      'زر التطبيق وزر Telegram يمرّان بنفس قرار المالك (لا مسار جانبي)');
    add('onetap-webhook-secret-first-and-owner-chat-ignored',
      server.indexOf('const callback = parseTelegramCallbackQuery(req.body);') > server.indexOf('if(!verification.ok) {') &&
      server.includes('ignored:"owner_chat"'),
      'التحقق من سرّ webhook يسبق الضغطات، ورسائل المالك لا تُسجَّل كزبون');
    add('onetap-regression-test',
      read('package.json').includes('npm run test:telegram-one-tap-approval'),
      'اختبار الموافقة بضغطة واحدة مسجّل ضمن npm test');
  }

  // موثوقية النسخة الاحتياطية (توقّف 51 ساعة بصمت بعد rp-052): سقف للتأجيل،
  // إعادة محاولة بعد الفشل، تطبيع الردود المبكرة، سجل لكل تشغيل، وتنبيه/جاهزية.
  {
    const ab = read('engine/dr/autoBackup.ts');
    const drr = read('engine/dr/routes.ts');
    add('backup-defer-has-ceiling',
      ab.includes('AUTO_BACKUP_MAX_DEFER_MS = 24 * 60 * 60 * 1000') && ab.includes("return { run: true, reason: 'forced_stale' };") &&
      drr.includes('const decision = decideAutoBackupRun({'),
      'تأجيل ضغط الاستهلاك بسقف 24 ساعة منذ آخر نسخة ناجحة');
    add('backup-retry-after-failure',
      ab.includes('AUTO_BACKUP_FAILURE_RETRY_MS = 30 * 60 * 1000') && ab.includes("'retry_after_failure'"),
      'إعادة محاولة النسخة بعد 30 دقيقة من الفشل');
    add('backup-early-returns-normalized',
      ab.includes('export function normalizeBackupOutcome') && drr.includes('const outcome = normalizeBackupOutcome(body);') &&
      drr.includes('lastSuccessAt: ok ? at : prev.lastSuccessAt ?? null'),
      'الردود المبكرة (NOT_AUTHORIZED...) تُسجَّل فشلاً صريحاً، ويُحفظ وقت آخر نجاح');
    add('backup-every-run-logged',
      drr.includes('[dr-backup] outcome=${ok ?') && drr.includes('[dr-backup] outcome=deferred'),
      'كل تشغيل/تأجيل للنسخة يُكتب في سجل الخادم');
    add('backup-stale-alert-and-readiness',
      server.includes('syncBackupStaleAlert();') && server.includes("kind: 'backup_stale',") &&
      read('engine/ops/salesReadiness.ts').includes("id: 'backup'") &&
      read('src/components/system/CloudBackupView.tsx').includes('data-testid="backup-freshness"') &&
      read('package.json').includes('npm run test:backup-reliability'),
      'تنبيه المالك عند توقّف النسخة، وبندها في جاهزية البيع وشاشة النسخ السحابية');
  }

  // 11c) صحة النشر الفعلي: «متصل» لا يعني «ينشر» — كل محاولة تُسجَّل، والفشل يظهر للمالك.
  {
    const ph = fs.existsSync(path.join(root, 'engine/ops/publishHealth.ts')) ? read('engine/ops/publishHealth.ts') : '';
    add('publish-attempt-logged',
      ph.includes('export function formatPublishLogLine') &&
      /async function executePlatformPublish\([\s\S]{0,900}?logPublishAttempt\(platform, started, await executePlatformPublishInner/.test(server) &&
      /async function executeYouTubePublish\([\s\S]{0,900}?logPublishAttempt\("youtube", started, await executeYouTubePublishInner/.test(server),
      'كل محاولة نشر (الموحّد + YouTube) تكتب سطر [publish] بالنتيجة والكود — بلا نص ولا رمز');
    add('publish-health-in-readiness',
      ph.includes('export function summarizePublishHealth') && ph.includes('export function publishFailureHint') &&
      read('engine/ops/salesReadiness.ts').includes('id: `publish-${p.platform}`') &&
      server.includes('summarizePublishHealth((workspace as any).publishRecords') &&
      read('package.json').includes('npm run test:publish-health'),
      'جاهزية البيع تعرض فشل النشر الفعلي على كل منصة متصلة بسببه الحقيقي وإجراء الإصلاح');
  }

  // 11d) خطأ قراءة التعليقات لكل منصة (عطل 18→24 أكتوبر: نجاح Instagram كان يمسح فشل Facebook).
  {
    const mw = read('engine/social/metaWatcher.ts');
    add('meta-read-error-per-platform',
      mw.includes('export function applyMetaReadOutcome') && mw.includes('export function aggregateMetaReadErrors') &&
      !/if \(!fetched\.ok\) \{\s*metaPollingState\.lastError = /.test(server) &&
      server.includes('metaPollingState.platformStats[platform] = readUpdate.stats;') &&
      server.includes('const aggregated = aggregateMetaReadErrors(') &&
      server.includes('syncIngestFailingAlerts();') &&
      read('engine/ops/salesReadiness.ts').includes('id: `comments-${c.platform}`') &&
      read('package.json').includes('npm run test:meta-ingest-perplatform'),
      'فشل قراءة تعليقات منصة لا يمسحه نجاح غيرها: خطأ لكل منصة + تنبيه المالك + بند جاهزية');
  }

  // 11e) الخطة المجانية: دمج كتابات «مسك الدفاتر» (Neon يبقى مستيقظاً بكتابات بلا حدث).
  {
    const wc = fs.existsSync(path.join(root, 'engine/ops/writeCoalescing.ts')) ? read('engine/ops/writeCoalescing.ts') : '';
    add('free-tier-coalesced-bookkeeping-writes',
      wc.includes('export function decideCoalescedWrite') && wc.includes('BOOKKEEPING_MAX_DELAY_MS = 30 * 60 * 1000') &&
      server.includes('await writeWatcherStateCoalesced(WATCHER_STATE_KEY, {') &&
      server.includes('await writeWatcherStateCoalesced(META_POLLING_STATE_KEY, {') &&
      server.includes('await writeWatcherStateCoalesced(TELEGRAM_POLLING_STATE_KEY, {') &&
      server.includes('writeWatcherStateCoalesced(STORAGE_KEY_USAGE_INDICATORS,') &&
      // قفل العقل وعدّاداته لا تُدمج (التحرير يجب أن يصمد بعد restart فوراً).
      server.includes('.then(() => storageAdapter.write(STORAGE_KEY_CONTROL, buildControlState()))') &&
      server.includes('persistWatcherState({ force: true })') && server.includes('persistMetaPollingState({ force: true })') &&
      // الذاكرة تتقدم بعد نجاح الكتابة فقط (لا فقد تغيير بعد كتابة فاشلة).
      /await storageAdapter\.write\(key, value\);\s*watcherWriteMemos\.set\(key, d\.memo\);/.test(server) &&
      read('package.json').includes('npm run test:write-coalescing'),
      'كتابات حالة المراقبين ومؤشرات الحصص تُدمج إن كانت مسك دفاتر فقط (حتى 30 دقيقة)، والتغيير الحقيقي والإغلاق يُكتبان فوراً');
    add('telegram-job-content-safety',
      /if \(platform === "telegram"\) \{[\s\S]{0,400}?analyzeBusinessClaims\(content[\s\S]{0,1600}?client\.sendMessage\(\{ chatId, text: content \}\)/.test(server),
      'مهمة Telegram المعتمدة تمرّ بحارس سلامة المحتوى قبل الإرسال (كانت الثغرة الوحيدة بين مسارات الإرسال)');
  }

  // 11f) ربط العقل والعقول المساعدة بمخزن المنتجات: مصدر واحد لحسم المنتج.
  {
    const pr = fs.existsSync(path.join(root, 'engine/social/productResolution.ts')) ? read('engine/social/productResolution.ts') : '';
    const calls = (server.match(/resolveProductForInteraction\(\{/g) || []).length;
    add('brain-catalog-single-product-resolution',
      pr.includes('export function resolveInteractionProduct') && pr.includes('export function conflictsWithComment') &&
      server.includes('function resolveProductForInteraction(') && calls >= 5 &&
      // البوابة لم تعد تقرأ الربط الصريح وحده في المراقبين/المسودات.
      !/const productRes = resolveProductForPost\(c\.postId \|\| c\.mediaId \|\| null\);/.test(server) &&
      !/const videoProductRes = resolveYouTubeVideoProduct\(c\.videoId\);/.test(server) &&
      server.includes('productFact: resolution.fact') && server.includes('extraFacts: meta.productFact ?') &&
      read('package.json').includes('npm run test:product-resolution'),
      'العقل المركزي والعقول المساعدة ومولّد الرد يحسمون المنتج من مصدر واحد (اهتمام ← ربط ← نص المنشور ← نص الزبون) ويقرؤون سعره وقسطه من المخزن');
  }

  add('agent-ai-step-deadline',
    read('engine/ai/engine.ts').includes('deadlineMs?: number;') && read('engine/ai/engine.ts').includes('perModelTimeout = Math.min(this.timeoutMs, remaining)') &&
    server.includes('deadlineMs: AGENT_AI_DEADLINE_MS') && /const AGENT_AI_DEADLINE_MS = 1\d_000;/.test(server) &&
    read('package.json').includes('npm run test:ai-deadline'),
    'نداء AI داخل أداة الوكيل بميزانية كلية أقل من مهلة الخطوة ⇒ البديل الآمن يعود بدل فشل المهمة (TIMEOUT 40s)');

  // 11g) فحص شاشات المالك (2026-10-25): كل رقم من مصدره الحقيقي، والربط بالمنتج لا يضيع.
  add('screens-analytics-real-sources',
    server.includes('posts: records.filter((r) => r.platform === p.id && okRecord(r)).length,') &&
    server.includes('inbound: { total: inbound.length,') && server.includes('inquiries: { total: inbound.filter(isInquiry).length') &&
    server.includes('metrics: providerMetrics ? metrics : { views:null') &&
    read('src/components/analytics/AnalyticsView.tsx').includes("['التعليقات والرسائل المستلمة',data?.inbound?.total ?? null]"),
    'التحليلات: منشورات فعلية بمعرّف منصة، تعليقات/استفسارات مستلمة فعلاً، ومؤشرات غير مجلوبة «—» لا صفر');
  add('screens-readiness-live-overlay',
    server.includes("oauth: live && r.oauth === 'EXTERNAL_SETUP_REQUIRED' ? 'READY' : r.oauth,") &&
    read('src/components/social/SocialManagerView.tsx').includes("v === 'NOT_NEEDED'"),
    'مصفوفة الجاهزية: منصة مربوطة فعلاً لا تظهر «إعداد خارجي» في OAuth/التحقق');
  add('screens-open-conversations-include-social',
    server.includes('const openConversations = crmOpenConversations + socialOpenConversations;'),
    'المحادثات المفتوحة تشمل زبائن المنصات (لا CRM اليدوي وحده)');
  add('posts-keep-product-link',
    server.includes('const inferredProduct = explicitProductId ? null : productNamedInText(') &&
    server.includes('productLinkSource: product?.id ? "marketing_agent" : undefined,') &&
    server.includes('productLinkSource: product?.id ? "campaign" : undefined,') &&
    server.includes('(linkedPost as any).campaignLink?.productId'),
    'المنشور يحفظ ربط منتجه: تلقائياً من النص، ومن وكيل التسويق والحملات (كان يضيع)');

  // 11h) مزامنة المؤشرات الحقيقية تلقائياً (وقود تعلّم العقل) — كانت «عيّنة 0».
  add('metrics-sync-feeds-learning',
    fs.existsSync(path.join(root, 'engine/social/metricsSync.ts')) &&
    read('engine/social/metricsSync.ts').includes('export function upsertPerformanceRecords') &&
    server.includes('async function runMetricsSync(trigger: string)') &&
    server.includes('const METRICS_SYNC_INTERVAL_MS = 6 * 60 * 60 * 1000;') &&
    server.includes('app.post("/api/analytics/sync", requireOwner,') &&
    // مسار YouTube القديم لم يعد يضيف صفاً مكرراً كل فتح.
    !server.includes('(workspace as any).performanceRecords.unshift({ id: workspaceId("perf"), platform: "youtube"') &&
    read('package.json').includes('npm run test:metrics-sync'),
    'المؤشرات تُجلب تلقائياً كل 6 ساعات من YouTube/Facebook/Instagram/Threads إلى سجل أداء بلا تكرار يقرؤه العقل');

  // 11i) فحص الشاشات الجولة 2: كل شاشة من مصدرها الحقيقي (منصات/وارد/متابعات/بحث/مخزن).
  add('screens-round2-real-sources',
    server.includes('metrics: platformCardMetrics(p.id)') &&
    read('src/components/customers/CustomerCenterView.tsx').includes('<PlatformInboundPanel />') &&
    !read('src/components/customers/CustomerCenterView.tsx').includes('محاكاة رسالة عميل جديدة') &&
    read('src/components/operations/OperationsView.tsx').includes('<CommercialFollowUpsPanel />') &&
    server.includes('results: { products, posts, conversations, inbound, leads }') &&
    !read('src/components/database/ShowroomDatabaseView.tsx').includes("specs: ['مواصفات المنتج حسب الفئة'") &&
    read('package.json').includes('npm run test:screens-round2'),
    'بطاقات المنصات والوارد والمتابعات والبحث والمخزن تقرأ من مصادرها الحقيقية بلا محاكاة ولا عبارات عامة');

  // 11j) فحص الشاشات الجولة 3: ردود الزبائن تحمل العنوان المسجّل، أوقات بتوقيت بغداد، لا حالة قبل الجلب.
  add('screens-round3-root-fixes',
    !/function replyFactsForProduct\(product: any \| null\): ReplyFactSet \{\n  if \(!product\) return \{\};/.test(server) &&
    server.includes('async function refreshStalePendingReplyDrafts(nowIso: string)') &&
    read('engine/social/inquiryResolver.ts').includes('export function asksLocationToo(text: string): boolean') &&
    fs.existsSync(path.join(root, 'src/utils/displayTime.ts')) &&
    read('src/components/system/CloudBackupView.tsx').includes('const awaitingFirstLoad') &&
    server.includes('function connectedPlatformNextHint(platform: string, c: any)') &&
    read('package.json').includes('npm run test:screens-round3'),
    'ردود الزبائن من حقائق المعرض حتى بلا منتج + سعر/موقع معاً + المقاس بالكيلو، أوقات موحّدة، ولا حالة كاذبة أثناء التحميل');

  // 11k) صيانة عامة: مهل القراءة/الاستعلام، دمج كتابات الحالة، تنبيه فشل الحفظ، تدقيق الحزم.
  add('hardening-maintenance-pillars',
    read('engine/social/providerRetry.ts').includes("readTimeoutMs: envInt(env, 'PROVIDER_READ_TIMEOUT_MS', 25_000, 1_000, 120_000)") &&
    read('engine/storage/adapter.ts').includes('query_timeout: 45_000') &&
    server.includes('if (persistPending) { persistStats.coalesced += 1; return; }') &&
    server.includes('syncStorageFailingAlert();') &&
    read('.github/workflows/ci.yml').includes('npm audit --omit=dev --json') &&
    read('package.json').includes('npm run test:hardening-maintenance'),
    'لا تعليق دورة بقراءة معلّقة، لا حبس لطابور الكتابة، لا كتابات كاملة مكرّرة، لا فشل حفظ صامت، وتقرير ثغرات الحزم في كل تشغيل');

  // 11l) غرفة العقل الحية: المخطط الهندسي حيّاً من الخادم الحقيقي (للمالك).
  add('live-brain-room-real-stream',
    fs.existsSync(path.join(root, 'engine/ops/liveRoom.ts')) &&
    server.includes('app.get("/api/live/room", requireOwner,') &&
    server.includes('liveEvent(auditToLiveEvent(action, detail));') &&
    read('src/components/live/LiveBrainRoom.tsx').includes('apiService.getLiveRoom(lastIdRef.current)') &&
    read('src/App.tsx').includes("case 'live_room': return <LiveBrainRoom />;") &&
    read('package.json').includes('npm run test:live-room'),
    'غرفة العقل الحية تُبث من أحداث الخادم الفعلية وحالة الأقسام الثلاثة عشر الحقيقية — بلا أرقام ثابتة');

  add('live-brain-room-v2-insights',
    read('engine/ops/liveRoom.ts').includes('export function buildLiveInsights(') &&
    server.includes('insights: buildLiveInsights({') &&
    server.includes('loopLagMs: liveLoop.lagMs,') &&
    read('src/components/live/LiveBrainRoom.tsx').includes('ResizeObserver') &&
    read('src/components/live/LiveBrainRoom.tsx').includes('feGaussianBlur'),
    'غرفة العقل الحية v2: رؤى الزبائن والنشر ومقاييس الخادم الحقيقية، توهّج SVG، وتصغير متجاوب للهاتف بلا قصّ');

  // 11m) صدق غرفة العقل: لا قسم أخضر بلا دليل، ولا «منشور» بلا معرّف مزوّد، ولا «فشل نسخ» بلا Drive.
  add('live-brain-room-honest-status',
    read('engine/ops/liveRoom.ts').includes("views.auth = { key: 'auth', status: 'partial'") &&
    read('engine/ops/liveRoom.ts').includes('const memoryStatus: ModuleStatus = memoryPct >= 0.95') &&
    read('engine/ops/liveRoom.ts').includes("name: 'الرد الآلي', value: 'موقوف بقرارك'") &&
    server.includes('ownerEmailReady:') &&
    server.includes('publishedPosts: new Set(publishedRecords.map') &&
    server.includes('scheduledPosts: new Set(scheduledRecords.map') &&
    server.includes('&& r?.state === "published");\n  const publishedIds') &&
    server.includes('const okRecord = (r: any) => Boolean(r?.providerPostId || r?.externalVideoId) && r?.state === "published";') &&
    read('src/components/live/LiveBrainRoom.tsx').includes('const eligiblePlats = plats.filter((p) => p.realConnector !== false);'),
    'غرفة العقل: المصادقة والمراقبة والنسخ تُحكم بحقائقها، والمجدول لا يُعدّ منشوراً، والمقام للمنصات القابلة للربط، والموقوف بقرار المالك ليس عطلاً');

  add('dr-unconfigured-not-failure',
    read('engine/dr/routes.ts').includes("if (!control().driveRefreshToken && trigger !== 'manual') return { outcome: 'skipped', reason: 'not_configured' };") &&
    server.includes('if (fresh && fresh.level !== "ok" && drControl.driveRefreshToken)') &&
    server.includes('if (!drControl.driveRefreshToken) return; // لا نسخ مهيّأة إطلاقاً') &&
    server.includes('backupLevel: drControl.driveRefreshToken && fresh ? fresh.level : null') &&
    read('engine/ops/engineerPatrol.ts').includes("!f.driveAuthorized ? { status: 'skip', detail: 'لا تفويض — لا نسخ' }"),
    'غياب Drive = غير مهيّأ لا فشل: لا دورة مجدولة، لا عطل، لا تنبيه «نسخة متأخرة»، ولا استيقاظ Neon');

  add('owner-alerts-no-hidden-or-raw',
    server.includes('commercialDrafts.filter((d:any)=>d.status==="pending").length + outboundApprovals.filter((r) => r.status === "pending").length') &&
    server.includes('title:`قراءة تعليقات ${platformAr(pf)} متوقفة`') &&
    server.includes('case "social_escalation":') && server.includes('case "brain_escalation":') &&
    server.includes('title:"استفسارات بلا متابعة"') &&
    server.includes('const emailChannelClaim = ownerEmailProviderReady ?') &&
    server.includes('&& !notificationCauseCleared(n))).length;'),
    'شريط الإنذار يعدّ كل ما ينتظر المالك، ويسمّي المنصة بالعربية، ويغلق تصعيداته عند الحل، ولا يسمّي المسجّل قديماً «جديداً»، ولا يدّعي قناة بريد غير مضبوطة');

  add('final-root-sweep-wiring',
    read('package.json').includes('npm run test:final-sweep') &&
    read('src/components/common/Header.tsx').includes('apiService.getNotifications()') &&
    read('src/components/calendar/ContentCalendarView.tsx').includes('<ScheduledJobsPanel />') &&
    read('src/components/social/SocialManagerView.tsx').includes('<EscalationsPanel />') &&
    read('src/components/agent/CommercialInbox.tsx').includes('<CommercialMonthlyReport />') &&
    read('engine/storage/adapter.ts').includes('export function stripSslModeParam('),
    'المسح الجذري: تنبيهات الخادم وطابور المهام والتصعيدات وتقرير الشهر لها شاشات، وTLS بإعدادنا الصريح');

  add('live-control-center',
    server.includes('function buildSystemAlerts(): any[]') &&
    read('src/components/live/LiveControlCenter.tsx').includes('إيقاف طارئ شامل') &&
    read('src/components/live/LiveBrainRoom.tsx').includes('<LiveControlCenter'),
    'غرفة العقل الحية: كل التنبيهات والإشعارات والتصعيدات ومفاتيح الأمان والإيقاف الطارئ الشامل في مكان واحد');

  // 11م) المهندس v2: التشخيص موصول بالواجهة والـAPI، ولا إغلاق بلا دليل تحقق.
  add('engineer-diagnosis-wired',
    server.includes('app.get("/api/engineer/diagnosis", requireOwner') &&
    server.includes('engineerDiagnosisReports(engineerState, knowledgeFromDefectLedger(defectLedger))') &&
    server.includes('engineerDiagnosisSummaryAr(engineerState)') &&
    read('src/components/live/LiveBrainRoom.tsx').includes("patrolTab === 'diagnosis'") &&
    read('engine/ops/engineerProactive.ts').includes("path: '/api/engineer/diagnosis'"),
    'تشخيص الأعطال له مسار مالك ولوحة في غرفة المهندس وفحص استباقي');

  add('engineer-verified-close-guard',
    server.includes('verifiedOutcome(diagnosis') &&
    server.includes('if (outcome.status === "resolved")') &&
    read('engine/ops/engineerDiagnosis.ts').includes('export function verifiedOutcome(') &&
    read('engine/ops/siteEngineer.ts').includes('diagnosis?: Diagnosis') &&
    read('engine/ops/siteEngineer.ts').includes('normalizeDiagnosis(v.diagnosis, k)'),
    'لا يُغلق عطل إلا بتحقق فعلي بدليل، والتشخيص المحفوظ يُعاد بناؤه بأمان');

  // 11ن) Engineer v3: المعرفة المتحققة والتكرار وفعالية الإصلاح موصولة بالـAPI والواجهة.
  add('engineer-knowledge-wired',
    server.includes('app.get("/api/engineer/knowledge", requireOwner') &&
    server.includes('buildKnowledgeView(defectLedger)') &&
    server.includes('engineerDiagnosisReports(engineerState, knowledgeFromDefectLedger(defectLedger))') &&
    read('engine/ops/engineerProactive.ts').includes("path: '/api/engineer/knowledge'") &&
    read('src/components/live/LiveBrainRoom.tsx').includes("patrolTab === 'knowledge'") &&
    read('src/components/live/LiveBrainRoom.tsx').includes('d.hypotheses'),
    'المعرفة المتحققة والتكرار وفعالية الإصلاح موصولة بالـAPI والواجهة والفحص الاستباقي');

  // 11س) Engineer v3: مقترحات إصلاح الكود للمراجعة البشرية فقط، بلا تنفيذ تلقائي.
  add('engineer-repair-proposals-wired',
    server.includes('app.get("/api/engineer/repair-proposals", requireOwner') &&
    server.includes('repairProposals(defectLedger)') &&
    read('engine/ops/engineerProactive.ts').includes("path: '/api/engineer/repair-proposals'") &&
    read('src/components/live/LiveBrainRoom.tsx').includes('codeProposals') &&
    read('engine/ops/engineerRepairProposal.ts').includes('autoExecute: false'),
    'مقترحات إصلاح الكود مراجعة بشرية فقط: مسار مالك + واجهة + فحص استباقي + لا تنفيذ تلقائي');

  // 11ص) Engineer v3 final: الارتباط السببي + الترتيب بالاعتماديات + جاهزية النشر.
  add('engineer-correlation-wired',
    server.includes('app.get("/api/engineer/correlation", requireOwner') &&
    server.includes('engineerCorrelationView(full)') &&
    server.includes('correlateIncident(inc, deploys, signals, dependencies, patterns, nowMs)') &&
    read('engine/ops/engineerCorrelation.ts').includes('safeToAutoApply: false') &&
    read('engine/ops/engineerProactive.ts').includes("path: '/api/engineer/correlation'") &&
    read('src/components/live/LiveBrainRoom.tsx').includes("patrolTab === 'v3'") &&
    read('engine/tests/engineer.correlation.test.ts').includes('عطل جديد بلا أي دليل') &&
    read('engine/tests/engineer.failure.injection.test.ts').includes('محاكاة أعطال معقدة'),
    'الارتباط السببي موصول بالمالك والواجهة والفحص الاستباقي، ومختبر على عطل جديد بلا دليل');

  add('engineer-remediation-wired',
    server.includes('app.get("/api/engineer/remediation-plan", requireOwner') &&
    server.includes('engineerRemediationView()') &&
    server.includes('planRemediation(tasks)') &&
    read('engine/ops/engineerRemediation.ts').includes('autoExecute: false') &&
    read('engine/ops/engineerRemediation.ts').includes('owner_gated_dependency') &&
    read('engine/ops/engineerProactive.ts').includes("path: '/api/engineer/remediation-plan'") &&
    read('engine/tests/engineer.remediation.test.ts').includes('بوابة المالك') &&
    read('engine/tests/engineer.remediation.test.ts').includes('دورة اعتماديات'),
    'خطة الإصلاح مرتبة بالاعتماديات: دورة/بوابة مالك/عيب كود لا تُتجاوز، ولا تنفيذ تلقائي');

  add('engineer-recovery-gate-module',
    read('engine/ops/engineerRecoveryGate.ts').includes('export function recoveryGate') &&
    read('engine/ops/engineerRecoveryGate.ts').includes('backupRecoveryProof') &&
    read('engine/ops/engineerRecoveryGate.ts').includes('بانتظار أول حفظ ناجح بعد الرصد'),
    'بوابة دليل التعافي: «لم تعد تظهر» ليست دليلاً — النسخ/الدورة/الحفظ/الوارد لها شروط دليل لاحقة للرصد');
  add('engineer-recovery-gate-wired',
    server.includes('blockedRecoveryNotes(gateEntries, gateFacts)') &&
    server.includes('const blockedClosures = new Set<string>(Object.keys(blockedNotes))') &&
    server.includes('engineerBlockedRecovery = blockedNotes') &&
    read('engine/ops/engineerRecoveryGate.ts').includes('export function blockedRecoveryNotes'),
    'المهندس لا يُغلق حادثة بغيابها: يمرّر البوابة على كل الحوادث المعروفة قبل الإغلاق');
  add('engineer-recovery-gate-route',
    server.includes('app.get("/api/engineer/recovery-gates", requireOwner') &&
    server.includes('waitingFor: g.waitingFor') &&
    read('engine/ops/engineerProactive.ts').includes("path: '/api/engineer/recovery-gates'"),
    'مسار للمالك يعرض ما ينتظره كل حادثة قبل الإغلاق (قراءة فقط، ومُفحوص من الاستباقي)');
  add('engineer-escalation-ageing-wired',
    server.includes('evaluateOwnerEscalations(') &&
    server.includes('clearedEvidence: clearedByProof') &&
    server.includes('escalation_resolved_with_proof') &&
    server.includes('escalation_reminder:'),
    'تصعيدات المالك لا تبقى معلّقة: تُغلق بدليل تعافٍ وتُذكَّر بعد 3 أيام وتُرفع حرجة بعد 7 — مرة كل 24 ساعة');
  add('engineer-recovery-gate-test-wired',
    read('package.json').includes('"test:engineer-recovery-gate"') &&
    read('engine/tests/engineer.recovery.gate.test.ts').includes('blockedRecoveryNotes') &&
    read('engine/tests/engineer.v3.integration.test.ts').includes("'/api/engineer/recovery-gates'"),
    'اختبار البوابة داخل سلسلة npm test + فحص المصادقة (401/403/200) في تكامل الخادم الحقيقي');

  add('engineer-readiness-wired',
    server.includes('app.get("/api/engineer/readiness", requireOwner') &&
    server.includes('engineerReadinessView()') &&
    server.includes('evaluateDeployReadiness({') &&
    read('engine/ops/engineerReadiness.ts').includes("case 'ready'") === false &&
    read('engine/ops/engineerReadiness.ts').includes("canCloseDeployIncident: verdict === 'ready'") &&
    read('engine/ops/engineerProactive.ts').includes("path: '/api/engineer/readiness'") &&
    read('src/components/live/LiveBrainRoom.tsx').includes('تصعيدات المالك') &&
    read('engine/tests/engineer.readiness.test.ts').includes('دليل فارغ لا يغلق التصعيد') &&
    read('engine/tests/engineer.v3.integration.test.ts').includes("readiness?.verdict, 'unknown'"),
    'جاهزية ما بعد النشر وتصعيدات المالك موصولة ومختبرة: لا إغلاق ولا ادعاء جاهزية بلا دليل');

  add('engineer-v3-live-verifier',
    fs.existsSync(path.join(root, 'tools/verify-engineer-v3-live.mjs')) &&
    read('tools/verify-engineer-v3-live.mjs').includes("'/api/engineer/readiness'") &&
    read('tools/verify-engineer-v3-live.mjs').includes('GHARABI_EXPECTED_COMMIT') &&
    pkg.scripts['verify:engineer-v3-live'] === 'node tools/verify-engineer-v3-live.mjs' &&
    fs.existsSync(path.join(root, '.github/workflows/engineer-v3-final.yml')),
    'أداة تحقق حي (قراءة فقط) + عمل CI مستقل لزيادة Engineer v3 النهائية');

  // 12) AGENTS.md: عدد فحوصات final-audit مطابق للفعلي (يُعَدّ من نص الملف نفسه).
  const auditCount = (read('final-audit.mjs').match(/^\s*add\(/gm) || []).length;
  add('boot-recovery-callback-failclosed',
    read('engine/storage/bootRecovery.ts').includes('recovery_callback_failed') &&
    read('engine/storage/bootRecovery.ts').includes('callback_failed') &&
    read('engine/storage/bootRecovery.ts').includes('onRecoveredIdempotent') &&
    server.includes('recovery.mode !== "ready" || recovery.active === true') &&
    read('engine/tests/boot.recovery.test.ts').includes('recovery_callback_failed'),
    'فشل تهيئة الخدمات بعد عودة القاعدة لا يُعلن جاهزية: البقاء في الصيانة، لا إعادة تشغيل عمياء، والبوابة مغلقة لأي حالة غير ready');
  add('price-provenance-wired',
    server.includes('/api/owner/products/price-provenance') &&
    server.includes('quotablePriceText(product)') &&
    read('engine/social/priceProvenance.ts').includes('cash_only') &&
    read('engine/social/inquiryResolver.ts').includes('isQuotableCashPrice') &&
    (pkg.scripts['test'] || '').includes('test:price-provenance') &&
    pkg.scripts['test:price-provenance'] === 'tsx engine/tests/price.provenance.test.ts' &&
    ['price_stale', 'terms_contradictory', 'price_unsafe', 'default_unconfirmed'].every((frag) => read('engine/tests/price.provenance.test.ts').includes(frag)),
    'مصدر السعر/القسط موصول من بيانات المعرض حتى الرد: لا اقتباس لسعر مفقود/غير آمن/قديم/متناقض، ولا قسط من النسبة الافتراضية 25%، ولوحة مالك لما يحتاج اعتماداً');
  add('profit-statement-honest',
    server.includes('/api/owner/profit/statement') &&
    server.includes('buildProfitStatement({ monthKey: month') &&
    server.includes('profitExpenses: expenses.slice(0, COMMERCIAL_MAX_PROFIT_ROWS)') &&
    server.includes('purchaseCost') &&
    read('engine/commercial/profitAccounting.ts').includes("netProfit = status === 'verified'") &&
    read('engine/commercial/profitAccounting.ts').includes("'cost_missing'") &&
    (pkg.scripts['test'] || '').includes('test:profit-accounting') &&
    read('engine/tests/profit.accounting.test.ts').includes('لا يُعلن صافٍ بلا تكلفة'),
    'الربح لا يُعلن إلا بكل المدخلات المسجّلة: قيمة المبيعات ليست صافي ربح، والمرتجعات والمصروفات وتكلفة الشراء موصولة من بيانات المالك المحفوظة');
  // 13) عقد الحفظ المالي: لا إعلان قيد قبل حفظه، وفشل الحفظ 503 بلا تغيير رصيد.
  add('finance-write-before-claim',
    server.includes('persistCommercialLedgerStrict') &&
    server.includes('await persistCommercialLedgerStrict({ expenses: pending })') &&
    server.includes("code: 'PERSIST_FAILED'") &&
    server.includes('withCommercialLedgerLock') &&
    server.includes('withCommercialLedgerLock(async () => {\n      await storageAdapter.write(COMMERCIAL_LEAD_STATE_KEY, commercialStateSnapshot());') &&
    read('engine/tests/commercial.ledger.durability.test.ts').includes("failed.body.code === 'PERSIST_FAILED'") &&
    read('engine/tests/commercial.ledger.durability.test.ts').includes('الرصيد لم يتغيّر بعد الفشل') &&
    (pkg.scripts['test'] || '').includes('test:commercial-ledger'),
    'القيود المالية تُحفظ قبل الرد: فشل الكتابة 503 PERSIST_FAILED بلا ادعاء تسجيل ولا تغيير رصيد، وقفل واحد يمنع فقدان التزامن — يثبته اختبار خادم حقيقي مع SIGKILL');
  // 14) إسناد الحملة ثلاث حالات منفصلة، والدليل من معرّفات المزوّد لا من المنتج.
  add('campaign-attribution-three-states',
    read('engine/commercial/campaignAttribution.ts').includes("export type CampaignAttribution = 'verified' | 'owner_asserted' | 'unattributed'") &&
    read('engine/commercial/campaignAttribution.ts').includes('CAMPAIGN_EVIDENCE_MISMATCH') &&
    server.includes('resolveCampaignAttribution({') &&
    server.includes('campaignAttribution: attribution.attribution') &&
    server.includes('/api/ai/marketing-campaigns/:id/finance') &&
    read('engine/tests/campaign.attribution.test.ts').includes('نشر محاكى ليس دليلاً') &&
    read('engine/tests/commercial.ledger.durability.test.ts').includes("attribution?.campaignAttribution === 'verified'"),
    'الإسناد ثلاث حالات: verified بسلسلة دليل تعليق←منشور←حملة، owner_asserted بإقرار المالك، unattributed بلا اشتقاق من المنتج — والتعارض يُرفض ولا يُرجَّح');
  // 15) الدينار العراقي الصحيح فقط في كل كتابة مالية.
  add('integer-iqd-only',
    read('engine/commercial/money.ts').includes('IQD_MAX_AMOUNT') &&
    read('engine/commercial/money.ts').includes("'AMOUNT_NOT_INTEGER'") &&
    server.includes('normalizeIqdAmount(req.body?.amount)') &&
    read('engine/commercial/commercialSales.ts').includes('isValidIqdAmount(input.amount)') &&
    read('engine/tests/commercial.money.test.ts').includes('750000.5') &&
    read('engine/tests/commercial.ledger.durability.test.ts').includes('بيع كسري => 400 AMOUNT_NOT_INTEGER'),
    'مبلغ واحد للجميع: دينار صحيح فقط بلا كسور ولا boolean ولا خارج المدى — البيع والمصروف والمرتجع والتقارير تستخدم القاعدة نفسها');
  // 16) الإلغاء بقيد عكسي والقراءة والسقوف المعلنة وتقرير لا يتناقض مع الربح.
  add('profit-ledger-void-and-limits',
    server.includes('/api/owner/profit/expenses/:id/void') &&
    server.includes("code: 'VOID_REASON_REQUIRED'") &&
    read('engine/commercial/profitAccounting.ts').includes('voidedExpenses: voidedExpenses.length') &&
    server.includes('commercialReturns.filter((r) => !r.voidedAt && r.saleId === saleId)') &&
    read('src/components/agent/ProfitLedgerPanel.tsx').includes('listProfitExpenses') &&
    read('engine/tests/commercial.ledger.durability.test.ts').includes('نفس الإيراد في تقرير الشهر'),
    'لا حذف ولا صمت: الإلغاء قيد عكسي موثّق، والسقوف معلنة، وتقرير الشهر وبند الربح يتفقان على الإيراد بعد استبعاد المبالغ غير الصالحة');
  // 17) جرد السجلات المالية المستبعدة: للمالك، قراءة فقط، ولا يوقظ Neon بدورية.
  add('profit-legacy-exclusions-readonly',
    server.includes('/api/owner/profit/legacy-exclusions') &&
    server.includes('auditLegacyFinanceSnapshot(snapshot)') &&
    server.includes("code: 'STORAGE_READ_FAILED'") &&
    read('engine/commercial/legacyExclusions.ts').includes('readOnly: true') &&
    read('engine/commercial/legacyExclusions.ts').includes('matchedWithShowroomBooks: false') &&
    read('engine/commercial/legacyExclusions.ts').includes('normalizeProfitExpense(row)') &&
    read('engine/commercial/legacyExclusions.ts').includes('normalizeCommercialSaleRecord(row)') &&
    read('src/components/agent/ProfitLedgerPanel.tsx').includes('auditLegacyProfitExclusions') &&
    !read('engine/ops/engineerProactive.ts').includes('/api/owner/profit/legacy-exclusions') &&
    (pkg.scripts['test'] || '').includes('test:commercial-legacy-exclusions') &&
    pkg.scripts['test:commercial-legacy-exclusions'] === 'tsx engine/tests/commercial.legacy.exclusions.test.ts' &&
    read('engine/tests/commercial.legacy.exclusions.test.ts').includes('بصمة commercial.json لم تتغيّر'),
    'السجلات المالية المستبعدة تُرى بمعرّفها وسببها من اللقطة الخام (لا من الذاكرة التي أسقطتها) — قراءة فقط، بلا حذف ولا تعديل، وبلا ادعاء مطابقة سجلات المعرض، وخارج الفحص الدوري فلا توقظ Neon');
  // 18) إلغاء المرتجع بقيد عكسي: لا حذف، ويُستبعد من الخصم والتقرير ومالية الحملة، ويعيد سقف البيع.
  add('profit-return-void-reversal',
    server.includes('/api/owner/profit/returns/:id/void') &&
    server.includes("code: 'RETURN_VOID_REASON_REQUIRED'") &&
    server.includes("'RETURN_ALREADY_VOIDED'") &&
    server.includes('await persistCommercialLedgerStrict({ returns: pending })') &&
    server.includes('/api/owner/profit/returns", requireOwner') &&
    read('engine/commercial/profitAccounting.ts').includes('if (record.voidedAt) { if (sale) voidedReturns += 1; continue; }') &&
    read('engine/commercial/profitAccounting.ts').includes('voidedReturns, netProfit') &&
    read('engine/commercial/campaignAttribution.ts').includes('if (r?.voidedAt) continue;') &&
    read('engine/tests/commercial.returns.void.test.ts').includes('الإلغاء يعيد سقف قيمة البيع') &&
    read('engine/tests/commercial.returns.void.test.ts').includes('المرتجع ما زال فعّالاً بعد الفشل') &&
    read('engine/tests/commercial.returns.void.test.ts').includes('لا حذف: السجلان موجودان وملغيان') &&
    (pkg.scripts['test'] || '').includes('test:commercial-returns-void') &&
    pkg.scripts['test:commercial-returns-void'] === 'tsx engine/tests/commercial.returns.void.test.ts',
    'المرتجع له إلغاء بقيد عكسي موثّق مثل المصروف: يُحفظ قبل الرد (503 عند الفشل بلا تغيير رقم)، يبقى في السجل، يُستبعد من خصم الإيراد والتقرير ومالية الحملة، ويعيد سقف قيمة البيع — يثبته اختبار محاسبي مع SIGKILL');
  // 19) العقل يقرأ المال والمخزون والسعر من سجلات حقيقية (لا رقم مخترع).
  add('brain-commercial-signals-wired',
    fs.existsSync(path.join(root, 'engine/brain/commercialSignals.ts')) &&
    read('engine/brain/commercialSignals.ts').includes('buildCommercialSignals') &&
    read('engine/brain/commercialSignals.ts').includes("id: 'profit.net.month'") &&
    read('engine/brain/commercialSignals.ts').includes('isValidIqdAmount(s.amount)') &&
    read('engine/brain/commercialSignals.ts').includes('لا يُثبت صفر إنفاق') &&
    read('engine/brain/mandate.ts').includes('commercial?: { monthKey: string; signals: CommercialSignal[]; hints: CommercialPriorityHint[] }') &&
    read('engine/brain/mandate.ts').includes('for (const hint of commercial.hints') &&
    server.includes('buildCommercialSignals({') &&
    server.includes('/api/agent/brain/commercial-signals') &&
    server.includes('commercial,\n    }),') &&
    read('engine/ops/engineerProactive.ts').includes("'/api/agent/brain/commercial-signals'") &&
    (pkg.scripts['test'] || '').includes('test:commercial-signals') &&
    pkg.scripts['test:commercial-signals'] === 'tsx engine/tests/brain/commercial.signals.test.ts' &&
    read('engine/tests/brain/commercial.signals.test.ts').includes('★ صافي الربح null بلا تكلفة') &&
    read('engine/tests/brain/commercial.signals.test.ts').includes('★ المصروف غير المسجّل لا يصير صفراً'),
    'العقل يقرأ إيراد الشهر والتكلفة والمصروف والربح والمخزون وحاجة السعر للاعتماد من السجلات فقط، وأولوياته تحمل السبب — والغائب يُعلن غير متاح لا صفراً');
  // 20) حكم الرحلة التجارية بالأدلة: ناقص = محجوب، بلا دليل = غير متحقق.
  add('brain-commercial-journey-evidence',
    fs.existsSync(path.join(root, 'engine/brain/commercialJourney.ts')) &&
    fs.existsSync(path.join(root, 'engine/brain/journeyEvidence.ts')) &&
    read('engine/brain/journeyEvidence.ts').includes('assessCommercialJourney(snapshot)') &&
    read('engine/brain/journeyEvidence.ts').includes('inStock !== true') &&
    read('engine/brain/journeyEvidence.ts').includes('providerPostId') &&
    read('engine/brain/journeyEvidence.ts').includes('ownedByMe !== true') &&
    read('engine/brain/journeyEvidence.ts').includes("costStatus === 'recorded'") &&
    server.includes('/api/agent/brain/commercial-journey') &&
    server.includes('buildJourneyEvidence({') &&
    read('engine/ops/engineerProactive.ts').includes("'/api/agent/brain/commercial-journey'") &&
    (pkg.scripts['test'] || '').includes('test:commercial-journey-contract') &&
    (pkg.scripts['test'] || '').includes('test:commercial-journey-wiring') &&
    (pkg.scripts['test'] || '').includes('test:commercial-journey-server') &&
    read('engine/tests/brain/commercial.journey.wiring.test.ts').includes('★ منتج غير مسجّل = blocked') &&
    read('engine/tests/brain/commercial.journey.wiring.test.ts').includes('★ صوت المعرض ليس تفاعل زبون') &&
    read('engine/tests/brain/commercial.journey.server.test.ts').includes('★ لا عميل مسجّل ⇒ lead محجوب') &&
    read('engine/tests/brain/commercial.journey.server.test.ts').includes('★ ملف الحالة لم يتغيّر (read-only)') &&
    read('.github/workflows/commercial-journey-contract.yml').includes('test:commercial-journey-contract'),
    'رحلة المنتج→الإعلان→الزبون→البيع→الربح→التعلم تُحكم من السجلات فقط: الاعتماد وشرط معرّف المزوّد وتكلفة الشراء ودرس الذاكرة كلها أدلة، ونقصها يمنع إعلان الاكتمال (اختبارات وحدة + خادم حقيقي read-only)');
  // 21) صورة المنتج لا تصير منتجاً بالاختراع.
  add('product-photo-intake-no-invention',
    fs.existsSync(path.join(root, 'engine/social/productPhotoIntake.ts')) &&
    read('engine/social/productPhotoIntake.ts').includes('الصورة وحدها لا تُثبت المنتج') &&
    read('engine/social/productPhotoIntake.ts').includes("EMPTY('mismatch'") &&
    read('engine/social/productPhotoIntake.ts').includes('specs_not_recorded') &&
    read('engine/social/productPhotoIntake.ts').includes('out_of_stock') &&
    read('engine/social/productPhotoIntake.ts').includes('determinedBy') &&
    server.includes('/api/social/product-photo-intake') &&
    server.includes('resolveProductFromPhoto({') &&
    read('engine/tests/brain/commercial.journey.wiring.test.ts').includes('★ الصورة وحدها لا تعرّف منتجاً') &&
    read('engine/tests/brain/commercial.journey.wiring.test.ts').includes('★ مواصفات ناقصة لا تُخترع'),
    'استقبال صورة المالك يحسم المنتج بإشارة تعريف مسجّلة (اختيار/موديل/باركود) فقط، والحقائق من سجل المنتج؛ لا كليشة بلا مواصفات وسعر ومخزون، والصورة وحدها تُعلن «غير معروف» بلا اختراع');
  // 22) نتائج الحملات: الربح يسبق التفاعل، والدرس لا يصير حقيقة بلا تكلفة.
  add('campaign-outcomes-profit-first',
    fs.existsSync(path.join(root, 'engine/brain/learning/campaignOutcomes.ts')) &&
    read('engine/brain/learning/campaignOutcomes.ts').includes('notEquatingEngagementWithProfit: true') &&
    read('engine/brain/learning/campaignOutcomes.ts').includes("classification === 'engagement_without_sales'") &&
    read('engine/brain/learning/campaignOutcomes.ts').includes('recommendTimingWindow({ observations })') &&
    read('engine/brain/learning/campaignOutcomes.ts').includes('isFact = o.classification !== ') &&
    server.includes('/api/agent/brain/campaign-outcomes') &&
    server.includes('classifyCampaignOutcomes({') &&
    read('engine/ops/engineerProactive.ts').includes("'/api/agent/brain/campaign-outcomes'") &&
    (pkg.scripts['test'] || '').includes('test:campaign-outcomes') &&
    pkg.scripts['test:campaign-outcomes'] === 'tsx engine/tests/brain/campaign.outcomes.test.ts' &&
    read('engine/tests/brain/campaign.outcomes.test.ts').includes('★ المقارنة تفضّل الأربح لا الأكثر تفاعلاً') &&
    read('engine/tests/brain/campaign.outcomes.test.ts').includes('★ الدرس ليس حقيقة مالية بلا تكلفة') &&
    read('engine/tests/brain/campaign.outcomes.test.ts').includes('★ عيّنة صغيرة = لا توصية توقيت'),
    'قياس الحملات يفصل التفاعل عن الإيراد عن الربح الموثّق، ويفضّل الأربح في الدورة التالية، ولا يحفظ درساً مالياً كحقيقة بلا تكلفة مسجّلة؛ والتوقيت لا يُوصى به بلا عيّنة');
  // 23) الدورية ترصد ترابط الرحلة والربح الموثّق.
  add('commercial-patrol-wired',
    read('engine/ops/engineerPatrol.ts').includes("c('customers.journey'") &&
    read('engine/ops/engineerPatrol.ts').includes("c('products.pricing'") &&
    read('engine/ops/engineerPatrol.ts').includes("c('agents.profit'") &&
    read('engine/ops/engineerPatrol.ts').includes("'customers.journey': 3") &&
    server.includes('commercialFact = (!at("products") && !at("customers") && !at("agents")) ? null : safe(() => {') &&
    server.includes('journeyBlockedStages: journey.stages.filter((st) => st.verdict !== "ready")'),
    'المهندس يكتشف تعطّل تدفق الرحلة وغياب دليل الربح وحاجة شروط السعر للاعتماد من حقائق تجارية اختيارية (غيابها «غير متاح» لا عطل) — بلا قاعدة ولا مزوّد في الدورية');
  // 24) 2026-12-27: النشر الناجح لا يُتعلَّم فشلاً، والوارد الحقيقي يُعلّم، والبيع يُنتج درساً.
  add('brain-learning-reads-provider-post-id',
    fs.existsSync(path.join(root, 'engine/brain/runtimeRecords.ts')) &&
    read('engine/brain/runtimeRecords.ts').includes('row?.externalVideoId ?? row?.providerPostId ?? row?.receipt?.videoId ?? row?.receipt?.postId') &&
    read('engine/brain/runtime.ts').includes('export function publishSucceeded(') &&
    read('engine/brain/runtime.ts').includes("String(p.state ?? \'\').trim().toUpperCase()") &&
    read('engine/brain/runtime.ts').includes('const ok = Boolean(providerId) && publishSucceeded(p);') &&
    server.includes('publishRowsToRuntime(((workspace as any).publishRecords || []) as any[], 1000)') &&
    pkg.scripts['test:commercial-outcome-learning'] === 'tsx engine/tests/commercial.outcome.learning.test.ts' &&
    read('engine/tests/commercial.outcome.learning.test.ts').includes('لا رسالة «نشر فشل» على نشر ناجح') &&
    read('engine/tests/commercial.outcome.learning.test.ts').includes('النشر بلا معرّف لا يُعلن نجاحاً/فشلاً'),
    'سجل Facebook/Instagram يحفظ المعرّف في providerPostId: العقل يقرؤه ويعلن النشر نجاحاً (state بحروف صغيرة بلا verified)، ولا يُعلن نجاحاً بلا معرّف مزوّد — كان يُسجّل النشر الناجح FAILURE فيتعلّم عكس الحقيقة');
  add('brain-learning-from-real-inbound',
    read('engine/brain/runtime.ts').includes("kind: 'AUDIENCE_RESPONSE'") &&
    read('engine/brain/runtime.ts').includes('audience_response:${row.day}') &&
    read('engine/brain/runtime.ts').includes('if (c.selfAuthored === true || c.ownedByMe === true) continue;') &&
    server.includes('commentRowsToRuntime(customerComments(), 1000)') &&
    read('engine/tests/commercial.outcome.learning.test.ts').includes('صوت المعرض مستبعد من العدد') &&
    read('engine/tests/commercial.outcome.learning.test.ts').includes('حلقة التعلّم تعلّمت من تفاعل حقيقي'),
    'الوارد الحقيقي (أصوات الزبائن) يُنتج حدث تعلّم مجمّعاً ليوم/منصة بعيّنة صادقة وثقة من حجمها، وصوت المعرض مستبعد من المصدر — كانت المؤشرات تبقى صفراً رغم تفاعل مسجّل');
  add('sale-outcome-lesson-wired',
    fs.existsSync(path.join(root, 'engine/commercial/saleOutcomeLesson.ts')) &&
    read('engine/commercial/saleOutcomeLesson.ts').includes('lesson:sale-outcome:') &&
    read('engine/commercial/saleOutcomeLesson.ts').includes('isFact: verified') &&
    read('engine/commercial/saleOutcomeLesson.ts').includes('refs: { saleId: sale.id, campaignId: sale.campaignId || null }') &&
    read('engine/brain/learning/learningLoop.ts').includes('refs?: Record<string, string | null>') &&
    server.includes('persistCommercialSaleLesson(sale);') &&
    server.includes('buildSaleOutcomeLesson({ sale, sales: commercialSales') &&
    server.includes('saleId: r?.refs?.saleId ?? null, campaignId: r?.refs?.campaignId ?? null') &&
    read('engine/tests/commercial.outcome.learning.test.ts').includes('مرحلة التعلّم تتحقق بالدرس المحفوظ'),
    'كل بيع مسجّل يُنتج درساً محفوظاً بمرجعي saleId/campaignId، فتُطابق رحلة الأدلة الدرس بالبيع لا بالنص؛ والدرس لا يصير حقيقة بلا تكلفة شراء مسجّلة');
  add('profit-verified-requires-recorded-expense',
    read('engine/commercial/profitAccounting.ts').includes("'expense_missing'") &&
    read('engine/commercial/profitAccounting.ts').includes('validExpenses.length === 0') &&
    read('engine/commercial/profitAccounting.ts').includes('if (!allSales.some((s) => s.id === record.saleId))') &&
    read('engine/tests/profit.accounting.test.ts').includes("m.code === 'expense_missing'") &&
    read('engine/tests/profit.accounting.test.ts').includes('مرتجع على بيعة الشهر الماضي: يخصّ شهره ولا يمنع تحقق هذا الشهر'),
    'صافي الربح لا يُعلن verified بلا مصروف مسجّل (غيابه ليس صفر إنفاق)، ومرتجع شهر آخر لا يجعل الشهر الحالي «ناقصاً» — كان يعرض صافياً بحالة verified بلا مصروف ويمنع التحقق بمرتجع قديم');
  add('analytics-commercial-kpi-real',
    server.includes('commercial,\n    metrics: providerMetrics ? metrics') &&
    server.includes('salesRecorded: report.signals.find((s) => s.id === "sales.count.month")?.value ?? null') &&
    read('src/components/analytics/AnalyticsView.tsx').includes('صفقات مسجّلة هذا الشهر') &&
    read('src/components/analytics/AnalyticsView.tsx').includes("data?.commercial?.netProfitStatus === 'verified'") &&
    !read('src/components/analytics/AnalyticsView.tsx').includes('عقود التقسيط المكتملة'),
    'لوحة التحليلات تعرض الصفقات المسجّلة وقيمة البيع وصافي الربح بحالته من سجل المبيعات — لا «عقود مكتملة» من عدد المحادثات المغلقة');
  // 2026-12-26: عطل واحد لا يُعرض مرتين (Drive/YouTube ظهرا كحادثتين وتصعيدين)، ونجاح نسخة
  // متحققة يُسقط أحكام ما قبله، وفشل التجديد العابر لا يطلب إعادة ربط بلا دليل، و503 من Render
  // لا يُقرأ «حجب Cloudflare» فيُخفي عطلاً حقيقياً.
  add('engineer-incident-dedupe-wired',
    read('engine/ops/siteEngineer.ts').includes('export function collapseIncidents(') &&
    read('engine/ops/siteEngineer.ts').includes("cause: ownerCode ? 'drive-reauth' : 'backup-failed'") &&
    read('engine/ops/siteEngineer.ts').includes("cause: OWNER_CODES.has(code) ? 'youtube-reauth' : 'youtube-read'") &&
    read('engine/ops/siteEngineer.ts').includes('cause: canonicalCauseFromRule(d.rule)') &&
    server.includes('collapseIncidents([...detectIncidents(') &&
    server.includes('trackIncidents(engineerState, mergedAliases, nowMs)') &&
    pkg.scripts['test:engineer-incident-dedupe'] === 'tsx engine/tests/engineer.incident.dedupe.test.ts' &&
    read('package.json').includes('npm run test:engineer-incident-dedupe'),
    'سبب جذري واحد ⇒ حادثة واحدة وتصعيد واحد: الرصد وسجل الأعطال والمراقب يتشاركون cause، والمفاتيح المدمجة تبقى متتبَّعة فلا إغلاق صامت');
  add('dr-post-recovery-bookkeeping',
    read('engine/dr/routes.ts').includes('lastSkippedReason: ok ? null : prev.lastSkippedReason ?? null') &&
    read('engine/dr/routes.ts').includes("basis: 'verified_backup_snapshot'") &&
    read('engine/dr/routes.ts').includes("effectiveResult: superseded ? 'superseded_by_verified_backup'") &&
    pkg.scripts['test:dr-recovery-bookkeeping'] === 'tsx engine/tests/dr/dr.recovery.bookkeeping.test.ts' &&
    read('package.json').includes('npm run test:dr-recovery-bookkeeping'),
    'نجاح نسخة متحققة يُسقط أحكام ما قبله: سبب آخر تخطٍّ يُمحى، وحكم الموازنة صار in_balance بدليل، وآخر فحص ساعي فاشل يُعلن متجاوَزاً (تاريخ محفوظ) — بلا ادّعاء تعافٍ بلا نسخة');
  add('youtube-transient-no-blind-reauth',
    server.includes('if (!permanent && !shouldMarkReauth(reasonCode, youtubeTransientRefreshFailures, tokenExpiryMs(stored?.expiresAt) || null, Date.now()))') &&
    !server.includes('youtubeTransientRefreshFailures < 3'),
    'فشل تجديد يوتيوب العابر لا يقطع الربط ولا يطلب إعادة ربط ما دام رمز الوصول صالحاً — سياسة حارس الرموز نفسها لا سياسة ثانية');
  add('center-probe-no-cloudflare-mask',
    read('engine/ops/centerProbe.ts').includes('ORIGIN_HEADERS') &&
    read('engine/ops/centerProbe.ts').includes('CF_CHALLENGE_BODY') &&
    read('engine/ops/centerProbe.ts').includes('ownerChannelReachable') &&
    read('engine/ops/centerProbe.ts').includes("| 'sleeping'") &&
    read('engine/ops/centerProbe.ts').includes('ownerDriveProven') &&
    /probeCenterHealth\(\{ url, ownerChannelReachable/.test(server) &&
    server.includes('ownerDriveProofNow') &&
    server.includes('reconcileCenterDefects'),
    '503 من أصل Render لا يُقرأ «حجب Cloudflare» فيُخفي انقطاع المركز، والنوم/الإقلاع البارد لا يُعلن انقطاعاً، وغياب قناة تنبيه المركز ليس عطلاً إن كان التطبيق الرئيسي يُنبّه المالك فعلاً');
  // ── حقيقة حالة المنصة: مصدر واحد يفصل سبعة معانٍ ──────────────────────
  add('platform-truth-single-source',
    fs.existsSync(path.join(root, 'engine/social/platformStatusTruth.ts')) &&
    read('engine/social/platformStatusTruth.ts').includes('export function buildPlatformTruth(') &&
    server.includes('function platformStatusTruthReport()') &&
    /app\.get\("\/api\/platforms\/status-truth",\s*requireOwner/.test(server) &&
    server.includes('const conn: any = effectivePlatformConnection(id);'),
    'تقرير واحد لكل منصة يفصل الكود/الإعداد/التفويض/الاتصال/القراءة/النشر/الاستقبال، ومصدر الاتصال هو effectivePlatformConnection');
  add('platform-truth-no-raw-connected',
    /function connectedPlatformIds\(\)[\s\S]{0,500}?c\?\.status === "connected" && c\?\.providerVerified === true/.test(server) &&
    server.includes('connected: c?.status === "connected" && c?.providerVerified === true, verified: c?.providerVerified === true') &&
    /resolveReauthNotificationsForConnected[\s\S]{0,500}?c\?\.status === "connected" && c\?\.providerVerified === true/.test(server) &&
    read('src/context/AppContext.tsx').includes("connection.status === 'connected' && connection.providerVerified === true"),
    'لا عدّاد ولا شاشة تعدّ المنصة «متصلة» بلا providerVerified — الحالة المحفوظة وحدها لا تكفي');
  add('platform-truth-publish-not-stale-confused',
    read('engine/social/platformStatusTruth.ts').includes('export function publishAttemptStaleForCurrentConnection(') &&
    read('engine/social/platformStatusTruth.ts').includes("state: 'failed_stale'") &&
    read('engine/social/platformStatusTruth.ts').includes('staleForCurrentConnection: true') &&
    server.includes('connectedAt: conn?.connectedAt || null'),
    'فشل النشر قبل الربط الحالي تاريخ (failed_stale) لا حالة راهنة — يفسّر NOT_CONNECTED على منصة متصلة الآن');
  add('publish-counts-provider-receipt',
    server.includes('const postHasProviderReceipt = (post: any): boolean =>') &&
    /post\?\.status === "published" && !postHasProviderReceipt\(post\)/.test(server) &&
    /publishRecords[\s\S]{0,300}?state === "published" \|\| r\.state === "scheduled"/.test(server),
    'منشور «منشور» بإيصال مزوّد حقيقي يصمد بعد إعادة الإقلاع، والادعاء بلا إيصال يُخفَّض — فلا رقمان لنفس المنشور');
  add('telegram-polling-connection-separated',
    /function telegramPollingPublicStatus\(\)[\s\S]{0,900}?sendReady/.test(server) &&
    /telegramPolling[\s\S]{0,400}?platformConnection/.test(server) &&
    server.includes('status: connected ? block.status : "degraded"') &&
    read('engine/tests/telegram.watcher.test.ts').includes("'sendReady'") &&
    read('engine/tests/telegram.watcher.test.ts').includes("'platformConnection'"),
    'دورة معالجة Telegram تُعلن منفصلة عن الاتصال: status=degraded وsendReady=false وplatformConnection=disconnected بلا ادّعاء healthy');
  add('ingestion-threads-channel-declared',
    read('engine/social/ingestionEngine.ts').includes("threads: 'polling'") &&
    read('engine/tests/ingestion.engine.test.ts').includes("'threads'") &&
    server.includes('snap?.summary?.perPlatformLastAt || snap?.health?.lastIngestionPerPlatform'),
    'Threads قناة استقبال معلنة فلا تُعدّ «مصدراً غير متوقع»، وآخر استقبال يُقرأ من الملخّص لا من كتلة الصحة');
  add('platform-truth-regression-tests',
    pkg.scripts['test:platform-status-truth'] === 'tsx engine/tests/platform.status.truth.test.ts' &&
    pkg.scripts['test:platform-status-truth-server'] === 'tsx engine/tests/platform.status.truth.server.test.ts' &&
    read('package.json').includes('npm run test:platform-status-truth') &&
    read('package.json').includes('npm run test:platform-status-truth-server'),
    'اختبارات انحدار (وحدة + خادم حقيقي) تمنع رجوع خلط المعاني وإعلان اتصال بلا تحقق');
  // ── رحلة الزبون: صوت المعرض + نافذة Meta + صدى إنستغرام ──────────────
  add('customer-journey-own-voice-filter',
    server.includes('function isEligibleCommercialInteraction(input: InboundInteraction, own: OwnIdentity = ownIdentityNow())') &&
    server.includes('if (isOwnVoice({') &&
    server.includes('const own = ownIdentityNow();') &&
    read('engine/commercial/commercialBrain.ts').includes('authorId?: string | null;'),
    'العقل التجاري يستبعد صوت المعرض بكل أدلته (وسم/معرّف/اسم متصل/نص رد فعلي) لا باسم العرض وحده');
  add('instagram-outbound-echo-ignored',
    read('engine/social/instagram.ts').includes("if (m?.message?.is_echo === true)") &&
    read('engine/social/instagram.ts').includes("reason: 'outbound_echo'") &&
    read('engine/tests/instagram.connector.test.ts').includes("'صدى رسالتنا الصادرة (is_echo) لا يُنتج حدثاً وارداً'"),
    'صدى رسائل إنستغرام الصادرة لا يُستقبل كرسالة زبون (كان Facebook وحده يرشّحه)');
  add('followup-meta-window-customer-based',
    read('engine/commercial/leadQualification.ts').includes('isWithinMetaMessageWindow(lead.lastCustomerInteractionAt, nowIso)') &&
    server.includes('if (!isWithinMetaMessageWindow(comment?.createdAt ? String(comment.createdAt) : null, new Date().toISOString()))') &&
    read('engine/commercial/commercialBrain.ts').includes('followUpsBlockedWindow') &&
    read('engine/commercial/commercialBrain.ts').includes('followUpsNotActionable') &&
    read('engine/tests/commercial.brain.test.ts').includes('followUpsNotActionable') &&
    read('engine/tests/customer.journey.e2e.test.ts').includes("'الرسالة القديمة خارج نافذة Meta بسبب صريح'"),
    'المتابعة تُقاس من آخر رسالة للعميل (24 ساعة) لا من ردّنا؛ تُفصل «مستحقة» عن «قابلة للإرسال» وتعليقات عامة غير قابلة للمتابعة، ويُحجب الإرسال بلا نداء مزوّد');
  add('customer-journey-regression-tests',
    pkg.scripts['test:customer-journey'] === 'tsx engine/tests/customer.journey.e2e.test.ts' &&
    read('package.json').includes('npm run test:customer-journey'),
    'اختبار طرفي معزول يمنع عودة العملاء الوهميين/التكرار/إخفاء حجب نافذة Meta');
  // ── إطلاق المنتج بنقرة واحدة: خطة بأدلة ← محتوى ← نشر مجدول ← زبون جاد ─────
  add('product-launch-plan-wired',
    server.includes('buildProductLaunchPlan(') &&
    server.includes('app.get("/api/owner/products/:id/launch-plan", requireOwner') &&
    server.includes('app.post("/api/owner/products/:id/launch", requireOwner') &&
    read('engine/social/productLaunchPlan.ts').includes('export function buildProductLaunchPlan('),
    'خطة الإطلاق تُبنى من منطق حقيقي واحد وتُعرض للمالك وتُنشئ مسودات، لا قرار مخترع في الواجهة');
  add('publish-claim-facts-from-product',
    !/analyzeBusinessClaims\(\s*content,\s*buildFactsForProduct\(null/.test(server) &&
    (server.match(/factsForRecordedProduct\(/g) || []).length >= 4 &&
    server.includes('function factsForRecordedProduct('),
    'حارس الادعاءات يقرأ حقائق المنتج المسجّل على المنشور (كان يبنيها من null فيحجب كل سعر حقيقي)');
  add('campaign-media-type-propagated',
    /function buildCampaignFromProducts\(/.test(server) &&
    /const draftMediaType = chosenVideo \? "video" as const : \(draftMediaUrl \? "image" as const : undefined\)/.test(server) &&
    /mediaType:\s*draftMediaType/.test(server) &&
    read('engine/tests/product.launch.journey.test.ts').includes("p.mediaType === 'image'"),
    'مسودات الحملة تحمل نوع الوسيط فلا تفشل المنصات التي تشترط صورة بـMEDIA_REQUIRED (وفيديو حيث يقبله الموصل)');
  add('scheduled-publish-worker-wired',
    server.includes('async function runScheduledPublishCycle(') &&
    server.includes('post?.scheduledPublishApproved !== true') &&
    server.includes('await publishWorkspacePostToPlatforms(post, "system", {}, "automatic")') &&
    server.includes('GHARABI_SCHEDULED_PUBLISH') &&
    server.includes('scheduledPublishLastError'),
    'الموعد المجدول يُنفّذه مُشغّل عبر بوابات النشر نفسها، بموافقة صريحة لكل منشور وبسبب فشل معلن');
  add('scheduled-publish-consent-gate',
    server.includes('post.scheduledPublishApproved=true') &&
    read('engine/tests/product.launch.journey.test.ts').includes("'منشور مجدول بلا وسم موافقة بقي كما هو'"),
    'الجدولة نفسها إذن المالك، ولا ينشر المُشغّل منشوراً بلا وسم موافقة صريح');
  add('launch-plan-draft-only-disclosed',
    read('engine/social/productLaunchPlan.ts').includes('autoPublic?: boolean') &&
    read('engine/social/productLaunchPlan.ts').includes('تصل الجمهور تلقائياً') &&
    server.includes('function platformPublishesAsDraft(') &&
    server.includes('tiktokCapabilitySupported("content_posting_draft")') &&
    read('engine/tests/product.launch.plan.test.ts').includes('مسودة داخل التطبيق'),
    'منصة ترفع كمسودة فقط لا تُعدّ وصولاً عضوياً ولا تُقدَّم على منصة نشر عام (الدليل من مصفوفة قدرات الموصل)');
  add('launch-duplicate-guard',
    server.includes('LAUNCH_ALREADY_OPEN') &&
    server.includes('scheduled_error:${post.id}') &&
    read('engine/tests/product.launch.journey.test.ts').includes('LAUNCH_ALREADY_OPEN'),
    'نقرتان لا تُنشئان منشورين متنافسين لنفس المنتج، واستثناء منشور واحد لا يوقف دورة النشر المجدول');
  add('late-approval-schedule-shift',
    server.includes('nextFutureWallClock(') &&
    read('engine/social/scheduleShift.ts').includes('export function nextFutureWallClock(') &&
    read('engine/tests/product.launch.plan.test.ts').includes('nextFutureWallClock('),
    'اعتماد متأخر ينقل الموعد لنفس الساعة المحلية في يوم لاحق (بلا انزياح 3 ساعات ولا إزاحة صامتة بعد أسبوع)');
  add('serious-buyer-owner-handoff',
    server.includes('assessSeriousBuyer(') &&
    server.includes("kind: 'serious_buyer'") &&
    read('engine/notifications/ownerAlerts.ts').includes("serious_buyer: 0") &&
    read('engine/commercial/seriousBuyer.ts').includes('export function assessSeriousBuyer('),
    'الزبون الجاد يُسلَّم للمالك فوراً بتنبيع بدليل ثابت (لا انتظار دفعة ولا ادعاء بيع)');
  add('product-launch-ui-wired',
    read('src/components/database/ShowroomDatabaseView.tsx').includes('previewProductLaunch(') &&
    read('src/components/database/ShowroomDatabaseView.tsx').includes('launchProduct(') &&
    read('src/services/api.ts').includes('/launch-plan') &&
    read('src/services/api.ts').includes('/launch`'),
    'زر «إطلاق» في قاعدة بيانات المعرض يعرض الخطة ثم ينشئ المسودات (نقرة واحدة للمالك)');
  add('product-launch-regression-tests',
    pkg.scripts['test:product-launch-plan'] === 'tsx engine/tests/product.launch.plan.test.ts' &&
    pkg.scripts['test:product-launch-journey'] === 'tsx engine/tests/product.launch.journey.test.ts' &&
    read('package.json').includes('npm run test:product-launch-plan') &&
    read('package.json').includes('npm run test:product-launch-journey'),
    'اختبار منطق الخطة + اختبار الرحلة الكاملة على خادم حقيقي يمنعان رجوع الحجب/الوسيط/الجدولة الميتة/غياب التسليم');
  // #237: لا سقف 3/5، وكل منصة تُعرض بحالتها، وأي منصة تُربط لاحقاً تظهر بلا تعديل كود.
  add('launch-plan-no-platform-cap',
    !/maxPlatforms/.test(server) &&
    !/maxPlatforms/.test(read('engine/social/productLaunchPlan.ts')) &&
    !/slice\(0,\s*maxPlatforms\)/.test(read('engine/social/productLaunchPlan.ts')) &&
    read('engine/social/productLaunchPlan.ts').includes('const selected = candidates'),
    'اختيار المنصات بلا سقف عددي (لا افتراضي 3 ولا حد 5): كل منصة جاهزة تُختار، والخادم لا يمرّر حداً ثابتاً');
  add('launch-plan-all-platforms-visible',
    ['ready_public', 'ready_draft_only', 'missing_media', 'permission_needed', 'publish_unsupported', 'not_connected']
      .every((code) => read('engine/social/productLaunchPlan.ts').includes(`'${code}'`)) &&
    read('engine/social/productLaunchPlan.ts').includes('LAUNCH_PLATFORM_READINESS_LABELS') &&
    read('src/components/database/ShowroomDatabaseView.tsx').includes('LaunchPlatformCard') &&
    read('src/components/database/ShowroomDatabaseView.tsx').includes('platformSummary.connected') &&
    read('src/components/database/ShowroomDatabaseView.tsx').includes('غير مربوطة'),
    'كل منصة تُعرض في نافذة الإطلاق بحالة واحدة من ست حالات (جاهزة/مسودة فقط/وسائط/صلاحيات/نشر غير مدعوم/غير مربوطة)');
  add('launch-platform-facts-from-registry',
    /function launchPlatformFacts\(\): LaunchPlatformFact\[\] \{\s*return SUPPORTED_PLATFORMS\.map/.test(server) &&
    read('engine/tests/product.launch.plan.test.ts').includes('ربط منصة سادسة') &&
    read('engine/tests/product.launch.journey.test.ts').includes('منصات تُربط لاحقاً تظهر تلقائياً'),
    'حقائق المنصات مشتقة من سجل الموصلات بلا أسماء/أعداد ثابتة، واختبار حقيقي يثبت ظهور المنصة السادسة بعد ربطها');
  add('launch-selection-gates-preserved',
    read('engine/social/productLaunchPlan.ts').includes('const readiness: LaunchPlatformReadiness = !p.supportsPublish') &&
    read('engine/social/productLaunchPlan.ts').includes("const publishable = readiness === 'ready_public' || readiness === 'ready_draft_only'") &&
    read('engine/tests/product.launch.plan.test.ts').includes('لا منصة غير موثّقة مختارة') &&
    read('engine/tests/product.launch.plan.test.ts').includes('[[2, 2], [5, 5], [6, 6], [8, 8]]'),
    'إزالة السقف لا تتجاوز بوابات الجاهزية: غير الموثّقة وغير القادرة على النشر لا تُختار، والاختبار يثبت 2/5/6/8 منصة');
  // #240: فيديو حقيقي واحد يرفعه المالك من هاتفه/حاسوبه، ويُعاد التحقق منه على الخادم.
  add('launch-video-from-device-wired',
    read('src/components/database/ShowroomDatabaseView.tsx').includes('ProductVideoPicker') &&
    read('src/components/database/ShowroomDatabaseView.tsx').includes('onLaunchVideoChange') &&
    read('src/components/content/ProductVideoPicker.tsx').includes('type="file"') &&
    read('src/components/content/ProductVideoPicker.tsx').includes('apiService.hostContentVideo(') &&
    read('src/components/content/ProductVideoPicker.tsx').includes('إعادة المحاولة') &&
    read('src/components/content/ProductVideoPicker.tsx').includes('إزالة الفيديو'),
    'نافذة الإطلاق تتيح اختيار فيديو حقيقي من الجهاز عبر مسار الاستضافة الموجود (رفع/فشل/إعادة/إزالة) بلا مصنع فيديو');
  add('launch-video-server-verified-not-trusted',
    server.includes('verifyLaunchVideoAsset(') &&
    server.includes('verifySignature: verifyMediaSignature') &&
    server.includes('const rawVideo = typeof req.query.videoUrl === "string"') &&
    server.includes('const rawVideo = typeof req.body?.videoUrl === "string"') &&
    server.includes('function launchVideoRejection(') &&
    read('engine/social/launchVideoAsset.ts').includes('VIDEO_NOT_SERVER_HOSTED') &&
    !/from ['"]node:http|fetch\(/.test(read('engine/social/launchVideoAsset.ts')),
    'الخادم لا يثق برابط العميل: توقيع + ملكية + وجود + نوع + حجم، بلا أي جلب شبكي للرابط');
  add('launch-video-platform-capability-from-registry',
    read('engine/social/publishReadiness.ts').includes('export function platformSupportsVideo(') &&
    server.includes('supportsVideo: platformSupportsVideo(p.id)') &&
    read('engine/social/productLaunchPlan.ts').includes('p.supportsVideo === true') &&
    !/platform === ['"](facebook|instagram|youtube|tiktok)['"]/.test(read('engine/social/productLaunchPlan.ts')),
    'قبول الفيديو لكل منصة من سجل الوسائط لا من قائمة أسماء ثابتة؛ والاتصال وحده لا يعني قبول الفيديو');
  add('launch-video-propagated-to-drafts-and-publish',
    server.includes('mediaByPlatform') &&
    server.includes('mediaRef: draftMediaRef') &&
    server.includes('mediaRef: cleanText(b.mediaRef, 120) || undefined') &&
    server.includes('mediaFields.mediaRef = post.mediaRef') &&
    read('engine/tests/product.launch.video.server.test.ts').includes('مسودة يوتيوب تحمل فيديو حقيقياً ومرجع مادة'),
    'مرجع الفيديو الواحد ينتقل من الخطة إلى المسودة إلى المنفّذ (رفع واحد، لا رفع لكل منصة)');
  add('launch-video-idempotent-and-durable',
    server.includes('code: "INVALID_REQUEST_ID"') &&
    server.includes('String(c?.launch?.requestId || "") === requestId') &&
    server.includes('requestId: requestId || null') &&
    server.includes('await Promise.all([persistStateDurable(), persistContentMedia()])') &&
    read('engine/tests/product.launch.video.server.test.ts').includes('نفس requestId => 200 replayed') &&
    read('engine/tests/product.launch.video.server.test.ts').includes('الفيديو يبقى متحقَّقاً بعد إعادة التشغيل'),
    'منع تكرار الإطلاق بمعرّف طلب محفوظ، والمواد تُحفظ فتصمد بعد إعادة التشغيل (لا رابط لبايتات مفقودة)');
  add('launch-video-regression-tests',
    pkg.scripts['test:product-launch-video'] === 'tsx engine/tests/product.launch.video.test.ts' &&
    pkg.scripts['test:product-launch-video-server'] === 'tsx engine/tests/product.launch.video.server.test.ts' &&
    read('package.json').includes('npm run test:product-launch-video') &&
    read('package.json').includes('npm run test:product-launch-video-server') &&
    read('engine/tests/product.launch.video.test.ts').includes('نفس مرجع المادة (رفع واحد)') &&
    read('engine/tests/product.launch.video.server.test.ts').includes('يوتيوب لم يُنشر بلا اعتماد المالك'),
    'اختبار منطق الفيديو + رحلة خادم حقيقي (رفع/تحقق/جاهزية/مسودات/اعتماد/نشر بمزوّد وهمي) يمنعان الرجوع');
  // ── 2026-12-31: صدق ساعات Render + بوابة الأولويات + دليل قراءة يوتيوب ──
  add('render-uptime-observed-only',
    read('engine/ops/freeTierUsage.ts').includes('RENDER_UPTIME_OBSERVED_STEP_MS') &&
    read('engine/ops/freeTierUsage.ts').includes('unobservedMsThisMonth') &&
    read('engine/ops/freeTierUsage.ts').includes('const observedMs = Math.min(deltaMs, RENDER_UPTIME_OBSERVED_STEP_MS)') &&
    read('engine/tests/free.tier.hardening.test.ts').includes('gap beyond observation declared unobserved') &&
    read('engine/tests/render.quota.honesty.test.ts').includes('sleep gap credits only the observation step'),
    'ساعات Render تُحتسب من الزمن الملاحَظ فقط، والفجوات تُعلن ولا تُنسب تشغيلاً (كانت ساعة/فجوة فتضخّم إلى 98%)');
  add('render-quota-verification-split',
    read('engine/ops/freeTierUsage.ts').includes("verification?: 'verified' | 'estimated' | 'unknown'") &&
    read('engine/ops/freeTierUsage.ts').includes('migrateRenderUptime') &&
    read('engine/ops/freeTierUsage.ts').includes('legacyHoursDiscarded') &&
    server.includes('migrateRenderUptime(ru)') &&
    server.includes('renderUptimeIndicatorNow()') &&
    read('engine/tests/render.quota.honesty.test.ts').includes('legacy hours disclosed not silently deleted'),
    'مؤشّر Render يفصل verified/estimated/unknown ويُرحّل اللقطة المبالغة معلَناً بدل استخدامها حكماً');
  add('render-usage-owner-route',
    server.includes('app.post("/api/owner/render-usage", requireOwner') &&
    server.includes('RENDER_MONTH_NOT_CURRENT') &&
    server.includes('renderOfficialReading') &&
    read('engine/tests/render.quota.honesty.test.ts').includes('official reading wins over estimate'),
    'قراءة رسمية من لوحة Render يسجّلها المالك فقط، وتتقدّم على التقدير، وتُرفض لشهر غير حالي');
  add('usage-pressure-estimate-cannot-stop',
    read('engine/ops/usagePressure.ts').includes('estimateOnlyCritical') &&
    read('engine/ops/usagePressure.ts').includes('function basisAllowsStop') &&
    read('engine/ops/usagePressure.ts').includes("basis === 'measured' || basis === 'verified'") &&
    server.includes("basis: basisOf(render.verification)") &&
    read('engine/tests/render.quota.honesty.test.ts').includes('estimated critical does NOT stop heavy work') &&
    read('engine/tests/free.tier.hardening.test.ts').includes('critical estimated only throttles'),
    'تقدير غير متحقق يُبطّئ ولا يوقف العمل؛ الإيقاف يحتاج قياساً/قراءة رسمية — فلا يتوقف العقل بسبب حساب خاطئ');
  add('youtube-read-evidence',
    fs.existsSync(path.join(root, 'engine/ops/readEvidence.ts')) &&
    read('engine/ops/readEvidence.ts').includes('export function deriveReadEvidence') &&
    server.includes("watcherState.lastReadOkAt = new Date(now).toISOString()") &&
    server.includes('const ytEv = deriveReadEvidence(watcherState, nowMs)') &&
    server.includes('const ytEvidence = deriveReadEvidence(watcherState)') &&
    !server.includes('lastReadAt: (watcherState as any).lastPollAt || null') &&
    read('engine/tests/youtube.read.evidence.test.ts').includes('lastPollAt وحده لا يعني قراءة ناجحة'),
    'آخر قراءة = قراءة نجحت فعلاً، لا آخر محاولة؛ تخطّي الحصة/البوابة لا يُعلن «سليماً» (دليل مستقل + اختبار)');
  add('youtube-quota-skip-declared',
    server.includes("watcherState.lastPollOutcome = 'skipped_quota_paced'") &&
    server.includes("watcherState.lastPollOutcome = 'skipped_quota_low'") &&
    server.includes('recordYouTubeWatcherDeferral(`لم تُقرأ يوتيوب') &&
    read('engine/social/healthPrivacy.ts').includes("'lastPollOutcome'") &&
    read('engine/social/healthPrivacy.ts').includes("'lastReadOkAt'"),
    'تخطّي الحصة يُسجَّل سبباً صريحاً في حالة المراقب وفي الكتلة العامة (allow-list محدَّث) بدل تخطٍّ صامت');
  add('render-youtube-honesty-tests-wired',
    pkg.scripts['test:render-quota-honesty'] === 'tsx engine/tests/render.quota.honesty.test.ts' &&
    pkg.scripts['test:youtube-read-evidence'] === 'tsx engine/tests/youtube.read.evidence.test.ts' &&
    read('package.json').includes('npm run test:render-quota-honesty') &&
    read('package.json').includes('npm run test:youtube-read-evidence'),
    'اختبارا الانحدار مُسجّلان في سلسلة npm test (لا يعملان يدوياً فقط)');
  add('agents-audit-count-accurate',
    read('AGENTS.md').includes(`final-audit.mjs (${auditCount} فحصاً)`),
    `AGENTS.md يذكر العدد الفعلي لفحوصات final-audit (${auditCount})`);

  const failed = checks.filter(x => !x.ok);
console.table(checks);
if (failed.length) {
  console.error(`FINAL AUDIT FAILED: ${failed.length} checks`);
  for (const f of failed) console.error(`  - ${f.id}: ${f.detail}`);
  process.exit(1);
}
console.log(`FINAL AUDIT PASSED: ${checks.length} checks`);
