import type { CommercialSaleRecord } from './commercialSales';
import type { ProfitReturnRecord, ProfitExpense } from './profitAccounting';

export interface ProfitIntegrityFinding {
  code: 'duplicate_sale' | 'duplicate_return' | 'duplicate_expense' | 'over_refund' | 'unknown_sale_return' | 'unsafe_sale' | 'unsafe_return' | 'unsafe_expense' | 'missing_cost_snapshot';
  referenceId: string;
  severity: 'blocker' | 'warning';
}
/** Read-only diagnostics. Never changes ledger entries or claims profit is verified. */
export function auditProfitIntegrity(input: {
  sales: readonly CommercialSaleRecord[];
  returns: readonly ProfitReturnRecord[];
  expenses: readonly ProfitExpense[];
}): ProfitIntegrityFinding[] {
  const findings: ProfitIntegrityFinding[] = [];
  const seenSales = new Set<string>(), seenReturns = new Set<string>(), seenExpenses = new Set<string>();
  const saleById = new Map<string, CommercialSaleRecord>();
  const refundTotals = new Map<string, number>();
  const validAmount = (n: unknown) => typeof n === 'number' && Number.isSafeInteger(n) && n > 0;
  for (const sale of input.sales || []) {
    if (!sale || !sale.id) { findings.push({ code: 'unsafe_sale', referenceId: '', severity: 'blocker' }); continue; }
    if (seenSales.has(sale.id)) { findings.push({ code: 'duplicate_sale', referenceId: sale.id, severity: 'blocker' }); continue; }
    seenSales.add(sale.id);
    if (!validAmount(sale.amount)) findings.push({ code: 'unsafe_sale', referenceId: sale.id, severity: 'blocker' });
    if (validAmount(sale.amount)) saleById.set(sale.id, sale);
    // Product-level purchaseCost can change after a sale. It is not a historical cost snapshot.
    findings.push({ code: 'missing_cost_snapshot', referenceId: sale.id, severity: 'warning' });
  }
  for (const item of input.returns || []) {
    if (!item || !item.id || !validAmount(item.amount)) { findings.push({ code: 'unsafe_return', referenceId: item?.id || '', severity: 'blocker' }); continue; }
    if (seenReturns.has(item.id)) { findings.push({ code: 'duplicate_return', referenceId: item.id, severity: 'blocker' }); continue; }
    seenReturns.add(item.id);
    if (!saleById.has(item.saleId)) { findings.push({ code: 'unknown_sale_return', referenceId: item.id, severity: 'blocker' }); continue; }
    refundTotals.set(item.saleId, (refundTotals.get(item.saleId) || 0) + item.amount);
  }
  for (const [saleId, refunded] of refundTotals) {
    if (!Number.isSafeInteger(refunded) || refunded > saleById.get(saleId)!.amount) findings.push({ code: 'over_refund', referenceId: saleId, severity: 'blocker' });
  }
  for (const item of input.expenses || []) {
    if (!item || !item.id || !validAmount(item.amount)) { findings.push({ code: 'unsafe_expense', referenceId: item?.id || '', severity: 'blocker' }); continue; }
    if (seenExpenses.has(item.id)) findings.push({ code: 'duplicate_expense', referenceId: item.id, severity: 'blocker' });
    seenExpenses.add(item.id);
  }
  return findings;
}
