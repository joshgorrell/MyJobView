import { createClient } from 'npm:@supabase/supabase-js@2.57.4';
import { connectAccountFetch, mjvPaySandboxConfigured, readConnectPaymentMethods } from '../_shared/mjv-pay-direct.mjs';
import { executeSandboxRecurringCharge } from '../_shared/stripe-recurring-execution.mjs';
import { settleMjvPayRecurring } from '../_shared/mjv-pay-recurring-settlement.mjs';
import { dispatchDueRecurring } from '../_shared/mjv-pay-recurring-dispatch.mjs';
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
    if (typeof organizationId !== 'string' || !uuid.test(organizationId)) return reply(400, { error: 'invalid_request' });
    if (action === 'settle' && typeof attemptId === 'string' && uuid.test(attemptId)) {
      const paymentId = await settleMjvPayRecurring({ db, secret, organizationId, attemptId, expectedIntentId: undefined, expectedAccountId: undefined });
      return reply(200, { paymentId });
    }
    const rpc = async (name: string, args: Record<string, unknown>) => {
      const { data, error } = await db.rpc(name, args);
      if (error) throw error;
      return data;
    };
    const execute = async (id: string, stillDue?: () => Promise<boolean>, expectedCents?: number) => {
      const args = { p_org: organizationId, p_attempt: id };
      const context = await rpc('read_mjv_pay_recurring_context', args);
      if (context?.attempt.execution_state !== 'claimed'
          || (expectedCents !== undefined && Number(context.attempt.amount_cents) !== Number(expectedCents))) {
        throw Error('Invalid claim');
      }
      const accountId = context.attempt.merchant_account_id;
      await readConnectPaymentMethods({ secret, accountId });
      const scopedFetch = connectAccountFetch(accountId);
      // Recheck immediately before the provider write, after all Stripe preflight reads.
      const fetcher: typeof fetch = async (input, init) => {
        if (stillDue && init?.method === 'POST') {
          const latest = await rpc('read_mjv_pay_recurring_context', args);
          if (latest?.attempt.execution_state !== 'claimed' || !await stillDue()) throw Error('Invoice no longer due');
        }
        return scopedFetch(input, init);
      };
      const result = await executeSandboxRecurringCharge({ ...context, secret, fetcher });
      await rpc('bind_sandbox_stripe_recurring_result', {
        ...args, p_intent: result.paymentIntentId, p_status: result.status,
      });
      return result.status;
    };

    const executionEnabled = env('MJV_PAY_SANDBOX_RECURRING_ENABLED') === 'true'
      && env('MJV_PAY_CONNECT_WEBHOOK_SECRET')?.startsWith('whsec_');
    if (action === 'preview_due' || action === 'dispatch_due') {
      const startDate = env('MJV_PAY_SANDBOX_DISPATCH_START_DATE');
      const sandboxDealer = env('MJV_PAY_SANDBOX_DISPATCH_ORGANIZATION_ID');
      if (organizationId !== sandboxDealer || !startDate || !/^\d{4}-\d{2}-\d{2}$/.test(startDate)) {
        return reply(503, { error: 'sandbox_dispatch_not_configured' });
      }
      const preview = action === 'preview_due';
      if (!preview && (!executionEnabled || env('MJV_PAY_SANDBOX_DISPATCH_ENABLED') !== 'true')) {
        return reply(503, { error: 'sandbox_disabled' });
      }
      return reply(200, await dispatchDueRecurring({ rpc, organizationId, startDate, preview, execute }));
    }

    if (action !== 'execute' || ![invoiceId, authorizationId].every(id => typeof id === 'string' && uuid.test(id))) {
      return reply(400, { error: 'invalid_request' });
    }
    if (!executionEnabled) return reply(503, { error: 'sandbox_disabled' });
    const id = await rpc('claim_mjv_pay_recurring_invoice', {
      p_org: organizationId, p_invoice: invoiceId, p_authorization: authorizationId,
    }).catch(() => null);
    if (!id) return reply(409, { error: 'attempt_unavailable' });
    claimedId = id;
    return reply(200, { status: await execute(id), attemptId: id });
  } catch (error) {
    if (error instanceof RecurringSettlementPendingError) return reply(202, { status: 'processing' });
    return reply(409, { error: 'reconciliation_required', attemptId: claimedId });
  }
});
