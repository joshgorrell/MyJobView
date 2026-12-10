const cents = value => Math.round(Number(value) * 100);
const validId = value => /^\d+$/.test(String(value));
const validAmount = value => Number.isSafeInteger(value) && value > 0;
const link = (amount, id, type) => ({
  Amount: amount / 100,
  LinkedTxn: [{TxnId: String(id), TxnType: type}],
});

export function buildQboCreditApplication({applicationId, amountCents, customerId, invoice, credits, reversal = false}) {
  if (!validAmount(amountCents) || !validId(customerId) || !validId(invoice?.Id)
      || String(invoice.CustomerRef?.value) !== customerId || (!reversal && !(cents(invoice.Balance) >= amountCents))
      || !credits.length) {
    throw Error('Credit application mapping or balance mismatch');
  }
  const seen = new Set();
  let allocated = 0;
  const creditLines = credits.map(({credit, amountCents: amount}) => {
    const id = String(credit?.Id);
    if (!validAmount(amount) || !validId(id) || seen.has(id)
        || String(credit.CustomerRef?.value) !== customerId || (!reversal && !(cents(credit.Balance) >= amount))) {
      throw Error('Credit application mapping or balance mismatch');
    }
    seen.add(id);
    allocated += amount;
    return link(amount, id, 'CreditMemo');
  });
  if (allocated !== amountCents) throw Error('Credit application amounts do not balance');
  return {
    CustomerRef: {value: customerId},
    TotalAmt: 0,
    PrivateNote: 'MJV application ' + applicationId,
    Line: [link(amountCents, invoice.Id, 'Invoice'), ...creditLines],
  };
}

export function verifyQboCreditApplication(remote, payload) {
  if (!remote || !validId(remote.Id) || remote.PrivateNote !== payload.PrivateNote
      || String(remote.CustomerRef?.value) !== payload.CustomerRef.value
      || Number(remote.TotalAmt) !== 0 || Number(remote.UnappliedAmt ?? 0) !== 0
      || remote.Line?.length !== payload.Line.length) {
    throw Error('Credit application evidence mismatch');
  }
  for (const expected of payload.Line) {
    const matches = remote.Line.filter(line => line.LinkedTxn?.length === 1
      && line.LinkedTxn[0].TxnType === expected.LinkedTxn[0].TxnType
      && String(line.LinkedTxn[0].TxnId) === expected.LinkedTxn[0].TxnId
      && cents(line.Amount) === cents(expected.Amount));
    if (matches.length !== 1) throw Error('Credit application links mismatch');
  }
  return String(remote.Id);
}

export function buildQboMemoApplicationReversal(payment, expected, paymentId) {
  if (verifyQboCreditApplication(payment, expected) !== paymentId || !validId(payment.SyncToken)) {
    throw Error('Credit Memo application changed in QuickBooks');
  }
  return {Id: paymentId, SyncToken: String(payment.SyncToken), sparse: true, Line: []};
}

export function verifyQboMemoApplicationReversal(payment, update, expected) {
  if (String(payment?.Id) !== update.Id || !validId(payment.SyncToken)
      || String(payment.SyncToken) === update.SyncToken
      || payment.PrivateNote !== expected.PrivateNote || String(payment.CustomerRef?.value) !== expected.CustomerRef.value
      || cents(payment.TotalAmt) !== 0 || cents(payment.UnappliedAmt ?? 0) !== 0 || (payment.Line ?? []).length !== 0) {
    throw Error('QuickBooks credit reversal evidence mismatch');
  }
}
