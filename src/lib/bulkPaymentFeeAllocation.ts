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

type BalanceSnapshot = { id: string; amount_due: number | string; status: string };
type RequestedAllocation = BalanceSnapshot & { allocation: string };

/** Advisory preflight only: transaction-level row locks remain necessary for atomic concurrency. */
export function bulkBalancesUnchanged(requested: readonly RequestedAllocation[], fresh: readonly BalanceSnapshot[]): boolean {
  if (!requested.length || requested.length !== fresh.length) return false;
  const byId = new Map(fresh.map(row => [row.id, row]));
  if (byId.size !== fresh.length || new Set(requested.map(row => row.id)).size !== requested.length) return false;
  return requested.every(row => {
    const current = byId.get(row.id);
    if (!current || current.status !== row.status || ['paid', 'voided', 'void'].includes(current.status)) return false;
    const before = parsePaymentCents(String(row.amount_due));
    const now = parsePaymentCents(String(current.amount_due));
    const allocated = parsePaymentCents(row.allocation);
    return before !== null && now !== null && before === now && allocated !== null && allocated > 0 && allocated <= now;
  });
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
