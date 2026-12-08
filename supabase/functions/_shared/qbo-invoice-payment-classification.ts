// Read-only classification for reconciliation previews; never authorizes a charge or ledger write.
// Only unambiguous invoice-only Payment records are supported here. Credits, mixed links,
// unapplied balances and corrections require separate reviewed accounting handling.
type PaymentLine = { Amount?: unknown; LinkedTxn?: readonly { TxnType?: unknown; TxnId?: unknown }[] };
type Payment = { TotalAmt?: unknown; UnappliedAmt?: unknown; Line?: readonly PaymentLine[] };
const MAX_INVOICE_PAYMENT_CENTS = 9999999999; // deployed payments.amount numeric(10,2)

type Result = { ok: true; allocations: { invoiceId: string; principalCents: number }[] } | { ok: false; reason: string };

function cents(value: unknown): number | null {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(String(value));
  if (!match) return null;
  const n = BigInt(match[1]) * 100n + BigInt((match[2] ?? '').padEnd(2, '0'));
  return n <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(n) : null;
}

export function classifyInvoiceOnlyQboPayment(payment: Payment): Result {
  const total = cents(payment.TotalAmt);
  const unapplied = cents(payment.UnappliedAmt);
  if (total === null || total <= 0 || unapplied !== 0) return { ok: false, reason: 'unsupported_total_or_unapplied' };
  if (!Array.isArray(payment.Line) || !payment.Line.length) return { ok: false, reason: 'missing_lines' };
  const totals = new Map<string, number>();
  let sum = 0;
  for (const line of payment.Line) {
    const links = line?.LinkedTxn;
    const amount = cents(line?.Amount);
    if (!Array.isArray(links) || links.length !== 1 || links[0]?.TxnType !== 'Invoice'
      || typeof links[0].TxnId !== 'string' || !links[0].TxnId.trim() || amount === null || amount <= 0)
      return { ok: false, reason: 'ambiguous_or_unsupported_line' };
    const id = links[0].TxnId;
    sum += amount;
    if (!Number.isSafeInteger(sum)) return { ok: false, reason: 'amount_overflow' };
    const allocated = (totals.get(id) ?? 0) + amount;
    if (allocated > MAX_INVOICE_PAYMENT_CENTS) return { ok: false, reason: 'invoice_allocation_out_of_range' };
    totals.set(id, allocated);
  }
  if (sum !== total) return { ok: false, reason: 'total_mismatch' };
  return { ok: true, allocations: Array.from(totals, ([invoiceId, principalCents]) => ({ invoiceId, principalCents })) };
}

type LocalAllocation = { qboInvoiceId: string; amount: unknown; convenienceFeeAmount?: unknown };
type Reconciliation = { status: 'matched' | 'missing' | 'mismatch' | 'unsupported'; differences: { invoiceId: string; expectedPrincipalCents: number; recordedPrincipalCents: number }[] };

/** Compare already scoped/mapped ledger records against provider principal. No mutation. */
export function compareQboInvoicePayment(payment: Payment, localRows: readonly LocalAllocation[]): Reconciliation {
  const classified = classifyInvoiceOnlyQboPayment(payment);
  if (!classified.ok) return { status: 'unsupported', differences: [] };
  const expected = new Map(classified.allocations.map(row => [row.invoiceId, row.principalCents]));
  const actual = new Map<string, number>();
  for (const row of localRows) {
    const gross = cents(row.amount);
    const fee = cents(row.convenienceFeeAmount ?? 0);
    if (typeof row.qboInvoiceId !== 'string' || !row.qboInvoiceId.trim()
      || gross === null || fee === null || gross <= fee || actual.has(row.qboInvoiceId))
      return { status: 'unsupported', differences: [] };
    actual.set(row.qboInvoiceId, gross - fee);
  }
  const differences = Array.from(new Set([...expected.keys(), ...actual.keys()])).flatMap(invoiceId => {
    const expectedPrincipalCents = expected.get(invoiceId) ?? 0;
    const recordedPrincipalCents = actual.get(invoiceId) ?? 0;
    return expectedPrincipalCents === recordedPrincipalCents ? [] : [{ invoiceId, expectedPrincipalCents, recordedPrincipalCents }];
  });
  return { status: differences.length === 0 ? 'matched' : localRows.length === 0 ? 'missing' : 'mismatch', differences };
}

