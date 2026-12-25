import assert from 'node:assert/strict';
import { normalizeIqdAmount, isValidIqdAmount, IQD_MAX_AMOUNT } from '../commercial/money';

let passed = 0;
const check = (name: string, cond: boolean) => { assert.ok(cond, name); passed += 1; };

// 1) قبول الدينار الصحيح فقط
for (const value of [750000, '750000', '1,000,000', ' 970000 ']) {
  const r = normalizeIqdAmount(value);
  check(`مبلغ صحيح مقبول: ${JSON.stringify(value)}`, r.ok === true && Number.isInteger(r.amount));
}
check('الفاصلة العربية مقبولة', (() => { const r = normalizeIqdAmount('250٬000'); return r.ok && r.amount === 250000; })());

// 2) رفض الكسور والمنطقيات والرموز والقيم غير الآمنة
const reject = (value: unknown, code: string) => {
  const r = normalizeIqdAmount(value as any);
  check(`مرفوض ${JSON.stringify(value)} => ${code}`, r.ok === false && r.code === code);
};
reject(750000.5, 'AMOUNT_NOT_INTEGER');
reject(true, 'AMOUNT_NOT_NUMERIC');
reject(false, 'AMOUNT_NOT_NUMERIC');
reject('1e9', 'AMOUNT_NOT_NUMERIC');
reject('١٢٣', 'AMOUNT_NOT_NUMERIC'); // أرقام هندية غير مدعومة صراحةً
reject(null, 'AMOUNT_REQUIRED');
reject(undefined, 'AMOUNT_REQUIRED');
reject('', 'AMOUNT_REQUIRED');
reject(0, 'AMOUNT_OUT_OF_RANGE');
reject(-5, 'AMOUNT_OUT_OF_RANGE');
reject(Number.MAX_SAFE_INTEGER + 2, 'AMOUNT_OUT_OF_RANGE');
reject(IQD_MAX_AMOUNT + 1, 'AMOUNT_OUT_OF_RANGE');

// 3) فحص السجلات المخزّنة صارم (لا تحويل نصي)
check('isValidIqdAmount يرفض النص', isValidIqdAmount('750000') === false);
check('isValidIqdAmount يرفض الكسر', isValidIqdAmount(750000.5) === false);
check('isValidIqdAmount يرفض الصفر', isValidIqdAmount(0) === false);
check('isValidIqdAmount يقبل الصحيح', isValidIqdAmount(750000) === true);
check('min:0 يسمح بالصفر للمجاميع', isValidIqdAmount(0, { min: 0 }) === true);

console.log(`PASSED: ${passed} money checks (integer IQD only, no fractions, no coercion)`);
