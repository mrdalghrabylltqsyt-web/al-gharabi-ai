/**
 * مصدر السعر والقسط قبل أي رد للزبون (Issue #191).
 * يثبت: منع الاقتباس عند سعر مفقود/غير آمن/قديم، ومنع اشتقاق قسط من النسبة
 * الافتراضية 25% بلا حقول محفوظة، وكشف الحقول المتناقضة، ووسم النسبة الافتراضية
 * بأنها غير مؤكدة من المالك.
 */
import assert from 'node:assert/strict';
import {
  priceProvenance, isQuotableCashPrice, quotablePriceText, quotableMonthlyInstallmentText,
  PRICE_STALENESS_MAX_DAYS, QUOTABLE_CASH_PRICE_MAX,
} from '../social/priceProvenance';
import { computeInstallmentPrice } from '../../src/utils/installmentPrice';

const NOW = Date.parse('2026-12-24T00:00:00Z');
const recorded = (cashPrice: number, months = 10, markup = 25, source: 'owner_recorded' | 'default_unconfirmed' = 'owner_recorded') => {
  const c = computeInstallmentPrice({ cashPrice, installmentMonths: months, installmentMarkupPercent: markup });
  assert.equal(c.ok, true);
  return {
    id: 'p1', name: 'غسالة', cashPrice, installmentMonths: months, installmentMarkupPercent: markup,
    installmentMarkupSource: source,
    installmentPrice: c.ok ? c.installmentPrice : 0,
    monthlyInstallment: c.ok ? c.monthlyInstallment : 0,
    installmentFrom: c.ok ? c.monthlyInstallment : 0,
  };
};

// 1) حقول محفوظة متوافقة ⇒ يُقتبس السعر والقسط من البيانات نفسها.
{
  const p = recorded(250_000);
  const prov = priceProvenance(p, NOW);
  assert.equal(prov.code, 'recorded_fields');
  assert.equal(prov.cashQuotable, true);
  assert.equal(prov.installmentQuotable, true);
  assert.equal(quotablePriceText(p, NOW), '250,000 د.ع');
  assert.equal(quotableMonthlyInstallmentText(p, NOW), `${computeInstallmentPrice({ cashPrice: 250_000, installmentMonths: 10, installmentMarkupPercent: 25 }).ok ? (computeInstallmentPrice({ cashPrice: 250_000, installmentMonths: 10, installmentMarkupPercent: 25 }) as any).monthlyInstallment.toLocaleString('en-US') : ''} د.ع`);
}

// 2) سعر الكاش وحده (بلا حقول تقسيط) ⇒ لا قسط للزبون: الرقم سيكون من 25% الافتراضية.
{
  const p = { id: 'p2', name: 'ثلاجة', cashPrice: 400_000 };
  const prov = priceProvenance(p, NOW);
  assert.equal(prov.code, 'cash_only');
  assert.equal(prov.cashQuotable, true);
  assert.equal(prov.installmentQuotable, false, 'لا يُشتق قسط من النسبة الافتراضية');
  assert.equal(quotableMonthlyInstallmentText(p, NOW), null);
  assert.equal(prov.markupSource, 'default_unconfirmed', 'النسبة الافتراضية تُعلَن غير مؤكدة');
}

// 3) النسبة الافتراضية المحفوظة تبقى غير مؤكدة حتى لو حُفظت الحقول.
{
  const p = recorded(300_000, 10, 25, 'default_unconfirmed');
  const prov = priceProvenance(p, NOW);
  assert.equal(prov.markupSource, 'default_unconfirmed');
  assert.equal(prov.code, 'recorded_fields', 'الحقول متوافقة رياضياً');
}

// 4) أسعار غير آمنة: فائض/كسري/صفر/NaN/نص ⇒ لا اقتباس إطلاقاً.
{
  for (const bad of [1e21, Number.MAX_VALUE, 250_000.5, 0, -5, NaN, 'abc', null, undefined, QUOTABLE_CASH_PRICE_MAX + 1]) {
    assert.equal(isQuotableCashPrice(bad), false, `يجب رفض ${String(bad)}`);
    const prov = priceProvenance({ id: 'x', cashPrice: bad }, NOW);
    assert.equal(prov.cashQuotable, false);
    assert.equal(quotablePriceText({ cashPrice: bad }, NOW), null);
  }
  assert.equal(priceProvenance({ cashPrice: 1e21 }, NOW).code, 'price_unsafe');
  assert.equal(priceProvenance({}, NOW).code, 'price_missing');
  assert.equal(priceProvenance(null, NOW).code, 'price_missing');
}

// 5) سعر آمن صحيح ⇒ يُنسَّق بفواصل صحيحة (لا تنسيق فاسد).
{
  assert.equal(isQuotableCashPrice(250_000), true);
  assert.equal(quotablePriceText({ cashPrice: 250_000 }, NOW), '250,000 د.ع');
}

// 6) حقول تقسيط متناقضة مع سعر الكاش ⇒ سعر الكاش يُقتبس والقسط لا، مع كود صريح.
{
  const p = { ...recorded(250_000), installmentPrice: 999_999 };
  const prov = priceProvenance(p, NOW);
  assert.equal(prov.code, 'terms_contradictory');
  assert.equal(prov.cashQuotable, true);
  assert.equal(prov.installmentQuotable, false);
  assert.equal(quotableMonthlyInstallmentText(p, NOW), null);
}

// 7) سعر قديم ⇒ مراجعة المالك قبل الاقتباس.
{
  const p = { ...recorded(250_000), priceRecordedAt: new Date(NOW - (PRICE_STALENESS_MAX_DAYS + 5) * 86_400_000).toISOString() };
  const prov = priceProvenance(p, NOW);
  assert.equal(prov.code, 'price_stale');
  assert.equal(prov.cashQuotable, false);
  assert.equal(prov.installmentQuotable, false);
  assert.equal(prov.ageDays, PRICE_STALENESS_MAX_DAYS + 5);
}

// 8) سعر حديث ⇒ مقبول، وبلا تاريخ ⇒ غير معروف العمر لكنه مقبول (لا اختراع تاريخ).
{
  const fresh = { ...recorded(250_000), priceRecordedAt: new Date(NOW - 86_400_000).toISOString() };
  assert.equal(priceProvenance(fresh, NOW).cashQuotable, true);
  assert.equal(priceProvenance(recorded(250_000), NOW).ageDays, null);
  assert.equal(priceProvenance(recorded(250_000), NOW).cashQuotable, true);
}

console.log('PASS price and installment provenance gate (no fabricated quotes)');
