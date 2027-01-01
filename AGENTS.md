# AGENTS.md — دليل عمل وكلاء الذكاء الاصطناعي على مشروع الغرابي AI

## الحالة الحالية (اقرأ هذا أولاً — حُدِّث 2026-10-28)

**التشغيل:** خادم واحد يكتب على القاعدة: Render (`al-gharabi-ai`، Docker، Node 22، خطة Free).
موقع Netlify يمرّر `/api/*` إلى Render كـproxy ولا يشغّل خادماً (R1). التخزين Postgres (Neon).

**المنصات (الاتصال الحي يُقرأ من `/api/health`، لا من هذا الملف):**
| المنصة | الكود | الربط الحي حتى 2026-10-24 |
|---|---|---|
| Facebook | نشر + تعليقات + رسائل + رد | متصل |
| YouTube | رفع + نشر + تعليقات + رد + إحصاءات | متصل |
| WhatsApp | رسائل + رد (نافذة 24س، قوالب خارجها) | غير مربوط (ينتظر رقم أعمال المالك) |
| Google Business | نشر localPost | غير مربوط (سر OAuth في Render خاطئ + طلب وصول API) |
| Instagram | نشر + تعليقات + رسائل + رد | غير مربوط |
| Telegram | نشر + رسائل + رد | غير مؤكد |
| TikTok | نشر + إحصاءات (لا تعليقات بطبيعة المنصة) | غير مربوط (يحتاج تدقيق TikTok) |
| Threads | نشر فقط | غير مربوط (تطبيق Meta منفصل) |
| X / Snapchat | لا كود نشر — القدرات فارغة صراحةً (C2) | — |

**الأوضاع الافتراضية (fail-closed):** `sendMode=approval` (لا رد آلي للزبون بلا موافقة) ·
العقل التجاري موقوف حتى يفعّله المالك · التنفيذ التلقائي للمهام المعتمدة معطَّل (B4) ·
تنبيه المالك البريدي مفعَّل كل 30 دقيقة (B1)، وفوري عبر Telegram عند ضبط `OWNER_TELEGRAM_CHAT_ID` ·
لوحة «جاهزية البيع» أعلى مركز القيادة (`/api/control/sales-readiness`).

**الأعداد الحالية:** `npm test` = 269 أمر تشغيل في السلسلة (منها 6 مجموعات مالية + 5 مجموعات الرحلة التجارية + مجموعتا حقيقة حالة المنصة + مجموعة دورة اليوم + عقد أمر ignore في Netlify) · `final-audit` = 2122 فحصاً.

