import assert from 'node:assert/strict';
import { computeInstallmentPrice, productInstallmentFields } from '../../src/utils/installmentPrice';

const invalid = [
  { cashPrice: Number.MAX_SAFE_INTEGER + 1 },
  { cashPrice: Infinity },
  { cashPrice: NaN },
  { cashPrice: 1e308 },
  { cashPrice: Number.MAX_SAFE_INTEGER }, // 25% default would overflow safe integer
  { cashPrice: 100000, installmentMarkupPercent: Infinity },
  { cashPrice: 100000, installmentMarkupPercent: 1e308 },
  { cashPrice: 100000, installmentMarkupPercent: NaN },
];
for (const input of invalid) {
  const result = computeInstallmentPrice(input);
  assert.equal(result.ok, false, `must not quote unsafe input ${JSON.stringify(input)}`);
  assert.equal(productInstallmentFields(input), null);
}
const boundary = computeInstallmentPrice({ cashPrice: Number.MAX_SAFE_INTEGER, installmentMarkupPercent: 0, installmentMonths: 1 });
assert.equal(boundary.ok, true, 'safe integer at zero markup remains valid');
if (boundary.ok) {
  assert.equal(boundary.installmentPrice, Number.MAX_SAFE_INTEGER);
  assert.equal(boundary.monthlyInstallment, Number.MAX_SAFE_INTEGER);
}
const normal = computeInstallmentPrice({ cashPrice: 200000, installmentMonths: 10 });
assert.equal(normal.ok, true);
if (normal.ok) {
  assert.equal(normal.installmentPrice, 250000);
  assert.equal(normal.monthlyInstallment, 25000);
}
console.log('PASS installment numeric safety');
