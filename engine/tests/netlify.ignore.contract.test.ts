/**
 * عقد أمر `ignore` في Netlify — انحدار Issue #244 (النشر الإنتاجي يفشل والمعاينة تنجح).
 *
 * السبب الجذري المُثبت: أمر `ignore` القديم كان `git diff --quiet` مباشرةً. عند
 * مرجع `CACHED_COMMIT_REF` غير موجود في النسخة السطحية (آخر نشر إنتاجي ناجح قديم)
 * يخرج git بـ**128** لا 0/1، فيُسقط Netlify النشر الإنتاجي سريعاً بلا سجل بناء،
 * بينما تنجح المعاينات لأن مرجعها commit أساس الـPR حاضر.
 *
 * الاختبار يثبت سلوكياً أن الأمر الجديد لا يخرج إلا 0 (تخطٍّ) أو 1 (بناء):
 *  - تغيّر خارج ملفات الواجهة ⇒ 0 (تخطٍّ، توفير رصيد البناء).
 *  - تغيّر داخل src ⇒ 1 (بناء).
 *  - مرجع مفقود/فارغ/نفس الـcommit ⇒ 1 (بناء) ولا 128 أبداً.
 */

import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let passed = 0;
const failures: string[] = [];
function check(name: string, condition: boolean, detail = ''): void {
  if (condition) passed += 1;
  else failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
}

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

/** يشغّل أمر ignore كما يشغّله Netlify (Bash + متغيّرات Git) ويعيد رمز الخروج. */
function runIgnore(cmd: string, cwd: string, cached: string, commit: string): number {
  // بيئة صريحة محدودة (لا وراثة process.env كاملة) — التزاماً بفحص عزل الاختبارات.
  const env = {
    PATH: process.env.PATH || '/usr/bin:/bin',
    HOME: cwd,
    LANG: 'C',
    CACHED_COMMIT_REF: cached,
    COMMIT_REF: commit,
  };
  try {
    execFileSync('bash', ['-c', cmd], {
      cwd,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return 0;
  } catch (e: any) {
    return typeof e?.status === 'number' ? e.status : -1;
  }
}

const toml = readFileSync('netlify.toml', 'utf8');
const match = /^\s*ignore\s*=\s*"((?:[^"\\]|\\.)*)"/m.exec(toml);
const rawIgnore = match ? match[1] : '';
// فكّ تهريب TOML لعلامات التنصيص ليصبح الأمر الجاهز لـBash.
const ignoreCmd = rawIgnore.replace(/\\"/g, '"').replace(/\\\\/g, '\\');

// ── 1) ثوابت النص: العقد معلن في الملف ───────────────────────────────────────
check('netlify.toml يعلن أمر ignore', !!match);
check('لا يخرج أمر ignore إلا 0/1: يحرس غياب CACHED_COMMIT_REF', /\[ -z "\$CACHED_COMMIT_REF" \]/.test(ignoreCmd));
check('إعادة النشر اليدوية لنفس الـcommit تُبني (لا تخطّي)', /"\$CACHED_COMMIT_REF" = "\$COMMIT_REF"/.test(ignoreCmd));
check('git diff لا يُسرّب خطأ المرجع إلى stderr', /git diff --quiet[\s\S]*2>\/dev\/null/.test(ignoreCmd));
check('الأمر يترجم رمز git إلى 0/1 صراحةً', /rc=\$\?/.test(ignoreCmd) && /exit 1/.test(ignoreCmd));
check('الأمر لا ينتهي بـgit diff عارٍ (السبب الجذري القديم)', !/^\s*git diff --quiet [^;]*$/.test(ignoreCmd.trim()));

// ── 2) سلوك حقيقي: مستودع git مؤقت يطابق مسارات أمر ignore ────────────────────
const dir = mkdtempSync(join(tmpdir(), 'netlify-ignore-test-'));
try {
  git(dir, ['init', '-q']);
  git(dir, ['config', 'user.email', 'test@example.com']);
  git(dir, ['config', 'user.name', 'Test']);
  mkdirSync(join(dir, 'src'), { recursive: true });
  writeFileSync(join(dir, 'src', 'app.js'), 'console.log(1)\n');
  writeFileSync(join(dir, 'README.md'), 'v1\n');
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-q', '-m', 'c1']);
  const c1 = git(dir, ['rev-parse', 'HEAD']);

  // c2: تغيير خارج ملفات الواجهة فقط ⇒ تخطٍّ (0)
  writeFileSync(join(dir, 'README.md'), 'v2\n');
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-q', '-m', 'c2']);
  const c2 = git(dir, ['rev-parse', 'HEAD']);
  const skipRc = runIgnore(ignoreCmd, dir, c1, c2);
  check('تغيّر خارج الواجهة ⇒ 0 (تخطٍّ)', skipRc === 0, `rc=${skipRc}`);

  // c3: تغيير داخل src ⇒ بناء (1)
  writeFileSync(join(dir, 'src', 'app.js'), 'console.log(2)\n');
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-q', '-m', 'c3']);
  const c3 = git(dir, ['rev-parse', 'HEAD']);
  const buildRc = runIgnore(ignoreCmd, dir, c2, c3);
  check('تغيّر داخل src ⇒ 1 (بناء)', buildRc === 1, `rc=${buildRc}`);

  // مرجع مفقود (يحاكي آخر نشر إنتاجي لم يُجلب) ⇒ بناء (1) ولا 128
  const missingRc = runIgnore(ignoreCmd, dir, 'deadbeefdeadbeefdeadbeefdeadbeefdeadbeef', c3);
  check('مرجع CACHED مفقود ⇒ 1 (بناء) لا 128', missingRc === 1, `rc=${missingRc}`);

  // مرجع فارغ (أول نشر) ⇒ بناء (1)
  const emptyRc = runIgnore(ignoreCmd, dir, '', c3);
  check('مرجع CACHED فارغ ⇒ 1 (بناء)', emptyRc === 1, `rc=${emptyRc}`);

  // نفس الـcommit (إعادة نشر يدوية) ⇒ بناء (1)
  const sameRc = runIgnore(ignoreCmd, dir, c3, c3);
  check('نفس الـcommit (إعادة نشر يدوية) ⇒ 1 (بناء)', sameRc === 1, `rc=${sameRc}`);

  // كل النتائج داخل العقد 0/1 حصراً
  for (const [label, rc] of [['skip', skipRc], ['build', buildRc], ['missing', missingRc], ['empty', emptyRc], ['same', sameRc]] as const) {
    check(`نتيجة ${label} ضمن {0,1} (لا خطأ Netlify)`, rc === 0 || rc === 1, `rc=${rc}`);
  }
} finally {
  try { rmSync(dir, { recursive: true, force: true }); } catch {}
}

console.log('\n' + '='.repeat(60));
if (failures.length) {
  console.error(`FAILED: ${failures.length} / ${passed + failures.length}`);
  for (const f of failures) console.error(`  ✗ ${f}`);
  process.exitCode = 1;
} else {
  console.log(`PASSED: ${passed} netlify ignore-contract checks`);
}
