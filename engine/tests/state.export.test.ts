/**
 * اختبار تنقية تصدير الحالة الطارئ: لا سرّ ولا توكن ولا كلمة مرور ولا معرّف
 * جلسة صالح. الحقول التقنية (الحالة/العدّادات/البريد/الدور) تبقى للتشخيص.
 */

import { Writable } from 'node:stream';
import { gunzipSync } from 'node:zlib';
import { EXPORT_REDACTED, STATE_EXPORT_MAX_BYTES, buildStateExportSnapshot, estimateStateExportBytes, sanitizeStateForExport, streamStateExport } from '../storage/stateExport';

let passed = 0;
const failures: string[] = [];
function check(name: string, condition: boolean, detail = ''): void {
  if (condition) passed += 1;
  else failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
}
function contains(value: unknown, needle: string): boolean {
  return JSON.stringify(value).includes(needle);
}

const CANARIES = {
  accessToken: 'ACCESS_TOKEN_CANARY_123456',
  refreshToken: 'REFRESH_TOKEN_CANARY_123456',
  passwordHash: 'PASSWORD_HASH_CANARY_123456',
  salt: 'SALT_CANARY_123456',
  sid: 'SESSION_SID_CANARY_123456',
  apiKey: 'API_KEY_CANARY_123456',
  jwt: 'JWT_CANARY_123456',
  connection: 'postgresql://user:password_canary@example.neon.tech/db',
  providerToken: 'PROVIDER_TOKEN_CANARY_123456',
};

const state = {
  schemaVersion: 1,
  users: [{ id: 'u1', email: 'owner@example.com', role: 'owner', passwordHash: CANARIES.passwordHash, salt: CANARIES.salt }],
  revokedSessions: [{ sid: CANARIES.sid, exp: Date.now() + 60_000 }],
  platformConnections: [{ platform: 'youtube', status: 'connected', accessToken: CANARIES.accessToken, refreshToken: CANARIES.refreshToken, apiKey: CANARIES.apiKey }],
  workspace: {
    providerTokens: { youtube: CANARIES.providerToken },
    products: [{ id: 'p1', name: 'منتج آمن' }],
    socialComments: [{ id: 'c1', text: 'تعليق زبون مشروع' }],
    debug: { connection: CANARIES.connection, jwt: CANARIES.jwt },
  },
};

const clean = sanitizeStateForExport(state) as any;
const serialized = JSON.stringify(clean);

console.log('\n▸ 1) لا أسرار ولا توكنات ولا جلسات');
check('accessToken محجوب', !contains(clean, CANARIES.accessToken));
check('refreshToken محجوب', !contains(clean, CANARIES.refreshToken));
check('passwordHash محجوب', !contains(clean, CANARIES.passwordHash));
check('salt محجوب', !contains(clean, CANARIES.salt));
check('sid محجوب', !contains(clean, CANARIES.sid));
check('apiKey محجوب', !contains(clean, CANARIES.apiKey));
check('JWT محجوب', !contains(clean, CANARIES.jwt));
check('رابط اتصال القاعدة محجوب', !contains(clean, CANARIES.connection));
check('providerTokens محجوب', !contains(clean, CANARIES.providerToken));
check('كل الحقول الحساسة استُبدلت بنص ثابت', serialized.includes(EXPORT_REDACTED));

console.log('\n▸ 2) البنية التقنية تبقى للتشخيص');
check('البريد والدور يبقيان', clean.users[0].email === 'owner@example.com' && clean.users[0].role === 'owner');
check('المنتج يبقى', clean.workspace.products[0].name === 'منتج آمن');
check('نص التعليق يبقى', clean.workspace.socialComments[0].text === 'تعليق زبون مشروع');
check('منصة الاتصال تبقى', clean.platformConnections[0].platform === 'youtube' && clean.platformConnections[0].status === 'connected');
check('انتهاء الجلسة يبقى', typeof clean.revokedSessions[0].exp === 'number');

console.log('\n▸ 3) لقطة التصدير تحمل بيانات وصفية');
const meta = {
  generatedAt: '2026-12-19T00:00:00.000Z',
  persist: { failStreak: 0 },
  storage: { backend: 'postgres', healthy: true },
  counts: { users: 1 },
};
const snapshot = buildStateExportSnapshot(state, meta);
check('المصدر in-memory', snapshot.source === 'in-memory');
check('الطابع الزمني محفوظ', snapshot.generatedAt === '2026-12-19T00:00:00.000Z');
check('حالة الحفظ محفوظة', (snapshot.persist as any).failStreak === 0);
check('لا canary في اللقطة', !contains(snapshot, 'CANARY'));

console.log('\n▸ 4) البثّ وسقف الحجم');
check('السقف 32MB', STATE_EXPORT_MAX_BYTES === 32 * 1024 * 1024, String(STATE_EXPORT_MAX_BYTES));
const estimated = estimateStateExportBytes(state, meta);
check('تقدير الحجم موجب', estimated > 0, String(estimated));
check('تقدير الحالة الصغيرة تحت السقف', estimated < STATE_EXPORT_MAX_BYTES, String(estimated));
const tooLarge = estimateStateExportBytes({ payload: 'x'.repeat(STATE_EXPORT_MAX_BYTES + 1) }, meta);
check('الحالة الأكبر من السقف تُقدَّر فوقه', tooLarge > STATE_EXPORT_MAX_BYTES, String(tooLarge));
const chunks: Buffer[] = [];
const sink = new Writable({
  write(chunk, _encoding, callback) { chunks.push(Buffer.from(chunk)); callback(); },
});
await streamStateExport(sink, state, meta);
const streamed = JSON.parse(gunzipSync(Buffer.concat(chunks)).toString('utf8'));
check('البثّ ينتج JSON صالحاً', streamed?.source === 'in-memory' && streamed?.state?.workspace?.products?.[0]?.name === 'منتج آمن');
check('البثّ لا يحمل canary', !contains(streamed, 'CANARY'));
check('البثّ يحمل [REDACTED]', contains(streamed, EXPORT_REDACTED));

console.log(`\n=== state export redaction: ${passed} passed, ${failures.length} failed ===`);
if (failures.length) {
  for (const f of failures) console.error(`FAIL: ${f}`);
  process.exit(1);
}
