import type { CommercialSaleRecord } from './commercialSales';

/** A sale belongs to the lead's acquisition cohort, not necessarily the sale month. */
export interface CohortLead { id: string; platform: string; createdAt: string }
export interface VerifiedCohortRow {
  platform: string;
  leads: number;
  convertedLeads: number;
  attributedSales: number;
  attributedSalesValue: number;
  conversionRate: number | null;
}
const monthOf = (value: string): string | null => {
  if (!/^\d{4}-(0[1-9]|1[0-2])-\d{2}T/.test(value) || !Number.isFinite(Date.parse(value))) return null;
  return value.slice(0, 7);
};
/**
 * Only sales with a valid leadId and matching platform are attributable.
 * Duplicate sale IDs and lead IDs cannot inflate counts. Unknown sources are excluded.
 * This measures *recorded linked sales*, not profit, cash collection, or causality.
 */
export function buildVerifiedLeadCohort(month: string, leads: readonly CohortLead[], sales: readonly CommercialSaleRecord[]): VerifiedCohortRow[] {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return [];
  const uniqueLeads = new Map<string, CohortLead>();
  for (const lead of leads) {
    if (!lead?.id || !lead.platform || lead.platform === 'unknown' || monthOf(lead.createdAt) !== month) continue;
    if (!uniqueLeads.has(lead.id)) uniqueLeads.set(lead.id, lead);
  }
  const rows = new Map<string, VerifiedCohortRow>();
  for (const lead of uniqueLeads.values()) {
    const row = rows.get(lead.platform) || { platform: lead.platform, leads: 0, convertedLeads: 0, attributedSales: 0, attributedSalesValue: 0, conversionRate: null };
    row.leads++;
    rows.set(lead.platform, row);
  }
  const converted = new Set<string>();
  const seenSales = new Set<string>();
  for (const sale of sales) {
    if (!sale?.id || seenSales.has(sale.id)) continue;
    seenSales.add(sale.id);
    if (!sale.leadId || !sale.sourcePlatform || sale.sourcePlatform === 'unknown' || !Number.isFinite(sale.amount) || sale.amount <= 0) continue;
    const lead = uniqueLeads.get(sale.leadId);
    if (!lead || lead.platform !== sale.sourcePlatform) continue;
    if (!monthOf(sale.recordedAt) || Date.parse(sale.recordedAt) < Date.parse(lead.createdAt)) continue;
    const row = rows.get(lead.platform)!;
    row.attributedSales++;
    row.attributedSalesValue += sale.amount;
    if (!converted.has(lead.id)) { converted.add(lead.id); row.convertedLeads++; }
  }
  return [...rows.values()].map(row => ({ ...row, conversionRate: row.leads ? row.convertedLeads / row.leads : null })).sort((a, b) => a.platform.localeCompare(b.platform));
}
