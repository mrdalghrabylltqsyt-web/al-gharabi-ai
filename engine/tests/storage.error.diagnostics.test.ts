import { describeStorageError, formatStorageErrorLog, sanitizeDiagnosticText } from '../storage/errorDiagnostics';

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, detail = '') {
  if (ok) { passed += 1; console.log(`  ✓ ${name}`); }
  else { failed += 1; console.error(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`); }
}

console.log('\n▸ 1) 53000 لا يُختصر إلى الرمز وحده');
const error = Object.assign(new Error('could not extend file: No space left on device'), {
  code: '53000',
  severity: 'FATAL',
  detail: 'No space left on device',
  hint: 'Free up disk space or upgrade the project storage.',
  routine: 'pn_extension',
});
const diagnostics = describeStorageError(error, { routine: 'state_write', key: 'state', bytes: 12_345_678, durationMs: 987 });
const line = JSON.parse(formatStorageErrorLog(diagnostics, { routine: 'state_write', key: 'state', bytes: 12_345_678, durationMs: 987 }));
check('code محفوظ', line.code === '53000');
check('message محفوظة', String(line.message).includes('No space left'));
check('detail محفوظ', line.detail === 'No space left on device');
check('hint الأصلي محفوظ في pg', String(line.pg?.hint || '').includes('disk space'));
check('hint التشخيصي يذكر Neon', String(line.hint).includes('Neon'));
check('severity محفوظ', line.severity === 'critical' || line.severity === 'warning');
check('routine محفوظ', line.routine === 'state_write');
check('key محفوظ', line.key === 'state');
check('stateBytes محفوظ', line.stateBytes === 12_345_678);
check('durationMs محفوظ', line.durationMs === 987);
check('ذاكرة العملية معلنة', ['rss', 'heapUsed', 'heapTotal', 'external'].every((k) => typeof line[k] === 'number' && line[k] > 0));

console.log('\n▸ 2) لا سرّ في السطر');
const secretLine = formatStorageErrorLog(describeStorageError(new Error('connect postgres://user:pass@db.example.com/x failed'), { routine: 'state_write' }));
check('رابط القاعدة محجوب', !secretLine.includes('postgres://user:pass@db.example.com'));
check('السطر JSON صالح', (() => { try { JSON.parse(secretLine); return true; } catch { return false; } })());
check('التنقية تحجب JWT', sanitizeDiagnosticText('token eyJhbGciOiJIUzI1NiJ9abcdefghijklmnop.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signature123456') === 'token [redacted-jwt]');

console.log(`\n=== storage error diagnostics: ${passed} passed, ${failed} failed ===`);
if (failed) process.exit(1);
