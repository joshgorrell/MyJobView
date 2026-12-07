const cents = value => Math.round(Number(value) * 100);
const id = value => /^\d+$/.test(String(value));
const invoiceId = line => line?.LinkedTxn?.[0]?.TxnId;

function linesByInvoice(lines) {
  const result = new Map();
  for (const line of lines) {
    const key = String(invoiceId(line));
    const amount = cents(line.Amount);
    if (line.LinkedTxn?.length !== 1 || line.LinkedTxn[0].TxnType !== 'Invoice'
        || !id(key) || !Number.isSafeInteger(amount) || amount <= 0 || result.has(key)) {
      throw Error('Advance payment has unsupported invoice links');
    }
    result.set(key, amount);
  }
  return result;
}

export function buildQboAdvanceApplication({payment, mapping, invoice, amountCents, reversal = false}) {
  const receiptCents = Number(mapping.receiptCents);
  const remaining = cents(payment?.UnappliedAmt);
  if (!id(mapping.paymentId) || !id(mapping.customerId) || !id(invoice?.Id)
      || String(invoice.CustomerRef?.value) !== mapping.customerId
      || !Number.isSafeInteger(amountCents) || amountCents <= 0
      || !Number.isSafeInteger(receiptCents) || receiptCents <= 0
      || String(payment?.Id) !== mapping.paymentId || !id(payment.SyncToken)
      || String(payment.CustomerRef?.value) !== mapping.customerId
      || payment.PrivateNote !== 'MJV credit ' + mapping.entryId
      || cents(payment.TotalAmt) !== receiptCents || !Number.isSafeInteger(remaining) || remaining < 0
      || (!reversal && remaining < amountCents)) {
    throw Error('Advance payment mapping or balance mismatch');
  }
  const existing = linesByInvoice(payment.Line ?? []);
  if ([...existing.values()].reduce((sum, amount) => sum + amount, remaining) !== receiptCents) {
    throw Error('Advance payment allocation does not balance');
  }
  const target = String(invoice.Id);
  const delta = reversal ? -amountCents : amountCents;
  const next = (existing.get(target) ?? 0) + delta;
  if (next < 0) throw Error('Advance invoice link was changed');
  if (next === 0) existing.delete(target);
  else existing.set(target, next);
  return {
    payload: {
      Id: mapping.paymentId,
      SyncToken: String(payment.SyncToken),
      sparse: true,
      Line: [...existing].map(([invoiceId, amount]) => ({
        Amount: amount / 100,
        LinkedTxn: [{TxnId: invoiceId, TxnType: 'Invoice'}],
      })),
    },
    remaining: remaining - delta,
    receiptCents,
    customerId: mapping.customerId,
    note: payment.PrivateNote,
  };
}

export function verifyQboAdvanceApplication(payment, update) {
  if (!payment || String(payment.Id) !== update.payload.Id || !id(payment.SyncToken)
      || String(payment.SyncToken) === update.payload.SyncToken
      || payment.PrivateNote !== update.note || String(payment.CustomerRef?.value) !== update.customerId
      || cents(payment.TotalAmt) !== update.receiptCents || cents(payment.UnappliedAmt) !== update.remaining) {
    throw Error('Advance payment update evidence mismatch');
  }
  const existing = linesByInvoice(payment.Line ?? []);
  const expected = linesByInvoice(update.payload.Line);
  if (existing.size !== expected.size || [...expected].some(([key, amount]) => existing.get(key) !== amount)) {
    throw Error('Advance payment invoice links mismatch');
  }
}

export async function isExportedQboCreditAdvance({db, organizationId, connection, payment}) {
  if (connection.environment !== 'sandbox') return false;
  const {data, error} = await db.from('customer_credit_qbo_exports')
    .select('entry_id,customer_ref')
    .eq('organization_id', organizationId).eq('realm_id', String(connection.realm_id))
    .eq('object_type', 'payment').eq('state', 'confirmed').eq('object_ref', String(payment.Id)).maybeSingle();
  if (error) throw error;
  const marked = /^MJV credit [\da-f-]{36}$/i.test(payment.PrivateNote ?? '');
  if (!data && !marked) return false;
  if (!data || payment.PrivateNote !== 'MJV credit ' + data.entry_id
      || String(payment.CustomerRef?.value) !== data.customer_ref) {
    throw Error('QuickBooks advance receipt requires accounting review');
  }
  return true;
}
