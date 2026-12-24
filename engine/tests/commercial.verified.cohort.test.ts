import assert from 'node:assert/strict';
import { buildVerifiedLeadCohort } from '../commercial/verifiedCohort';
import type { CommercialSaleRecord } from '../commercial/commercialSales';
const leads = [
  { id: 'l1', platform: 'facebook', createdAt: '2026-10-03T10:00:00Z' },
  { id: 'l2', platform: 'facebook', createdAt: '2026-10-04T10:00:00Z' },
  { id: 'l2', platform: 'facebook', createdAt: '2026-10-04T10:00:00Z' },
];
const sale = (id: string, leadId: string | null, sourcePlatform = 'facebook', amount = 100, recordedAt = '2026-11-01T10:00:00Z'): CommercialSaleRecord => ({ id, leadId, sourcePlatform, amount, recordedAt, conversationId: null, customerName: null, productId: 'p', productName: 'ثلاجة', recordedBy: 'owner' });
const rows = buildVerifiedLeadCohort('2026-10', leads, [sale('s1','l1'), sale('s1','l1'), sale('s2','l1'), sale('s3','l2','instagram'), sale('s4',null), sale('s5','l2','facebook',100,'2026-09-01T10:00:00Z')]);
assert.equal(rows.length, 1);
assert.deepEqual(rows[0], { platform: 'facebook', leads: 2, convertedLeads: 1, attributedSales: 2, attributedSalesValue: 200, conversionRate: 0.5 });
assert.deepEqual(buildVerifiedLeadCohort('2026-13', leads, []), []);
assert.equal(buildVerifiedLeadCohort('2026-10', leads, [sale('s1',null)])[0].conversionRate, 0);
assert.equal(buildVerifiedLeadCohort('2026-11', leads, []).length, 0);
console.log('verified commercial cohort safeguards passed');
