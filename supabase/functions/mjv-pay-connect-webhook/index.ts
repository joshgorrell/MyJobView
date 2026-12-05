import { createClient } from 'npm:@supabase/supabase-js@2.57.4';
import { authenticateConnectEvent, connectAccountFetch, mjvPaySandboxConfigured } from '../_shared/mjv-pay-direct.mjs';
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
  if (!normalized) return reply(204);

  const db = createClient(url, service, { auth: { persistSession: false } });
  const { data: binding, error } = await db.from('mjv_pay_connect_accounts').select('organization_id')
    .eq('stripe_account_id', event.account).eq('environment', 'sandbox').maybeSingle();
  if (error) return reply(503);
  if (!binding) return reply(204);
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
      return error || !data ? null : secret;
    },
  });
});
