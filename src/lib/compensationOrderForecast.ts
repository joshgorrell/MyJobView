export function estimateOrderCommission(original: number, signedChanges: number, records: {invoice_id: string | null; invoice_total?: number}[], salesRate: number) {
  const invoices = new Map<string, number>();
  for (const record of records) {
    if (record.invoice_id && record.invoice_total != null) invoices.set(record.invoice_id, Number(record.invoice_total));
  }
  const totalInvoiced = [...invoices.values()].reduce((sum, amount) => sum + amount, 0);
  const unbilled = Math.max(0, Number(original) + signedChanges - totalInvoiced);
  return { totalInvoiced, unbilled, potential: unbilled * salesRate / 100 };
}
