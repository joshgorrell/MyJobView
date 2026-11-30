// Calculation only; no ledger mutations or payment authorization.
export function allocateRecordedFee(principalCents: readonly number[], feeCents: number): number[] {
  if (!principalCents.length || principalCents.some(n=>!Number.isSafeInteger(n)||n<=0) || !Number.isSafeInteger(feeCents)||feeCents<0) throw new Error('Invalid allocation');
  const total=principalCents.reduce((a,b)=>a+b,0);
  if(!Number.isSafeInteger(total)||!Number.isSafeInteger(total+feeCents))throw new Error('Invalid total');
  const denominator=BigInt(total);
  const parts=principalCents.map((n,index)=>{
    const product=BigInt(n)*BigInt(feeCents);
    return {index,fee:Number(product/denominator),remainder:product%denominator};
  });
  const remaining=feeCents-parts.reduce((sum,p)=>sum+p.fee,0);
  const ranked=[...parts].sort((a,b)=>a.remainder===b.remainder?a.index-b.index:a.remainder>b.remainder?-1:1);
  for(let i=0;i<remaining;i++)ranked[i].fee++;
  return parts.map(p=>p.fee);
}

/** Parse ordinary decimal currency input without rounding or exponent notation. */
export function parsePaymentCents(input: string): number | null {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(input.trim());
  if (!match) return null;
  const cents = BigInt(match[1]) * 100n + BigInt((match[2] ?? '').padEnd(2, '0'));
  return cents <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(cents) : null;
}

/** Sum decimal currency without floating-point accumulation or silently rounding malformed money. */
export function sumPaymentCents(amounts: readonly (number | string)[]): number | null {
  let total = 0;
  for (const amount of amounts) {
    const cents = parsePaymentCents(String(amount));
    if (cents === null || !Number.isSafeInteger(total + cents)) return null;
    total += cents;
  }
  return total;
}

/** Allocate a requested amount oldest-first in exact cents, without rounding balances. */
export function distributePaymentCents(amount: string, balances: readonly (number | string)[]): string[] {
  let remaining = parsePaymentCents(amount) ?? 0;
  return balances.map(balance => {
    const due = parsePaymentCents(String(balance));
    if (due === null || due <= 0 || remaining <= 0) return '';
    const applied = Math.min(due, remaining);
    remaining -= applied;
    return `${Math.floor(applied / 100)}.${String(applied % 100).padStart(2, '0')}`;
  });
}

/** A configured quote is not a collected fee. Only a matching actual gross can confirm it. */
export function confirmRecordedFee(principalCents: number | null, quotedFeeCents: number, grossInput: string): number | null {
  if (principalCents === null || !Number.isSafeInteger(principalCents) || principalCents <= 0
    || !Number.isSafeInteger(quotedFeeCents) || quotedFeeCents < 0
    || !Number.isSafeInteger(principalCents + quotedFeeCents)) return null;
  const gross = parsePaymentCents(grossInput);
  if (gross === principalCents) return 0;
  if (gross === principalCents + quotedFeeCents) return quotedFeeCents;
  return null;
}

export const PAYABLE_INVOICE_STATUSES = ['submitted', 'sent', 'partial', 'overdue'] as const;

export function isPayableInvoiceStatus(status: unknown): boolean {
  return PAYABLE_INVOICE_STATUSES.some(value => value === status);
}

type BalanceSnapshot = { id: string; amount_due: number | string; status: string };
type RequestedAllocation = BalanceSnapshot & { allocation: string };

/** Advisory preflight only: transaction-level row locks remain necessary for atomic concurrency. */
export function bulkBalancesUnchanged(requested: readonly RequestedAllocation[], fresh: readonly BalanceSnapshot[]): boolean {
  if (!requested.length || requested.length !== fresh.length) return false;
  const byId = new Map(fresh.map(row => [row.id, row]));
  if (byId.size !== fresh.length || new Set(requested.map(row => row.id)).size !== requested.length) return false;
  return requested.every(row => {
    const current = byId.get(row.id);
    if (!current || current.status !== row.status || !isPayableInvoiceStatus(current.status)) return false;
    const before = parsePaymentCents(String(row.amount_due));
    const now = parsePaymentCents(String(current.amount_due));
    const allocated = parsePaymentCents(row.allocation);
    return before !== null && now !== null && before === now && allocated !== null && allocated > 0 && allocated <= now;
  });
}

export const MAX_PAYMENT_ROW_CENTS = 9999999999;

/** Check the same proportional gross allocation used by the persisted ledger rows. */
export function exceedsPaymentRowLimit(principalCents: readonly number[], feeCents: number): boolean {
  if (!principalCents.length) return false;
  try {
    const fees = allocateRecordedFee(principalCents, feeCents);
    return principalCents.some((principal, index) => principal + fees[index] > MAX_PAYMENT_ROW_CENTS);
  } catch {
    return true;
  }
}

