import { createClient } from 'npm:@supabase/supabase-js@2.57.4';
import { isMyJobViewOrigin, resolveDealerOrigin } from '../_shared/mjv-pay-onboarding.mjs';
import { connectAccountFetch, mjvPaySandboxConfigured, readConnectPaymentMethods } from '../_shared/mjv-pay-direct.mjs';
import { createRecurringSetup, recurringSetupRetryReference } from '../_shared/stripe-recurring-setup.mjs';
import { verifyStripeRecurringAuthorization } from '../_shared/stripe-recurring-authorization.mjs';

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

Deno.serve(async (request: Request) => {
  const env = (name: string) => Deno.env.get(name);
  const origin = request.headers.get('origin');
  const headers = {
    'access-control-allow-origin': isMyJobViewOrigin(origin) ? origin! : 'null',
    'access-control-allow-headers': 'authorization, apikey, x-client-info, content-type',
    'access-control-allow-methods': 'POST, OPTIONS',
    'cache-control': 'no-store',
    vary: 'Origin',
  };
  const reply = (status: number, data: object) => Response.json(data, { status, headers });
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (request.method !== 'POST') return reply(405, { error: 'Only POST is supported.' });

  const url = env('SUPABASE_URL');
  const key = env('SUPABASE_ANON_KEY');
  const service = env('SUPABASE_SERVICE_ROLE_KEY');
  const secret = env('MJV_PAY_STRIPE_SANDBOX_SECRET');
  const publishableKey = env('MJV_PAY_STRIPE_SANDBOX_PUBLISHABLE_KEY');
  if (!url || !key || !service || !secret || !publishableKey || !/^pk_test_[A-Za-z0-9_]+$/.test(publishableKey) ||
      !mjvPaySandboxConfigured(env) || env('MJV_PAY_SANDBOX_RECURRING_ENABLED') !== 'true') {
    return reply(503, { error: 'MJVPay sandbox enrollment is unavailable.' });
  }
  const authorization = request.headers.get('authorization');
  if (!authorization?.startsWith('Bearer ') || (origin !== null && !isMyJobViewOrigin(origin))) {
    return reply(403, { error: 'Security Contract Management access is required.' });
  }

  try {
    const input = await request.json();
    if (!input || typeof input !== 'object' || Array.isArray(input) ||
        Object.keys(input).some(key => !['action','contractId','requestId','paymentType','setupIntentId','customerId'].includes(key))) {
      return reply(400, { error: 'Only sandbox enrollment references are accepted.' });
    }
    const { action, contractId, requestId, paymentType, setupIntentId, customerId } = input;
    if (!['status','prepare','verify'].includes(action) || typeof contractId !== 'string' || !uuid.test(contractId) ||
        (action !== 'status' && (typeof requestId !== 'string' || !uuid.test(requestId) || !['card','ach'].includes(paymentType))) ||
        (action === 'verify' && (typeof setupIntentId !== 'string' || typeof customerId !== 'string'))) {
      return reply(400, { error: 'Invalid sandbox enrollment request.' });
    }

    const caller = createClient(url, key, { global: { headers: { Authorization: authorization } }, auth: { persistSession: false } });
    const { data: { user }, error: authError } = await caller.auth.getUser(authorization.slice(7));
    if (authError || !user) return reply(403, { error: 'Sign in again to verify the test payment method.' });
    const { data: review, error: reviewError } = await caller.rpc('staff_security_onboarding', { p_action: 'review', p_id: contractId });
    if (reviewError || review?.id !== contractId || review.status !== 'draft') {
      return reply(403, { error: 'Open an unsent draft with Contract Management access.' });
    }

    const db = createClient(url, service, { auth: { persistSession: false } });
    const { data: contract, error: contractError } = await db.from('security_contracts')
      .select('id,organization_id,contact_id,status,agreement_type,security_billing_mode,invitation_sent_at,customer_completed_at')
      .eq('id', contractId).single();
    if (contractError || !contract || contract.status !== 'draft' || contract.invitation_sent_at || contract.customer_completed_at ||
        (contract.agreement_type ?? 'monitoring') !== 'monitoring' || contract.security_billing_mode !== 'autopay') {
      return reply(409, { error: 'Sandbox enrollment requires an unsent monitoring draft with AutoPay.' });
    }
    const { data: organization } = await db.from('organizations').select('subdomain').eq('id', contract.organization_id).single();
    if (!organization || !resolveDealerOrigin(origin, organization.subdomain)) {
      return reply(403, { error: 'Open this draft from its dealer site.' });
    }
    const { data: merchant, error: merchantError } = await db.from('mjv_pay_connect_accounts')
      .select('stripe_account_id').eq('organization_id', contract.organization_id).eq('environment','sandbox')
      .not('activated_at','is',null).maybeSingle();
    if (merchantError || !merchant) return reply(409, { error: 'Connect and activate the dealer’s MJVPay sandbox account.' });

    const merchantAccountId = merchant.stripe_account_id;
    const methods = await readConnectPaymentMethods({ secret, accountId: merchantAccountId });
    const monthlyPrice = Number(review.document?.monthly_price);
    const maxAmountCents = Math.round(monthlyPrice * 100);
    const version = review.document_version;
    if (!Number.isSafeInteger(maxAmountCents) || maxAmountCents <= 0 || maxAmountCents > 9999999999 ||
        typeof version !== 'string' || !/^[a-f0-9]{32}$/.test(version)) {
      return reply(409, { error: 'Save a draft with a valid monitoring price before testing payment setup.' });
    }
    if (action === 'status') return reply(200, { methods });
    if (!methods.includes(paymentType)) return reply(409, { error: 'This test payment method is unavailable.' });

    const organizationId = contract.organization_id;
    const contactId = contract.contact_id;
    const reference = 'security-' + await recurringSetupRetryReference({
      organizationId, contactId, merchantAccountId, requestId: [requestId, contractId, version, paymentType].join(':'),
    });
    const scope = {
      p_org: organizationId, p_contract: contractId, p_contact: contactId, p_request: requestId,
      p_merchant: merchantAccountId, p_max: maxAmountCents, p_version: version, p_reference: reference,
    };
    const { data: reserved, error: reserveError } = await db.rpc('security_record_sandbox_setup', { ...scope, p_reserve: action === 'prepare' });
    if (reserveError || reserved !== true) return reply(409, { error: 'This setup expired or the draft changed. Start a new test.' });

    const options = {
      secret, organizationId, contactId, merchantAccountId, consentReference: reference, maxAmountCents, paymentType,
      fetcher: connectAccountFetch(merchantAccountId),
    };
    if (action === 'prepare') {
      const setup = await createRecurringSetup(options);
      return reply(200, { clientSecret: setup.clientSecret, customerId: setup.customerId, setupIntentId: setup.setupIntentId,
        connectedAccountId: merchantAccountId, publishableKey });
    }
    const verified = await verifyStripeRecurringAuthorization({ ...options, setupIntentId, customerId });
    const { data: recorded, error: recordError } = await db.rpc('security_record_sandbox_setup', { ...scope, p_setup: verified.setupIntentId });
    if (recordError || recorded !== true) return reply(409, { error: 'The draft changed while verifying the test setup. Start a new test.' });
    return reply(200, { verified: true });
  } catch {
    return reply(409, { error: 'Stripe could not complete this sandbox enrollment. Check the test account and try again.' });
  }
});