/** Validate provider identity and date before starting any allocation writes. */
export function validQboPaymentIdentity(id: unknown, date: unknown): boolean {
  if (!(typeof id === 'string' && id.trim() === id && id.length > 0)
    && !(typeof id === 'number' && Number.isSafeInteger(id) && id > 0)) return false;
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date.startsWith('0000-')) return false;
  const parsed = new Date(date + 'T00:00:00.000Z');
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}

/** Invoice ledger import payload. Provider accounting principal is not proof of a collected fee. */
export function buildQboInvoicePaymentRow(input: {
  organizationId: string; invoiceId: string; qboPaymentId: string; amount: unknown; date: string; reference?: string | null;
}) {
  const principal = cents(input.amount);
  if (!input.organizationId || !input.invoiceId || !validQboPaymentIdentity(input.qboPaymentId, input.date) || principal === null || principal <= 0 || principal > MAX_INVOICE_PAYMENT_CENTS) throw new Error('Invalid QuickBooks invoice payment');
  return {
    organization_id: input.organizationId,
    company_id: input.organizationId,
    invoice_id: input.invoiceId,
    qbo_payment_id: input.qboPaymentId,
    payment_date: input.date,
    amount: principal / 100,
    convenience_fee_amount: 0,
    payment_method: 'qbo_payments',
    payment_processor: null,
    reference_number: input.reference ?? null,
  };
}

type ExistingInvoiceAllocation = { id: string; amount: unknown; convenience_fee_amount?: unknown };
/** A repeat is safe only if recorded principal agrees exactly; never rewrite historical fees. */
export function qboPrincipalMatches(row: ExistingInvoiceAllocation, amount: unknown): boolean {
  const gross = cents(row.amount);
  const fee = cents(row.convenience_fee_amount ?? 0);
  const provider = cents(amount);
  return gross !== null && fee !== null && provider !== null && provider > 0 && gross > fee && gross - fee === provider;
}

export async function ensureQboInvoiceAllocation(
  amount: unknown,
  lookup: () => Promise<ExistingInvoiceAllocation | null>,
  insert: () => Promise<{ id: string | null; conflict: boolean }>
): Promise<{ id: string; inserted: boolean }> {
  const matching = (row: ExistingInvoiceAllocation | null) => {
    if (!row || !qboPrincipalMatches(row, amount)) throw new Error('Payment allocation requires reconciliation review');
    return { id: row.id, inserted: false };
  };
  const existing = await lookup();
  if (existing) return matching(existing);
  const created = await insert();
  if (created.conflict) return matching(await lookup());
  if (!created.id) throw new Error('Payment allocation not recorded');
  return { id: created.id, inserted: true };
}

/** Compare monetary snapshots without overwriting local ledger-derived balances or workflow status. */
export function compareQboInvoiceBalance(
  provider: { TotalAmt?: unknown; Balance?: unknown },
  local: { total: unknown; amount_due: unknown; amount_paid: unknown; credit_applied_amount?: unknown }
): 'matched' | 'mismatch' | 'unsupported' {
  const providerTotal = cents(provider.TotalAmt);
  const providerDue = cents(provider.Balance);
  const localTotal = cents(local.total);
  const localDue = cents(local.amount_due);
  const localPaid = cents(local.amount_paid);
  const localCredit = cents(local.credit_applied_amount ?? 0);
  if (providerTotal === null || providerDue === null || localTotal === null || localDue === null || localPaid === null || localCredit === null
    || providerDue > providerTotal || localDue > localTotal || localPaid > localTotal || localTotal - localDue - localCredit !== localPaid)
    return 'unsupported';
  return providerTotal === localTotal && providerDue === localDue ? 'matched' : 'mismatch';
}

/** Empty queries omit Payment. A missing or malformed query response is a sync failure. */
export function readQboPaymentQuery(data: unknown): Record<string, unknown>[] | null {
  if (!data || typeof data !== 'object' || Array.isArray(data) || !('QueryResponse' in data)) return null;
  const query = data.QueryResponse;
  if (!query || typeof query !== 'object' || Array.isArray(query)) return null;
  if (!('Payment' in query)) return [];
  const rows = query.Payment;
  if (!Array.isArray(rows) || rows.some(row => !row || typeof row !== 'object' || Array.isArray(row))) return null;
  return rows;
}

/** Unmapped Stripe receipts require explicit accounting reconciliation, never amount-based matching. */
export function requireUnambiguousQboImport(rows: readonly {qbo_payment_id?: unknown}[], providerId: string): void {
 if(rows.some(row=>String(row.qbo_payment_id??'')!==providerId))
  throw new Error('Stripe payment requires explicit QuickBooks reconciliation before import');
}

