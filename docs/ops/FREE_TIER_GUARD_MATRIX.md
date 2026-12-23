# مصفوفة الحصص والحرّاس — كل خدمة وحدّها الرسمي وحالتها

**القاعدة:** لا تُعتبر أي حصة «سليمة» إن لم تُقس. غير المقاس يُعلن «غير مقاس»
صراحةً. الأسطر المرجعية بتاريخ هذا الفرع (`phase-0c-neon-cycle-budget`).

## الجدول

| # | الخدمة / الحصة | الحدّ الرسمي | المصدر الرسمي | الحارس (ملف:سطر) | عند الحد | مقاسة؟ |
|---|---|---|---|---|---|---|
| 1 | **Neon Launch — حوسبة** | **7$ / دورة فوترة** (0.106$/CU-ساعة على 0.25 CU ⇒ 66 CU-ساعة؛ الدورة الأولى 21 ديسمبر → 1 يناير = 23 CU-ساعة) | <https://neon.com/docs/introduction/plans> | `engine/ops/neonBudget.ts`؛ `server.ts:1633` | 60/80 تنبيه؛ 90 تقليل غير الحرج + استقبال ×2؛ 95 إيقاف الدوري غير الضروري + استقبال ×4 (لا يتوقف) | **measured** من Neon API؛ بلا اعتماد = «غير مقاس» |
| 2 | **Neon Launch — تخزين** | 0.35$ / GB-شهر (لا سقف مجاني على Launch) | <https://neon.com/docs/introduction/plans> | قراءة فقط: `engine/storage/adapter.ts:499` و`server.ts:17374` | تُفوتر ولا تُحجب؛ لا خفض تلقائي | **measured** عند تشغيل `sizeReport`؛ لا حارس إنفاق |
| 3 | **Neon Launch — نقل الشبكة** | Launch: حسب الاستخدام (Free: 5GB/مشروع/شهر) | <https://neon.com/docs/introduction/plans> | مؤشر: `engine/ops/freeTierUsage.ts:204` | يُفوتر؛ لا حجب | **estimated** من الصادر الداخلي؛ لا حارس صلب |
| 4 | **Render Web Service** | 750 ساعة/شهر لكل Workspace (لا ترحيل) | <https://render.com/docs/free> | `engine/ops/freeTierUsage.ts:323`؛ نافذة keep-alive: `.github/workflows/keep-alive.yml:28` | Render تعلّق الخدمات المجانية حتى الشهر التالي | **estimated** (ساعات العملية + هامش مركز الاستعادة) |
| 5 | **Google Drive — مساحة** | 15 GB لكل حساب (مشتركة مع Gmail/Photos) | <https://support.google.com/drive/answer/9312312> | `engine/ops/freeTierUsage.ts:165` | فشل الرفع (storageQuotaExceeded) | **measured** بعد قراءة حيّة؛ وإلا **estimated** |
| 6 | **Google Drive API** | 1,000,000 وحدة/يوم/مشروع + 10,000 طلب/يوم (Standard Tier) | <https://developers.google.com/workspace/drive/api/guides/quotas> | `engine/ops/freeTierUsage.ts:36` و`:356` | 403 `rateLimitExceeded`؛ النسخة تفشل | **measured لنداءاتنا فقط**؛ لا حارس صلب |
| 7 | **YouTube Data API** | 10,000 وحدة/يوم (افتراضي) | <https://developers.google.com/youtube/v3/getting-started#quota> | `server.ts:19502` و`:8875`؛ `engine/social/quotaRetry.ts:96` | 403 `quotaExceeded`؛ جدولة إعادة محاولة + احتياطي نشر | **measured** داخلياً |
| 8 | **Gemini API** | RPM/RPD لكل موديل على الطبقة المجانية | <https://ai.google.dev/gemini-api/docs/rate-limits> | `engine/ai/quotaPolicy.ts:61`؛ `engine/ai/firewall.ts` | 429؛ المحرك يعيد بديلاً حتمياً (لا 503) | **measured** داخلياً (40/يوم افتراضياً، سقف آمن 120) |
| 9 | **GitHub Actions** | عام: مجاني؛ خاص: 2,000 دقيقة/شهر (GitHub Free) | <https://docs.github.com/en/billing/concepts/product-billing/github-actions> | نافذة keep-alive فقط: `.github/workflows/keep-alive.yml:28` | تتوقف الـworkflows عند نفاد الحصة | **غير مقاس**؛ لا حارس استهلاك |
| 10 | **Netlify** | خطة Free: حصة نقل/دقائق بناء شهرية | <https://www.netlify.com/pricing/> | **لا حارس** | إيقاف/تجاوز حسب الخطة | **غير مقاس** |
| 11 | **Resend (بريد OTP)** | Free: 3,000/شهر و100/يوم | <https://resend.com/pricing> | **لا عدّاد** (فقط فشل صريح عند الرفض) | 429/رفض؛ OTP يفشل صراحةً | **غير مقاس** |
| 12 | **Telegram Bot API** | مجاني؛ ~30 رسالة/ثانية | <https://core.telegram.org/bots/faq#broadcasting-to-users> | **لا حارس** | 429 مع `retry_after` | **غير مقاس** |
| 13 | **Meta Graph API** | حدود لكل تطبيق/صفحة (rate limiting) | <https://developers.facebook.com/docs/graph-api/overview/rate-limiting> | **لا حارس** | أخطاء 613/4؛ إعادة محاولة يدوية | **غير مقاس** |
| 14 | **TikTok API** | مجاني؛ يخضع لتدقيق التطبيق | <https://developers.tiktok.com/doc/tiktok-api-v2-rate-limit> | **لا حارس** | أخطاء 429/5xx؛ لا تعليقات رسمية | **غير مقاس** |
| 15 | **Google Business / WhatsApp / Instagram / Threads** | غير مربوطة حالياً | — | — | تظهر «غير متصل» بصدق | **غير مقاس** (غير مستهلكة) |

