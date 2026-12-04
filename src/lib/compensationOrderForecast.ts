export function estimateOrderCommission(original: number, signedChanges: number, records: {invoice_id: string | null; invoice_total?: number}[], salesRate: number) {
  const invoices = new Map<string, number>();
  for (const record of records) {
    if (record.invoice_id && record.invoice_total != null) invoices.set(record.invoice_id, Number(record.invoice_total));
  }
  const totalInvoiced = [...invoices.values()].reduce((sum, amount) => sum + amount, 0);
  const unbilled = Math.max(0, Number(original) + signedChanges - totalInvoiced);
  return { totalInvoiced, unbilled, potential: unbilled * salesRate / 100 };
}

export function resolveOrderSalesRate(employeeId: string | null, viewerId: string | undefined, canViewAll: boolean, defaultRate: number, config: {eligible_for_commissions: boolean; custom_sales_projects_rate: number | null} | null): number {
  if (!employeeId || (!canViewAll && employeeId !== viewerId) || config?.eligible_for_commissions === false) return 0;
  const rate = Number(config?.custom_sales_projects_rate ?? defaultRate);
  return Number.isFinite(rate) && rate >= 0 && rate <= 100 ? rate : 0;
}
