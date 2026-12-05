import { readConnectAccount } from './mjv-pay-connect.mjs';
import { readStripeWebhookBody, verifyStripeInvoiceEvent } from './stripe-invoice-events.mjs';

export function connectAccountFetch(accountId, fetcher = fetch) {
  if (typeof accountId !== 'string' || !/^acct_[A-Za-z0-9]+$/.test(accountId)) throw Error('Invalid Connect account');
  return (input, init) => {
    const url = new URL(input);
    const key = new Headers(init?.headers).get('Authorization');
    if (url.origin !== 'https://api.stripe.com' || url.username || url.password
        || !url.pathname.startsWith('/v1/') || !/^Bearer sk_test_[A-Za-z0-9_]+$/.test(key)) {
      throw Error('Invalid Connect request');
    }
    const headers = new Headers(init.headers);
    headers.set('Stripe-Account', accountId);
    return fetcher(url.href, { ...init, headers, redirect: 'error' });
  };
}

export function mjvPaySandboxConfigured(env) {
  const project = env('SUPABASE_URL');
  return Boolean(project && project === env('MJV_PAY_CONNECT_SANDBOX_PROJECT_URL')
    && /^sk_test_[A-Za-z0-9_]+$/.test(env('MJV_PAY_STRIPE_SANDBOX_SECRET')));
}

export async function requireConnectPaymentCapability({ secret, accountId, method, fetcher = fetch }) {
  const state = await readConnectAccount({ secret, accountId, fetcher });
  if (!state.details_submitted || !state.charges_enabled || !state.payouts_enabled || !state.card_active
      || state.requirements_due || state.verification_pending || state.restricted
      || !['card', 'ach'].includes(method) || (method === 'ach' && !state.ach_active)) {
    throw Error('Connect payment capability unavailable');
  }
}

export async function authenticateConnectEvent(request, secret, now = Date.now()) {
  const event = await verifyStripeInvoiceEvent({
    raw: await readStripeWebhookBody(request),
    signature: request.headers.get('stripe-signature'),
    secret,
    now,
  });
  if (typeof event.account !== 'string' || !/^acct_[A-Za-z0-9]+$/.test(event.account)) {
    throw Error('Connected account required');
  }
  return event;
}