/** Only explicit accounting references are eligible; never match by amount alone. */
export function mjvPayAccountingReference(payment: Payment & {PaymentRefNum?:unknown}): string|null {
 const ref=payment.PaymentRefNum;
 return typeof ref==='string' && /^pi_[A-Za-z0-9]+$/.test(ref) ? ref : null;
}
export async function bindReferencedMjvPayReceipt(input:{payment:Payment & {PaymentRefNum?:unknown;Id?:unknown}; invoiceId:string; amount:number; organizationId:string; realm:string; db:any; sandbox:boolean}):Promise<boolean>{
 const intent=mjvPayAccountingReference(input.payment);
 if(!input.sandbox||!intent||!/^\d+$/.test(input.realm))return false;
 const classified=classifyInvoiceOnlyQboPayment(input.payment);
 if(!classified.ok||classified.allocations.length!==1)return false;
 const {data,error}=await input.db.from('payments').select('id,provider_merchant_account_id')
 .eq('organization_id',input.organizationId).eq('invoice_id',input.invoiceId).eq('payment_processor','stripe')
 .eq('provider_environment','sandbox').eq('stripe_payment_intent_id',intent).maybeSingle();
 if(error)throw error;
 if(!data)return false;
 const result=await input.db.rpc('confirm_sandbox_mjv_pay_qbo_import',{p_realm:input.realm,p_org:input.organizationId,p_payment:data.id,p_merchant:data.provider_merchant_account_id,p_intent:intent,p_qbo_id:String(input.payment.Id),p_invoice:input.invoiceId,p_cents:classified.allocations[0].principalCents});
 if(result.error||result.data!==data.id)throw Error('Stripe accounting binding requires reconciliation review');
 return true;
}

/** Build a bookkeeping Payment, never a QuickBooks Payments charge. Only verified sandbox receipts. */
export function buildMjvPayQboExport(input:{paymentId:string;intent:string;environment:string;processor:string;amount:unknown;fee:unknown;date:string;customerId:string;invoiceId:string;existingQboId?:unknown;reversed:boolean}){
 const gross=cents(input.amount),fee=cents(input.fee);
 if(input.environment!=='sandbox'||input.processor!=='stripe'||input.reversed!==false||input.existingQboId!=null||
 !/^[0-9a-f-]{36}$/i.test(input.paymentId)||!/^pi_[A-Za-z0-9]+$/.test(input.intent)||
 !/^\d+$/.test(input.customerId)||!/^\d+$/.test(input.invoiceId)||!validQboPaymentIdentity(input.paymentId,input.date)||
 gross===null||fee===null||gross<=fee||gross-fee>MAX_INVOICE_PAYMENT_CENTS)throw Error('Receipt requires accounting review');
 const principal=(gross-fee)/100;
 return {requestId:'mjv-'+input.paymentId,body:{CustomerRef:{value:input.customerId},TxnDate:input.date,PaymentRefNum:input.intent,TotalAmt:principal,Line:[{Amount:principal,LinkedTxn:[{TxnId:input.invoiceId,TxnType:'Invoice'}]}]}};
}

type MjvPayExportReceipt = Parameters<typeof buildMjvPayQboExport>[0];

export function assertMjvPayQboInvoiceCapacity(
 invoice:{Id?:unknown; CustomerRef?:{value?:unknown}; Balance?:unknown}|null|undefined,
 receipt:MjvPayExportReceipt,
) {
 if(!invoice||String(invoice.Id)!==receipt.invoiceId||String(invoice.CustomerRef?.value)!==receipt.customerId) {
  throw Error('Provider invoice mapping mismatch');
 }
 const balance=cents(invoice.Balance);
 const gross=cents(receipt.amount),fee=cents(receipt.fee);
 if(balance===null||gross===null||fee===null||gross<=fee||balance<gross-fee) {
  throw Error('QuickBooks invoice balance requires accounting review');
 }
}
type MjvPayAccountingPayment = Payment & {
 Id?:unknown; PaymentRefNum?:unknown; CustomerRef?:{value?:unknown}; TxnDate?:unknown; ProcessPayment?:unknown;
};

