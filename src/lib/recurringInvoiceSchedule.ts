export function nextRecurringInvoiceDate(firstInvoiceDate: string, frequency: string, billingDay?: number): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(firstInvoiceDate)) return null;
  const date = new Date(`${firstInvoiceDate}T00:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== firstInvoiceDate) return null;

  if (frequency === 'daily' || frequency === 'weekly') {
    date.setUTCDate(date.getUTCDate() + (frequency === 'daily' ? 1 : 7));
  } else {
    const months = frequency === 'monthly' ? 1 : frequency === 'quarterly' ? 3 : frequency === 'yearly' ? 12 : 0;
    if (!months) return null;
    const day = frequency === 'monthly' ? billingDay ?? date.getUTCDate() : date.getUTCDate();
    if (!Number.isInteger(day) || day < 1 || day > 31) return null;
    date.setUTCDate(1);
    date.setUTCMonth(date.getUTCMonth() + months);
    const lastDay = new Date(date);
    lastDay.setUTCMonth(lastDay.getUTCMonth() + 1, 0);
    date.setUTCDate(Math.min(day, lastDay.getUTCDate()));
  }
  return date.toISOString().slice(0, 10);
}
