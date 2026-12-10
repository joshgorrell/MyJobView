import { verifyAdvanceReversal } from '../_shared/stripe-credit-reversal.mjs';
import { settleStripeAdvanceEvent } from '../_shared/stripe-credit-checkout.mjs';
import { createClient } from 'npm:@supabase/supabase-js@2.57.4';
import { authenticateConnectEvent, connectAccountFetch, mjvPaySandboxConfigured } from '../_shared/mjv-pay-direct.mjs';
import { settleMjvPayRecurring } from '../_shared/mjv-pay-recurring-settlement.mjs';
import { classifyStripeInvoiceEvent } from '../_shared/stripe-invoice-events.mjs';
import { processStripeInvoiceEvent } from '../_shared/stripe-invoice-webhook-processing.mjs';

Deno.serve(async (request: Request) => {
  const reply = (status: number) => new Response(null, { status });
  if (request.method !== 'POST') return reply(405);
  const env = (name: string) => Deno.env.get(name);
  const url = env('SUPABASE_URL');
  const service = env('SUPABASE_SERVICE_ROLE_KEY');
  const secret = env('MJV_PAY_STRIPE_SANDBOX_SECRET');
  const signingSecret = env('MJV_PAY_CONNECT_WEBHOOK_SECRET');
  if (!url || !service || !secret || !signingSecret || !mjvPaySandboxConfigured(env)) return reply(503);

  let event;
  let normalized;
  try {
    event = await authenticateConnectEvent(request, signingSecret);
    normalized = classifyStripeInvoiceEvent(event);
  } catch {
    return reply(400);
  }
  const recurringSuccess = event.type === 'payment_intent.succeeded'
    && event.data?.object?.object === 'payment_intent'
    && /^pi_[A-Za-z0-9]+$/.test(event.data.object.id)
    && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(event.data.object.metadata?.attempt_id ?? '')
    && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(event.data.object.metadata?.authorization_id ?? '');
  const advanceSuccess = event.type === 'payment_intent.succeeded' && Boolean(event.data?.object?.metadata?.credit_checkout_attempt_id);
  const advanceReversal = ['refund.created','refund.updated','charge.dispute.closed'].includes(event.type) && Boolean(event.data?.object?.payment_intent);
  if (!normalized && !recurringSuccess && !advanceSuccess && !advanceReversal) return reply(204);

  const db = createClient(url, service, { auth: { persistSession: false } });
  const { data: binding, error } = await db.from('mjv_pay_connect_accounts').select('organization_id')
    .eq('stripe_account_id', event.account).eq('environment', 'sandbox').maybeSingle();
  if (error) return reply(503);
  if (!binding) return reply(204);
  if (advanceReversal && env('MJV_PAY_SANDBOX_CREDIT_ADVANCE_ENABLED') === 'true') {
    const obj=event.data.object;
    const {data:receipt,error}=await db.from('customer_credit_electronic_receipts').select('*').eq('organization_id',binding.organization_id).eq('processor','stripe').eq('environment','sandbox').eq('account_ref',event.account).eq('payment_ref',obj.payment_intent).maybeSingle();
    if(error)return reply(503);
    if(receipt){
      const kind=event.type==='charge.dispute.closed'?'ach_return':'refund';
      if(obj.status!==(kind==='refund'?'succeeded':'lost'))return reply(204);
      try{
        const args=await verifyAdvanceReversal({receipt,kind,reference:obj.id,secret,fetcher:connectAccountFetch(event.account)});
        const {error}=await db.rpc(args.p_request?'reconcile_sandbox_requested_credit_refund':'reconcile_sandbox_credit_reversal',args);
        if(error)throw error;
        return reply(204);
      }catch{return reply(503);}
    }
  }
  if (advanceSuccess) {
    if (env('MJV_PAY_SANDBOX_CREDIT_ADVANCE_ENABLED') !== 'true') return reply(503);
    try {
      await settleStripeAdvanceEvent({
        event,
        loadAttempt: async (id: string, account: string, payment: string) => {
          const {data,error}=await db.from('customer_credit_checkout_attempts').select('*').eq('id',id).eq('organization_id',binding.organization_id).eq('account_ref',account).eq('payment_ref',payment).maybeSingle();
          if(error) throw error;
          return data;
        },
        resolveSecret: async () => secret,
        settle: async (args: Record<string, unknown>) => {
          const {data,error}=await db.rpc('settle_sandbox_credit_checkout',args);
          if(error) throw error;
          return data;
        },
      });
      return reply(204);
    } catch { return reply(503); }
  }
  if (recurringSuccess) {
    const intent = event.data.object;
    const attemptId = intent.metadata.attempt_id;
    const { data: attempt, error: lookupError } = await db.from('stripe_recurring_attempts')
      .select('id,execution_state').eq('organization_id', binding.organization_id)
      .eq('id', attemptId).eq('merchant_account_id', event.account)
      .eq('authorization_id', intent.metadata.authorization_id).eq('connect_direct', true).maybeSingle();
    if (lookupError) return reply(503);
    if (!attempt) return reply(204);
    // Stripe can deliver success before the execution worker binds the PaymentIntent.
    if (attempt.execution_state !== 'submitted') return reply(503);
    try {
      await settleMjvPayRecurring({
        db, secret, organizationId: binding.organization_id, attemptId,
        expectedIntentId: intent.id, expectedAccountId: event.account,
      });
      return reply(204);
    } catch {
      return reply(503);
    }
  }
  if (!normalized) return reply(204);
  if (normalized.kind === 'settlement' && (
    event.data.object.metadata?.organization_id !== binding.organization_id
    || !/^[0-9a-f-]{36}$/i.test(event.data.object.metadata?.attempt_id ?? '')
  )) return reply(204);

  return processStripeInvoiceEvent({
    db, event, normalized,
    binding: { organization_id: binding.organization_id, merchant_account_id: event.account },
    connectDirect: true,
    fetcher: connectAccountFetch(event.account),
    checkoutSecret: async () => secret,
    postReversals: env('INVOICE_SANDBOX_REFUND_POSTING_ENABLED') === 'true',
    refundSecret: async (intentId: string) => {
      const { data, error } = await db.from('invoice_checkout_attempts').select('id')
        .eq('organization_id', binding.organization_id).eq('merchant_account_id', event.account)
        .eq('connect_direct', true).eq('state', 'verified').eq('payment_intent_id', intentId).maybeSingle();
      if (error) return null;
      if (data) return secret;
      const { data: recurring, error: recurringError } = await db.from('stripe_recurring_attempts').select('id')
        .eq('organization_id', binding.organization_id).eq('merchant_account_id', event.account)
        .eq('connect_direct', true).not('settled_payment_id', 'is', null).eq('payment_intent_id', intentId).maybeSingle();
      return recurringError || !recurring ? null : secret;
    },
  });
});
