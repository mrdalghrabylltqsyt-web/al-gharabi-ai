-- قياسات تشخيص فشل الحفظ 53000 — تُنفَّذ في Neon SQL Editor (قراءة فقط).
-- الغرض: حسم الفرضيات: (1) تجاوز حد التخزين، (2) نفاد CU-hours،
-- (3) ضغط ذاكرة بسبب JSONB كبير، (4) سبب آخر.
-- لا تعدّل أي شيء. انسخ النتائج كما هي (بلا رابط اتصال أو أسرار).

-- 1) حجم القاعدة الكلي (يشمل الجداول والفهارس وتاريخ التغيير وفق خطة Neon).
SELECT
  current_database() AS database_name,
  pg_database_size(current_database()) AS database_bytes,
  pg_size_pretty(pg_database_size(current_database())) AS database_pretty;

-- 2) أكبر 15 مفتاحاً في gharabi_state (الحجم المضغوط داخل الصف + النص المنطقي).
SELECT
  key,
  pg_column_size(value) AS compressed_bytes,
  octet_length(value::text) AS text_bytes,
  pg_size_pretty(pg_column_size(value)::bigint) AS compressed_pretty,
  updated_at
FROM gharabi_state
ORDER BY pg_column_size(value) DESC, key ASC
LIMIT 15;

-- 3) مجموع أحجام القيم وعدد الصفوف (هل المشكلة في مفتاح واحد أم في العدد؟).
SELECT
  count(*) AS row_count,
  COALESCE(sum(pg_column_size(value)), 0) AS payload_compressed_bytes,
  COALESCE(sum(octet_length(value::text)), 0) AS payload_text_bytes
FROM gharabi_state;

-- 4) حجم جدول gharabi_state الكلي: heap + TOAST + الفهارس.
SELECT
  pg_total_relation_size('gharabi_state') AS total_bytes,
  pg_size_pretty(pg_total_relation_size('gharabi_state')) AS total_pretty,
  pg_relation_size('gharabi_state') AS heap_bytes,
  pg_size_pretty(pg_relation_size('gharabi_state')) AS heap_pretty,
  pg_indexes_size('gharabi_state') AS index_bytes,
  pg_size_pretty(pg_indexes_size('gharabi_state')) AS index_pretty;

-- 5) حجم جدول منع التكرار (قد ينمو بلا حد إن لم تُنظَّف السجلات القديمة).
SELECT
  pg_total_relation_size('gharabi_idempotency') AS total_bytes,
  pg_size_pretty(pg_total_relation_size('gharabi_idempotency')) AS total_pretty,
  (SELECT count(*) FROM gharabi_idempotency) AS row_count;

-- 6) كل الجداول مرتّبة بالحجم (يكشف جدولاً غير متوقع يستهلك المساحة).
SELECT
  schemaname,
  relname AS table_name,
  pg_total_relation_size(relid) AS total_bytes,
  pg_size_pretty(pg_total_relation_size(relid)) AS total_pretty,
  n_live_tup AS live_rows
FROM pg_stat_user_tables
ORDER BY pg_total_relation_size(relid) DESC;

-- 7) الفهارس المرتّبة بالحجم (فهرس ضخم قد يضاعف المساحة).
SELECT
  schemaname,
  relname AS table_name,
  indexrelname AS index_name,
  pg_relation_size(indexrelid) AS index_bytes,
  pg_size_pretty(pg_relation_size(indexrelid)) AS index_pretty
FROM pg_stat_user_indexes
ORDER BY pg_relation_size(indexrelid) DESC
LIMIT 20;

-- 8) عمر أقدم/أحدث صف في gharabi_state (هل اللقطة القديمة تُعاد كتابتها كل مرة؟).
SELECT
  min(updated_at) AS oldest_update,
  max(updated_at) AS newest_update,
  now() - max(updated_at) AS age_of_newest_write
FROM gharabi_state;

-- 9) إعدادات مرتبطة بالذاكرة/الموارد (للفرضية 3: ضغط ذاكرة).
SELECT name, setting, unit
FROM pg_settings
WHERE name IN ('work_mem', 'maintenance_work_mem', 'shared_buffers', 'max_connections', 'statement_timeout')
ORDER BY name;

-- 10) حدود Neon Free الموثّقة (2026-12-14): 1 GB تخزين/مشروع و20 GB/حساب،
--     و100 CU-hours/مشروع شهرياً. قارن database_bytes بالحد الأول.
-- 11) ملاحظة عن CU-hours: لا يُقرأ من SQL. اقرأه من Neon Console:
--     Project → Consumption / Billing → Compute hours هذا الشهر.
--     الحد الموثّق (2026-12-14): 100 CU-hours لكل مشروع شهرياً.
--     إن ظهرت الحوسبة موقوفة/معلّقة فهذا سبب مستقل عن امتلاء التخزين.
