import { createClient } from 'npm:@supabase/supabase-js@2.57.4';
import { isMyJobViewOrigin, resolveDealerOrigin } from '../_shared/mjv-pay-onboarding.mjs';
import { connectAccountFetch, mjvPaySandboxConfigured, readConnectPaymentMethods } from '../_shared/mjv-pay-direct.mjs';
import { createRecurringSetup, recurringSetupRetryReference } from '../_shared/stripe-recurring-setup.mjs';
import { summarizeRecurringBank, verifySandboxRecurringMethod, verifyStripeRecurringAuthorization } from '../_shared/stripe-recurring-authorization.mjs';

import { readRecurringCardSummary } from '../_shared/mjv-pay-recurring-card-summary.mjs';

type RecurringAuthorizationRow = {
  id: string;
  max_amount_cents: number;
  authorized_at: string;
  merchant_account_id: string;
  stripe_customer_id: string;
  payment_method_id: string;
  payment_type: 'card' | 'ach';
  stripe_mandate_id: string | null;
};

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

Deno.serve(async (req: Request) => {
  const env = (key: string) => Deno.env.get(key);
  const url = env('SUPABASE_URL');
  const anon = env('SUPABASE_ANON_KEY');
  const service = env('SUPABASE_SERVICE_ROLE_KEY');
  const secret = env('MJV_PAY_STRIPE_SANDBOX_SECRET');
  const publishableKey = env('MJV_PAY_STRIPE_SANDBOX_PUBLISHABLE_KEY');
  const requestOrigin = req.headers.get('origin');
  const headers = {
    'access-control-allow-origin': requestOrigin && isMyJobViewOrigin(requestOrigin) ? requestOrigin : 'null',
    'vary': 'Origin',
    'access-control-allow-headers': 'authorization, apikey, x-client-info, content-type',
    'access-control-allow-methods': 'POST, OPTIONS',
    'cache-control': 'no-store',
  };
  const reply = (status: number, data: unknown) => Response.json(data, { status, headers });
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (req.method !== 'POST') return reply(405, { error: 'method_not_allowed' });
  if (!url || !anon || !service || !secret || !mjvPaySandboxConfigured(env)) {
    return reply(503, { error: 'sandbox_disabled' });
  }
  if (requestOrigin !== null && !isMyJobViewOrigin(requestOrigin)) return reply(403, { error: 'origin_mismatch' });
  const token = req.headers.get('authorization');
  if (!token?.startsWith('Bearer ')) return reply(401, { error: 'unauthorized' });

  try {
    const auth = createClient(url, anon, { auth: { persistSession: false } });
    const { data: { user }, error: authError } = await auth.auth.getUser(token.slice(7));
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

    const { action, authorizationId, requestId, accepted, maxAmountCents, setupIntentId, customerId, replaceAuthorizationId, paymentType = 'card' } = await req.json();
    const organizationId = profile.organization_id;
    const contactId = profile.contact_id;
    const scope = { p_org: organizationId, p_contact: contactId };
    if (action === 'status') {
      const { data, error } = await db.from('stripe_recurring_authorizations')
        .select('id,max_amount_cents,authorized_at,merchant_account_id,stripe_customer_id,payment_method_id,payment_type,stripe_mandate_id').eq('organization_id', organizationId)
        .eq('contact_id', contactId).eq('connect_direct', true).is('revoked_at', null)
        .order('authorized_at', { ascending: false });
      if (error) return reply(409, { error: 'authorization_unavailable' });
      let canEnroll = false;
      let canEnrollAch = false;
      if (env('MJV_PAY_SANDBOX_RECURRING_ENABLED') === 'true' && /^pk_test_[A-Za-z0-9_]+$/.test(publishableKey ?? '')) {
        const { data: account, error: accountError } = await db.rpc('read_mjv_pay_recurring_account', scope);
        canEnroll = !accountError && Boolean(account);
        if (canEnroll) {
          canEnrollAch = await readConnectPaymentMethods({ secret, accountId: account })
            .then(methods => methods.includes('ach'), () => false);
        }
      }
      const { data: issues, error: issuesError } = await db.rpc('list_mjv_pay_customer_recurring_issues', scope);
      if (issuesError) return reply(409, { error: 'authorization_unavailable' });
      const authorizations = await Promise.all((data ?? []).map(async (item: RecurringAuthorizationRow) => {
        const { id, max_amount_cents, authorized_at, payment_type } = item;
        if (payment_type === 'ach') {
          try {
            const method = await verifySandboxRecurringMethod({ secret, customerId: item.stripe_customer_id,
              paymentMethodId: item.payment_method_id, paymentType: 'ach', mandateId: item.stripe_mandate_id,
              fetcher: connectAccountFetch(item.merchant_account_id) });
            return { id, max_amount_cents, authorized_at, payment_type, bank: summarizeRecurringBank(method) };
          } catch {
            return { id, max_amount_cents, authorized_at, payment_type, bank: null };
          }
        }
        try {
          const card = await readRecurringCardSummary({ authorization: item, secret });
          return { id, max_amount_cents, authorized_at, card };
        } catch {
          return { id, max_amount_cents, authorized_at, card: null };
        }
      }));
      return reply(200, { canEnroll, canEnrollAch, authorizations, issues });
    }
    if (action === 'revoke') {
      if (typeof authorizationId !== 'string' || !uuid.test(authorizationId)) return reply(400, { error: 'invalid_request' });
      const { data, error } = await db.rpc('revoke_mjv_pay_recurring_authorization', { ...scope, p_id: authorizationId });
      return error || data !== true ? reply(404, { error: 'authorization_unavailable' }) : reply(200, { revoked: true });
    }

    if (env('MJV_PAY_SANDBOX_RECURRING_ENABLED') !== 'true') return reply(503, { error: 'sandbox_disabled' });
    if (!['card', 'ach'].includes(paymentType) || !['prepare', 'enroll'].includes(action) || accepted !== true || typeof requestId !== 'string'
        || !uuid.test(requestId) || !Number.isSafeInteger(maxAmountCents) || maxAmountCents < 1 || maxAmountCents > 9999999999) {
      return reply(400, { error: 'explicit_consent_required' });
    }
    const { data: merchantAccountId, error: merchantError } = await db.rpc('read_mjv_pay_recurring_account', scope);
    if (merchantError || !merchantAccountId) return reply(409, { error: 'merchant_unavailable' });
    if (replaceAuthorizationId != null) {
      if (paymentType !== 'card' || typeof replaceAuthorizationId !== 'string' || !uuid.test(replaceAuthorizationId)) return reply(400, { error: 'invalid_replacement' });
      const {data:previous,error:previousError}=await db.from('stripe_recurring_authorizations')
        .select('max_amount_cents').eq('payment_type','card').eq('id',replaceAuthorizationId).eq('organization_id',organizationId)
        .eq('contact_id',contactId).eq('merchant_account_id',merchantAccountId).eq('connect_direct',true).maybeSingle();
      if(previousError||!previous||Number(previous.max_amount_cents)!==maxAmountCents)return reply(409,{error:'authorization_unavailable'});
    }
    const fetcher = connectAccountFetch(merchantAccountId);
    const methods = await readConnectPaymentMethods({ secret, accountId: merchantAccountId });
    if (!methods.includes(paymentType)) return reply(409, { error: 'payment_method_unavailable' });
    const { data: reserved, error: reservationError } = await db.rpc('reserve_sandbox_stripe_setup_retry', {
      ...scope, p_request: requestId, p_merchant: merchantAccountId, p_max: maxAmountCents,
    });
    if (reservationError || reserved !== true) return reply(409, { error: 'setup_retry_requires_review' });
    const reference = await recurringSetupRetryReference({ organizationId, contactId, merchantAccountId, requestId });
    const consentReference = (paymentType === 'ach' ? 'connect-ach-' : 'connect-') + reference + (replaceAuthorizationId ? '-replace-' + replaceAuthorizationId : '');
    const options = { secret, merchantAccountId, organizationId, contactId, consentReference, maxAmountCents, paymentType, fetcher };

    if (action === 'prepare') {
      if (!/^pk_test_[A-Za-z0-9_]+$/.test(publishableKey ?? '')) return reply(503, { error: 'sandbox_disabled' });
      const { clientSecret, setupIntentId, customerId } = await createRecurringSetup(options);
      return reply(200, { clientSecret, setupIntentId, customerId, connectedAccountId: merchantAccountId, publishableKey });
    }

    const verified = await verifyStripeRecurringAuthorization({ ...options, setupIntentId, customerId });
    const operation = paymentType === 'ach' ? 'record_mjv_pay_recurring_ach_authorization'
      : replaceAuthorizationId ? 'replace_mjv_pay_recurring_authorization' : 'record_mjv_pay_recurring_authorization';
    const { data, error } = await db.rpc(operation, {
      ...(replaceAuthorizationId ? { p_old: replaceAuthorizationId } : {}),
      ...(paymentType === 'ach' ? { p_mandate: verified.mandateId } : {}),
      ...scope, p_merchant: verified.merchantAccountId, p_customer: verified.customerId,
      p_setup: verified.setupIntentId, p_method: verified.paymentMethodId, p_consent: verified.consentReference,
      p_max: verified.maxAmountCents,
    });
    return error || !data ? reply(409, { error: 'authorization_unavailable' }) : reply(200, { authorizationId: data, bank: verified.bank ?? null });
  } catch {
    return reply(409, { error: 'authorization_unavailable' });
  }
});
