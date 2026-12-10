import { createClient } from 'npm:@supabase/supabase-js@2.57.4';
import { connectAccountFetch, mjvPaySandboxConfigured, readConnectPaymentMethods } from '../_shared/mjv-pay-direct.mjs';
import { executeSandboxRecurringCharge } from '../_shared/stripe-recurring-execution.mjs';
import { settleMjvPayRecurring } from '../_shared/mjv-pay-recurring-settlement.mjs';
import { RecurringSettlementPendingError } from '../_shared/stripe-recurring-settlement.mjs';

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

Deno.serve(async (req: Request) => {
  const env = (key: string) => Deno.env.get(key);
  const reply = (status: number, data: unknown) => Response.json(data, { status, headers: { 'cache-control': 'no-store' } });
  if (req.method !== 'POST') return reply(405, { error: 'method_not_allowed' });
  const url = env('SUPABASE_URL');
  const service = env('SUPABASE_SERVICE_ROLE_KEY');
  const secret = env('MJV_PAY_STRIPE_SANDBOX_SECRET');
  if (!url || !service || !secret || !mjvPaySandboxConfigured(env)) return reply(503, { error: 'sandbox_disabled' });
  if (req.headers.get('authorization') !== 'Bearer ' + service) return reply(401, { error: 'unauthorized' });
  const db = createClient(url, service, { auth: { persistSession: false } });
  let claimedId: string | undefined;
  try {
    const { organizationId, action, attemptId, invoiceId, authorizationId } = await req.json();
    if (action === 'dispatch_due' || action === 'reconcile_due') {
      if (env('MJV_PAY_SANDBOX_SCHEDULER_ENABLED') !== 'true' ||
          env('MJV_PAY_SANDBOX_RECURRING_ENABLED') !== 'true' ||
          !env('MJV_PAY_CONNECT_WEBHOOK_SECRET')?.startsWith('whsec_')) {
        return reply(503, { error: 'sandbox_disabled' });
      }
      const reconcile = action === 'reconcile_due';
      const { data: candidates, error } = await db.rpc(reconcile ? 'list_mjv_pay_recurring_settlements' : 'list_mjv_pay_due_recurring', { p_limit: 10 });
      if (error || !Array.isArray(candidates)) return reply(409, { error: 'discovery_failed' });
      const results = [];
      const deadline = Date.now() + 20000;
      for (const candidate of candidates) {
        if (Date.now() >= deadline) break;
        try {
          if (reconcile) {
            const {data:reserved,error:reserveError}=await db.rpc('claim_mjv_pay_settlement_check',{p_org:candidate.organization_id,p_attempt:candidate.attempt_id});
            if(reserveError||reserved!==true){
              results.push({attemptId:candidate.attempt_id,status:reserveError?'review_required':'skipped'});
              continue;
            }
          }
          const response = await fetch(url + '/functions/v1/mjv-pay-recurring-worker', {
            method: 'POST', redirect: 'error', signal: AbortSignal.timeout(Math.max(1, Math.min(10000, deadline - Date.now()))),
            headers: { authorization: 'Bearer ' + service, 'content-type': 'application/json' },
            body: JSON.stringify(reconcile ? { action: 'settle', organizationId: candidate.organization_id, attemptId: candidate.attempt_id } : { action: 'execute', organizationId: candidate.organization_id,
              invoiceId: candidate.invoice_id, authorizationId: candidate.authorization_id }),
          });
          results.push({ invoiceId: candidate.invoice_id, attemptId: candidate.attempt_id, status: response.status });
        } catch {
          results.push({ invoiceId: candidate.invoice_id, attemptId: candidate.attempt_id, status: 'unknown' });
        }
      }
      return reply(200, { results, remaining: candidates.length - results.length });
    }
    if (typeof organizationId !== 'string' || !uuid.test(organizationId)) return reply(400, { error: 'invalid_request' });
    if (action === 'settle' && typeof attemptId === 'string' && uuid.test(attemptId)) {
      const paymentId = await settleMjvPayRecurring({ db, secret, organizationId, attemptId, expectedIntentId: undefined, expectedAccountId: undefined });
      return reply(200, { paymentId });
    }
    if (action !== 'execute' || ![invoiceId, authorizationId].every(id => typeof id === 'string' && uuid.test(id))) {
      return reply(400, { error: 'invalid_request' });
    }
    if (env('MJV_PAY_SANDBOX_RECURRING_ENABLED') !== 'true' || !env('MJV_PAY_CONNECT_WEBHOOK_SECRET')?.startsWith('whsec_')) {
      return reply(503, { error: 'sandbox_disabled' });
    }

    const { data: id, error: claimError } = await db.rpc('claim_mjv_pay_recurring_invoice', {
      p_org: organizationId, p_invoice: invoiceId, p_authorization: authorizationId,
    });
    if (claimError || !id) return reply(409, { error: 'attempt_unavailable' });
    claimedId = id;
    const args = { p_org: organizationId, p_attempt: id };
    const { data: context, error: contextError } = await db.rpc('read_mjv_pay_recurring_context', args);
    if (contextError || context?.attempt.execution_state !== 'claimed') throw Error('Invalid claim');
    const accountId = context.attempt.merchant_account_id;
    const paymentType = context.authorization.payment_type ?? 'card';
    const methods = await readConnectPaymentMethods({ secret, accountId });
    if (!methods.includes(paymentType)) throw Error('Recurring payment capability unavailable');
    // Re-read consent and invoice eligibility after the provider capability check.
    const { data: fresh, error: freshError } = await db.rpc('read_mjv_pay_recurring_context', args);
    if (freshError || fresh?.attempt.execution_state !== 'claimed' ||
        fresh.attempt.merchant_account_id !== accountId ||
        fresh.attempt.authorization_id !== context.attempt.authorization_id ||
        fresh.attempt.amount_cents !== context.attempt.amount_cents ||
        (fresh.authorization.payment_type ?? 'card') !== paymentType) throw Error('Recurring eligibility changed');
    const result = await executeSandboxRecurringCharge({ ...fresh, secret, fetcher: connectAccountFetch(accountId) });
    const { error: bindError } = await db.rpc('bind_sandbox_stripe_recurring_result', {
      ...args, p_intent: result.paymentIntentId, p_status: result.status,
    });
    if (bindError) throw bindError;
    return reply(200, { status: result.status, attemptId: id });
  } catch (error) {
    if (error instanceof RecurringSettlementPendingError) return reply(202, { status: 'processing' });
    return reply(409, { error: 'reconciliation_required', attemptId: claimedId });
  }
});
