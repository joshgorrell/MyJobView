import { createClient } from 'npm:@supabase/supabase-js@2.57.4';
import { isMyJobViewOrigin, resolveDealerOrigin } from '../_shared/mjv-pay-onboarding.mjs';
import { connectAccountFetch, mjvPaySandboxConfigured, readConnectPaymentMethods } from '../_shared/mjv-pay-direct.mjs';
import { executeSandboxCheckout, reconcilePortalSandboxCheckout } from '../_shared/stripe-sandbox-checkout.mjs';

Deno.serve(async (request: Request) => {
  const env = (name: string) => Deno.env.get(name);
  const url = env('SUPABASE_URL');
  const secret = env('MJV_PAY_STRIPE_SANDBOX_SECRET');
  const service = env('SUPABASE_SERVICE_ROLE_KEY');
  const anon = env('SUPABASE_ANON_KEY');
  const requestOrigin = request.headers.get('origin');
  const headers = {
    'access-control-allow-origin': requestOrigin && isMyJobViewOrigin(requestOrigin) ? requestOrigin : 'null',
    'vary': 'Origin',
    'access-control-allow-headers': 'authorization, apikey, x-client-info, content-type',
    'access-control-allow-methods': 'POST, OPTIONS',
    'cache-control': 'no-store',
  };
  const reply = (status: number, body: unknown) => Response.json(body, { status, headers });
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (request.method !== 'POST') return reply(405, { error: 'method_not_allowed' });
  if (!url || !secret || !service || !anon || !mjvPaySandboxConfigured(env)
      || env('MJV_PAY_SANDBOX_CHECKOUT_ENABLED') !== 'true'
      || !env('MJV_PAY_CONNECT_WEBHOOK_SECRET')?.startsWith('whsec_')) {
    return reply(503, { error: 'sandbox_disabled' });
  }
  if (requestOrigin !== null && !isMyJobViewOrigin(requestOrigin)) return reply(403, { error: 'origin_mismatch' });
  const bearer = request.headers.get('authorization');
  if (!bearer?.startsWith('Bearer ')) return reply(401, { error: 'unauthorized' });

  try {
    const auth = createClient(url, anon, { auth: { persistSession: false } });
    const { data: { user }, error: authError } = await auth.auth.getUser(bearer.slice(7));
    if (authError || !user) return reply(401, { error: 'unauthorized' });

    const db = createClient(url, service, { auth: { persistSession: false } });
    const { data: profile, error: profileError } = await db.from('profiles')
      .select('organization_id,contact_id,is_active').eq('id', user.id).maybeSingle();
    if (profileError || !profile?.organization_id || !profile.contact_id || profile.is_active !== true) {
      return reply(403, { error: 'customer_required' });
    }
    const { data: organization, error: organizationError } = await db.from('organizations')
      .select('subdomain').eq('id', profile.organization_id).maybeSingle();
    const origin = organization && resolveDealerOrigin(requestOrigin, organization.subdomain);
    if (organizationError || !origin) return reply(403, { error: 'origin_mismatch' });

    const { action, invoiceId, attemptId, method, amountCents, balanceCents = amountCents } = await request.json();
    if (typeof invoiceId !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(invoiceId)) {
      return reply(400, { error: 'invalid_request' });
    }
    const org = profile.organization_id;
    const scope = { p_org: org, p_invoice: invoiceId, p_contact: profile.contact_id };
    const isQuote = action === 'quote';
    const isStatus = action === 'status';
    if (isStatus && (typeof attemptId !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(attemptId))) {
      return reply(400, { error: 'invalid_request' });
    }
    if (!isQuote && !isStatus && (action !== 'checkout' || !['card', 'ach'].includes(method)
        || !Number.isSafeInteger(amountCents) || amountCents < 50 || !Number.isSafeInteger(balanceCents)
        || balanceCents < amountCents || balanceCents > 9999999999)) {
      return reply(400, { error: 'invalid_request' });
    }
    const { data: boundSession, error: sessionError } = await db.rpc('read_open_mjv_pay_invoice_session', scope).maybeSingle();
    if (sessionError) return reply(409, { error: 'checkout_unavailable' });
    const activeSession = boundSession as {
      id: string; merchant_account_id: string; session_id: string; organization_id: string; invoice_id: string;
      state: string; connect_direct: boolean; amount_cents: number;
    } | null;
    if (isStatus && activeSession?.id !== attemptId) {
      const { data: confirmed, error } = await db.rpc('read_confirmed_mjv_pay_invoice_session', { ...scope, p_attempt: attemptId });
      if (error || confirmed !== true) return reply(409, { error: 'checkout_unavailable' });
      return reply(200, { status: 'payment_confirmed' });
    }
    if (activeSession) {
      const state = await reconcilePortalSandboxCheckout({
        attempt: activeSession, secret, fetcher: connectAccountFetch(activeSession.merchant_account_id),
        postSettlement: async (evidence: { paymentIntentId: string; details: unknown }) => {
          const { error } = await db.rpc('record_sandbox_invoice_settlement', {
            p_org: org, p_attempt: activeSession.id, p_intent: evidence.paymentIntentId, p_details: evidence.details,
          });
          if (error) throw error;
        },
      });
      if (state === 'payment_pending' || state === 'payment_confirmed') return reply(200, { status: state });
      if (isStatus && state !== 'expired') return reply(200, { status: state });
      if (state === 'expired') {
        const { error: releaseError } = await db.rpc('release_expired_mjv_pay_invoice_session', {
          ...scope, p_attempt: activeSession.id, p_account: activeSession.merchant_account_id, p_session: activeSession.session_id,
        });
        if (releaseError) return reply(409, { error: 'checkout_unavailable' });
        if (isStatus) return reply(200, { status: 'expired' });
      }
    }
    const { data, error } = await db.rpc('read_mjv_pay_portal_amounts', scope).maybeSingle();
    const quote = data as { amount_cents: number; reserved_cents: number | null; stripe_account_id: string; card_available: boolean; ach_available: boolean } | null;
    if (error || !quote || (quote.reserved_cents ?? quote.amount_cents) < 50
        || (!isQuote && (quote.amount_cents !== balanceCents
          || (quote.reserved_cents !== null && quote.reserved_cents !== amountCents)))) {
      return reply(409, { error: 'checkout_unavailable' });
    }
    const providerMethods = await readConnectPaymentMethods({ secret, accountId: quote.stripe_account_id });
    const methods = providerMethods.filter(option => option === 'card' ? quote.card_available : quote.ach_available);
    if (isQuote && methods.length) return reply(200, { amountCents: quote.amount_cents, reservedCents: quote.reserved_cents, currency: 'usd', methods });
    if (!methods.includes(method)) return reply(409, { error: 'checkout_unavailable' });

    const { data: attempt, error: reserveError } = await db.rpc('reserve_mjv_pay_invoice_checkout', {
      ...scope, p_method: method, p_confirmed_amount_cents: amountCents, p_balance_cents: balanceCents,
    });
    if (reserveError || !attempt?.connect_direct || attempt.merchant_account_id !== quote.stripe_account_id || attempt.amount_cents !== amountCents) {
      return reply(409, { error: 'checkout_unavailable' });
    }

    if (attempt.state === 'open' && attempt.checkout_url) {
      return reply(200, { url: attempt.checkout_url, attemptId: attempt.id });
    }
    const result = await executeSandboxCheckout({
      attempt, secret, returnOrigin: origin, successUrl: origin + (attempt.portal_checkout ? '/portal?tab=invoices&mjvPayCheckout=returned' : '/portal'),
      cancelUrl: origin + (attempt.portal_checkout ? '/portal?tab=invoices&mjvPayCheckout=canceled' : '/portal'),
      fetcher: connectAccountFetch(attempt.merchant_account_id),
    });
    const { error: bindError } = await db.rpc('bind_sandbox_checkout_session', {
      p_org: org, p_attempt: attempt.id, p_session: result.sessionId, p_url: result.url,
    });
    if (bindError) return reply(409, { error: 'checkout_unavailable' });
    return reply(200, { url: result.url, attemptId: attempt.id });
  } catch {
    return reply(409, { error: 'checkout_unavailable' });
  }
});
