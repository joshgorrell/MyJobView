import { connectAccountFetch } from './mjv-pay-direct.mjs';
import { RecurringSettlementFailedError, retrieveRecurringSettlement } from './stripe-recurring-settlement.mjs';

export async function settleMjvPayRecurring({ db, secret, organizationId, attemptId, expectedIntentId, expectedAccountId, fetcher = fetch }) {
  const args = { p_org: organizationId, p_attempt: attemptId };
  const { data: context, error } = await db.rpc('read_mjv_pay_recurring_context', args);
  const attempt = context?.attempt;
  if (error || !attempt?.connect_direct || attempt.execution_state !== 'submitted'
      || (expectedIntentId !== undefined && attempt.payment_intent_id !== expectedIntentId)
      || (expectedAccountId !== undefined && attempt.merchant_account_id !== expectedAccountId)) {
    throw Error('Recurring attempt unavailable');
  }
  const { data: receipt, error: receiptError } = await db.rpc('read_sandbox_recurring_settlement_receipt', args);
  if (receiptError) throw receiptError;
  if (receipt) return receipt;

  let evidence;
  try {
    evidence = await retrieveRecurringSettlement({
      ...context, secret, allowInactive: true, fetcher: connectAccountFetch(attempt.merchant_account_id, fetcher),
    });
  } catch (error) {
    if (error instanceof RecurringSettlementFailedError) {
      const { data: recorded, error: recordError } = await db.rpc('record_mjv_pay_recurring_ach_failure', {
        ...args, p_intent: attempt.payment_intent_id, p_status: error.status,
      });
      if (recordError || !recorded) throw Error('Recurring payment failure requires review');
    }
    throw error;
  }
  const { data: paymentId, error: settlementError } = await db.rpc('record_sandbox_recurring_settlement', {
    ...args, p_intent: evidence.paymentIntentId, p_method: evidence.method, p_details: evidence.details,
  });
  if (settlementError || !paymentId) throw Error('Recurring settlement requires review');
  return paymentId;
}