## ما ليس له حارس (إفصاح صريح)

0. **قراءة `/api/health` ليست ميزانية:** كتلة `freeTierUsage.quotas` تعرض ثوابت الخطة
   **المجانية** (`neonMonthlyComputeCuHours: 100`، `neonMonthlyTransferBytes: 5GiB`)
   كمرجع تاريخي، وليست ميزانية Launch النشطة. الميزانية النشطة (66 CU-ساعة / 7$) في
   `GET /api/owner/neon-budget` فقط. لا تُقرأ 100 كحدّ حالي.

1. **سقف إنفاق مزوّد Neon:** الحارس تطبيقي فقط. لا يوجد `spend cap` مضبوط في لوحة
   Neon في هذا الفرع. إذا أبقى الوارد المتصل الحوسبة صاحية 24/7، يمكن تجاوز 7$
   (اختبار `test:neon-cycle-budget` يثبت ذلك: 19.71$ عند 480 رسالة/يوم).
2. **تخزين Neon ونقله:** ليسا داخل 66 CU-ساعة. لا خفض/حجب تلقائي.
3. **Render bandwidth** (100GB/شهر على Free) غير مقاس؛ المؤشر يغطي ساعات التشغيل فقط.
4. **GitHub Actions / Netlify / Resend / Telegram / Meta / TikTok:** لا عدّاد استهلاك
   ولا حارس؛ الاعتماد على رفض المزوّد الصريح.
5. **Drive API:** لا حارس صلب؛ المؤشر يقيس نداءاتنا فقط، وقد تفشل النسخة عند الحد.
6. **Gemini:** الحارس داخلي (40/يوم) وليس قياساً لحظياً من Google؛ قد يختلف عن
   لوحة المزوّد.
7. **عند 95% (إيقاف الدوري غير الضروري):** **استقبال تعليقات/رسائل الزبائن لا
   يتوقف**؛ مراقبو YouTube/Meta/Telegram يستمرون بإيقاع أبطأ ×4 (`inboundReceptionAllowed`
   + `ingestIntervalMultiplier`). يتوقف حارس الرموز الدوري وملخّص بريد المالك، لكن
   التجديد يعمل **مرة عند إغلاق النافذة اليومي** (`runTokenKeeper('window_close')`)
   قبل النوم، فالرموز قصيرة العمر لا تنتهي ليلاً. تنبيه Telegram الفوري يصل عند
   تسجيل التنبيه. إذا استمر 95% أياماً فقد تحتاج منصة إعادة ربط. هذا مقصود لحماية
   السقف، ويُعلن للمالك في التنبيه.

## ما هو محمي فعلاً

- **Neon compute:** 60/80 تنبيه، 90 تقليل + استقبال ×2، 95 إيقاف الدوري غير الضروري + استقبال ×4 (لا يتوقف).
- **YouTube:** احتياطي نشر + إيقاع يوم المحيط الهادئ + إعادة محاولة عند الحصة.
- **Gemini:** سقف يومي + حماية الطبقة المجانية + بديل حتمي.
- **Render:** نافذة 16 ساعة (08:00–24:00 بغداد) + نبضة keep-alive محدودة.
- **Drive:** مؤشرات مساحة/API (عرض/تنبيه) بلا حجب.
- **مؤقّتات DR (مطابقة/نسخة):** لا تبدأ خارج نافذة العمل؛ المطابقة تُؤجَّل عند 90%+ والنسخة المجدولة عند 95%.

## كيف تتحقق

```bash
npm run test:neon-budget          # 66 فحصاً
npm run test:neon-cycle-budget    # 22 فحصاً (30/31 يوماً)
npm run test:night-wake-audit     # 28 فحصاً (كل setInterval مصنّف)
npm run test:free-tier-hardening
npm run test:youtube-quota
npm run test:gemini-quota-policy
```