/** Build invoice-linked rows using the deployed payments schema. */
export function buildBulkPaymentRows(
  invoiceIds: readonly string[], principalCents: readonly number[], totalFeeCents: number,
  details: { organizationId: string; paymentDate: string; paymentMethod: string; referenceNumber: string | null; notes: string | null; paymentProcessor: string | null }
) {
  if (!details.organizationId || invoiceIds.length !== principalCents.length
    || invoiceIds.some(id => !id) || new Set(invoiceIds).size !== invoiceIds.length)
    throw new Error('Invalid invoice allocation identity');
  if (!['cash', 'check', 'credit_card', 'bank_transfer'].includes(details.paymentMethod))
    throw new Error('Invalid manual payment method');
  if (details.paymentProcessor !== null && !['quickbooks', 'stripe', 'bill_com'].includes(details.paymentProcessor))
    throw new Error('Invalid payment processor');
  const fees = allocateRecordedFee(principalCents, totalFeeCents);
  // payments.amount is numeric(10,2); validate each gross row, not just the batch sum.
  if (principalCents.some((principal, index) => principal + fees[index] > MAX_PAYMENT_ROW_CENTS))
    throw new Error('Payment including fee exceeds the supported amount for an invoice');
  return invoiceIds.map((invoiceId, index) => ({
    invoice_id: invoiceId,
    organization_id: details.organizationId,
    company_id: details.organizationId,
    amount: (principalCents[index] + fees[index]) / 100,
    convenience_fee_amount: fees[index] / 100,
    payment_date: details.paymentDate,
    payment_method: details.paymentMethod,
    reference_number: details.referenceNumber,
    notes: details.notes,
    payment_processor: details.paymentProcessor,
  }));
}

type ManualPaymentRow = ReturnType<typeof buildBulkPaymentRows>[number];
type BatchPaymentRow = ManualPaymentRow & { manual_payment_batch_id: string };
type PersistedBatchRow = Omit<BatchPaymentRow, 'amount' | 'convenience_fee_amount'> & {
  id: string; amount: number | string; convenience_fee_amount: number | string;
};

/** Assign a stable request identity before submitting; never generate a new key for an uncertain retry. */
export function withManualPaymentBatch(rows: readonly ManualPaymentRow[], batchId: string): BatchPaymentRow[] {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(batchId) || !rows.length
    || rows.some(row => row.organization_id !== rows[0].organization_id || row.company_id !== rows[0].organization_id)
    || new Set(rows.map(row => row.invoice_id)).size !== rows.length)
    throw new Error('Invalid manual payment batch');
  return rows.map(row => ({ ...row, manual_payment_batch_id: batchId }));
}

/** Exact recorded request verification, including all allocations; no partial-batch repair. */
export function compareManualPaymentBatch(expected: readonly BatchPaymentRow[], recorded: readonly PersistedBatchRow[]):
  { status: 'matched'; paymentIds: string[] } | { status: 'missing' | 'mismatch' } {
  if (!expected.length || new Set(expected.map(row => row.invoice_id)).size !== expected.length
    || expected.some(row => parsePaymentCents(String(row.amount)) === null || parsePaymentCents(String(row.convenience_fee_amount)) === null)) return { status: 'mismatch' };
  if (!recorded.length) return { status: 'missing' };
  if (expected.length !== recorded.length || new Set(recorded.map(row => row.id)).size !== recorded.length) return { status: 'mismatch' };
  const byInvoice = new Map(recorded.map(row => [row.invoice_id, row]));
  if (byInvoice.size !== recorded.length) return { status: 'mismatch' };
  const paymentIds: string[] = [];
  for (const row of expected) {
    const actual = byInvoice.get(row.invoice_id);
    if (!actual || !actual.id || actual.organization_id !== row.organization_id || actual.company_id !== row.company_id
      || actual.manual_payment_batch_id !== row.manual_payment_batch_id || actual.payment_date !== row.payment_date
      || actual.payment_method !== row.payment_method || actual.reference_number !== row.reference_number
      || actual.notes !== row.notes || actual.payment_processor !== row.payment_processor
      || parsePaymentCents(String(actual.amount)) !== parsePaymentCents(String(row.amount))
      || parsePaymentCents(String(actual.convenience_fee_amount)) !== parsePaymentCents(String(row.convenience_fee_amount)))
      return { status: 'mismatch' };
    paymentIds.push(actual.id);
  }
  return { status: 'matched', paymentIds };
}

/** An incomplete insert response is not proof that no payment was written. */
export function confirmedPaymentIds(invoiceIds: readonly string[], recorded: readonly {id: string; invoice_id: string}[] | null): Map<string,string> | null {
  if (!recorded || !invoiceIds.length || recorded.length !== invoiceIds.length
    || new Set(invoiceIds).size !== invoiceIds.length) return null;
  const expected = new Set(invoiceIds);
  const result = new Map<string,string>();
  const ids = new Set<string>();
  for (const row of recorded) {
    if (!row.id || !expected.has(row.invoice_id) || result.has(row.invoice_id) || ids.has(row.id)) return null;
    result.set(row.invoice_id,row.id);
    ids.add(row.id);
  }
  return result;
}

export const MAX_ATOMIC_MANUAL_ALLOCATIONS = 100;

/** Count only positive cent allocations; the transaction must not exceed its supported batch size. */
export function exceedsAtomicManualAllocationLimit(method: string, allocations: readonly string[]): boolean {
  return ['cash', 'check'].includes(method)
    && allocations.filter(value => (parsePaymentCents(value) ?? 0) > 0).length > MAX_ATOMIC_MANUAL_ALLOCATIONS;
}

/** Exact-cent allocation preview; null indicates an invalid amount or balance. */
export function paymentAllocationPreview(balance: number | string, allocation: string) {
  const due = parsePaymentCents(String(balance));
  const applied = parsePaymentCents(allocation.trim() === '' ? '0' : allocation);
  if (due === null || applied === null) return null;
  return { due, applied, remaining: Math.max(0, due - applied), excess: Math.max(0, applied - due) };
}
