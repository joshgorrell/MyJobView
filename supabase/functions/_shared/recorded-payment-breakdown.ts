/** Accept only nonnegative decimal currency from persisted database rows. */
function recordedCents(value: unknown): number {
  if (typeof value !== 'number' && typeof value !== 'string') throw new Error('Invalid recorded payment amount');
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(String(value).trim());
  if (!match) throw new Error('Invalid recorded payment amount');
  const cents = BigInt(match[1]) * 100n + BigInt((match[2] ?? '').padEnd(2, '0'));
  if (cents > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('Invalid recorded payment amount');
  return Number(cents);
}

export function recordedPaymentBreakdown(amount: unknown, fee: unknown) {
  const grossCents = recordedCents(amount);
  const feeCents = recordedCents(fee ?? 0);
  if (feeCents > grossCents) throw new Error('Invalid recorded payment amount');
  return { grossAmount: grossCents / 100, recordedFee: feeCents / 100, appliedAmount: (grossCents - feeCents) / 100 };
}

/** Sum persisted ledger rows, never client-supplied receipt totals. */
export function recordedBulkPaymentBreakdown(rows: readonly { amount: unknown; convenience_fee_amount?: unknown }[]) {
  if (!rows.length) throw new Error('No recorded payments');
  let grossCents = 0;
  let feeCents = 0;
  for (const row of rows) {
    const gross = recordedCents(row.amount);
    const fee = recordedCents(row.convenience_fee_amount ?? 0);
    if (gross <= 0 || fee >= gross) throw new Error('Invalid recorded bulk payment cents');
    grossCents += gross;
    feeCents += fee;
    if (!Number.isSafeInteger(grossCents) || !Number.isSafeInteger(feeCents)) throw new Error('Bulk payment total out of range');
  }
  return { grossAmount: grossCents / 100, recordedFee: feeCents / 100, appliedAmount: (grossCents - feeCents) / 100 };
}

type ReceiptLedgerRow = {
  id: string; invoice_id: string; organization_id: string;
  amount: unknown; convenience_fee_amount?: unknown;
  payment_method: string; payment_date: string; reference_number?: string | null;
  manual_payment_batch_id?: string | null;
  invoice: { id: string; organization_id: string; contact_id: string; invoice_number: string; amount_due: unknown } | null;
};

/** Prepare a combined receipt only from already authorized, persisted ledger rows. No email side effects. */
export function buildRecordedBulkReceipt(
  requestedIds: readonly string[], rows: readonly ReceiptLedgerRow[], organizationId: string, contactId: string
) {
  const ids = new Set(requestedIds);
  if (!organizationId || !contactId || ids.size !== requestedIds.length || !ids.size || ids.size !== rows.length)
    throw new Error('Invalid receipt payment selection');
  const invoices = new Set<string>();
  const first = rows[0];
  // Multi-invoice receipts must identify a single persisted recording operation.
  if (rows.length > 1 && !first.manual_payment_batch_id) throw new Error('Combined receipt requires a recorded batch identity');
  const seen = new Set<string>();
  let remainingCents = 0;
  const summary = rows.map(row => {
    if (!ids.has(row.id) || seen.has(row.id) || row.organization_id !== organizationId
      || !row.invoice || row.invoice.id !== row.invoice_id || row.invoice.organization_id !== organizationId
      || row.invoice.contact_id !== contactId || invoices.has(row.invoice_id)
      || (row.manual_payment_batch_id ?? null) !== (first.manual_payment_batch_id ?? null)
      || row.payment_method !== first.payment_method || row.payment_date !== first.payment_date
      || (row.reference_number ?? null) !== (first.reference_number ?? null))
      throw new Error('Receipt rows do not represent one matching customer payment selection');
    seen.add(row.id);
    invoices.add(row.invoice_id);
    const balanceCents = recordedCents(row.invoice.amount_due);
    remainingCents += balanceCents;
    if (!Number.isSafeInteger(remainingCents)) throw new Error('Combined invoice balance out of range');
    const balance = balanceCents / 100;
    return {
      paymentId: row.id, invoiceId: row.invoice_id, invoiceNumber: row.invoice.invoice_number,
      amountApplied: recordedPaymentBreakdown(row.amount, row.convenience_fee_amount).appliedAmount,
      newBalance: balance,
    };
  });
  return {
    ...recordedBulkPaymentBreakdown(rows),
    paymentMethod: first.payment_method, paymentDate: first.payment_date,
    referenceNumber: first.reference_number ?? null,
    currentBalance: remainingCents / 100,
    bulkSummary: requestedIds.map(id => summary.find(row => row.paymentId === id)!),
  };
}

function escapeReceiptText(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char] ?? char);
}

/** Render a preview fragment only; no recipient or delivery behavior. */
export function renderRecordedBulkReceipt(receipt: ReturnType<typeof buildRecordedBulkReceipt>, companyName?: string): string {
  const money = (amount: number) => '$' + amount.toFixed(2);
  const methods: Record<string, string> = { cash: 'Cash', check: 'Check', credit_card: 'Credit Card', bank_transfer: 'ACH / Bank Transfer', ach: 'ACH / Bank Transfer', qbo_payments: 'QuickBooks Payment' };
  const invoiceRows = receipt.bulkSummary.map(row =>
    `<tr><td>#${escapeReceiptText(row.invoiceNumber)}</td><td>${money(row.amountApplied)}</td><td>${money(row.newBalance)}</td></tr>`
  ).join('');
  return `${companyName?.trim() ? `<h1>${escapeReceiptText(companyName.trim())}</h1>` : ''}<h2>Payment receipt</h2><p>Payment date: ${escapeReceiptText(receipt.paymentDate)}</p><p>Payment method: ${escapeReceiptText(methods[receipt.paymentMethod] ?? receipt.paymentMethod)}</p>
    ${receipt.referenceNumber ? `<p>Reference: ${escapeReceiptText(receipt.referenceNumber)}</p>` : ''}
    <table><tbody><tr><th>Total received</th><td>${money(receipt.grossAmount)}</td></tr>
    ${receipt.recordedFee > 0 ? `<tr><th>Included payment fee</th><td>${money(receipt.recordedFee)}</td></tr>` : ''}
    <tr><th>Applied to invoices</th><td>${money(receipt.appliedAmount)}</td></tr></tbody></table>
    <table><thead><tr><th>Invoice</th><th>Applied</th><th>Current balance</th></tr></thead><tbody>${invoiceRows}</tbody><tfoot><tr><th>Total</th><td>${money(receipt.appliedAmount)}</td><td>${money(receipt.currentBalance)}</td></tr></tfoot></table><p>Balances reflect the current invoice records, not the balances at the time of payment.</p>`;
}
