/**
 * تحقق محلي لاستعادة القاعدة داخل نفس العملية (وضع الصيانة الآمن).
 *
 * يقلع Postgres مدمجاً (أداة تطوير فقط، ليست تبعية إنتاج ولا تُثبَّت في CI/Render)،
 * ثم يشغّل `engine/tests/safe.boot.recovery.integration.test.ts` على النسخة
 * المبنية `dist/server.cjs`. لا يُسجَّل أي سر: كلمة المرور عابرة وتُولَّد محلياً.
 *
 * الاستخدام:
 *   cd tools/local-verification && npm install
 *   cd ../.. && npm run build
 *   node tools/local-verification/verify-recovery.mjs
 */

import EmbeddedPostgres from 'embedded-postgres';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const REPO_ROOT = join(import.meta.dirname, '..', '..');
const PORT = 55540 + Math.floor(Math.random() * 50);
const password = crypto.randomBytes(12).toString('hex');
const user = 'postgres';
const dbName = 'gharabi_recovery_test';
const dataDir = mkdtempSync(join(tmpdir(), 'gharabi-recovery-pg-'));

if (!existsSync(join(REPO_ROOT, 'dist', 'server.cjs'))) {
  console.error('dist/server.cjs غير موجود — شغّل npm run build أولاً.');
  process.exit(1);
}

const db = new EmbeddedPostgres({ databaseDir: dataDir, user, password, port: PORT, persistent: false });

async function main() {
  await db.initialise();
  await db.start();
  await db.createDatabase(dbName);
  const url = `postgresql://${user}:${password}@127.0.0.1:${PORT}/${dbName}?sslmode=disable`;
  try {
    const res = spawnSync('npx', ['tsx', 'engine/tests/safe.boot.recovery.integration.test.ts'], {
      stdio: 'inherit',
      cwd: REPO_ROOT,
      env: { ...process.env, GHARABI_TEST_DATABASE_URL: url },
    });
    if (res.status !== 0) process.exitCode = res.status ?? 1;
  } finally {
    await db.stop().catch(() => { /* تجاهل */ });
    rmSync(dataDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('Embedded Postgres recovery harness crashed:', err?.message || err);
  process.exit(1);
});
