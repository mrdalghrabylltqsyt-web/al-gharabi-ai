# المرحلة 0 — تشخيص فشل الحفظ 53000 ونسخة DR 500

تاريخ التقرير: 2026-12-19 · الفرع: `phase-0-diagnostics-and-damage-stop`

## الحكم الحالي

**السبب الجذري غير مثبت بعد.** لا أملك قراءة حيّة من قاعدة Neon في هذه البيئة، ولا يجوز أن أعلن سبباً بلا دليل. ما أُنجز هو **أداة إثبات**: كل فشل حفظ/نسخ صار يسجّل الرمز والرسالة والتفصيل والتلميح والخطورة والروتين وحجم الحالة والذاكرة، وصار للمالك مسار قياس يعيد أحجام `gharabi_state` والجدول والقاعدة.

## ما صار مسجّلاً عند كل فشل

سطر JSON واحد في سجل Render باسم `event: "storage_error"` يحمل:

| الحقل | لماذا |
|---|---|
| `code`, `message`, `detail`, `hint` | `53000` وحده لا يكفي؛ `detail` قد يقول `disk full` أو `out of memory` أو `too many connections`. |
| `severity`, `routine` | يميّز عطل القاعدة عن خطأ تطبيق/نسخ. |
| `key`, `stateBytes` | أي مفتاح فشل وحجم القيمة المسلسلة بالبايت. |
| `durationMs` | يميّز timeout/ضغطاً عن رفض فوري. |
| `rss`, `heapUsed`, `heapTotal`, `external` | يكشف ضغط ذاكرة Node قبل القاعدة (JSONB ضخم). |

كما يسجّل مسار النسخ `lastRunResult` و`lastError` وعمر آخر نجاح، و`/api/health` يعرض `attempted/succeeded/failed/written/failStreak/lastSuccessfulPersistAt`.

## الفرضيات

| # | الفرضية | الحالة | الدليل المطلوب |
|---|---|---|---|
| H1 | تجاوز حد التخزين (1 GB لكل مشروع في Neon Free، وقد يشمل WAL/تاريخ التغييرات) | **غير محسومة** | `pg_database_size(current_database())` + `pg_total_relation_size('gharabi_state')` + رسم Storage في لوحة Neon. إن كانت ≥ 1GB أو النمو اليومي يلامس الحد فهي مؤكدة. |
| H2 | استنفاد CU-hours (100 CU-ساعة/شهر لكل مشروع) | **غير محسومة** | لوحة Neon → Usage → Compute hours. أو `neonActualUsage` إن كان API مضبوطاً. لا تُستنتج من 53000 وحده. |
| H3 | ضغط ذاكرة Node بسبب JSONB كبير أثناء `JSON.stringify`/الكتابة | **غير محسومة** | `stateBytes` مقابل `rss/heapUsed` في سطر `storage_error`؛ إن اقترب `stateBytes` من `heapUsed` أو تكرر `heap out of memory` فهي مؤكدة. |
| H4 | عوامل أخرى: حد اتصالات pooler، `statement_timeout`، قفل، شبكة، أو فرع Neon خاطئ | **غير محسومة** | `detail/hint` في السطر الجديد + `pg_stat_activity` وقت الفشل + زمن `durationMs`. |

**ملاحظة تقوّي/تضعف الفرضيات:** فشل `/api/dr/backup` (500) — إن كان في مسار `dumpDatabase()` أي **قراءة** القاعدة — **يضعف** فرضية «تجاوز حد التخزين يمنع الكتابة» لأن القراءة لا تستهلك مساحة تخزين إضافية. لكنه **لا يستبعدها**: Neon قد يرفض القراءة أيضاً عند إيقاف الحوسبة/نفاد الحصة أو عند امتلاء WAL. لذلك تبقى H1 **غير محسومة** حتى تُقاس الأحجام وتُقرأ الحوسبة.

## استعلامات القياس (ينفّذها المالك في Neon SQL Editor)

الملف الكامل: `docs/diagnostics/neon-measurement.sql` (قراءة فقط). أهم الاستعلامات:

```sql
select pg_database_size(current_database()) as database_bytes;

select key,
       pg_column_size(value) as value_bytes,
       pg_total_relation_size('gharabi_state') as table_bytes
from gharabi_state
order by pg_column_size(value) desc
limit 15;

select relname, pg_total_relation_size(relid) as total_bytes
from pg_catalog.pg_statio_user_tables
order by total_bytes desc;
```

## ما يلزم لحسم السبب

1. نفّذ استعلامات `neon-measurement.sql` وأرسل الناتج (أرقام فقط، بلا أسرار).
2. أرسل سطر `storage_error` الأخير من Render (JSON كامل؛ لا يحوي سرّاً).
3. أرسل رسم Storage وCompute من لوحة Neon لنفس النافذة الزمنية.
4. عندها فقط يُكتب حكم: مؤكدة / مستبعدة / غير محسومة لكل فرضية.

## الثوابت الحالية ومصادرها

| الحد | القيمة | المصدر وتاريخ التحقق |
|---|---|---|
| Neon Free تخزين | 1 GB لكل مشروع، 20 GB لكل حساب | `engine/ops/freeTierUsage.ts` — توثيق Neon، 2026-12-14 |
| Neon Free حوسبة | 100 CU-ساعة/شهر لكل مشروع | نفس المصدر |
| Render Free | 750 ساعة/شهر لكل Workspace | `FREE_TIER_QUOTAS.renderWorkspaceMonthlyHours` |
| Drive | 15 GiB | `FREE_TIER_QUOTAS.driveStorageBytes` |

الرقم القديم 0.5 GiB في `docs/history/AGENTS_HISTORY.md` **تاريخي فقط** ولا يُستخدم في الكود؛ الكود الحالي يقرأ 1 GiB من `FREE_TIER_QUOTAS`.

## ملاحظة صدق

هذا التقرير لا يقول «أُصلح 53000». يقول: صار لدينا ما يكفي لتحديد سببه بدليل، وأُوقف الضرر (المرحلة 0-ب) حتى لا يتراكم نشر/رد فوق حفظ فاشل.