export function matchMjvPayAccountingPayment(remote:MjvPayAccountingPayment|null|undefined,receipt:MjvPayExportReceipt):string|null {
 if(!remote||typeof remote.Id!=='string'||!/^\d+$/.test(remote.Id)
   ||remote.TxnDate!==receipt.date||remote.PaymentRefNum!==receipt.intent||String(remote.CustomerRef?.value)!==receipt.customerId||remote.ProcessPayment===true) return null;
 const classified=classifyInvoiceOnlyQboPayment(remote);
 const gross=cents(receipt.amount),fee=cents(receipt.fee);
 if(gross===null||fee===null||!classified.ok||classified.allocations.length!==1
   ||classified.allocations[0].invoiceId!==receipt.invoiceId
   ||classified.allocations[0].principalCents!==gross-fee)return null;
 return remote.Id;
}

export async function findMjvPayAccountingPayment(input:{
 receipt:MjvPayExportReceipt; request:(path:string)=>Promise<{ok:boolean;data?:unknown}>;
}):Promise<string|null>{
 const {receipt}=input;
 if(!/^pi_[A-Za-z0-9]+$/.test(receipt.intent))throw Error('Invalid receipt reference');
 // Two matching references are ambiguous, even if only one matches the amount.
 const query="SELECT * FROM Payment WHERE PaymentRefNum = '"+receipt.intent+"' MAXRESULTS 2";
 const result=await input.request('query?query='+encodeURIComponent(query));
 const rows=result.ok?readQboPaymentQuery(result.data):null;
 if(!rows||rows.length!==1)return null;
 return matchMjvPayAccountingPayment(rows[0],receipt);
}

type QboExportRecord = {
 state: string;
 sandbox_realm_id: string | null;
 qbo_payment_id: string | null;
};

export async function resumeOrExportMjvPayReceipt(input: {
 receipt: MjvPayExportReceipt;
 realm: string;
 existing: QboExportRecord | null;
 reloadQboPaymentId: () => Promise<unknown>;
 readInvoice: () => Promise<Parameters<typeof assertMjvPayQboInvoiceCapacity>[0]>;
 recover: () => Promise<{status:string}>;
 create: () => Promise<string>;
}): Promise<{status:string}> {
 const {existing, receipt, realm} = input;
 if(existing) {
  if(existing.sandbox_realm_id!==null && existing.sandbox_realm_id!==realm) {
   throw Error('Export belongs to another QuickBooks company');
  }
  if(existing.sandbox_realm_id===null) return {status:'manual_review'};
  if(existing.state==='confirmed') {
   // Confirmation can commit between the receipt and export-record reads.
   const boundId=receipt.existingQboId ?? await input.reloadQboPaymentId();
   if(!existing.qbo_payment_id || existing.qbo_payment_id!==boundId) {
    throw Error('Accounting payment binding requires review');
   }
   return {status:'confirmed'};
  }
  return input.recover();
 }
 if(receipt.existingQboId!=null) throw Error('Accounting payment binding requires review');
 assertMjvPayQboInvoiceCapacity(await input.readInvoice(),receipt);
 return {status:await input.create()};
}

export async function executeMjvPayQboExport(input:{organizationId:string;receipt:MjvPayExportReceipt;realm?:string;db:any;request:(path:string,body:unknown)=>Promise<{ok:boolean;data?:any}>;sandbox:boolean}):Promise<'confirmed'|'review_required'|'already_reserved'>{
 if(!input.sandbox)throw Error('Sandbox export disabled');
 const payload=buildMjvPayQboExport(input.receipt);
 if(input.realm!==undefined&&!/^\d+$/.test(input.realm))throw Error('Invalid sandbox company');
 const args={p_org:input.organizationId,p_payment:input.receipt.paymentId,...(input.realm?{p_realm:input.realm}:{})};
 const reservation=await input.db.rpc('reserve_sandbox_mjv_pay_qbo_export',args);
 if(reservation.error)throw reservation.error;
 if(reservation.data==null)return 'already_reserved';
 if(reservation.data!==payload.requestId)throw Error('Unexpected export reservation');
 let qboId:string|null=null;
 try{
 const response=await input.request('payment?requestid='+encodeURIComponent(payload.requestId),payload.body);
 const payment=response.data?.Payment;
 if(response.ok)qboId=matchMjvPayAccountingPayment(payment,input.receipt);
 }catch{ /* uncertain external outcome must never be blindly resent */ }
 const finish=await input.db.rpc('finish_sandbox_mjv_pay_qbo_export',{...args,p_qbo_id:qboId});
 if(finish.error)throw finish.error;
 return qboId&&finish.data===true?'confirmed':'review_required';
}
