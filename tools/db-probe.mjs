#!/usr/bin/env node
/**
 * فحص اتصال قاعدة Neon — **قراءة فقط**.
 *
 * يشغّل SELECT 1 ثم حجم القاعدة وحجم جدول gharabi_state وأكبر 10 مفاتيح.
 * لا يكتب شيئاً، ولا يطبع رابط الاتصال أبداً (ولا كلمة مروره)، ويُنقّي أي
 * رسالة خطأ قبل عرضها. للتشخيص فقط؛ لا يُستخدم في مسار الإقلاع.
 *
 * التشغيل:
 *   DATABASE_URL='postgresql://...' node tools/db-probe.mjs
 *   node tools/db-probe.mjs            # يقرأ DATABASE_URL من البيئة
 *
 * رموز الخروج: 0 نجاح، 1 فشل اتصال/استعلام، 2 رابط غير مضبوط.
 */

import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

const MAX_TEXT = 700;
const SECRET_PATTERNS = [
  [/postgres(?:ql)?:\/\/[^\s"']+/gi, '[redacted-connection-string]'],
  [/\bpassword\s*=\s*[^\s"']+/gi, 'password=[redacted]'],
  [/\b(api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|authorization|bearer)\b\s*[:=]\s*[^\s,;"']+/gi, '$1=[redacted]'],
  [/\beyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, '[redacted-jwt]'],
];

function sanitize(value) {
  if (value == null) return null;
  let text = String(value);
  for (const [pattern, replacement] of SECRET_PATTERNS) text = text.replace(pattern, replacement);
  text = text.replace(/\s+/g, ' ').trim();
  return text ? text.slice(0, MAX_TEXT) : null;
}

function targetOf(connectionString) {
  try {
    const url = new URL(connectionString.replace(/^postgres(ql)?:/i, 'postgres:'));
    const host = url.hostname;
    return {
      host,
      port: url.port || null,
      database: decodeURIComponent(url.pathname.replace(/^\//, '')) || null,
      pooled: /-pooler|pgbouncer/i.test(host),
    };
  } catch {
    return null;
  }
}

function formatBytes(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n < 0) return 'غير معروف';
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(2)} MB`;
  return `${(n / 1024 ** 3).toFixed(3)} GB`;
}

function fail(error, stage) {
  const code = sanitize(error?.code || error?.name || 'unknown');
  const message = sanitize(error?.message || error);
  const detail = sanitize(error?.detail);
  const hint = sanitize(error?.hint);
  console.error(`\n✗ فشل ${stage}`);
  console.error(`  code:    ${code || '—'}`);
  console.error(`  message: ${message || '—'}`);
  if (detail) console.error(`  detail:  ${detail}`);
  if (hint) console.error(`  hint:    ${hint}`);
  console.error('\nلم يُنفَّذ أي كتابة. لا تنسخ رابط الاتصال إلى أي محادثة أو ملف.');
}

async function main() {
  const connectionString = (process.env.GHARABI_PROBE_DATABASE_URL || process.env.DATABASE_URL || '').trim();
  if (!connectionString) {
    console.error('✗ لم يُضبط رابط القاعدة. مرّر DATABASE_URL في البيئة (أو GHARABI_PROBE_DATABASE_URL).');
    console.error('  مثال: DATABASE_URL=\'postgresql://...\' node tools/db-probe.mjs');
    process.exitCode = 2;
    return;
  }

  const target = targetOf(connectionString);
  console.log('▸ فحص اتصال قاعدة البيانات (قراءة فقط)');
  if (target) {
    console.log(`  host:     ${target.host}${target.port ? `:${target.port}` : ''}`);
    console.log(`  database: ${target.database || '—'}`);
    console.log(`  pooled:   ${target.pooled ? 'نعم (Neon pooler)' : 'لا — نقطة مباشرة'}`);
    if (!target.pooled) {
      console.log('  ملاحظة: على Render تُفضَّل النقطة المجمّعة (-pooler) لتفادي 53000/53300 أثناء تعايش نسختين.');
    }
  }

  let pg;
  try {
    pg = require('pg');
  } catch {
    console.error('✗ حزمة pg غير مثبّتة. شغّل npm install أولاً.');
    process.exitCode = 1;
    return;
  }

  const { Client } = pg;
  const client = new Client({
    connectionString,
    connectionTimeoutMillis: 15_000,
    query_timeout: 30_000,
    statement_timeout: 30_000,
    application_name: 'gharabi-db-probe',
  });

  try {
    await client.connect();
    const ping = await client.query('SELECT 1 AS ok');
    console.log(`\n✓ SELECT 1 نجح (${ping.rows?.[0]?.ok === 1 ? 'ok=1' : 'استجابة'}).`);

    const size = await client.query('SELECT pg_database_size(current_database())::bigint AS bytes');
    console.log(`  حجم القاعدة: ${formatBytes(size.rows?.[0]?.bytes)}`);

    const table = await client.query("SELECT to_regclass('public.gharabi_state') AS name");
    if (!table.rows?.[0]?.name) {
      console.log('\n⚠ جدول gharabi_state غير موجود بعد (قاعدة جديدة أو مخطط مختلف).');
      return;
    }

    const tableSize = await client.query("SELECT pg_total_relation_size('public.gharabi_state')::bigint AS bytes");
    console.log(`  حجم جدول gharabi_state (مع الفهارس): ${formatBytes(tableSize.rows?.[0]?.bytes)}`);

    const count = await client.query('SELECT count(*)::int AS n FROM gharabi_state');
    console.log(`  عدد المفاتيح: ${count.rows?.[0]?.n ?? 'غير معروف'}`);

    const top = await client.query(
      `SELECT key,
              pg_column_size(value)::bigint AS bytes,
              updated_at
         FROM gharabi_state
        ORDER BY pg_column_size(value) DESC
        LIMIT 10`,
    );
    if (!top.rows?.length) {
      console.log('  لا مفاتيح لعرضها.');
      return;
    }
    console.log('\n  أكبر 10 مفاتيح (الحجم + آخر تحديث):');
    for (const row of top.rows) {
      const at = row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at || '—');
      console.log(`   - ${String(row.key).slice(0, 60).padEnd(30)} ${formatBytes(row.bytes).padStart(10)}   ${at}`);
    }
    console.log('\n✓ الفحص انتهى بنجاح. لم تُكتب أي بيانات.');
  } catch (error) {
    fail(error, 'الاتصال/الاستعلام');
    process.exitCode = 1;
  } finally {
    try { await client.end(); } catch { /* تجاهل */ }
  }
}

await main();