**صدق حصة Render + بوابة الأولويات + دليل قراءة يوتيوب (2026-12-31، Issue #251):** ثلاثة أعطال
إنتاجية مُثبتة في الشاشة (الحارس 79% · الخطة 98% render:critical · يوتيوب بلا نشاط حديث) أُصلحت من الجذر:
(أ) **تقدير ساعات Render كان يضخّم نفسه:** `accrueRenderUptime` كان ينسب حتى **ساعة كاملة** لكل فجوة غير
ملاحَظة (نوم Render المجاني 8–9 ساعات) → بلغ 98% موسوماً حرجاً فأُجّل العقل المركزي. الآن يُحتسب الزمن
**الملاحَظ فقط** (خطوة 30 دقيقة = دورتا flush)، والفجوات تُعلن `unobservedMsThisMonth` ولا تُنسب تشغيلاً.
ورُفعت نسخة الاحتساب إلى 2 (`RENDER_UPTIME_ACCRUAL_VERSION`): لقطة الطريقة القديمة تُهمل حكماً وتُعلن
`legacyHoursDiscarded` (نفس سابقة `migrateUsageState` للنقل) فالرقم لا يُستبدل بصمت ولا يُستخدم كدليل.
(ب) **ثلاث درجات يقين بدل رقم واحد:** المؤشّر يحمل `verification: verified|estimated|unknown` و`detail`
(ملاحَظ/هامش/غير ملاحَظ/رسمي). القراءة الرسمية الوحيدة المتاحة بلا API مجاني يسجّلها المالك:
`POST /api/owner/render-usage` (للمالك، الشهر الحالي فقط، تُصفَّر مع شهر جديد) فتصير `basis=measured`
وتتقدّم على التقدير. الأرقام لا تُختلق: بلا دليل = `unknown` بنصّ صريح.
(ج) **تقدير غير متحقق لا يوقف العمل:** `UsagePressureSignal.basis` يُمرَّر من كل مصدر، و`basisAllowsStop`
تحكم: الإيقاف الحاسم (deferNonCritical/deferCriticalTick) يحتاج `measured|verified` فقط؛ التقدير **يُبطّئ**
(مضاعف الفاصل) ولا يوقف. حماية الحصة المجانية تبقى: الإبطاء يخفض الاستهلاك وسقف المزوّد حدّ صلب، والمالك
يفتح الإيقاف الحاسم بتسجيل القراءة الرسمية. لا يزال `deferIngest=false` دائماً.
(د) **يوتيوب: آخر محاولة ≠ آخر قراءة:** كان `lastPollAt` (يُحدَّث حتى عند تخطّي الحصة/البوابة أو الفشل)
يُعرض «آخر قراءة» فتبدو المراقبة سليمة بلا قراءة، و«0 تفاعل» نتيجة مؤكدة. الآن `engine/ops/readEvidence.ts`
(`deriveReadEvidence`) يفصل: `lastReadOkAt` (دليل القراءة الفعلي، يُكتب **بعد** وصول الفيديوهات والتعليقات
من المزوّد)، `lastPollOutcome` (read_ok/skipped_gate/skipped_quota_low/skipped_quota_paced/outside_window/error)،
و`sleeping` يبقى ليس عطلاً. تخطّي الحصة يُسجَّل تأجيلاً صريحاً (`recordYouTubeWatcherDeferral`) ويظهر في
`/api/health` (allow-list محدَّث في `healthPrivacy.ts`) فلا تخطّي صامت. شاشات المراقبة الخمس تقرأ الدليل نفسه.
الاختبارات: `test:render-quota-honesty` (45) و`test:youtube-read-evidence` (29) و`test:free-tier-hardening`
محدَّث (84) + 7 فحوص `render-*`/`usage-pressure-estimate-cannot-stop`/`youtube-read-evidence`/`youtube-quota-skip-declared` في final-audit.
**قاعدة: لا تُعلن «قراءة سليمة» من وقت محاولة، ولا توقف عملاً ضرورياً بتقدير غير متحقق — الإيقاف بدليل.**

**حادثة استئناف 2027-01-01 (Issue #251) — تأخر إيقاظ 14.6 دقيقة + تقرير يعلن اكتمالاً قبل بدئه:**
الأدلة من الإنتاج (لا تخمين): `deploy.startedAt=2027-01-01T05:14:28.818Z` (إقلاع العملية)،
`dailyCycle.recoveryStartedAt=05:14:34.356Z`، `lastReconciledAt=05:14:43.420Z`، إشعار Telegram
05:14Z والبريد 05:15:34Z (أي أن التقرير لم يتأخر: 15 ثانية بعد الإقلاع). **السبب المُثبت للتأخر:**
وظيفة `morning-wake` في GitHub Actions **لم تُشغَّل إطلاقاً** ذلك اليوم — `GET /actions/runs` يعطي
**صفر تشغيلات** لكل الوركفلوز في 2027-01-01 حتى 06:23Z (والمتوقع ~18 تشغيلاً لنبضة `*/10 5-19`)،
وآخر تشغيل كان 2026-12-31T20:21Z. فاستيقظ Render على **طلب وارد** (05:14:28) لا على الجدولة.
**حدّ لا سيطرة عليه:** cron المجاني يُسقط تشغيلات ويؤخرها (قياس فعلي: 2–3 تشغيلات/يوم بدل ~90)،
فلا يجوز ادعاء استيقاظ 08:00 بالضبط. الحل المطلوب من المالك (بلا خدمات مدفوعة): نافذة صيانة في
UptimeRobot 23:00–08:00 بغداد + نبضة GitHub نهارية، أو قبول التأخر المعلن.

**ثلاثة أعطال برمجية مُثبتة أُصلحت:**
(أ) **«اكتمل» قبل «بدأ»:** `runMorningRecovery` كان يضع `startedAt` ويترك `completedAt` من النوبة
السابقة، فحمل التقرير الإنتاجي `recoveryCompletedAt=2026-12-31T05:00:11.931Z` مع
`recoveryStartedAt=2027-01-01T05:14:34.356Z`. الآن `completedAt` يُصفَّر مع كل نوبة، ويُثبَّت **قبل**
بناء التقرير (فتُحسب مدة الاستعادة)، و`buildMorningReport` يرفض أي اكتمال أقدم من البدء (بقايا محفوظة).
(ب) **رقم واحد مضلّل بدل أربعة:** كان التقرير يعرض «540 مخطّطة» و«555 فجوة» بلا ذكر تأخر الاستيقاظ.
الآن: `plannedQuietMinutes` (540) · `wakeDelayMinutes` (15) · `recoveryDurationSeconds` (9) ·
`verdict` (`planned_sleep|wake_delayed|woke_during_quiet|unknown`) مع `verdictAr`، وإجراء مالك صريح
عند التأخر، وسطر «الاستيقاظ في موعده» عند عدمه. **قاعدة: لا تُجمع فجوة النوم وتأخر الإيقاظ في رقم.**
(ج) **نوم كامل مزعوم بلا دليل:** العملية كانت حيّة داخل النافذة الهادئة (ساعات Render الملاحَظة 3.7
بحلول 06:21 مع إقلاع 05:14 ⇒ ~2.6 ساعة تشغيل داخل النوم، وآخر رصد محفوظ ~02:35Z). التقرير كان
يعرض 555 دقيقة كأنها انقطاع متصل. الآن `lastObservedAliveBeforeBoot` (من `renderUptime.lastAccruedAt`
المحفوظ قبل الإقلاع) يغذّي `offScheduleObservedUntil`/`offScheduleMinutes` وقيوداً تعلن أن هذه الدقائق
**داخل الساعات الملاحَظة ولا تُحتسب نوماً** (اللقطة قد تتأخر ~30 دقيقة، ومعلن كذلك).
**منع التكرار:** `recoveryAlreadyReportedFor(checkpoint, lastQuiescedAt)` — الهوية آخر نقطة تفتيش لا
الوقت؛ إعادة تشغيل أثناء الاستئناف لم تعد تُنتج نوبة/تقريراً/تنبيهاً ثانياً (`ALREADY_REPORTED` →
ACTIVE مع `lastReconciledAt` من التقرير المحفوظ). النشر يبقى محكوماً بالإيصالات والموافقة كما هو.
**حالة العقل المركزي في التقرير:** `brainLastCycleAt` + `brainCycleAfterWake` من
`brainRuntimeState.lastCycleCompletedAt` — لا ادعاء استئناف بلا دورة مسجّلة (النص: «لم تكتمل لحظة
التقرير» أو «لا دليل»).
**حدود الصدق المعلنة:** سبب إيقاظ 05:14 وسبب إنذار UptimeRobot ~02:20Z **غير مثبتين** من داخل
التطبيق: لا Render API ولا UptimeRobot API متاحان، ولا سجلات Render. وتوقيت الإنذار يقع داخل النافذة
الهادئة المخطّطة، **لكن لا يجوز نسبته إلى نوم الخدمة**: ساعات التشغيل الملاحَظة تُثبت تشغيلاً خارج
الجدول في الساعات الأولى (بدقة 30 دقيقة لا تحدّد اللحظة)، فقد كانت العملية حيّة قرب ذلك الوقت. المثبت:
الإقلاع، والاستئناف، وأن GitHub Actions لم يعمل، وأن الخدمة كانت حيّة داخل النوم. لا يُنسب الانقطاع
إلى «انهيار» بلا دليل، ولا يُنفى بلا دليل. **إجراء المالك الوحيد الذي يحسم الأمر:** تصدير أحداث
المراقب (أي مراقب، أي رابط، زمن الاستجابة) وضبط نافذة صيانة 23:00–08:00 بغداد.
**استكمال 2027-01-01 (بعد الحادثة):** (أ) **الاستيقاظ لم يبقَ محاولة واحدة:** `keep-alive.yml` صار
ثلاث محاولات داخل أول 25 دقيقة من النافذة (`45 4`/`5 5`/`25 5` UTC = 07:45/08:05/08:25 بغداد)، وكل
محاولة idempotent تنتظر 08:00 ثم توقظ وتتحقق؛ **وممنوع الإيقاظ المبكر**: تشغيل يبدأ قبل 08:00 بأكثر
من 20 دقيقة ينتهي بتحذير **بلا طلب**، لأن الإيقاظ المبكر يوقظ الخدمة ثم تنام قبل فتح النافذة فتهدر
المحاولة. لا نبضة ليلية جديدة (كل الجداول داخل 04..19 UTC). هذا يرفع الفرصة فقط ولا يضمن 08:00 —
**الضمان المجاني الوحيد بيد المالك: مراقب خارجي (UptimeRobot) يضرب الخدمة كل 5 د داخل نافذة العمل
مع نافذة صيانة 23:00–08:00 بغداد** (فلا إنذار كاذب داخل النوم، ولا اعتماد على cron وحده).
(ب) **حصة الدورة صارت لقطة موقّعة الزمن:** `/api/health` كان يحمل `dailyCycle.quota.renderHoursThisMonth=2.5`
(لقطة نقطة التفتيش وقت الاستئناف) و`freeTierUsage.renderUptime.detail.observedHours=4.8` (حيّ) بلا
تمييز — رقمان بالاسم نفسه. الآن `QuotaSnapshot.asOf` يُحفظ مع اللقطة ويُعلن في `quotaAsOf` وتُظهره
اللوحة «لقطة محفوظة عند …». **قاعدة: كل رقم محفوظ يُعلن لحظته، ولا يُقرأ كرقم لحظي.**
(ج) **حذف ملف اختبار مكرر بالخطأ:** `engine/tests/tiktok.conector.test.ts` (725 سطراً، نسخة حرفية من
`tiktok.connector.test.ts` القديم) أُضيف سهواً في الجلسة السابقة وغير مربوط بأي أمر `npm` — حُذف.
**قاعدة: لا يُضاف ملف اختبار غير موصول بسلسلة `npm test`.**
الاختبارات: `test:daily-cycle` (139) + 7 فحوص `daily-cycle-report-no-stale-completion`/
`daily-cycle-report-wake-delay-separated`/`daily-cycle-recovery-single-run-per-sleep`/
`daily-cycle-off-schedule-declared`/`daily-cycle-report-brain-evidence`/
`daily-cycle-morning-wake-redundant-and-not-early`/`daily-cycle-quota-snapshot-timestamped` في final-audit.

**نافذة العمل 08:00–23:00 بغداد + نوم ليلي + استئناف صباحي متحقق (Issue #246، 2026-12-30):**
قرار المالك: الموظف يعمل 08:00 → 23:00 بتوقيت بغداد (05:00 → 20:00 UTC) وينام 9 ساعات، وكل صباح
يستعرض ما فاته ويستعيده. **الحدود في ملف واحد** (`engine/ops/activeWindow.ts`، `endUtcHour=20`)
ويبني عليها `engine/ops/dailyCycle.ts` (منطق صافٍ): آلة حالة
`QUIESCING→SLEEPING→WAKING→RECONCILING→ACTIVE` + `DEGRADED/NEEDS_OWNER`، نقطة تفتيش دائمة
(مؤشرات مزامنة المنصات، الحمل المعلّق، إيصالات النشر، الحصة، القفل)، قفل استئناف دائم
(`acquireLease` القائم — لا تشغيل مزدوج، ويُستردّ بعد تعطّل)، قرار لكل نشر فات أثناء النوم
(إيصال ⇒ منشور فعلاً / بلا موافقة ⇒ بيد المالك / وسيط مفقود ⇒ محجوب / بلا اتصال ⇒ يبقى مجدولاً /
إجازة إعادة جدولة ⇒ موعد لاحق صريح / غير ذلك ⇒ بيد المالك — **لا اندفاع نشر عند الاستيقاظ**)،
وتقرير عربي بأرقام حقيقية فقط. الخادم: checkpoint عند إغلاق النافذة، تحميل الحالة عند الإقلاع
(`initializeDailyCycle('boot')`)، استئناف عند الفتح، حجب النشر المجدول أثناء الاستئناف
(`dailyCycleBlocksPublishing`)، إشعار المالك من **نفس** طابور التنبيهات (نوع `morning_report`)،
ومسارا المالك `GET /api/owner/daily-cycle` و`POST /api/owner/daily-cycle/recover`، وكتلة
`dailyCycle` في `/api/health`، ولوحة «نافذة العمل والاستئناف الصباحي» في تبويب الحارس.
**النبضة الخارجية** (`.github/workflows/keep-alive.yml`): نبضة كل 10 د بين 05:00 و19:59 UTC فقط
(لا طلب 20:00–04:59) + وظيفة `morning-wake` واحدة 04:45 UTC تنتظر 08:00 بغداد ثم تحاول 10 مرات
وتتحقق من `/api/health` وتفشل صراحةً بلا ادعاء نجاح. `deploy-drift-watchdog` حُصر بـ`5-19` كذلك.
**القيود المعلنة:** Render المجاني ينام بعد 15 دقيقة بلا حركة واردة (فحص الصحة الداخلي لا يُبقيه صاحياً)،
وGitHub cron قد يتأخر، وحدود احتفاظ المزوّدين (Telegram 24 س، Meta نافذة قراءة، YouTube نافذة فحص)
تُعلن كفجوات غير قابلة للاستعادة ولا تُخترع أحداث. ساعات Render **تقدير** من زمن العملية (لا API مجاني).
**عند إضافة منصة/قناة استقبال: أضف ملاحظة احتفاظها في `dailyProviderRetentionNote` ودورتها في
`runMorningCatchUp`. وعند إضافة مؤقّت: احترم `activeWindow` وإلا أيقظ الخدمة ليلاً وأهدر الحصة.**
الاختبار: `test:daily-cycle` (130 فحصاً) + 14 فحصاً `daily-cycle-*` في final-audit.

**صدق قياس الاستئناف + تفسير «0 تفاعل» (2026-12-31):** عطلان مثبتان من الإنتاج، أُصلحا بلا بناء نظام جديد.
(أ) **`offlineMinutes` كان يُعرض كأنه كامل الانقطاع:** التقرير الصباحي واللوحة كانا يطبعان «مدة الانقطاع: 247 دقيقة»
بينما النافذة الهادئة المخطّطة 540 دقيقة (20:00→05:00 UTC)، لأن نشراً أثناء النوم أعاد كتابة `lastQuiescedAt` عند
00:52 فصار الفرق بينه وبين الاستيقاظ 247 لا 540. الآن `buildMorningReport` يفصل صراحةً: `plannedQuietMinutes`
(من `lastQuietInterval` عبر `quiet` في المدخل)، `quietWindowStartAt/EndAt`، `offlineMinutes` (آخر نقطة تفتيش ←
الاستيقاظ، موسوم «ليست كامل النافذة الهادئة»)، `unprocessedIntervalMinutes` (نقطة التفتيش ← بدء الاستئناف)،
`recoveryStartedAt/CompletedAt`، و`lastActivityAt`؛ وتُعرض في `dailyCyclePublicView` و`DailyCyclePanel` بنفس الفصل.
**القاعدة: لا تُقدَّم فجوة «آخر نقطة تفتيش ← الاستيقاظ» على أنها الانقطاع المخطّط؛ المخطّط من الجدول والفجوة من السجل.**
(ب) **«0 تفاعل» كان بلا سبب:** لوحة «تفاعلات 24 ساعة» تعرض صفراً بلا تمييز «صفر حقيقي» عن «قراءة متوقفة/صلاحية
ناقصة/مراقب معطّل/منقطع». الآن `engine/ops/liveRoom.ts` يحمل `deriveMonitoringState` (منطق صافٍ واحد) و`buildMonitoring`،
ويُغذّى من الحالة الحقيقية (`metaPollingState.platformStats[*].lastOkAt/lastIngestAt/lastErrorCode`، `watcherState`،
`threadsReadStatus`، `telegramPollingState`، `effectivePlatformConnection`) في `buildLiveInsights({ monitoring, sleeping })`،
وتعرضه `LiveBrainRoom` تحت الصفر بسبب لكل منصة. حالات: `healthy|stale_read|no_data|read_permission_missing|
watcher_disabled|disconnected`؛ رمز فشل غير صلاحي ⇒ `stale_read` (لا ادعاء قراءة سليمة)، والنوم ليس عطلاً
(`sleeping` يمنع تصنيف القراءة القديمة فشلاً). الاختبار: `test:daily-cycle` (+6) و`test:live-room` (145).

**صدق المشرف: النوم ليس انقطاعاً + دليل Drive من التطبيق الرئيسي (2026-12-31):** عطلان في غرفة المالك
(«مركز الاستعادة لا يجيب» تحذير/حرج، و«تفويض Drive غير مُثبت» 130 تكراراً) كانا إنذارين كاذبين جزئياً:
(أ) **النوم/الإقلاع البارد كان يُقرأ `down` حرجاً** إذا انتهت كل محاولات الفحص بمهلة (خدمة Render المجانية
تنام بعد خمول). الآن `centerProbe.ts` يعطي حكماً `sleeping` (تحذير، بيد المهندس، لا يُنشئ سطر عطل) حين
تنتهي **كل** المحاولات بمهلة، ويُبقي `down` لرفض الاتصال/DNS الحقيقي؛ ويُصعَّد `sleeping` إلى `down` في
`server.ts` بعد `CENTER_PROBE_POLICY.escalateSleepingRounds` (3) جولات متتالية في نافذة العمل. ويُعلن
`state` مستقلاً (`healthy|waking|sleeping|degraded|unreachable|auth_required|configuration_error`) و`attempts`.
(ب) **«تفويض Drive غير مُثبت»** سببه أن تفويض المركز أقدم من تسجيل بصمة العميل (`tokenBindingRecorded:false`)،
لا أن المفتاح مرفوض. والدليل الحي: التطبيق الرئيسي أنتج نسخة Drive **متحققة حديثاً** (`lastSuccessVerified`،
بلا `reauthRequired`) بالمفتاح **نفسه** الذي يقرأه المركز من صفّ التحكّم. الآن `runCenterRound` يحسب
`ownerDriveProofNow()` ويمرّره `ownerDriveProven`؛ فإن ثبت المفتاح عملياً صار الحكم `ok` بلا إعادة ربط عمياء.
كما صار المركز يعلن `authStatus:'verified'` حين تطابق بصمة العميل (كان `match` يُقرأ `unverified`)، و`tokenBindingStatus`
الخام. و`reconcileCenterDefects` يغلق أعطال `center:*` المفتوحة **بدليل فحص حي** (recordRepair) متى عاد المركز `ok:true`
— فلا تبقى `center:unverified` مفتوحة للأبد لأن خطتها «بيد المالك».
(ج) **اللوحة**: `cycleHealthWarning(workAllowed)` صار يفرّق النوم عن العطل — تأخّر الدورات داخل نافذة النوم
(23:00–08:00 بغداد) **متوقّع** (`sleeping:true`, `expectedDuringSleep`) ولا يُعلن النظام غير سليم؛ ويبقى كاشفاً
للتأخّر الحقيقي داخل نافذة العمل. **قاعدة:** عند إضافة فحص خارجي متكرر، ميّز «نائم/يتيقّظ» من «منقطع»، ولا تُعلن
فجوة تفويض قبل نفي الدليل المضاد (نسخة متحققة بالمفتاح نفسه). الاختبارات: توسيع `test:dr-center-probe` (77)
و`test:dr-oauth-binding` (59) + فحصا `cycle-health-stale-warning`/`center-probe-no-cloudflare-mask` محدَّثان.

**إطلاق المنتج بنقرة واحدة: خطة بأدلة ← محتوى ← اعتماد ← نشر مجدول ← زبون جاد ← المالك (2026-12-28):**
أربعة انقطاعات مُثبتة في مسار «اختر منتجاً ← انشر ← بِع» أُصلحت بلا بناء نظام جديد:
(أ) **حارس الادعاءات كان يحجب كل سعر حقيقي:** مواضع النشر الأربعة (`content`، الفيديو، تيليغرام، الرد)
كانت تبني الحقائق بـ`buildFactsForProduct(null, 0, 0)`، فأي إعلان يقتبس سعراً مسجّلاً يُرد
`CONTENT_SAFETY_BLOCKED`. الآن `factsForRecordedProduct(post.productId)` في الأربعة (والمصدر نفسه
`engine/social/priceProvenance.ts` يحكم السعر)، والفحص `publish-claim-facts-from-product` يمنع الرجوع.
(ب) **مسودات الحملة كانت تُفقد نوع الوسيط:** الصورة تُنسخ بلا `mediaType` فتفشل إنستغرام/ثريدز
`MEDIA_REQUIRED`. الآن `mediaType: hasPublicImage ? "image" : undefined` في بناء المنشور.
(ج) **`scheduledFor` كان يُحفظ ولا ينفّذه أحد:** صار `runScheduledPublishCycle` (كل 60 ث،
`GHARABI_SCHEDULED_PUBLISH=off` يوقفه، ≤2 نشر لكل دورة، مسح في الذاكرة فقط) ينشر **فقط** منشوراً
`scheduledPublishApproved===true` وعبر `publishWorkspacePostToPlatforms` نفسها (اتصال موثّق + حارس
ادعاءات + `beginExternalOperation` + idempotency دائم). الفشل الكامل يعيده «معتمد» بـ
`scheduledPublishLastError` وتنبيه `social_escalation`؛ النجاح يحتاج معرّف مزوّد. الجدولة اليدوية
نفسها إذن مالك (تضع الوسم)، وإعادة الجدولة مسموحة للمنشور المجدول.
(د) **لا تسليم للمالك عند زبون جاد:** `engine/commercial/seriousBuyer.ts` يحكم من إشارات مسجّلة
(طلب خصم/تفاوض، مرحلة الـlead، تكرار التفاعل، اقتراح صفقة، موضوع السعر) ويعطي بصمة ثابتة تمنع
التنبيه المتكرر؛ الدورة تُدرج تنبيه `serious_buyer` فوراً (Telegram فوري + طابور البريد) بلا ادعاء بيع.
**الخطة:** `engine/social/productLaunchPlan.ts` (منطق صافٍ): يختار المنصات من **الاتصال الموثّق +
قدرة النشر + توفر الوسيط** فقط، ويرتّبها بالربح الموثّق ثم البيع ثم الاستفسارات ثم الاتصال، ويعلن
سبب كل اختيار/استبعاد، والتوقيت «متعلَّم» فقط بعيّنة كافية (`TIMING_MIN_SAMPLE`) وإلا
`default_unverified`، والجمهور `insufficient_sample` بلا أسئلة حقيقية، والنطاق الجغرافي
`organic_only` غير قابل للاستهداف (لا اختراع جمهور). المسارات: `GET /api/owner/products/:id/launch-plan`
و`POST /api/owner/products/:id/launch` (للمالك، مسودات `review` بلا نشر). الواجهة: زر «إطلاق» في
قاعدة بيانات المعرض يعرض الخطة ثم ينشئ المسودات؛ الاعتماد الجماعي يجدولها على مواعيدها. **منع التكرار:** إطلاق ثانٍ لنفس المنتج يُرد 409 `LAUNCH_ALREADY_OPEN` ما دام له منشور `draft|review|approved|scheduled` (إلا `force:true`)، واستثناء منشور واحد داخل دورة النشر المجدول يُسجَّل ويُنبَّه ولا يوقف بقية الدورة ولا يمنع الحفظ.
الاختبارات: `test:product-launch-plan` (86) و`test:product-launch-journey` (62 على خادم حقيقي:
خطة/مسودات/اعتماد/جدولة/محاولة نشر بفشل مزوّد لا حجب/منع النشر بلا وسم أو بلا اتصال/lead/تنبيه/منصة تُربط لاحقاً) و8 فحوص
`product-launch-*`/`publish-claim-facts-from-product`/`campaign-media-type-propagated`/
`scheduled-publish-*`/`serious-buyer-owner-handoff` في final-audit.

**إطلاق بنقرة واحدة بلا سقف منصات — كل منصة متصلة تظهر بحالتها (2026-12-29، Issue #237):**
شاشة المالك كانت تعرض منصتين فقط من خمس متصلة، وسببها عطلان مستقلان في المصدر: (أ) `const maxPlatforms =
Math.max(1, Math.min(5, input.maxPlatforms ?? 3))` في `engine/social/productLaunchPlan.ts` مع `maxPlatforms: 3`
في `server.ts` — سقف افتراضي 3 وحد أقصى 5 يقتطعان الاختيار بصمت؛ (ب) النافذة كانت تعرض `filter(p => p.selected)`
فقط وتدفن البقية في سطر صغير. الآن **لا سقف إطلاقاً** (`selected` = كل الجاهز بلا `slice`)، وحُذف `maxPlatforms`
من عقد الخطة ومن الخادم، وكل منصة في السجل (10) تُعرض في النافذة بحالة واحدة من ست:
`ready_public|ready_draft_only|missing_media|permission_needed|publish_unsupported|not_connected` مع السبب
و`setupActionAr` والموعد إن كانت مختارة، ويعلن `platformSummary` (إجمالي/متصلة/مختارة/كل حالة). حقائق المنصات
مشتقة من `SUPPORTED_PLATFORMS` (سجل الموصلات) فلا اسم ولا عدد ثابت ⇒ أي منصة سادسة/سابعة تُربط لاحقاً تظهر
وتُختار تلقائياً. **البوابات لم تُمسّ:** لا اختيار بلا `connected && providerVerified`، ولا لقدرة نشر غير معلنة،
ولا لوسيط ناقص، والمنصة التي ترفع «مسودة فقط» (`autoPublic=false`) تُرتَّب بعد النشر العام وتُعلن أنها ليست وصولاً
عضوياً، والاعتماد/حارس الادعاءات/idempotency كما هي. الإزاحة بين المنصات تتقلّص مع زيادة العدد
(`PLATFORM_STAGGER_MINUTES` سقفاً) فلا تتجاوز المواعيد منتصف الليل ولا تتزامن. الاختبارات: إضافتان في
`test:product-launch-plan` (2/5/6/8 منصة + الحالات الست + منصة سادسة تُضاف) ورحلة تُثبت كل المنصات العشر مرئية
وإعادة إقلاع باتصالات جديدة ⇒ ست منصات مختارة، و4 فحوص `launch-plan-no-platform-cap`/
`launch-plan-all-platforms-visible`/`launch-platform-facts-from-registry`/`launch-selection-gates-preserved`.

**فيديو حقيقي واحد من جهاز المالك يُعاد في كل المنصات القابلة — بلا مصنع فيديو (2026-12-30، Issue #240):**
كان الإطلاق يبني مسودات بالصورة فقط، فتُستبعد يوتيوب وتيك توك دائماً (`missing_media`) ولا سبيل لرفع فيديو
حقيقي من هاتف/حاسوب. الآن: (أ) `src/components/content/ProductVideoPicker.tsx` (مكوّن واحد، رفع مرة واحدة
عبر `apiService.hostContentVideo` القائم) داخل نافذة إطلاق المنتج في `ShowroomDatabaseView.tsx`، بحالات
`idle|uploading|uploaded|error` + إعادة المحاولة + إزالة الفيديو، وإعادة جلب الخطة عند كل تغيير (لا إطلاق
أثناء الرفع). (ب) الخادم لا يثق برابط العميل: `engine/social/launchVideoAsset.ts` (`verifyLaunchVideoAsset`)
يتحقق من **توقيع HMAC + وجود البايتات + ملكية الرفع + نوع الوسيط + الحجم** عبر `contentMedia` المخزّن على
الخادم (`m-<sha256[0:16]>`)، وأي رابط خارجي ⇒ 422 `VIDEO_NOT_SERVER_HOSTED`، ومادة مزالة/منتهية ⇒
`VIDEO_ASSET_UNAVAILABLE` — بلا أي جلب شبكي للرابط. مسار الإطلاق (`GET /api/owner/products/:id/launch-plan?videoUrl=`
و`POST /api/owner/products/:id/launch`) يستخدم نفس التحقق (لا انحراف بين المعاينة والإطلاق). (ج) قبول
الفيديو لكل منصة من سجل الوسائط (`supportsVideo` من `platformSupportsVideo`) لا من قائمة أسماء: فيسبوك
(فيديو صفحة)، إنستغرام (ريلز/فيديو)، يوتيوب (رفع حقيقي)، تيك توك (رفع **مسودة فقط** معلن)، تليغرام (نص
فقط ⇒ لا فيديو)، ثريدز حسب قدراتها — وكل منصة تظهر بحالتها ولا تُخفى. (د) مسودة واحدة لكل منصة: مرجع
الفيديو (`mediaRef`) يُحفظ على المنشور، و`publishWorkspacePostToPlatforms` يمرّره للموصّل، فرفع واحد لا
رفع لكل منصة. (هـ) `plannedPublishAt` يُحفظ في التطبيع فيبقى بعد إعادة التشغيل، والاعتماد يحوّله إلى
`scheduledFor` بموافقة صريحة (`scheduledPublishApproved`) ثم المُشغّل المجدول ينشر عبر المسار نفسه (لا نشر
بلا موافقة). (و) رفع الفيديو يُحفظ دائماً (`await Promise.all([persistStateDurable(), persistContentMedia()])`)
فيصمد الرابط بعد إعادة التشغيل، ولا تُبنى مسودة على بايتات مفقودة.
الاختبارات: `test:product-launch-video` (47) و`test:product-launch-video-server` (64 على خادم حقيقي بمزوّد
وهمي: رفع/تحقق/جاهزية/مسودات/اعتماد/جدولة/نشر بمعرّف/منع التكرار/إزالة الفيديو/إعادة التشغيل/401-403) و6
فحوص `launch-video-*` في final-audit.

**حقيقة حالة المنصة — سبعة معانٍ منفصلة ومصدر واحد (2026-12-27، `engine/social/platformStatusTruth.ts`):**
كانت الشاشات تخلط جاهزية الكود بالإعداد بالتفويض بالاتصال بالقراءة بالنشر بالاستقبال، فتُعلن منصة «متصلة»
لأن `status` محفوظ، وتعرض أخرى `NOT_CONNECTED` بسبب فشل نشر وقع **قبل** الربط الحالي. الآن مسار واحد
`GET /api/platforms/status-truth` (للمالك) يعطي صفاً لكل منصة بسبعة أبعاد مستقلة، وحكماً واحداً
(`operational|degraded|not_connected|not_configured|unavailable`) مع `ownerBlocker` إجراءً دقيقاً.
**قواعد ثابتة:** (أ) «متصل» = `status==='connected'` **و** `providerVerified===true` في كل عدّاد/شاشة
(`connectedPlatformIds`، `brainConnections`، `AppContext`، إغلاق تنبيهات الانقطاع) — لا اتصال معلن بلا دليل.
(ب) فشل نشر قبل `connectedAt` الحالي يُعلَّم `failed_stale`/`staleForCurrentConnection` تاريخاً لا حالة راهنة،
وفشل بعده `failed` راهن؛ النجاح يحتاج `providerPostId`. (ج) `platformReadEvidence` و`telegramPolling` يقرآن
آخر استقبال من `summary.perPlatformLastAt` لا من `health` (القراءة من المكان الخطأ كانت تجعل الدليل الوارد
غير مرئي فتُعلن القراءة «محجوبة»). (د) دورة معالجة Telegram تُعلن منفصلة: `platformConnection` و`sendReady` و`webhookSecretConfigured`
و`receiveReady` و`lastInboundAt`؛ الإرسال يحتاج رمز البوت + مفتاح التشفير، والاستقبال يحتاج سرّ webhook —
و«الدورة تعمل» ليست «المنصة متصلة». (هـ) Threads قناة استقبال `polling` معلنة فلا تُعدّ
«مصدراً غير متوقع». (و) حارس الهجرة لا يخفّض منشوراً «منشوراً» بعد كل إقلاع إلا إن غاب **كل** إيصال مزوّد
(`platformPublishResults` أو `publishRecords` بمعرّف) — كان يخفّض الحقيقي أيضاً فيختلف عدّاد المنشورات عن
سجل النشر. (ز) أعداد `/api/platforms/status-truth` تحمل نطاقاً صريحاً لكل عدّاد (منشورات ≠ محاولات نشر ≠
طابور محتوى ≠ مهام أتمتة) فلا رقمان مختلفان لنفس الاسم. **عند إضافة عدّاد «متصل» أو «منشور»: مرّره عبر
`effectivePlatformConnection` + `providerVerified`، وأضف حالته في `platform.status.truth.test.ts`.**
الاختباران: `test:platform-status-truth` (39) و`test:platform-status-truth-server` (43 على خادم حقيقي)،
و7 فحوص `platform-truth-*`/`publish-counts-provider-receipt`/`telegram-polling-connection-separated`/
`ingestion-threads-channel-declared` في final-audit.

**رفض الوعود في مسارات Express — طلب لا يُعلَّق و500 مُصنَّف (2026-12-26، `engine/ops/asyncRoutes.ts`):**
Express 4 يلتقط الرمي **المتزامن** فقط. معالج `async` يرمي بعد أول `await` كان يترك الطلب معلّقاً بلا رد
إلى أن ينتهي مهلة العميل، ويظهر `unhandledRejection` عاماً لا يعرف أحد منه أي مسار تعطّل (أُثبت باختبار حقيقي:
بلا الحماية لا يصل رد؛ معها يصل 500). الآن `installAsyncRouteSafety(app)` يُثبَّت **بعد إنشاء التطبيق وقبل أول
مسار** ويغلّف معالجات `get/post/put/patch/delete/all` وحدها: الرفض يُمرَّر إلى `next(error)` فتتولاه معالجة
الأخطاء المركزية القائمة (تصنيف + سجل أعطال + رد 500 منقّى). **لا يُغلَّف** معالج الأخطاء (٤ وسائط) ولا راوتر
فرعي ولا تغليف مزدوج، و`fn.length` يُحفظ كي لا يختل تمييز Express، و`app.get('env')` يبقى قارئ إعدادات.
**عند إضافة راوتر فرعي مستقبلاً أضفه للدالة (`.stack` يُتخطّى الآن) أو مرّر معالجاته عبر `wrapAsyncHandler`.**
الاختبار: `test:async-routes` (20 فحصاً على خادم حقيقي) و3 فحوص `async-route-*` في final-audit.
**إصلاح فحصين كاذبين كشفهما التنظيف:** `platform-webhook-foundation` و`youtube-publish-schedule-real` كانا
يمرّان باستيراد **ميت** في الخادم (`secretHeaderVerifier`، `buildVideoInsertMetadata`) لا استدعاء فعلي. صارا
يتحققان من السلوك الحقيقي: `hmacSignatureVerifier` موصول لفيسبوك/إنستغرام و`verifyTelegramSecret` يتحقق من
ترويسة Telegram في مسار الوارد، و`buildVideoInsertMetadata` يُستدعى داخل وحدة يوتيوب مع `publishAt`.
**قاعدة: فحص تدقيق يقبل «وجود اسم» بدل «سلوك موصول» يمرّ باستيراد ميت — اربط الفحص بالاستدعاء لا بالاسم.**

**محاسبة ما بعد التعافي + حادثة واحدة لكل سبب + سياسة رمز يوتيوب واحدة (2026-12-26):**
عطل الإنتاج: النسخة `rp-154` نجحت وتحققت (verified=true, hashVerified=true) بينما بقيت الحالة تُعلن
`autoBackup.lastSkippedReason=owner_reauth_required` و`hourlyReconciliation.lastReconciliationResult=sync_failed`
و`databaseBalance.status=stale` مع `backupLagging=true` — فيقرأ المالك والمهندس «النسخ متوقف ويلزم إعادة تفويض»
بعد دليل تعافٍ صريح. الإصلاح في `engine/dr/routes.ts`: (أ) `recordAutoBackupRun` يمحو `lastSkippedReason` بأول
نجاح؛ (ب) نجاح متحقق يُعيد `driveDbBalance` إلى `in_balance` بقاعدة `basis=verified_backup_snapshot` (بصمة النقطة
= بصمة الحكم) ويمسح `backupLagging`؛ (ج) `reconciliationStatus` يعلن `lastReconciliationSuperseded` و
`effectiveResult=superseded_by_verified_backup` مع **الاحتفاظ** بنتيجة الفحص القديمة (تاريخ لا حذف)، ويعرض أحدث
حكم موازنة فعلي. **القاعدة: نجاح متحقّق أحدث يُسقط حكم ما قبله، ولا يُحذف سجل.**
**حادثة واحدة لكل سبب:** كاشفات مختلفة (الدورية + سجل الأعطال + المراقب) كانت تُظهر فشل Drive أو تجديد YouTube
حادثتين وتصعيدين لنفس السبب. الآن `Incident.cause` موحّد (`canonicalCauseFromRule` في `engine/ops/siteEngineer.ts`
يطابق `backup-reauth`/`refresh:<p>`/`graph-perm:<p>`/`graph:<p>`/`metrics:<p>`)، و`collapseIncidents` يدمج في حادثة
أم واحدة (الأدلة والشدة الأعلى وإجراء المالك محفوظة و`mergedKeys` معلنة)، و`mergedAliasIncidents` تُبقي كل مفتاح
متتبَّعاً في `trackIncidents`/`closeRecovered` فلا يُغلق تتبع قديم بتقرير كاذب.
**يوتيوب:** `ensureYouTubeAccessToken` كان يقطع الربط ويطلب إعادة ربط بعد 3 إخفاقات عابرة (شبكة/5xx/429) ولو كان
رمز الوصول صالحاً — سياسة ثانية تخالف حارس الرموز. صار الحكم من `shouldMarkReauth` نفسها (عابر ⇒ انتظار متزايد،
دائم `invalid_grant` ⇒ إعادة ربط، عابر بعد انتهاء الرمز ⇒ إعادة ربط بعد الحد).
**مركز الاستعادة:** `cf-ray` تضعها Cloudflare على كل استجابة تمرّ بها، فكان 503 من Render يُقرأ
`challenge_blocked` (تحذير) فيُخفي انقطاعاً حقيقياً — الآن رؤوس الأصل (`x-render-origin-server`) و`cf-mitigated`
وصفحة التحدّي/`error code:1015` تفصل الحالتين، و`retry-after` يظهر في التفصيل. وغياب قناة تنبيه المركز ليس فجوة
تغطية إن كان التطبيق الرئيسي يُنبّه المالك فعلاً (`ownerChannelReachable` من بريد/Telegram المهندس) — يُذكر في
التفصيل ولا يُعلن عطلاً؛ ويُعلن `alert_channel_missing` فقط إن غابت القناتان.
**صحة الاستقبال:** كانت `ingestionEngine.status` تبقى `degraded` للأبد لأن أي حدث تاريخي من منصة بلا قناة
(`x`/`snapchat`) يُعدّ «مصدراً غير متوقع». الآن `unexpectedSources` يبقى تشخيصاً معلناً، و`unexpectedSourcesRecent`
(آخر 24 ساعة) وحده يجعل الحالة `degraded` — الأثر التاريخي ليس عطلاً قائماً (`UNEXPECTED_SOURCE_WINDOW_MS`).
**عند إضافة كاشف حادثة جديد: أعطه `cause` وإلا تكرر العطل مرتين.** الاختبارات: `test:dr-recovery-bookkeeping` (22)،
`test:engineer-incident-dedupe` (27)، `test:dr-center-probe` (63)، `test:token-keeper` (61) + 4 فحوص final-audit
(`engineer-incident-dedupe-wired`، `dr-post-recovery-bookkeeping`، `youtube-transient-no-blind-reauth`،
`center-probe-no-cloudflare-mask`).


**العقل يقرأ المال: إشارات تجارية + رحلة موصولة بالأدلة + تعلّم من الربح (2026-12-25، Issue #216/PR #217):**
كان العقل يرتّب أولوياته من الأعطال والجاهزية فقط، و`commercialJourney.ts` عقداً صافياً **غير موصول**. الآن:
(أ) `engine/brain/commercialSignals.ts` يحوّل السجلات الحقيقية إلى إشارات واحدة واحدة (إيراد الشهر/بعد المرتجعات،
المصروف المسجّل، الربح الإجمالي/الصافي، المخزون، حاجة السعر للاعتماد، مالية الحملات، فصل الإسناد) وكل إشارة تعلن
`available/verified/sourceId/reasonAr`؛ **لا صفر لمصروف غير مسجّل، ولا صافي ربح بلا تكلفة**. تظهر في
`GET /api/agent/brain/commercial-signals` وتغذّي `MandateLiveInput.commercial` فأولويات العقل تحمل سبباً مالياً
(`derivePriorities`). (ب) `engine/brain/journeyEvidence.ts` يبني لقطة أدلة للمراحل الإحدى عشرة من السجلات
(منتج → مخزون → سعر/تقسيط → كليشة → اعتماد مالك → نشر بمعرّف مزوّد → تفاعل زبون (صوت المعرض مستبعد) → عميل →
بيعة → ربح بتكلفة مسجّلة → درس ذاكرة) ويحكم عليها بـ`assessCommercialJourney`: ناقص = محجوب، بلا دليل = غير متحقق،
ولا `verifiedEndToEnd` بلا كل الأدلة. المسار `GET /api/agent/brain/commercial-journey` (للمالك). (ج) الصورة لا
تُعرّف منتجاً: `engine/social/productPhotoIntake.ts` يحسم المنتج بإشارة مسجّلة (اختيار/موديل/باركود) عبر محرّكي
المطابقة القائمين، ويعيد `unidentified/ambiguous/mismatch/resolved` مع حقائق السجل فقط، ولا كليشة بلا مواصفات
وسعر ومخزون (`POST /api/social/product-photo-intake` للمالك، بلا كتابة). (د) `engine/brain/learning/campaignOutcomes.ts`
يقارن الحملات على الربح الموثّق أولاً ويصدر `LearningEvent` من النتائج الحقيقية (`isFact=false` حين تغيب التكلفة)،
ويلخّص جودة العملاء لكل منصة، ويوصي بالتوقيت فقط بعيّنة كافية (`GET /api/agent/brain/campaign-outcomes`).
(هـ) الدورية: `products.pricing-evidence` و`customers.journey` و`agents.profit-evidence` من حقائق اختيارية
(غيابها «غير متاح» لا عطل) في `server.ts` بلا قاعدة ولا مزوّد. **القاعدة:** كل رقم تجاري يحمل `sourceId` و`reasonAr`؛
وقيمة المبيعات ليست ربحاً، والتفاعل ليس بيعاً. الاختبارات: `test:commercial-journey-contract`،
`test:commercial-signals`، `test:commercial-journey-wiring`، `test:campaign-outcomes`،
`test:commercial-journey-server` (خادم حقيقي 401/403/200 + إثبات read-only ببصمة الملفين)، و6 فحوص في final-audit
(`brain-commercial-signals-wired`، `brain-commercial-journey-evidence`، `product-photo-intake-no-invention`،
`campaign-outcomes-profit-first`، `commercial-patrol-wired`) + إصلاح جذر فحص `brain-removed-modules-no-stale-refs`
(كان يرفض `commercialJourney.ts` بإيجابية كاذبة؛ المطابقة الآن بحدّ اسم المجلد/الملف المحذوف).

**ربط رمز Drive بعميل OAuth — سبب الرفض بدليل لا بتخمين (2026-12-25، `tools/dr/token-binding.mjs`):**
`invalid_grant` كان يُشخَّص دائماً بـ«أعد الربط» بلا تمييز بين سببين مختلفين: تغيّر عميل OAuth بعد
التفويض (رفض حتمي) أو إبطال الرمز/انتهاء صلاحيته في وضع Testing. الآن كل تفويض ناجح يحفظ في صفّ
التحكّم `driveTokenClientFingerprint` (بصمة SHA-256 مقصوصة 12 hex لمعرّف العميل الفعّال) و
`driveTokenFingerprint` و`driveAuthorizedAt` — بلا أي سرّ. `assessTokenBinding` يعيد حكماً واحداً:
`match` (العميل نفسه ⇒ السبب ليس اختلاف عميل)، `client_changed` (حقيقة مثبتة ⇒ `align_oauth_client`)،
`unrecorded` (تفويض قديم ⇒ **فرضيات موسومة** `hypothesis` فقط)، `unknown`. يظهر في
`/api/dr/health/detail` (كامل) و`/api/dr/health` (الحالة فقط بلا بصمات) و`/api/drive/diagnostics`
في المركز، وصحة المركز تعلن `drive.authStatus` للمراقبة بلا نداء Google.
**المركز ينبّه المالك بنفسه** (`tools/dr/centerAlerts.mjs`): Telegram عبر `TELEGRAM_BOT_TOKEN` +
`OWNER_TELEGRAM_CHAT_ID` في بيئة **خدمة المركز** (وإن غابا يعلن `configured:false` ولا يدّعي تسليماً،
وتنبيه واحد لكل سبب كل 6 ساعات، والكشف يقع عند استخدام المركز لا بمؤقّت 24/7 حفاظاً على الحصة المجانية).
**المشرف لا يقول «مفوّض» لرمز مخزَّن رفضه Google:** `backup.auth` في `engine/ops/engineerPatrol.ts`
يفشل بـ`driveReauthNeeded` (مصدره آخر فشل نسخ/تجديد محفوظ) وينصح بإعادة الربط، و`backup.fresh` يُتخطّى
فلا يطلب دورة نسخ لا تصلح شيئاً. الاختبار: `test:dr-oauth-binding` (55 فحصاً) + 13 فحصاً في final-audit.

**توقف النسخ 12 ساعة (2026-12-26، P0) — سبب مفصول بدرجة يقين + إغلاق بدليل + تنبيه تعافٍ:**
الإنتاج أعلن `drive_reauth_required` بينما `/healthz`=200، والرمز المخزَّن **يُفكّ** بمفتاحه (`tokenEncryptionKey: valid`)
ورد Google `400 invalid_grant` (لا `invalid_client`) ⇒ الاعتماد مقبول والرمز نفسه مرفوض. هذا **لا يثبت** «انتهى الرمز»:
قد يكون أُبطل/انتهى (Testing = 7 أيام)، أو صُكّ بعميل OAuth آخر، أو تالفاً في التخزين.
`engine/dr/backupRecovery.ts` (منطق حقيقي بلا شبكة ولا ساعة) يعطي حكماً واحداً للمالك والمهندس:
`explainDriveAuthRejection` ⇒ `client_changed` **proven** فقط عند اختلاف بصمة العميل المحفوظة، و`token_shape_suspicious`
عند رمز لا يشبه رموز Google (قبل نفي التلف لا يُنسب الرفض إلى الإلغاء)، و`credentials_rejected` لـ`invalid_client`،
و`provider_unavailable` لـ5xx/مهل، و`revoked_or_expired` **likely** مع الفرضيتين مذكورتين — و`inspectRefreshTokenShape`
في `tools/dr/drive-auth.mjs` يعلن `shape` بلا أي قيمة. `assessBackupRecovery`/`backupIncidentClosable`: لا تعافٍ ولا
إغلاق حادثة `backup_stale` إلا بنجاح **جديد متحقق** بعد بدء الحادثة (نسخة «قيد التشغيل» أو نجاح غير متحقق لا يكفيان)،
و`recordBackupResult` يحفظ `failureSince` و`lastSuccessVerified` و`clientFingerprintAtUse` (تكشف تبدّل العميل لاحقاً
حتى للرموز الأقدم من ميزة بصمة العميل). `notifyOwnerOnce('backup_recovered')` يرسل **رسالة تعافٍ** إلى بريد/Telegram
عبر طابور المالك (`kind: backup_recovered`) — كان التعافي يُسكت التنبيه فقط. `/api/health` صار يحمل كتلة `backup`
(freshness/lastSuccessAt/reauthRequired/verified) بنصّ صريح أن `/healthz` لا يثبت النسخ. الاختبار: `test:backup-recovery`
(45 فحصاً) + 7 فحوص `backup-*` في final-audit. **إعادة ربط Drive تبقى بيد المالك — لا تُعلن PASS قبل نسخة متحققة جديدة.**

**مركز الاستعادة المستقل — اكتشاف البنية والنقاط (2026-12-25):** `no_structure` كان يُجمّع ثلاث حالات
مختلفة: مجلد فرعي متأخر غائب (key-vault/staging/recovery)، جذر أُعيدت تسميته فلم يجده البحث بالاسم، أو جذر
غير مرئي لهذا العميل. الآن `drive-client.mjs`: `listChildren` يتابع `nextPageToken` ويعلن `truncated`،
`ensureStructure` في وضع القراءة يُعلن `missingSubdirs` بدل الفشل، و`findStructureRootBySignature` يجد الجذر
بعلامة `history`/`current`، والأكواد صريحة (`drive_root_missing`، `history_missing`). و`DriveStore` يقرأ
`storedIdentity` من صف التحكّم (`driveFolderIdentity`) قبل البحث بالاسم، ويقرأ بيانات النقاط بمتوازٍ 6
(`mapLimit`). و`standalone-recovery.listRecoveryPoints(store, {mode:'adaptive', fullVerifyLimit:3})` يتحقق
بصمياً من أحدث 3 نقاط فقط والباقي تحقق **حضور** (سرد واحد لكل نقطة، بلا تنزيل حزم) ويُعلن `presenceVerified`.
مسار `/api/drive/diagnostics` (للمالك، محميّ) يعطي حكماً واحداً + إجراءً دقيقاً + حساباً مقنّعاً.
**عند إضافة مسار يكشف بنية/حساب Drive: أضفه في `RECOVERY_CENTER_DIAGNOSTIC_PATHS`.** الاختبار:
`test:dr-recovery-center-structure` (62 فحصاً: بنية قديمة، جذر مُعاد تسميته، هوية من القاعدة، أكواد الأخطاء،
سقف طلبات، قراءة فقط، استقلال بلا قاعدة) + فحوص `dr-structure-*`/`dr-points-*` في final-audit.

**رصد مركز الاستعادة المستقل من المشرف + تنبيهه بنفسه (2026-12-25، Issue #206، `engine/ops/centerProbe.ts`):**
عطل المركز خدمة منفصلة لا يظهر في سجلات هذا الخادم، وكان `backup.auth` يقيس وجود الرمز لا صلاحيته فيعلن «مفوّض»
بينما Google يرفضه. الآن: (أ) `runCenterRound` في الحارس كل 30 د **وبزوار حقيقيين فقط** (لا يوقظ Render المجاني)
+ أول فحص بعد الإقلاع + «افحص الآن»؛ (ب) حكم واحد `ok|down|challenge_blocked|wrong_service|unhealthy|
drive_client_changed|drive_auth_missing|drive_not_configured|alert_channel_missing|unverified` — **لا «سليم» بلا
`ok:true` و`service` الصحيح**، وحجب Cloudflare تحذير لا عطل؛ (ج) سطر `[center-probe] outcome=failed` يُصنَّف عطلاً
بمفتاح `center:<verdict>`: أعطال الخدمة بيد المهندس بخطة `verify_center` (إعادة فحص تُغلق العطل بتقرير)، وأعطال
الإعداد/الربط بيد المالك بالإجراء الدقيق؛ (د) `tools/dr/centerAlerts.mjs` ينبّه المالك **من داخل المركز** ويعلن
`alert_channel_not_configured` بدل ادّعاء تسليم؛ (هـ) `backup.auth` في الدورية يفشل عند `driveReauthNeeded` بدل
«مفوّض» كاذب، و`backup.fresh` يُتخطّى. العنوان `DR_CENTER_URL` (افتراضياً نشر المركز المعروف) و`DR_CENTER_PROBE=off`
يوقف الرصد صراحةً. الاختباران: `test:dr-oauth-binding` (55) و`test:dr-center-probe` (53) + 9 فحوص `center-probe-*`.
**قاعدة:** كل فحص خارجي جديد يحتاج حكماً صريحاً، سطر سجل قابلاً للتصنيف، خطة تحقق تُغلق العطل، ودورية ≥15 د مع زوار
حقيقيين. ولا يُعرض تاريخ تفويض أو بصمة في نقطة عامة — الحالة فقط.

**الإقلاع الآمن عند تعذّر القاعدة (2026-12-20، `engine/storage/bootRecovery.ts`):** لم يعد تعذّر تحميل
الحالة من Postgres يُسقط العملية. الخادم يقلع في **وضع صيانة آمن**: `/healthz`=200 مع `mode=maintenance`
(Render لا يعيد تشغيله)، `/api/health`=503 بالسبب المنقّى، `/api/maintenance/status` للمالك بلا مصادقة،
والواجهة بلافتة «قاعدة البيانات غير متاحة». البوابة (`isMaintenanceAllowedRequest`) ترفض كل `/api/*` آخر
بـ503 `MAINTENANCE_MODE` قبل أي معالجة: **لا كتابة، لا مؤقتات، لا مراقبين، لا أتمتة، لا نشر، ولا تنفيذ
خارجي**. يعيد الاتصال دورياً بتراجع أسّي (15ث→5د، `GHARABI_BOOT_RETRY_*`) وينتقل للتشغيل الكامل في نفس
العملية فقط بعد نجاح الاتصال **وسلامة حالة موجودة** (`requireExisting:true`)، ثم يشغّل الخدمات مرة واحدة.
**ممنوع** تحميل حالة فارغة/افتراضية والكتابة بها فوق حالة قائمة؛ غياب الحالة أو تلفها بعد العودة يُبقي
الصيانة. الملف المحلي المعطوب ما زال فشلاً قاتلاً (لم يُضعف). التشخيص الكامل (code/message/detail/hint/
severity/routine/host بلا كلمة مرور/المدة/المحاولات) يُكتب سطراً واحداً `[boot] maintenance_mode` بلا رابط
اتصال. أداة المالك `tools/db-probe.mjs` (قراءة فقط، لا تطبع الرابط) والدليل `docs/ops/RECOVERY_RUNBOOK.md`.
اختبارات: `test:boot-recovery` (منطق)، `test:safe-boot` (dist بقاعدة غير متاحة)، و`test:safe-boot-recovery-db`
(Postgres حقيقي عبر `tools/local-verification/verify-recovery.mjs`؛ يتخطى بلا `GHARABI_TEST_DATABASE_URL`).

**مراجعة المرحلة 0/0-ب (2026-12-19، فرع `phase-0-diagnostics-and-damage-stop`):**
- **فصل الحياة عن الجاهزية:** `/healthz` = liveness (200 دائماً بلا قراءة تخزين)، و`/api/health` = readiness (503 عند فشل الحفظ/الخزن مع `failStreak` و`lastSuccessfulPersistAt` و`attempted/succeeded/failed`). Render `healthCheckPath` وDocker HEALTHCHECK وkeep-alive وdeploy-drift كلها على `/healthz`. اختبار `test:health-liveness` يشغّل خادماً بمجلد حالة غير قابل للكتابة ويثبت أن `/healthz` بقي 200 بينما `/api/health` صار 503.
- **تصدير الحالة الطارئ:** `GET /api/owner/state-export` للمالك فقط، قراءة من الذاكرة، gzip، مع تنقية كل توكن/سرّ/كلمة مرور/معرّف جلسة (`engine/storage/stateExport.ts`). اختبار `test:state-export` + قسم في `test:health-privacy`.
- **fail-closed موحّد:** `engine/ops/failClosedPolicy.ts` + `beginExternalOperation`: التلقائي يُحجب 503 عند `failStreak>0`؛ اليدوي (زر المالك) يُحاول `persistCriticalNowStrict()` أولاً، فإن نجح يُسمح وإن فشل يُحجب. المصفوفة الكاملة في `docs/ops/FAIL_CLOSED_MATRIX.md`. اختبار `test:fail-closed-policy`.
- **تشخيص أعمق:** سطر `storage_error` صار يحمل `stateBytes` و`rss/heapUsed/heapTotal/external` إضافة إلى code/message/detail/hint/severity/routine. تقرير السبب الجذري (غير مثبت بعد) والفرضيات في `docs/diagnostics/PHASE0_ROOT_CAUSE.md` مع `neon-measurement.sql`.
- **الثوابت:** Neon Free 1GB/مشروع و100 CU-ساعة/شهر (مصدر Neon 2026-12-14) في `FREE_TIER_QUOTAS`؛ لا تغيير لمتغيرات البيئة أو الأسرار. تغيير مسار فحص Render/Docker إلى `/healthz` موجود في الفرع فقط ولم يُنشر؛ يُطبَّق بعد موافقتك ودمج PR.

**المرحلة 0-ب — إيقاف الضرر (2026-12-19):** (أ) تشخيص تخزين كامل في
`engine/storage/errorDiagnostics.ts` (code/message/detail/hint/severity/routine + المفتاح/الحجم/المدة، بلا أسرار)
ومسار المالك `GET /api/owner/storage-diagnostics` + `docs/diagnostics/neon-measurement.sql`. (ب) `beginExternalOperation`
fail-closed: لا تنفيذ خارجي إن لم يكن الخزن جاهزاً/سليماً أو فشل الحفظ أو تعذّر حجز idempotency (`backend_unavailable`
ليس إذناً). (ج) آلة حالات نشر دائمة `engine/social/publishStateMachine.ts` و`publishAttempts`:
ready→claimed→publishing→published|failed|unknown_needs_reconciliation؛ تُكتب publishing قبل نداء المزود، وعند
الإقلاع يُحوَّل المنقطع إلى unknown فلا نشر ثانٍ أعمى. مسارا المالك `GET /api/owner/publish/attempts` و
`POST /api/owner/publish/resolve`. (د) `/api/health` = 503 عند فشل الكتابة مع failStreak/lastSuccessfulPersistAt
وattempted/succeeded/failed. (هـ) ثوابت Neon الحالية 1GB/مشروع + 20GB/حساب + 100 CU-ساعة/شهر (2026-12-14).
الاختبار الحاسم: `test:publish-state` (نشر نجح ثم فشل الحفظ ثم restart ⇒ لا نشر ثانٍ).

**تسجيل قرارات المتابعة بالتغيّر لا بالتكرار + صدق لوحات الغرفة الحية (2026-10-29):** دورة العقل التجاري كانت
تكتب `commercial_followup_not_eligible`/`commercial_followup_blocked_meta_window` لكل زبون في كل دورة بالسبب نفسه،
فيُمحى سجل العمليات (سقف 100) وتظهر الغرفة الحية «نشاطاً» منتظماً وهمياً. الآن `engine/commercial/followUpDecisionMemo.ts`:
يُسجَّل المنع عند أول ظهوره أو تغيّر سببه فقط، ويُنسى عند الأهلية (العدّاد `windowBlocked` لكل دورة لم يتغيّر).
لوحة «تفاعلات 24 ساعة» الفارغة تذكر آخر تفاعل حقيقي (`insights.lastInboundAt`/`storedTotal`)، والنوايا والمواضيع
موسومة «كل الفترة»، وشريط الإنذار يعدّ «تنبيهات» لا «حالات». اختبار: `test:followup-audit-dedupe`.

**تفويض العقل المركزي + المستشارون الخمسة (2026-10-29):** `engine/brain/mandate.ts` مرجع واحد يعرف منه العقل كل
مهامه في أربعة محاور: **التفكير** (الإدراك/التخطيط/الذاكرة/التعلّم/الاستراتيجية/القرار)، **الاستشارات** (التنسيق
وظيفة العقل نفسه `BRAIN_COORDINATOR_AGENT_ID=orchestrator`، وتحته خمسة مستشارين `ADVISOR_AGENT_IDS`:
البحث/التحليل/الاستراتيجية/النقد/القرار — يوصون فقط)، **التطوير** (المهندس ذراع التطوير: سجل الأعطال، الإصلاح
الذاتي، الاستباقي، حارس الرموز، مهندس الكود عبر PR) و**إدارة المهام** (الموظف الرقمي، النشر الموحّد، بوابة
الموافقة، تنبيه المالك). `GET /api/agent/brain/mandate` (للمالك، حتمي بلا Gemini) يغذّي العقل بأرقام حقيقية من
`ledgerSummary` و`salesReadinessReport` و`buildPublishReadinessReport` والردود المعلّقة، ويرتّب أولوياته (حرج ← تحذير
← معلومة) مع مَن يتحرّك؛ المصدر الغائب يُعلن غير متاح. يظهر في لوحة «العقل المركزي» ويفحصه المهندس (`PROBE_ROUTES`).
**عند إضافة مهمة للعقل: أضفها في `CENTRAL_BRAIN_DUTIES` بملفاتها — `test:brain-mandate` يرفض ملفاً غير موجود.**
فريق الجلسة (`runTeamSession`) لم يتغيّر: ما زال يتتبّع ستة معرّفات لأن المنسّق يعمل داخل الجلسة بوصفه العقل.

**صدق الشاشة الحية + الإنذار الفوري + البث اللحظي (2026-10-27):**
- **صوت المعرض ليس صوت زبون** (`engine/social/ownVoice.ts`): ردود حسابات المعرض تُستبعد من «أصوات الزبائن»
  والنوايا وعدّاد التفاعلات وتنبيه «استفسارات 24 ساعة» وبطاقات المنصات وفحص «الوارد» — بدليل حقيقي واحد:
  وسم المنصة (`selfAuthored`/`ownedByMe`)، معرّف/اسم حساب متصل، أو نص مطابق لردّ أرسله المعرض فعلاً
  (≥12 حرفاً). لا حذف — استبعاد من العرض والإحصاء فقط (`customerComments()` في الخادم).
- **صحة المشروع موزونة بالأثر** (`healthBreakdown`): زبون/بيانات=3، مالك/محتوى=2، صيانة=1؛ تحذير=0.4؛
  أي عطل ⇒ ≤79%، تحذير يمسّ الزبائن ⇒ ≤89%. تصعيد بلا رد >7 أيام وتنبيه حرج مهمل >7 أيام = عطل.
  الحالة التي كانت تُعلن 93–95% صارت 79% مع سببها (`patrol.health.top`).
- **ربط Telegram المالك بنقرة** (`engine/notifications/ownerTelegramPairing.ts`): رمز لمرة واحدة (10 د، 5 محاولات،
  بصمة HMAC فقط) يُرسل للبوت `/start CODE` من المحادثة الخاصة ⇒ يُحفظ رقم المحادثة في حالة التحكّم.
  `OWNER_TELEGRAM_CHAT_ID` إن ضُبط يبقى الأول. كل قراءة لمحادثة المالك عبر `ownerTelegramChatId()`.
- **إنذار ذاكرة الخادم** (`engine/ops/memoryWatch.ts`): نوع تنبيه `memory_pressure` ≥70% تحذير، ≥85% خطر، أو ميل
  يبلغ 512 خلال 12 س — تنبيه واحد لكل مستوى في اليوم عبر طابور المالك (Telegram فوراً + البريد).
- **بث لحظي بالانتظار الطويل** (`engine/ops/liveWait.ts`): `/api/live/room?lite=1&wait=1` ينتظر أول حدث حقيقي ≤20 ث
  (تحت حد وكيل Netlify)، سقف 8 منتظرين، رجوع تلقائي للاستطلاع عند الفشل. **عرض الهاتف**: لمس خشن + شاشة
  < 700 نقطة ⇒ عمود واحد بالأولوية مع تكبير يُلغي «موقع سطح المكتب»، وزر «العرض الكامل».

**المهندس المشرف (أُعيد بناؤه 2026-10-28) — ثلاث طبقات:**
1. **سجل الأعطال الحقيقية** (`engine/ops/defectLedger.ts` + كتلة «سجل الأعطال الحقيقية» أعلى `server.ts`): يرى
   لحظة الوقوع كل طلب `/api` يرجع 5xx (مع الرسالة الحقيقية والموضع، لا «خطأ داخلي» عام)، كل استثناء/وعد
   مرفوض، كل انهيار شاشة أو خطأ JavaScript في متصفح المالك (`src/utils/clientErrors.ts` + `ErrorBoundary` حول كل
   تبويب ← `POST /api/engineer/client-error`)، كل رفض مزوّد في السجل (`[oauth-callback-error]`، `refresh_failed`،
   `[metrics] issue=…`)، وكل عملية بطيئة (طلب >15 ث، نسخة احتياطية >10 د). يجمع التكرارات ببصمة ثابتة، ويحمل
   لكل عطل **التشخيص والعلاج ومن يملكه** (المهندس / المالك / مهندس الكود). عيب الكود لا يُغلق بالصمت — يُغلق
   فقط بعد نشر نسخة جديدة وغيابه 6 س عليها، وعودته بعد الحل تُعلَّم regression. العطل الجديد يُكتب سطراً واحداً
   `[defect] new fp=… kind=… where=… sample="…"` في سجل Render. **عند إضافة مصدر خطأ جديد: أضف قاعدته في
   `classifyFailure` مع سطر سجل حقيقي في `defect.ledger.test.ts`.** الواجهة: تبويب «الأعطال الحقيقية» في غرفة المهندس.
2. **الإصلاح الذاتي للأعطال المرصودة** (2026-10-28): كل عطل مفتوح يصير مهمة للمهندس حسب `repairPlanFor`:
   قراءة فشلت ⇒ يعيد تنفيذ الطلب نفسه عبر المسار الحقيقي (`engineerReplayGet`: GET فقط، جلسة مالك موقّعة لدقيقة لا
   تُخزَّن، ولا تُسجَّل كحادثة) ويُغلق العطل «أصلحه المهندس» فقط إن نجح؛ الخادم لم يُجب ⇒ فحص الخادم + إعادة الطلب؛
   رمز/مزامنة/نسخ/حفظ ⇒ المشغّلات نفسها؛ إعداد بيد المالك ⇒ تصعيد بالإجراء الدقيق كل 3 أيام؛ عيب كود ⇒ إحالة لمهندس
   الكود. النتيجة تُكتب على بطاقة العطل (`repair`) ومع تقرير كامل؛ عودة العطل بعد إصلاحه ⇒ يُفتح و«لم يصمد».
   الكتابة (POST) لا تُعاد أبداً. الواجهة تعيد قراءة GET فشلت بـ502–504 مرة بعد ثانيتين قبل أن يرى المالك خطأ.
3. **الإصلاح التشغيلي الآمن** (`engine/ops/siteEngineer.ts`): كل دقيقة يرصد الدورات المتوقفة وفشل الحفظ والنسخ
   وأخطاء المراقبين، ينفّذ إصلاحاً آمناً عبر المشغّلات نفسها، يتحقق، ويكتب تقريراً. لا يغيّر قرار المالك ولا يحذف
   ولا يغيّر أسراراً/مخططاً ولا يعيد تشغيل العملية؛ 3 محاولات (2/10/30 د) ثم تصعيد وتهدئة 6 س؛ ≤12 إجراء/ساعة.
4. **مهندس الكود المجدول** (مهمة Claude مرتين يومياً): يقرأ أسطر `[defect]` وأحداث Render، يصلح عيوب الكود في فرع، يشغّل
   الاختبارات، ويفتح Pull Request. **دمج تلقائي بموافقة المالك (2026-10-30)**: `.github/workflows/code-engineer-automerge.yml`
   يدمج طلب فرع `claude/code-engineer-*` فقط متى نجح CI كاملاً وكل فحص آخر على الـcommit نفسه، ولم يكن مسودة/وسم
   `no-automerge`، ولم يلمس ملفات محمية (سير العمل، Render/Docker/Netlify، ملفات TikTok المجمّدة، المخطط/الهجرات) —
   وإلا يعلّق السبب على الطلب ويتركه للمالك. Render ينشر، والمهندس يغلق العطل بتقرير بعد غيابه على النسخة الجديدة.
5. **الطبقة الاستباقية** (`engine/ops/engineerProactive.ts` + كتلة «الطبقة الاستباقية» في `server.ts`): يكشف قبل الوقوع —
   (أ) **فحص الشاشات** كل 10 د: يفتح 18 مسار قراءة داخلياً تغذّي شاشات المالك (`PROBE_ROUTES`، لا مزوّد ولا كتابة)
   بالمسار الحقيقي؛ الفاشل يدخل سجل الأعطال فيُصلَح/يُحال. (ب) **فحص ما بعد النشر** بعد 3 د من كل إقلاع مع حكم
   ومقارنة بجولة النسخة السابقة. (ج) **زمن كل مسار** (p50/p95 من الطلبات الحقيقية) والمتباطئ يُنذر به. (د) **التوقعات**
   (رمز ينتهي/مجموعة تمتلئ/ذاكرة/حصة يوتيوب وGemini/عطل يتصاعد/نسخة متأخرة) مع الإجراء ومالكه؛ الحرج بيد المالك
   يُنذر مرة يومياً. (هـ) **التصاعد**: عطل يتكرر 5 مرات في 10 د يُرفع حرجاً. (و) **نظافة الإشعارات** كل 30 د: القديم
   المعلوماتي والمكرر يُعلَّم مقروءاً — **لا حذف ولا يُلمس الحرج**. (ز) **الأعلام العالقة** تُحرَّر بعد 20 د.
   (ح) **كشف الانهيار**: نبضة كل 10 د + علامة إغلاق نظيف؛ إقلاع بلا علامة = انهيار (نفاد ذاكرة إن كانت آخر قراءة ≥430).
   **عند إضافة شاشة: أضف مسار قراءتها الداخلي إلى `PROBE_ROUTES` (الاختبار يرفض مساراً غير موجود أو يكتب).**
**المهندس v2 — تشخيص بدليل وإغلاق متحقق (2026-12-24):** `engine/ops/engineerDiagnosis.ts` يبني تشخيصاً حتمياً لكل حادثة (تصنيف/ثقة/دليل منقّى/إجراء آمن/معيار تحقق)، و`normalizeDiagnosis` يعيد بناءه من التخزين بلا منح ثقة. `engine/ops/engineerReport.ts` يعرض `open`/`escalated`/`verified_resolved` ولا يعلن «مُصلحاً» إلا بتقرير `resolved` مع دليل تحقق غير فارغ. `trackIncidents` يحفظ التشخيص، والتقرير يحمله بعد حذف الحادثة، و`engineerRepair` لا يغلق إلا عبر `verifiedOutcome` (دليل فعلي). المسار `GET /api/engineer/diagnosis` (للمالك) + تبويب «التشخيص» في غرفة المهندس + `PROBE_ROUTES`. اختبارات: `test:engineer-diagnosis`/`test:engineer-report` عبر ملفي CI، وفحوص `engineer-diagnosis-wired`/`engineer-verified-close-guard` في final-audit.

**المهندس v4 — بوابة دليل التعافي وتصعيدات لا تُنسى (2026-12-26، `engine/ops/engineerRecoveryGate.ts`):**
كانت الحادثة تُغلق بمجرد غيابها عن الفحص اللحظي، فنسخة «قيد التشغيل» أو دورة «انتهت للتوّ» تُخفي العطل
دقيقة فيُغلق بتقرير ✅ ثم يعود. الآن `recoveryGate(key, firstSeenAt, facts)` تشترط دليلاً **لاحقاً لوقت الرصد**:
نسخة متحققة بعد الرصد (`backupRecoveryProof` — القاعدة نفسها لا نسخة ثانية)، دورة أكملت بعده وغير FAILED،
حفظ ناجح بعده، دورة قراءة Meta أو وارد جديد، نشر ناجح بمعرّف مزوّد. ما لا دليل له يبقى مفتوحاً بسبب معلن
(`waitingFor`) بدل إغلاق صامت. `blockedRecoveryNotes`/`clearedEvidenceFromGates` مصدر واحد للتقرير وللتصعيدات.
**تصعيدات المالك صارت دورة لا رسالة:** `evaluateOwnerEscalations` تُشغَّل كل فحص ⇒ يُغلق التصعيد **بدليل تعافٍ**
(ويُغلق دورة الإصلاح `closeVerifiedGone` مع النص)، وتذكير بعد 3 أيام، وتصعيد حرج بعد 7 أيام بلا إجراء، مرة كل
24 ساعة لكل مفتاح (وليس كل دورة). المسار `GET /api/engineer/recovery-gates` (للمالك، قراءة فقط) داخل
`PROBE_ROUTES`. اختبار: `test:engineer-recovery-gate` + فحص 401/403/200 في `test:engineer-v3-integration`،
و5 فحوص `engineer-recovery-gate-*`/`engineer-escalation-ageing-wired` في final-audit.
**لا محاولة عبثية لرمز ميت:** حجب التفويض في `decideAutoBackupRun` يسري على المجدول **والإقلاع** (كل نشر كان
يعيد المحاولة فيزيد عدّاد الفشل بلا نتيجة، شوهد في الإنتاج 4→5 على نشرين)؛ اليدوي وحده يُستثنى، والاستئناف يقع
تلقائياً عند تغيّر بصمة الرمز (إعادة ربط فعلية). فحص `backup-no-futile-boot-retry` + 4 فحوص في `test:backup-reliability`.
**عند إضافة حادثة لا يكفي زوالها دليلاً: أضف حالتها في `recoveryGate` وإلا عُوملت بالزوال (المعلن صراحةً في `proof`).**

**Engineer v3 — معرفة متحققة وفرضيات بدليل (2026-12-24، `engine/ops/engineerKnowledge.ts`):** ذاكرة المهندس لا تحفظ إلا الأعطال التي أُغلقت **بدليل تحقق فعلي** (`isVerifiedRepair`: `closure=repair|verified_gone` + `verifiedAt` + `verification` + `rootCause`؛ علامة resolved وحدها ليست دليلاً). تُعرض الدروس في `/api/engineer/knowledge` (للمالك) وتُغذّي `suggestHypotheses` داخل `/api/engineer/diagnosis` كفرضيات «محتملة» مرتبطة بالدليل — الإصلاح القديم دليل للترجيح لا إذن بالتنفيذ. `recurrenceReport` يرصد الأعطال المتكررة والعودات بعد الحل، و`repairEffectiveness` يقيس نسبة الإغلاقات المتحققة من الدليل لا من عدد المحاولات. الواجهة: تبويب «المعرفة» في غرفة المهندس + الفرضيات داخل بطاقة كل تشخيص. وللإصلاح البرمجي `engine/ops/engineerRepairProposal.ts` يبني مقترحاً للمراجعة فقط (`GET /api/engineer/repair-proposals`) لفرع `claude/code-engineer-*` بملفات محتملة واختبار انحدار وتحقق وتراجع، `autoExecute=false` دائماً، والمسارات الحساسة (سير العمل/Docker/Render/Netlify/الهجرات/TikTok) تحتاج موافقة المالك الصريحة. المسارات ضمن `PROBE_ROUTES`. اختبارات: `test:engineer-knowledge*` (4 مجموعات) + `test:engineer-repair-proposal`، وسطرا `engineer-knowledge-wired`/`engineer-repair-proposals-wired` في final-audit.

**Engineer v3 — الارتباط السببي والجاهزية النهائية (2026-12-24، `engine/ops/engineerCorrelation.ts` + `engineerRemediation.ts` + `engineerReadiness.ts`):** التشخيص لم يبقَ معزولاً عن التغييرات. `correlateIncident` يربط العطل بثلاثة مصادر حقيقية فقط — نشر داخل نافذة زمنية (`deployTimeline` من إقلاع النسخة وتقارير `deploy:<version>`)، إشارة قياس متزامنة (`rss_mb`، `loop_lag_ms`، `persist_fail_streak`، أخطاء المزوّدين، p95 للمسارات، عمر النسخ)، وخدمة تابعة معلنة `down/degraded` — ويعيد فرضية «محتملة» قصوى مع دليل ووزن، أو `unknown` صريحاً بلا اختراع سبب. `planRemediation` يرتب الإصلاحات بالاعتماديات (طوبولوجي حتمي) ويحجب الدورة والمفقود وما يعتمد على بوابة مالك/مهندس الكود، و`autoExecute=false` دائماً. `evaluateDeployReadiness` لا يعلن نسخة جاهزة إلا بجولة فحص حديثة على النسخة نفسها + حفظ سليم + لا عطل حرج جديد؛ و`canCloseDeployIncident` لا يصير true إلا بحكم `ready`. تصعيدات المالك تُقيَّم بـ`evaluateOwnerEscalations`: لا «زوال» إلا بدليل نصي، مع كشف المتأخر (7 أيام) والمستحق للتذكير (3 أيام) ودمج المكرر. المسارات: `GET /api/engineer/correlation` و`/remediation-plan` و`/readiness` (للمالك)، وكلها في `PROBE_ROUTES` وتبويب «الجاهزية والارتباط» في غرفة المهندس. مقترح إصلاح الكود صار يحمل `failureInjection` (4 سيناريوهات) و`recurrenceGuard` و`verificationLayers` و`dependsOnServices`. الاختبارات: `test:engineer-correlation` و`-remediation` و`-readiness` و`-failure-injection` و`-v3-integration` (خادم حقيقي: 401/403/200)، وأداة `verify:engineer-v3-live` (قراءة فقط) وعمل CI `engineer-v3-final.yml`. فحوص final-audit: `engineer-correlation-wired`، `engineer-remediation-wired`، `engineer-readiness-wired`، `engineer-v3-live-verifier`. **مراجعة الأمان:** ترقية `resend` إلى `6.51.2` أغلقت 5 ثغرات high في سلسلتها (`npm audit --omit=dev` صار 0)، واختبارات البريد/التنبيهات تمرّ بعد الترقية.

**إصلاحات جذرية 2026-10-28 (مساءً):** (أ) «الخادم انهار» كان إنذاراً كاذباً عند كل نشر: Render يُقلع النسخة الجديدة
قبل SIGTERM للقديمة فتقرأ سجل حياة نسخة حية. `startCrashDetection` يُمهل 3 د ويعيد القراءة؛ و`isDeployOverlapCrash`
يُغلق القديم (نسخة العينة ≠ نسخة التسجيل). (ب) النسخ الاحتياطي 25 د: المرآة ترفع وتتحقق من ~620 ملفاً بالتتابع بعد كل
نشر — صارت المجلدات تُنشأ أولاً ثم رفع/تحقق بتوازٍ 8 (`MIRROR_CONCURRENCY`، `mapLimit`) بنفس ضمانات الاعتماد.
(ج) «عاد بعد حله» لا يُحسب لعطل إعداد أغلقه الهدوء (`countsAsRegression`)، وعدّاد إذن المالك القديم يُصفَّر.
6. **حارس الرموز** (`engine/ops/tokenKeeper.ts` + كتلة «حارس الرموز» في `server.ts`، 2026-10-28): كل 15 د يجدّد رمز كل
   منصة **قبل** انتهائه — TikTok (رمز 24 س بتصميم TikTok) عند بقاء 4 س، YouTube/Google Business (ساعة) عند بقاء 35 د،
   Threads (60 يوماً، لا يُمدَّد إلا قبل انتهائه وبعمر ≥24 س) عند بقاء 20 يوماً. رمز صفحة Facebook/Instagram دائم،
   وبوت Telegram ورمز WhatsApp ثابتان. **الفشل العابر لا يقطع الربط** (انتظار متزايد 5 د→2 س)، والرفض الدائم
   (`invalid_grant`…) وحده يُشرك المالك. التوقعات والدورية لا تطلبان من المالك إعادة ربط رمز يُجدَّد آلياً؛ يُنذر
   فقط بقرب انتهاء إذن التجديد السنوي (TikTok refresh token). نجاح التجديد يستعيد اتصالاً عُلِّم `reauth_needed`.
   عند الإقلاع يتحقق من اشتراك صفحة Facebook في أحداثها ويعيده إن سقط؛ ونقص `pages_messaging` لا يُسقط اشتراك
   التعليقات (`subscribeFacebookPage`). **عند إضافة منصة برمز ينتهي: عرّف نوع تجديدها في `TOKEN_RENEWAL` ومجدِّدها في
   `renewPlatformToken`، وهامشها في `TOKEN_KEEPER_POLICY.leadMs`.**
7. **الحارس** (2026-10-29، ترقية المهندس — `engine/ops/securitySentinel.ts` + `guardCanary.ts` + `edgeProbe.ts` +
   `resourceWatch.ts` + كتلتا «الحارس الأمني» أعلى `server.ts` و«المهندس المشرف — الحارس» قبل `startSiteEngineer`):
   (أ) **الحارس الأمني**: middleware مبكّر يصنّف كل طلب (فحص ثغرات /.env/wp-admin/.php، اجتياز، حقن، سحب المصدر) وكل
   استجابة حساسة (POST دخول 401/429، webhook بتوقيع خاطئ)، ويحظر مؤقتاً (ساعة تتضاعف حتى 24 س) **المصدر المباشر الذي لا يُزوَّر
   فقط** — لا يحظر عقدة وكيل Netlify ولا سلسلة X-Forwarded-For متعددة ولا عنواناً داخلياً ولا عنواناً دخل منه المالك (30 يوماً).
   webhook المزوّر لا يحظر أبداً (قد تكون Meta بسرّ خاطئ) بل يُنذر بالسبب. العناوين تُعرض مقنّعة فقط. تنبيه `security_alert`
   مرة/ساعة ويُغلق ✅ بـ`quietSince`. **إصلاح ثغرة**: حدود الدخول كانت بمفتاح `req.ip` (عنوان وكيل Render المشترك) فكان 12 طلباً
   من أي أحد يقفل دخول Google على المالك؛ صارت بعنوان الزائر الحقيقي (`clientKey`) + سقوف لكل بريد/كلي ضد تدوير العناوين.
   (ب) **كناري الحرّاس** كل 30 د: يهاجم الدوال الحقيقية نفسها (بوابة الموافقة، الوضع الافتراضي المغلق، حارس الادعاءات، عزل نص
   الزبون، حجب المصدر بكل ترميز، سقف Gemini، كاشف الاختراق، سرّ الجلسات) — الفشل سطر `[guard-canary]` ⇒ عطل حرج `guard:<id>`
   خطته `verify_guard` (إعادة الهجوم؛ يُغلق ✅ متى عاد يحمي)، وسرّ الجلسات الضعيف بيد المالك. (ج) **الحافة من الإنترنت** كل 15 د:
   `/api/health` عبر APP_URL وRender مباشرة + شهادة TLS + ترويسات الحماية ⇒ `edge:<target>:<verdict>` خطته `verify_edge` (يقارن
   الطريقين فيحدد مكان العطل). (د) **الخطط المجانية**: كل حصة على حدة مع تنبؤ نهاية الشهر (60% منتصف الشهر = إنذار الآن).
   (هـ) **الخزن**: `sizeReport()` في المحوّل (pg_database_size + أكبر المفاتيح، قراءة فقط كل 6 س، مؤجّل تحت الضغط الحرج) مقابل
   سقف Neon مع أيام الامتلاء. (و) **ثغرات المكتبات**: `scripts/dep-audit-snapshot.mjs` زمن بناء Docker ⇒ `/app/dep-audit.json`
   (خارج dist فلا يُخدم) يقرؤه الخادم ⇒ فحص `auth.dependencies`؛ و`.github/workflows/security-watch.yml` أسبوعياً يفتح/يغلق تذكرة.
   فحوص الدورية الجديدة: `auth.intrusion`، `auth.bruteforce`، `auth.dependencies`، `platforms.forgery`، `gate.canary`، `monitor.edge`،
   `monitor.freeplans`، `storage.size`. الواجهة: تبويب «🛡 الحارس» في غرفة المهندس (`GuardianPanel.tsx`) مع «افحص الآن» و«رفع كل
   الحظر». المسارات: `GET /api/engineer/guardian` (ضمن `PROBE_ROUTES`)، `POST …/guardian/run`، `POST …/guardian/unblock`.
   **عند إضافة حارس حماية: أضف هجومه في `GUARD_PROBES`. عند إضافة نطاق عام: اضبطه في APP_URL فيفحصه الحارس من الإنترنت.**
   الاختبار: `test:engineer-guardian`.
**توزيع الحصص المجانية على مدتها — قاعدة المالك الثابتة (2026-10-30، `engine/ops/quotaPacing.ts`):** كل حصة تُستهلك
على إيقاع مدتها: المسموح حتى الآن = ما مضى من المدة + هامش يتناقص حتى الصفر عند نهايتها (يوم 8%، شهر 5%). تحت الإيقاع =
الإيقاع الكامل (85% آخر الشهر سليم — كانت العتبة الثابتة 80% تبطئ المشروع بلا داعٍ)؛ فوقه = `watch` (تُضاعف الفواصل)؛
فوقه بأكثر من 10 نقاط أو ≥95% = `critical` (يُؤجَّل الثقيل والاستقبال مستمر). المدد: شهر UTC (نقل Neon، **حوسبة Neon 100 CU-س**
— صارت إشارة ضغط —، ساعات Render على 750−60)، يوم المحيط الهادئ (Drive API، YouTube)، يوم UTC (حارس Gemini)، وسعة ثابتة
80/95 (Drive، مساحة القاعدة). `resolveUsagePressure(signals, { nowMs })` يحكم بالإيقاع حين تحمل الإشارات `period`.
**Gemini:** العمليات الخلفية (`GEMINI_BACKGROUND_OPERATIONS`: ردود المراقبين/التصنيف/تنفيذ المهام) موزّعة على اليوم عبر
`canConsume(meta)` ⇒ المحرك المحلي حين تسبق؛ ما يطلبه المالك حتى السقف. **YouTube:** قراءات المراقبة موزّعة على يوم المحيط
الهادئ بميزانية (الحصة − احتياطي النشر) ⇒ `QUOTA_PACED`. **المهندس نفسه لا يوقظ شيئاً:** الفحص الخارجي كل 30 د وفقط مع زوار
حقيقيين خلال 10 د (طلبه لنفسه كان سيبقي Render المجاني مستيقظاً ليلاً)، قياس حجم القاعدة يركب على كتابة حقيقية خلال 3 د
(لا يوقظ Neon)، وحفظ الحارس فوراً عند تغيّر الحظر فقط وإلا كل 6 س مدموجاً. «افحص الآن» من المالك يتجاوز ذلك صراحةً.
**عند إضافة حصة أو مستهلك خلفي: أعطه `period` في `usagePressureSignals`، أو أضف عمليته إلى `GEMINI_BACKGROUND_OPERATIONS`،
أو امرّره عبر `pacedAllows`.** الاختبار: `test:quota-pacing`.

**ضجيج التنبيهات — إصلاح جذري (2026-10-29):** (أ) «النسخة الاحتياطية أقدم من البيانات» كان يُطلق بعد كل نسخة
ناجحة بدقائق لأن القاعدة الحية تتغيّر دائماً ومفتاح منع التكرار يحمل البصمة؛ صار لا يُنبّه إلا إن تأخّرت آخر نسخة
ناجحة ≥12 س (`backupLagging`) وبمفتاح ثابت. (ب) نطاق قياس تيك توك `video.list` إن لم يكن مطلوباً في
`TIKTOK_OAUTH_SCOPES` يُكتب `setup=SCOPE_NOT_REQUESTED_…` لا `issue=` فلا يصير عطلاً كل مزامنة (الجاهزية ما زالت تعرض
إصلاحه). (ج) الحرج لا يُغلق بالعمر، لكن `notificationCauseCleared` يتحقق حياً من زوال السبب (يوتيوب عاد متصلاً، العطل
أُغلق، فحص ما بعد النشر نجح، التوقّع زال، النسخة حديثة بعده) فيُعلَّم مقروءاً، ومن الحرج المكرر يبقى أحدثه.
**عند إضافة نوع إشعار حرج: أضف تحقق زوال سببه في `notificationCauseCleared`، وإلا بقي معلّقاً حتى يقرأه المالك.**
(د) **شاشة من نسخة سابقة بعد النشر** (`src/utils/staleChunk.ts`): المتصفح المفتوح قبل النشر يطلب ملف شاشة بالبصمة القديمة
فيفشل؛ كان يُسجَّل «خطأ في الواجهة» حرجاً لمهندس الكود. الآن: `ErrorBoundary` و`vite:preloadError` وأخطاء النافذة تعيد
تحميل الصفحة مرة (حارس دقيقة في sessionStorage، بلا حلقة)، و`classifyFailure` يصنّفه `client-stale-chunk` (تحذير للمهندس،
إصلاحه `verify_new_version`: الخادم سليم + ملفات `dist` الحالية كاملة + الملف المفقود ليس منها)، والصيانة تعيد تصنيف أي عطل
واجهة قديم كل عيّناته من هذا النوع **للمهندس فيصلحه ويكتب تقريره** — لا إغلاق صامت. (هـ) إذن قياس تيك توك الناقص:
`verify_scope_setup` — المهندس يتحقق بنفسه: النطاق غير مطلوب في الإعداد ⇒ ليس عطلاً، يغلقه «أصلحه المهندس» بتقرير؛ مُنح ⇒
يغلقه؛ مطلوب وغير ممنوح ⇒ يصعّد للمالك بالإجراء الدقيق. **قاعدة المالك الثابتة: كل عطل يستطيع المهندس التحقق منه أو إصلاحه
يُغلق بيده مع تقرير وعلامة ✅ في «أصلحه المهندس ذاتياً» — لا إغلاق صامت بالهدوء ولا إحالة للمالك برسالة فقط.**
**بروتوكول الإغلاق — قاعدة ثابتة لكل مشكلة/تنبيه/تحذير/عطل (2026-10-29، مفصّل في `GHARABI_PROJECT_RULES.md`):**
لا ينتهي بند إلا بـ ✅ «أصلحه المهندس» أو ✅ «تحقق من زواله» (بتقرير) أو «بيد المالك» بالإجراء الدقيق. التنفيذ: `trackIncidents`
+ `closeRecovered` + `closureReportAr` (`engine/ops/siteEngineer.ts`) لكل حادثة فحص/دورية؛ `sweepLedger` يكتب `repair.closure=
'verified_gone'` بدل الإغلاق الصامت؛ نظافة الإشعارات تكتب تقرير ✅ لكل تنبيه زال سببه؛ `engineerClosures()` قائمة واحدة لكل ما
أُغلق تعرضها غرفة المهندس «✅ أغلقه المهندس بتقرير». **أي مصدر جديد بلا خطة إصلاح أو تحقق زوال = مخالفة.**
**الدورية** (`engine/ops/engineerPatrol.ts`): قسم كل 30 ث (جولة ~7 د) لحالة الإعدادات والسعة والتسرّب فقط، ويغذّيها
فحص `core.defects` من سجل الأعطال (وزن 3) فلا تُعلن صحة عالية والأعطال الحقيقية مفتوحة. تذكير ثغرة الإعداد كل 3 أيام.
عند إضافة ميزة: أضف فحصها في `PATROL_CHECKS`، وإن غيّرت سقف مجموعة فحدّث `COLLECTION_CAPS`. عناصر الغرفة الحية
تحمل `data-station="check:<id>"` ويجب أن يكون كل معرّف موجوداً في `PATROL_CHECKS`.

**البحث الشامل في الشريط الجانبي (2026-10-28):** `src/components/common/featureSearch.ts` يبحث في شجرة التنقل +
كل عنوان لوحة وتبويب داخلي في كل شاشة (`src/data/searchIndex.generated.ts`، يولّده `scripts/build-search-index.mjs`
تلقائياً قبل البناء من App.tsx ومكوّنات كل تبويب) + مرادفات المالك (`FEATURE_ALIASES`). تطبيع عربي (همزات/ة/ى/«ال»)،
والنتيجة تفتح الشاشة وتمرّر إلى اللوحة وتبرزها (`focusFeature`). **عند إضافة لوحة: أعطها عنواناً h2/h3 أو aria-label
ثم شغّل السكربت — اختبار `test:feature-search` يفشل إن كان الفهرس قديماً.** البحث في البيانات (منتجات/عملاء) باقٍ في شاشته.

**المنصات الخمس — ردود جاهزة بانتظار نقرة المالك (2026-10-26):** في وضع الإرسال «موافقة» يُجهّز
المراقب الرد على كل تعليق/رسالة (يوتيوب، فيسبوك، إنستغرام، ثريدز) حتى مع مفتاح «الرد الآلي» مطفأً
(`preparesRepliesForApproval`)، فتحجبه البوابة المركزية في `outboundApprovals` قبل أي نداء مزوّد. المالك
يرسله بنقرة (`/api/commercial/approvals/:id/decision`) أو «أرسل كل الجاهز» لمنصة (`/bulk`، تسلسلي ≤25)
عبر **المنفّذ المركزي نفسه** (`dispatchOutboundApproval`). الهدف المحسوم (أُرسل/رُفض) لا يُعاد تجهيزه.
في الوضع «تلقائي» مفتاح «الرد الآلي» لكل منصة هو الحَكَم. ثريدز: قراءة الردود (`threads_read_replies`) والرد
(`threads_manage_replies`) ضمن دورة مراقب Meta. تيك توك: لا تعليقات عبر الواجهة الرسمية (يُعلن «غير متاح»).
الجاهزية الحقيقية لكل منصة: `/api/platforms/five-readiness` + لوحة `ReadyRepliesPanel` في صندوق الزبائن.
**القياس (2026-10-26):** تيك توك صار له قياس عبر Display API (`listVideos` على `/v2/video/list/` + المتابعون)؛
نطاقا `video.list` و`user.info.stats` اختياريان (`TIKTOK_MEASUREMENT_SCOPES`) ولا يُطلبان إلا عبر
`TIKTOK_OAUTH_SCOPES` بعد تفعيلهما في Developer Portal، وبدونهما تعلن الجاهزية `SCOPE_MISSING_video.list` بإصلاح دقيق.
ثريدز (وفيسبوك/إنستغرام) يستبعد المنشور المحذوف من المنصة (100/33) بـ`markPublishRemoteGone` ولا يعدّه مشكلة.

**معلّق على قرار المالك فقط:** B7 (نقل المحادثات إلى جدول مستقل) · PR #24 وPR #3 (مراجعة) ·
ربط WhatsApp/Google Business/Instagram/Telegram/TikTok/Threads · وضع تطبيق Meta (Live +
Advanced Access) · التحقق من `YOUTUBE_ONLY_OPERATIONAL` · خطة Render مدفوعة · حذف مركز
الاستعادة المكرر.

**قواعد ثابتة:** تجميد TikTok (favicon/index.html/tiktok*.txt/terms/privacy/OAuth callback) ·
لا تغيير لرمز `/api/health` · لا ERP/CRM/مالية · لا أسرار · تغيير المخطط يحتاج موافقة ونسخة
احتياطية · الدمج: اختبارات كاملة ← دمج ← Live ← smoke ← rollback عند الفشل.

## رحلة الزبون: صوت المعرض ليس زبوناً + نافذة Meta الحقيقية (2026-12-27)

**العطل المُثبت:** دورة العقل التجاري كانت تقرأ `workspace.socialComments` مباشرة وتستبعد
صوت المعرض بمطابقة **اسم العرض** فقط. فتعليق إنستغرام باسم المستخدم (`algharabi_store`)
وردّ الصفحة بلا اسم (معرّف فقط) ونص مطابق لرد أرسلناه كانوا يُنشئون Leads ومسودات وتنبيهات
وهمية. الإصلاح: `isEligibleCommercialInteraction` يمرّر الوسم/المعرّف/الاسم/النص إلى
`isOwnVoice` (مصدر العرض نفسه)، و`InboundInteraction` يحمل `authorId/selfAuthored/ownedByMe`.
**إنستغرام:** `parseInstagramWebhook` صار يرشّح `message.is_echo` ومرسل الحدث = حساب المعرض
(كان Facebook وحده يرشّح الصدى).
**نافذة Meta:** `evaluateFollowUpEligibility` و`executeMetaMessageReply` يشترطان 24 ساعة من
**آخر رسالة للعميل** لا من ردّنا؛ المتابعة بعد 48 ساعة من ردّنا تقع خارجها دائماً. لذلك
`followUpsDue` صار «قابل للتنفيذ» فقط، و`followUpsBlockedWindow` يعلن المحجوب، و
`followUpsNotActionable` يعلن المستحق على تعليق عام (لا متابعة عليه إطلاقاً) فلا يختفي
عدد قديم بلا تفسير، وصندوق المالك يحمل `followUp.code/reason` لكل عميل. لا مسودة متابعة
منتهية ولا إرسال بلا نافذة.
**Telegram:** `telegramPolling.status` صار `degraded` حين `platformConnection=disconnected`
بدل `healthy` مع ملاحظة تفسيرية؛ دورة المعالجة قد تعمل على سجل محفوظ، لكن لا إرسال/استقبال
فعلي. الاختبار: `test:customer-journey` (27 فحصاً طرفياً معزولاً) + 4 فحوص final-audit
(`customer-journey-own-voice-filter`، `instagram-outbound-echo-ignored`،
`followup-meta-window-customer-based`، `customer-journey-regression-tests`) وتحديث فحص
`telegram-polling-connection-separated`.

## الهوية والنطاق
- المشروع: `al-gharabi-ai` — مساعد ذكي مركزي متعدد المنصات لمعرض الغرابي للتقسيط.
- **النطاق الرسمي الحالي: سوشيال + AI + تسويق.** هذا هو المعيار الوحيد لقبول أي ميزة.
- الهدف: «مدير سوشيال ميديا ذكي» يدير دورة السوشيال ميديا (تحليل → تخطيط → محتوى → نشر → تعليقات → تحليل → تعلّم)، مع عقل مركزي متعدد المنصات.
- اقرأ `GHARABI_PROJECT_RULES.md` قبل أي تعديل؛ فهو المصدر الملزم للقواعد.

### Scope Boundary — ما هو داخل النطاق وما هو خارجه (مصدر الحقيقة)
هذا القسم يصف **الواقع الفعلي للكود** لا طموحاً. الوجود الفني لسطح ما لا يعني أنه داخل
النطاق؛ المعيار هو «سوشيال + AI + تسويق».

**داخل النطاق (ACTIVE — ظاهر للمستخدم ومُختبر):**
- إدارة وسائل التواصل (10 منصات)، الموصلات الحقيقية (Telegram/Facebook/Instagram/YouTube/TikTok).
- مركز المحتوى، الموافقة والاعتماد، التقويم، التحليلات، مركز العملاء الموحد (تعليقات/رسائل).
- العقل المركزي (`central_agent`)، العقل المركزي متعدد المنصات (`central_brain`)، مدير تشغيل YouTube، مراجعة التقرير اليومي، طابور المحتوى.
- مركز ربط المنصات، مركز التشغيل والحماية، المستخدمون والصلاحيات، قاعدة بيانات المعرض (المنتجات/الأقساط)، التعافي والنسخ السحابي (للمالك).

**خارج النطاق (OUT OF SCOPE — الكود باقٍ لكنه معزول ومخفي، لا يُحذف):**
- `sales` (مركز المبيعات والعقود)، `control` (غرفة العمليات: دليل العملاء/التدفق النقدي/المطابقة).
- `finance`، `inventory`، `reports`، `operations`، `business`، `executive`.
- مساراتها: `/api/sales*`، `/api/control/{alerts,customer-directory,cashflow,reconciliation,daily-brief}`، `/api/{inventory,finance,reports/operations,crm,purchases,catalog,customers/360,tasks,business,suppliers,expenses,contracts,installments,executive}`.
- **العزل الفعلي:** خلف `GHARABI_ENABLE_LEGACY_ERP_SCOPE` (افتراضياً معطّل ⇒ fail-closed). عند التعطيل ترد هذه المسارات **404 `SCOPE_DISABLED`** قبل أي مصادقة، والتبويبات `sales/control/finance/inventory/reports/operations/business/executive` **مخفية** من `Sidebar` (`LEGACY_ERP_NAV_ENABLED=false` + `LEGACY_ERP_TAB_IDS`). لا يُحذف أي كود أو بيانات عند التعطيل.
- **لماذا بقيت؟** أسطح مستهلكة بواجهات كانت ظاهرة، وأسطح إرث تجاري. حُذف بعضها فعلاً (وحدات brain التجارية أدناه) وبقيت واجهاتها/مساراتها معزولة لأن حذفها يكسر مسارات تنقّل قائمة؛ القرار الصحيح هو **العزل لا الحذف العشوائي**.

**محذوف فعلاً (لا تعِد إدخاله بلا قرار صريح):**
- `engine/brain/{sales,growth,commercial,digital}/`، `engine/brain/knowledge/catalog.ts`، `engine/brain/market/{demandSignals,opportunityEngine}.ts`.
- واجهاتها: `CommercialBrainView`/`GrowthBrainView`/`SalesDashboardView`/`UnifiedGrowthBrainView`.
- مساراتها: `/api/agent/brain/sales/*` و`/growth/*` و`/commercial/*`، واختباراتها وفحوص final-audit الخاصة بها.
- حُذفت في `cc6e86f` لأنها **خارج النطاق** (عقل مبيعات/نمو تجاري). الوثائق التصميمية لها أُزيلت أيضاً. لا مرجع لأي منها في أي ملف نصي (فحص `brain-removed-modules-no-stale-refs`).

**حدود العقل المركزي (Central Brain) الحالية:**
- الباقي والموصول: الإدراك (`cognition`)، الفريق (`team`)، القرار (`decisions`)، التعلّم (`learning`)، الذاكرة (`memory`)، الاستراتيجية (`strategy`)، الإيقاع (`timing`)، الأهداف (`goals`)، التجارب (`experiments`)، الجمهور (`audience`)، السوق (`market/commercialRelevance`)، المعرفة (`knowledge/truth`)، وقت التشغيل 24/7 (`brainRuntime`).
- **قدرات العقل تحليلية/توصية/تعلّم فقط.** التنفيذ الخارجي يمرّ ببوابات المشروع القائمة (`EXTERNAL_ACTION` + تفويض المالك) ولا يقع من العقل مباشرة. لا تنفيذ صامت، ولا اختراع حقيقة تجارية.

**أنظمة لا يجوز إعادة إدخالها دون قرار مالك صريح:**
- أي وحدة ERP (مخازن/مبيعات/عقود/أقساط/مشتريات/تحصيل/مالية) كتوسعة فعلية.
- أي عقل تجاري/مبيعات/نمو/رقمي/موحّد (حُذف).
- أي قدرة تُعلن اتصالاً/تسليماً بلا إثبات مزود، أو أي بيانات وهمية.

## أوامر البناء والاختبار
```bash
npm install
npm run dev            # tsx server.ts
npm run lint           # tsc --noEmit
npm run build          # vite build + esbuild server.ts -> dist/server.cjs
npm run final-audit    # node final-audit.mjs (2122 فحصاً)
npm test               # storage + engine + auth + ... + db + runtime
```
- التشغيل الإنتاجي: `PORT=4517 NODE_ENV=production APP_URL=http://localhost:4517 node dist/server.cjs`
- فحوص منفردة: `npm run test:engine` | `test:social` | `test:network` | `test:runtime` | `test:storage`.
- استمرارية Postgres محلياً: `cd tools/local-verification && npm install && npm run verify:db`
  (يشغّل Postgres مدمجاً ثم `engine/tests/database.persistence.test.ts`).

## البنية الفعلية (مصدر الحقيقة)
```
server.ts                     خادم Express المركزي (كل المسارات، الحالة، المصادقة)
engine/ai/engine.ts           المحرك المركزي: مزود → حارس → مهلة → إعادة → cache → بديل
engine/ai/provider.ts         موصل Gemini (يقرأ المفتاح من الخادم فقط)
engine/ai/errors.ts           تصنيف الأخطاء (auth/service/rate/timeout/network)
engine/ai/retry.ts            تراجع أسّي + CircuitBreaker
engine/ai/models.ts           المصدر الوحيد لمعرّفات الموديلات + رفض الموديلات الموقوفة
engine/social/adapter.ts      عقد الموصل + BasePlatformAdapter + assertConnected
engine/social/registry.ts     سجل المنصات العشر (كل موصل معزول)
engine/social/comments.ts     تصنيف التعليقات الحتمي + منع الرد المكرر
engine/social/publishing.ts   preflight/execute + توفر المؤشرات لكل منصة
engine/social/brain.ts        العقل التسويقي + الذاكرة التشغيلية
engine/social/routes.ts       مسارات /api/social/manager/* (تُسجَّل من server.ts)
engine/storage/adapter.ts     محوّل تخزين واحد: ملف محلي أو Postgres (DATABASE_URL)
engine/tests/                 8 مجموعات اختبار (380+ فحصاً)
netlify/functions/api.ts      غلاف Netlify Function حول تطبيق Express نفسه
src/components/social/SocialManagerView.tsx   واجهة المدير
src/components/agent/BrainCommandView.tsx     لوحة العقل المفكر
```
- المسارات تُسجَّل عبر `registerSocialManagerRoutes(app, {...})` في `server.ts` (حوالي السطر 3283) بحقن التبعيات.
- النشر على Netlify: نفس تطبيق Express يعمل داخل Function واحدة. `server.ts` يصدّر `app` ويتخطى `app.listen()` عند كشف بيئة Netlify/Lambda، ويستورد `vite` ديناميكياً ليبقى خارج الحزمة. التوجيه من `netlify.toml` عبر rewrite بحالة 200 يحافظ على المسار الأصلي.

## قواعد ملزمة عند التعديل
1. **لا بيانات وهمية إطلاقاً.** لا حسابات، متابعين، منشورات، إعجابات، تعليقات، ولا Analytics مختلقة.
2. **لا اتصال بدون إثبات.** `connected` تتطلب `providerVerified === true`. أي منصة بلا OAuth فعلي تظهر `disconnected`.
3. **لا نشر بدون معرّف منشور حقيقي** من المزود. النشر المحاكى يُوسَم `simulated` صراحةً.
4. **لا عدّاد وهمي** مثل `125/125`؛ يوجد فحص يرفض هذا المحتوى.
5. **المؤشر غير المتاح يُعلن صراحة** مع سبب، ولا يُقدَّر أو يُخترع.
6. **العمليات الحتمية لا تستهلك حصة AI**: حسبة الأقساط، فحص النشر، هيكل الحملة، حالة المنصات، تصنيف التعليقات.
7. **الأسرار في الخادم فقط.** لا `VITE_` لمفاتيح، ولا secrets في Git، ولا تسجيل OTP/مفاتيح في logs.
8. **تعطل المزود لا يُسقط النظام**: مسارات AI تعيد محتوى بديلاً صالحاً، ولا تعيد 503 أبداً.
9. **الحالات الحساسة والسبام** تتطلب مراجعة بشرية؛ لا رد آلي عليها.
10. **حماية الرد المكرر** عبر معرّف التعليق الخارجي (يمنع webhook replay/retry من إنشاء ردود متعددة).
11. **نطاق المشروع: سوشيال + AI + تسويق فقط.** لا ERP/Inventory/Sales/Finance/CRM فعّالاً بلا عزل. أي سطح من هذه العائلات يُعزَل افتراضياً خلف مفتاح بيئة صريح (fail-closed) أو يُحذف — تفصيله في قسم «عزل أسطح ERP/CRM/المالية القديمة».

## عزل أسطح ERP/CRM/المالية القديمة (2026-10-04) — تطبيق مبدأ النطاق
**القرار:** هذه الأسطح **خارج النطاق المعلن** (سوشيال + AI + تسويق)، فتُعطَّل افتراضياً
برد **404 صريح** بترميز `SCOPE_DISABLED` **قبل أي مصادقة**، وتُعاد بالكامل بضبط
`GHARABI_ENABLE_LEGACY_ERP_SCOPE=true`. **لم يُحذف أي كود ولا بيانات** — العزل فقط.

**لماذا العزل لا الحذف؟** الـAudit الفعلي (`grep` على كل المستودع) أثبت أن هذه المسارات
**مستهلكة فعلياً من واجهة أمامية مُثبَّتة**، فحذفها يكسر ميزات قائمة (خارج نطاق هذه المهمة):
- `/api/inventory` + `/api/inventory/:id/adjust` → `src/components/inventory/InventoryView.tsx` (تبويب `inventory`)
- `/api/reports/operations` → `src/components/reports/ReportsView.tsx` (تبويب `reports`)
- `/api/crm/leads` (GET/POST/PATCH) → `src/components/operations/OperationsView.tsx` (تبويب `operations`)
- `/api/purchases` (GET/POST) → `src/components/business/BusinessSuiteView.tsx` (تبويب `business`)
- `/api/finance/overview` → `src/components/finance/FinanceView.tsx` (تبويب `finance`)
- `/api/finance/aging` → `src/components/executive/ExecutiveCommandView.tsx` (تبويب `executive`)
- بلا استهلاك مباشر: `/api/inventory/movements`, `/api/inventory/alerts`,
  `/api/customers/360`, `/api/crm/leads/from-conversation/:id`, `/api/crm/follow-ups`,
  `/api/crm/follow-ups/today` (الطريقة `getTodayFollowUps` معرّفة بلا مستدعٍ) — لكنها
  عُزلت ضمن نفس البادئات لأنها من نفس العائلات.

**التفاصيل:**
- **17 مساراً** تحت 6 بادئات: `/api/inventory`, `/api/customers/360`, `/api/reports/operations`,
  `/api/crm`, `/api/purchases`, `/api/finance`. **كلها عُزلت** (لم يُحذف أي مسار).
- الحارس في `server.ts` (`legacyErpScopeEnabled`/`LEGACY_ERP_ROUTE_PREFIXES`/
  `isLegacyErpRouteRequest`) مُسجَّل **قبل** أول مسار من هذه العائلات، مطابقة غير حسّاسة
  لحالة الأحرف مع احترام حدّ المسار (لا تلتقط `/api/crmx`).
- **الواجهة:** مداخل التبويبات التابعة (executive/business/finance/inventory/reports/operations)
  مخفية في `Sidebar.tsx` عبر `LEGACY_ERP_NAV_ENABLED=false`. تبويبا `sales` و`control`
  ليسا معزولين (يستخدمان `/api/sales` و`/api/control/*` غير المشمولة) فبقيَا ظاهرين.
- **المراقبة:** `/api/health` يعلن `legacyErpScope: { enabled, isolated, envName, prefixes }`
  (منطقي بلا قيمة سرّية).
- **الاختبار:** `engine/tests/scope.legacy.erp.isolation.test.ts` (`npm run test:scope-legacy-erp`)
  يشغّل خادماً حقيقياً ويثبت العزل لكل المسارات (GET/POST/PATCH/DELETE، حالة الأحرف،
  حدّ المسار، المسارات المشتركة/الداخلية غير محجوبة) + العودة عند تفعيل المفتاح.
- **الفحوص:** 7 فحوص `legacy-erp-*` في `final-audit.mjs` تمنع عودة أي مسار من هذه
  العائلات فعّالاً بلا عزل (البادئات تغطي أي مسار فرعي جديد).


## بوابة مصدر السعر/القسط قبل أي رد (Issue #191، 2026-12-24)

`engine/social/priceProvenance.ts` هو المصدر الوحيد للاقتباس: `priceProvenance(product)` يعيد حكماً واحداً
(`recorded_fields|cash_only|price_missing|price_unsafe|price_stale|terms_contradictory`)، والردود تمرّ عبر
`quotablePriceText`/`quotableMonthlyInstallmentText` في `server.ts`، و`inquiryResolver` يرفض السعر غير الآمن.
**النسبة الافتراضية 25% ليست سياسة مؤكدة**: `installmentMarkupSource` يُحفظ مع المنتج (`default_unconfirmed` مقابل
`owner_recorded`) و`priceRecordedAt` يُكتب عند الحفظ، ولا يُشتق قسط من الافتراضي أبداً. المنتجات التي تحتاج اعتماد المالك
تُعرض في `GET /api/owner/products/price-provenance` (قراءة فقط) وتبقى معلّقة بلا تخمين.
**عند إضافة مسار يذكر سعراً أو قسطاً: مرّره عبر هاتين الدالتين وأضف حالته في `price.provenance.test.ts`.**

## الربح لا يُعلن بلا مدخلاته (2026-12-24)

`engine/commercial/profitAccounting.ts`: قيمة المبيعات ليست صافي ربح. `buildProfitStatement` يعطي `status='verified'`
و`netProfit` فقط حين تكون **كل** تكاليف الأجهزة (`purchaseCost` المسجّلة على المنتج) والمرتجعات والمصروفات مسجّلة؛ وإلا
`incomplete` و`netProfit=null` مع `missingInputs` صريحة، و`grossProfitKnownScope` موسوم جزئياً. المسارات:
`POST /api/owner/profit/expenses`، `POST /api/owner/profit/returns`، `GET /api/owner/profit/statement` (للمالك)، وقسم
`profit` في `/api/commercial/monthly-report`. المصروفات/المرتجعات في مفتاح الحالة التجاري نفسه (بلا جدول جديد).
**لا تعرض إجمالي المبيعات كربح ولا ربحاً تقديرياً كأنه مؤكد.**

### تصحيح 2026-12-27: `verified` لم يكن يشترط مصروفاً، ومرتجع شهر آخر كان يشوّه الشهر

`buildProfitStatement` كان يُعلن `status='verified'` و`netProfit` بمجرد وجود تكلفة لكل صفقة، فيُخصم «صفر مصروف»
ويعرض الربح كأنه مؤكد — يخالف القاعدة أعلاه نفسها. ويُسقط أي مرتجع لبيعة **في شهر آخر** بندَ `return_unknown_sale`
فيصير الشهر «ناقصاً» بلا سبب. الآن: لا `verified` بلا مصروف مسجّل (`expense_missing`)، والمرتجع يُعلَن فقط إن كانت
بيعته غير مسجّلة إطلاقاً (`if (!allSales.some(...))`)؛ مرتجع شهر آخر يخصّ شهره. الاختبارات في
`test:profit-accounting` (ومنها حالة المرتجع العابر للشهر).

## حلقة النتيجة التجارية: النشر ← التفاعل ← البيع ← الربح ← الدرس (2026-12-27)

ثلاثة انقطاعات مُثبتة أُصلحت بلا إعادة بناء أي نظام:

1. **النشر الناجح كان يُتعلَّم فشلاً.** `RuntimePublish.state` يُقارن بـ`PUBLISHED` (حروف كبيرة) بينما سجلات
   Facebook/Instagram/Threads/Telegram تُكتب `state:'published'` بلا `verified`، و`brainRuntimePublishes` كان يقرأ
   المعرّف من `externalVideoId` وحده (Meta تحفظه في `providerPostId`) فيصل `null`. الآن
   `engine/brain/runtimeRecords.ts` (تحويل صافٍ: `providerPostIdOf`/`publishRowsToRuntime`/`commentRowsToRuntime`/
   `replyRowsToRuntime`) و`publishSucceeded()` في `runtime.ts` يقارنان الحالة بلا حساسية لحالة الأحرف، **ولا يُعلن
   نجاح بلا معرّف مزوّد**؛ الفشل المؤكد وحده (`error` أو `failed`) يُسجَّل `FAILURE`.
2. **الوارد الحقيقي لم يُعلّم شيئاً.** `buildLearningEvents` لم يكن يقرأ التعليقات، فتبقى مؤشرات التعلّم صفراً مع تفاعل
   مسجّل. الآن يُنتج حدث `AUDIENCE_RESPONSE` **مجمّعاً ليوم/منصة** بعيّنة `sampleSize` وثقة من حجمها، وصوت المعرض
   (`selfAuthored`/`ownedByMe`) مستبعد، والمصدر `customerComments()` (مصدر العرض الواحد).
3. **البيع لم يُنتج درساً.** `engine/commercial/saleOutcomeLesson.ts` يبني درساً من سجل البيع نفسه بمرجعي
   `refs.saleId`/`refs.campaignId`، ويُحفظ عند `POST /api/commercial/sales` عبر `learningEventToMemory` +
   `persistBrainMemory`. `LearningEvent.refs` تُدمج في `MemoryRecord.refs`، فرحلة الأدلة تُطابق الدرس بالبيع لا بالنص
   (`engine/brain/journeyEvidence.ts` صار يستبعد `selfAuthored` أيضاً لا `ownedByMe` وحده).
   الدرس `isFact=false` بلا تكلفة شراء مسجّلة — لا تعلّم من نتيجة غير موثّقة.

**حلقة التعلّم الإدراكية** (`buildCognitionLearningLoop` في `server.ts`) كانت تعدّ مراقب YouTube وحده وتقيس MEMORY
بمفاتيح `lesson:` التي لا يكتبها أحد، فتُظهر أصفاراً رغم ردود وصفقات. صارت: ACTION/RESULT من `socialReplies` لكل
المنصات (بلا تكرار مع المراقب)، FOLLOW_UP من المراقب معلَناً كذلك، LESSON = تغيّر تفاعل + دروس نتيجة بيع/حملة،
MEMORY = كل `lesson:`.

**لوحة التحليلات** لم تعد تسمّي عدد المحادثات المغلقة «عقود تقسيط مكتملة»: بند `commercial` في `/api/analytics/overview`
يقرأ `buildCommercialSignals` (صفقات الشهر/قيمتها/صافي الربح بحالته) ويعرض النقص صراحةً.

**الترابط:** `test:commercial-outcome-learning` (40 فحصاً على بيانات اصطناعية معزولة `SYNTH_*` — لا تُقرأ كنتيجة
تجارية حقيقية) + 5 فحوص final-audit (`brain-learning-reads-provider-post-id`، `brain-learning-from-real-inbound`،
`sale-outcome-lesson-wired`، `profit-verified-requires-recorded-expense`، `analytics-commercial-kpi-real`).
**عند إضافة إشارة «تعلّم» أو «ربح»: مرّرها عبر هذه المسارات ولا تعِد حسابها في شاشة.**

## القيود المالية: حفظ قبل الرد + دينار صحيح + إسناد ثلاث حالات (2026-12-25)

`engine/commercial/money.ts` هو القاعدة الوحيدة للمبالغ: **دينار عراقي صحيح فقط** (`normalizeIqdAmount` للطلبات،
`isValidIqdAmount` للسجلات، سقف `IQD_MAX_AMOUNT`). لا كسور، لا `boolean` (`Number(true) === 1`)، لا أعداد خارج
المدى الآمن — البيع والمصروف والمرتجع وتقرير الشهر وبند الربح كلها بنفس القاعدة، فلا رقمان لنفس الشهر.

**عقد الحفظ (F-01):** كل كتابة مالية في `server.ts` تمرّ عبر `withCommercialLedgerLock` ثم `persistCommercialLedgerStrict`
الذي يكتب لقطة مفتاح `commercial` **قبل** تعديل الذاكرة؛ فشل الكتابة ⇒ **503 `PERSIST_FAILED`** بلا ادعاء تسجيل
وبلا تغيير رصيد (لا `void persist`). تكرار الطلب يُمنع بـ`requestId` (200 `replayed`)، والمصروف/المرتجع المطابق خلال
دقيقتين ⇒ 409، وبيع ثانٍ لنفس الـ`lead` ⇒ 409 إلا بـ`confirmRepeatSale=true` (مُدقَّق). المرتجع لا يتجاوز قيمة البيع
(409 `RETURN_EXCEEDS_SALE`)، والمصروف لا يُحذف: `POST /api/owner/profit/expenses/:id/void` بقيد عكسي موثّق يُستبعد
من الشهر ويُعدّ في `totals.voidedExpenses`.

**الإسناد (F-02/F-03):** `engine/commercial/campaignAttribution.ts` يحكم بثلاث حالات منفصلة:
`verified` بسلسلة دليل حقيقية (`lead.replyTarget.commentId → socialComments.externalId → postExternalId →
publishRecords.providerPostId → postId → post.campaignLink.campaignId`)، و`owner_asserted` باختيار المالك لحملة موجودة،
و`unattributed` بلا اشتقاق من المنتج. تعارض الدليل مع الاختيار ⇒ 409 `CAMPAIGN_EVIDENCE_MISMATCH` (لا ترجيح).
المصروف يُنسب بإقرار المالك فقط (`campaignId` موجود وإلا 400 `CAMPAIGN_NOT_FOUND`). مالية الحملة:
`GET /api/ai/marketing-campaigns/:id/finance` تفصل المتحقق عن المنسوب وتعلن «المصروف المسجّل فقط» وغياب التكلفة،
ولا تسمّي `profitAfterRecordedSpend` صافي ربح. مسودة `/api/campaigns/draft` غير محفوظة ⇒ `attributable:false` صريحة.

**التقرير:** `/api/commercial/monthly-report` يحسب الـ`cohort` بالـ`leadId` على الخادم (`buildVerifiedLeadCohort`)
ويعيد `attribution` (ثلاث حالات) و`excluded.invalidAmountSales` و`limits`؛ الواجهة لم تعد تقسم مجاميع
(`CommercialMonthlyReport.tsx`). المسارات الجديدة في `PROBE_ROUTES`: `monthly-report`، `profit/statement`، `profit/expenses`.
الاختبارات: `test:commercial-money`، `test:campaign-attribution`، `test:commercial-ledger` (خادم حقيقي: فشل كتابة + SIGKILL
+ 20 كتابة متوازية)، وعمل CI `commercial-ledger-integrity.yml`.

**جرد السجلات المالية المستبعدة (2026-12-25، `engine/commercial/legacyExclusions.ts`):** الصفوف التي لا تمرّ من
`normalizeProfitExpense`/`normalizeProfitReturn`/`normalizeCommercialSaleRecord` تُسقَط عند التحميل، فلا تظهر في أي
شاشة — وكان ذلك يعني أن تدقيق «هل هناك قيود تاريخية مستبعدة بصمت؟» لا يمكن الإجابة عليه من الواجهة. المسار
`GET /api/owner/profit/legacy-exclusions` (للمالك فقط) يقرأ **لقطة مفتاح `commercial` الخام** من التخزين ويسمّي كل
صف مستبعد بمعرّفه وسببه (`amount_invalid`/`month_invalid`/`note_missing`/`sale_id_missing`/`id_missing`/
`product_name_missing`)، ويفصل **البيع المحمَّل بمبلغ غير صحيح** (يبقى في الذاكرة ويُستبعد من التقارير) في قائمة
منفصلة، والحكم على الإسقاط يُؤخذ من الدوال المطبِّعة نفسها لا من نسخة ثانية من القواعد.
**قراءة فقط:** لا حفظ ولا تعديل ولا تصحيح تلقائي — والاختبار يثبت ثبات بصمة SHA-256 لملف اللقطة قبل/بعد النداء وبعد
إعادة تشغيل حقيقية. **حدود الصدق مصرَّحة في الاستجابة** (`assurance.matchedWithShowroomBooks: false`): هذا جرد لما
يُستبعد، ولا يثبت سلامة الصفوف المقبولة؛ مطابقة الأرقام مع سجلات المعرض تحتاج جلسة المالك.
**لا يُضاف إلى `PROBE_ROUTES`** عمداً (فحص الدوري كل 10 د يقرأ القاعدة فيوقظ Neon مجاناً بلا داعٍ) — يُستدعى بطلب
المالك فقط، وفحص `profit-legacy-exclusions-readonly` في final-audit يرفض إضافته. الاختبار: `test:commercial-legacy-exclusions`
(44 فحصاً على خادم حقيقي: 401/403، الأسباب، عدم اتهام الصفوف السليمة، ثبات البصمة، الصمود بعد SIGKILL).

**إلغاء المرتجع بقيد عكسي (2026-12-25):** كان للمصروف إلغاء موثّق (`/expenses/:id/void`) والمرتجع لا — فمرتجع مسجّل
خطأً يخصم من الإيراد إلى الأبد بلا تصحيح، وكان أي مرتجع ملغى (لو وُجد) يظل يستهلك سقف قيمة البيع. الآن:
`POST /api/owner/profit/returns/:id/void` بقيد عكسي محفوظ (`voidedAt/voidedBy/voidReason`), يمرّ بـ`withCommercialLedgerLock`
ثم `persistCommercialLedgerStrict` **قبل** تعديل الذاكرة (فشل الحفظ ⇒ 503 `PERSIST_FAILED` بلا تغيير رقم)، وسبب قصير ⇒ 400
`RETURN_VOID_REASON_REQUIRED`، ومعرّف مجهول ⇒ 404 `RETURN_NOT_FOUND`، وتكرار ⇒ 409 `RETURN_ALREADY_VOIDED`.
**لا حذف:** `GET /api/owner/profit/returns?month=` يعرض الملغى بوسمه، والمرتجع الملغى يُستبعد من خصم الإيراد في
`buildProfitStatement` (`totals.voidedReturns` و`inputs.voidedReturnsInMonth/voidedReturnsAllTime`) وفي
`buildCampaignFinance`، ويعيد **سقف قيمة البيع** (فحص `RETURN_EXCEEDS_SALE` يتجاهل الملغى). الاختبار:
`test:commercial-returns-void` (53 فحصاً محاسبياً على خادم حقيقي: الأساس 350,000 → مرتجع 200,000 = 150,000 → إلغاء = 350,000،
تطابق التقرير الشهري، السقف بعد الإلغاء، فشل الحفظ، والصمود بعد SIGKILL بلا حذف). فحص final-audit: `profit-return-void-reversal`.

## الإقلاع الآمن لا يعلن جاهزية قبل الخدمات (Issue #189، 2026-12-24)

`SafeBootRecovery.attempt()` ينتظر `onRecovered()` قبل `ready`؛ فشلها يبقي `mode='maintenance'` ويكتب
`recovery_callback_failed`، ولا يعيد المحاولة عمياء إلا بإقرار `onRecoveredIdempotent:true` (البدء الجزئي قد يضاعف
المؤقتات)، ويعيد `callback_failed`. و`isMaintenanceActive()` في `server.ts` يحكم بـ`mode !== 'ready'` لا بحقل `active`
وحده. اختبارات: أقسام (هـ)/(و) في `boot.recovery.test.ts`، و`tools/local-verification/verify-recovery.mjs` على Postgres
حقيقي (18 فحصاً)، و`test:safe-boot`، و`npm run verify:db` (22 فحص استمرارية + 12 idempotency).

## سياسة الحصص المجانية الملزمة (توجيه المالك الدائم — 2026-10-13)

هذا القسم **مُلزِم بمستوى قواعد المشروع نفسها**، يسري على كل عمل سابق ولاحق، ولا يحتاج تكراره.

**القاعدة العامة:** المشروع بالكامل يبقى على **الحصص المجانية 100% للأبد** لكل خدمة: Render
(استضافة + دقائق بناء)، Neon/قاعدة البيانات (تخزين + نقل شهري)، Gemini AI (حصة يومية)، Google
Drive (مساحة DR)، GitHub + GitHub Actions (دقائق)، أي موصل مستقبلي (TikTok/Meta/YouTube …)،
واستهلاك OpenHands وأي وكيل يعمل على المشروع. **لا ترقية مدفوعة لأي خدمة تحت أي ظرف إلا بموافقة
المالك الصريحة المسبقة كتابياً.**

**الإلزام التقني — كل ميزة تستهلك مورداً متكرراً (شبكة/قاعدة بيانات/AI/تخزين/دقائق مجدولة) يجب أن تحمل أربعة عناصر:**
1. **سقف استهلاك صريح في الكود** (rate limit / budget guard) — لا افتراض مفتوح.
2. **تقسيم زمني** عند حصة يومية/شهرية محدودة، فلا تُستنزف دفعة واحدة قبل تجدّدها.
3. **تدهور آمن** عند الاقتراب من الحد: تقليل التكرار أو توقف مؤقت، لا توقف النظام ولا حلقة انهيار.
4. **مؤشر مراقبة صادق** (في `/api/health` أو ما يعادله) يُظهر الاستهلاك الحالي من كل حصة بلا أي سرّ.

**تطبيق قائم فعلاً (أدلة في الكود):** `engine/ai/quotaPolicy.ts` + `engine/ai/firewall.ts`
(`GEMINI_DAILY_LIMIT` + `GEMINI_FREE_TIER_PROTECTION` + كتلة `freeTierFirewall` في health)،
حارس حصة YouTube في `server.ts` (`YOUTUBE_QUOTA_PUBLISH_RESERVE_UNITS` + `engine/social/quotaRetry.ts`
بحساب موعد التجدد)، نبضة الإيقاظ محصورة بنافذة 18 ساعة (`.github/workflows/keep-alive.yml`)،
نسخ DR التلقائي كل 6 ساعات (`engine/dr/autoBackup.ts`)، ومصالحة TikTok كل 60 ثانية مع تحقّق من
تغيّر فعلي قبل الكتابة (`server.ts`).

**المسؤولية:** المالك (Claude) مشرف هندسي على مراقبة الحصص؛ OpenHands مسؤول عن تنفيذ الحمايات
فعلياً في الكود ولا يفترض حصة غير محدودة. **عند أي شك في اقتراب حصة من النفاد: التوقف والإبلاغ
الفوري قبل المتابعة، لا المخاطرة.**

### flush مركزي واحد يسمح بنوم Neon (2026-12-21، `engine/ops/periodicFlush.ts`)
كل كتابة/قراءة دورية تمرّ بموعد واحد كل 15 دقيقة (`FLUSH_INTERVAL_MS`) بدل مؤقّتات متفرقة: حصة
YouTube، نبضة الحياة، نتائج فحص الشاشات، **حالات المراقبين الثلاثة** (YouTube/Meta/Telegram)،
و**حالة العقل المركزي** (`STORAGE_KEY_CONTROL` كانت تُكتب عند ~90 ثانية من الإقلاع فتكسر الخمول).
الكتابات الحرجة (نشر/رد/قرار المالك/العتبة/تبدّل اليوم/الإغلاق/الدورة اليدوية) فورية. طابور
`PendingFlushQueue` (`engine/ops/pendingFlush.ts`) يحتفظ بالمعلّق عند فشل الكتابة (رمز 53000) ويعيده
في flush التالي، ويُفرَّغ عند الإغلاق. اختبار 24 ساعة بساعة وهمية ومخزن وهمي يسجّل كل لمسة باسم
مصدرها (`test:server-idle`، `engine/ops/serverIdleHarness.ts`): main = لمسة كل 5 د واستيقاظ 100%
و~182 CU-س/شهر؛ المركزي = لمسة كل 15 د واستيقاظ 33% و~61 CU-س/شهر. **قاعدة: أي مؤقّت < 15 دقيقة
يكتب/يقرأ القاعدة = مخالفة؛ إمّا flush مركزي أو في الذاكرة أو عند تغيّر فعلي فقط.**

## سياسة موديل Gemini (مهم — صُحّحت بعد تدقيق 2026-09-18)
- `engine/ai/models.ts` هو **المصدر الوحيد** لمعرّفات الموديلات. يوجد فحص يمنع ظهور أي معرّف `gemini-x.y` في أي ملف إنتاج آخر.
- موديل الإنتاج: `gemini-3.8-flash` (GA منذ 2026-09-02). المرشحات: 3.8 → 3.7 → 3.6 → 3.5 (كلها GA بدون تاريخ إيقاف معلن).
- **ممنوع** استخدام `gemini-2.0-flash` و`-001` و`-lite` و`-lite-001`: أُوقفت فعلياً في **2026-06-01**، وأي طلب بها يفشل حتماً.
- `gemini-2.5-flash` ما زال يعمل لكن مجدول للإيقاف في **2026-10-16**؛ يُقبل من البيئة مع تحذير فقط.
- موديل `GEMINI_MODEL` إن كان مُوقفاً أو غير صالح شكلياً **يُرفض تلقائياً** ولا يُمرَّر للمزود، ثم تُستخدم المرشحات الافتراضية — لذا قيمة بيئة قديمة لا يمكن أن تُعطّل المحرك.

### القاعدة التشخيصية (كانت مقلوبة سابقاً)
التقرير السابق ادّعى أن `gemini-3.8-flash` غير موجود وأنه سبب 503. **هذا خطأ**: الموديل حقيقي وGA.
السبب الحقيقي لعرض «503 / High Demand» كان سلوكاً في الكود القديم:
1. أخطاء الموديل/المفتاح كانت تُعرض للمستخدم كأنها ضغط مرتفع بدل تمييزها.
2. العميل كان يُنشأ في المتصفح بمفتاح `VITE_` غير موجود أصلاً، فكان الطلب يفشل دائماً.
3. `GEMINI_MODEL || "gemini-3.8-flash"` كان يُكتب في `generatedBy` بلا تحقق من نجاح المزود فعلياً.

لذلك: **HTTP 200 لا يعني أن Gemini نجح.** الحكم دائماً من `aiSource` (`provider` / `cache` / `fallback`)
مع `fallbackReason` الصريح (`auth_error` / `invalid_model` / `rate_limit` / `provider_error` / `timeout` / `quota_guard` / `provider_not_configured` / `circuit_open`).

## ملاحظات تشغيلية مهمة
- الإصدار الحالي `13.0.0`. إن كان `GEMINI_API_KEY` غير مضبوط، فالمحرك يعمل بالبديل الحتمي و`aiEnabled: false` — وهذا سلوك صحيح وليس خطأً.
- `/api/health` يعرض `geminiUsage.providerState` (configured / verifiedLive / verification) و`modelPolicy` وقاطع الدائرة.
- `/api/readiness` يفصل `applicationReady` عن `ai.providerReady`؛ **لا يُعلن المزود جاهزاً بمجرد وجود مفتاح**، بل يلزم تحقق حي.
- `POST /api/ai/verify-provider` (للمالك فقط) ينفّذ **طلباً حقيقياً واحداً فقط** لإثبات المفتاح+SDK+الموديل+الاستجابة، بلا retry وبلا cache. عند غياب المفتاح يعيد `NOT VERIFIED — GEMINI_API_KEY NOT AVAILABLE IN RUNTIME`.
- التحقق الحي **POST فقط**: أي طريقة أخرى تُرفض 405 صريحة قبل المصادقة؛ والمسار محصور بالمالك على الخادم (`requireOwner`) فلا يكفي إخفاء الزر في الواجهة. **مهلة التحقق ثابتة 30 ثانية** (`LIVE_VERIFY_TIMEOUT_MS`) ولا تُشتق من `AI_TIMEOUT_MS` القابل للضبط، والواجهة تستخدم 30 ثانية أيضاً (`GEMINI_VERIFY_TIMEOUT_MS`). إثبات الملكية على الخادم الفعلي في `engine/tests/acceptance.authz.real.test.ts` (401 بلا جلسة، 403 لغير المالك، 405 لـGET، ولا تسريب مفتاح).
- **التشخيص الأمين للفشل (صُحّح 2026-09-23)**: `verificationHintFor(info)` في `server.ts` يوجّه حسب فئة الخطأ الفعلية لا حسب تخمين ثابت. سابقاً كان كل فشل يعرض «راجع صلاحية GEMINI_API_KEY» حتى مع 503 (ضغط المزود) أو 429 (نفاد حصة الحساب)، فيُوهم المالك بعطل مفتاح غير موجود. الآن: `auth` وحدها توجّه للمفتاح، و`rate_limited` توجّه لحصة المزود/الفوترة، و`unavailable` لعطل المزود. `errorKind` و`hint` يظهران في استجابة `/api/ai/verify-provider` وكتلة `providerState` في `/api/health` (`verificationErrorKind`/`verificationHint`) والواجهة تعرض التوجيه تحت رسالة الفشل. اختبارات: `engine/tests/gemini.verification.test.ts` (مجموعة 3b/5b) و`final-audit` (`gemini-verify-accurate-hint`, `gemini-verify-errorKind-exposed`).
- كل مسارات `/api/social/manager/*` محمية بـ `authenticateToken` وتعيد 401 بدون جلسة.
- الحالة تُحفظ في ملف JSON على الخادم مع كتابة ذرّية ونسخ احتياطية يومية (7 أيام).
- اختبار الدخان `engine/tests/runtime.smoke.test.ts` يشغّل `dist/server.cjs` فعلياً، لذا شغّل `npm run build` قبله.
- **إرسال OTP بالبريد**: `POST /api/auth/request-owner-challenge` يولّد رمزاً من 6 أرقام (صالح 10 دقائق) ويرسله فعلاً إلى `OWNER_EMAIL` عبر Resend. الإعداد من البيئة فقط: `RESEND_API_KEY` و`RESEND_FROM_EMAIL`. إذا غاب المفتاح أو فشل الإرسال يُعاد خطأ صريح (لا ادعاء نجاح) ويُلغى الرمز المعلّق. لا يُسجَّل الرمز ولا يُعاد في JSON؛ السجل يحمل `owner_challenge_email_sent` أو `owner_challenge_email_failed` فقط. `GET /api/system/email-status` (للمالك) يعرض `configured` / `provider` / `fromConfigured` بلا أي سر. اختبار `engine/tests/owner.email.test.ts` يوجّه Resend إلى خادم وهمي محلي عبر `RESEND_BASE_URL` فلا يُرسل بريد حقيقي.
- **معاينة الجوال (اختياري)**: لتجربة الواجهة من متصفح الهاتف بدون Resend/Google، اضبط `GHARABI_PREVIEW_TOKEN` في بيئة الخادم (قيمة عشوائية قوية، لا تُكتب في Git). المسار `/api/auth/preview-login` يقبل **POST فقط** بالتوكن في الجسم (`{ token }`) فلا يظهر في سجلات الخادم ولا في محفوظات المتصفح؛ وأي توكن في سطر الطلب يُرفض بـ **400**. الواجهة تقرأ التوكن من مقطع الرابط `/#preview_token=...` حصراً (لا تقبل `?preview_token` لأنه يسرّب التوكن إلى سجلات الخادم) ثم تمسحه من الرابط فوراً، فيمنح رابطاً محفوظاً واحداً وصولاً دائماً بلا OTP. بدون ضبط المتغير يعيد المسار **404** كأنه غير موجود، والمقارنة بزمن ثابت (`timingSafeEqual`)، وحدّ 10 محاولات لكل IP كل 15 دقيقة، وتدوير التوكن يُبطل الجلسات الصادرة قبله. لا يُسجَّل التوكن ولا يُعاد في أي استجابة خطأ. اختبار `engine/tests/preview.login.test.ts` يثبت هذه الشروط.
- قبل أي commit: `npm run lint && npm run build && npm test && npm run final-audit`، ثم افحص عدم وجود أسرار أو ملفات مؤقتة.

## نمط الكود
- تعليقات عربية موجزة تشرح «لماذا» فقط، دون شرح ما يفعله الكود.
- الأنواع في `src/types/index.ts` يجب أن تطابق استجابات الخادم فعلياً؛ توجد فحوص عقد في `engine/tests/social.routes.test.ts` تكشف أي انحراف.
- واجهة المستخدم عربية RTL بتصميم لوحة التحكم الحالي (`bg-slate-900 border-slate-800 rounded-2xl`)؛ لا تُعد التصميم من الصفر.

## مراجع مختصرة (التفاصيل في السجل التاريخي)
- **إزالة وحدات المبيعات/النمو/التجاري/الرقمي** (2026-10-04): حُذفت من `engine/brain` لأنها خارج النطاق المعلن؛ لا تُعاد.
- **pollCount** مؤشر liveness تقني للمراقبين (عدد الدورات منذ الإقلاع)، لا مقياس تجاري.

## السجل التاريخي
كل أقسام الإصلاحات المؤرَّخة (سبتمبر–أكتوبر 2026: جذور الأعطال، قرارات المنصات، الدفعات) نُقلت كما هي إلى
`docs/history/AGENTS_HISTORY.md` — كان هذا الملف 750 كيلوبايت يُحمَّل كاملاً في كل جلسة وكيل فيُبطئها ويشتّتها.
ابحث هناك (grep) عند الحاجة لسبب قرار قديم؛ وهذا الملف يبقى للحالة الحالية والقواعد الملزمة فقط.
