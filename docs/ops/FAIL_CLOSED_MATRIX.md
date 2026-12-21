# مصفوفة fail-closed للعمليات الخارجية

تاريخ: 2026-12-19 · الفرع: `phase-0-diagnostics-and-damage-stop`

## القاعدة

| الحالة | القراءة (GET) | التلقائي (نشر/رد/مهمة) | اليدوي (زر المالك) |
|---|---|---|---|
| الخزن غير جاهز أو `healthy=false` | مسموح | **محجوب 503** `STORAGE_WRITE_UNAVAILABLE` | **محجوب 503** — لا حجز idempotency موثوق |
| `failStreak>0` (فشل حفظ) | مسموح | **محجوب 503** فوراً بلا محاولة إضافية | يُحاول أولاً `persistCriticalNowStrict()`؛ إن نجح يُسمح، وإن فشل **محجوب 503** `manual_persist_failed` |
| الحفظ سليم | مسموح | مسموح بعد حجز idempotency | مسموح بعد حجز idempotency |
| تعذّر حجز idempotency (`backend_unavailable`) | مسموح | **محجوب 503** `IDEMPOTENCY_BACKEND_UNAVAILABLE` | **محجوب 503** نفسه |
| تثبيت الحالة اليدوي تجاوز 50 ث | مسموح | — | **محجوب 503** `manual_persist_timeout` |

القراءة لا تمر ببوابة `beginExternalOperation` إطلاقاً؛ لذلك تبقى `/healthz` و`/api/health` (قراءة) ولوحات التشخيص متاحة أثناء عطل الكتابة.

## تصنيف المسارات

| العملية | المسار/المصدر | النمط |
|---|---|---|
| نشر مهمة معتمدة | `executeApprovedJob` | تلقائي |
| نشر محتوى آلي (YouTube queue auto) | `autoExecuteContentItem` | تلقائي |
| إعادة محاولة حصة YouTube | `retryPendingYouTubeContent` | تلقائي |
| نشر العقول الستة | `sixAgentAudit` → `executePlatformPublish` | تلقائي |
| رد المراقب (YouTube/Meta/Telegram/Threads) | `watcher` | تلقائي |
| رد العقل التجاري | `commercial-brain` | تلقائي |
| نشر `/api/platforms/:platform/publish` | زر المالك | يدوي |
| نشر `/api/platforms/youtube/publish` | زر المالك | يدوي |
| نشر `/api/workspace/content/:id/publish` | زر المالك | يدوي |
| قرار محتوى YouTube (نشر/جدولة) | زر المالك | يدوي |
| ردود `/api/platforms/{facebook,instagram,telegram,youtube}/reply` | زر المالك | يدوي |
| قرار الردود الجاهزة `/api/commercial/approvals/:id/decision` | زر المالك | يدوي |
| «أرسل كل الجاهز» `/api/commercial/approvals/bulk` | زر المالك | يدوي |

## لماذا لا يُسمح لليدوي بالمرور فوق حفظ فاشل بلا إثبات؟

الإجراء اليدوي يُنفَّذ فقط بعد نجاح كتابة حالة كاملة (`persistCriticalNowStrict`). هذا يضمن أن سجل الموافقة/الرد ونتيجة العملية ستصمد بعد restart. إن فشلت الكتابة، لا نُرسل ثم نكتشف أن السجل ضاع؛ نُوقف الإرسال ونعيد 503 برسالة تشرح السبب.

## الأدلة والاختبارات

- `engine/ops/failClosedPolicy.ts` — القرار الحتمي القابل للاختبار.
- `engine/tests/fail.closed.policy.test.ts` — كل حالات الجدول أعلاه.
- `engine/tests/health.liveness.test.ts` — `/healthz` يبقى 200 مع فشل تخزين حقيقي، و`/api/health` يسقط 503.
- `engine/social/idempotencyStore.ts` — `backend_unavailable` لا يُفسَّر كإذن.
- `final-audit.mjs` — فحوص `fail-closed-policy-module` و`healthz-liveness-route`.
