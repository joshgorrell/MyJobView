import { connectAccountFetch } from './mjv-pay-direct.mjs';

export function cardExpiryStatus(month, year, now = new Date()) {
  if (!Number.isInteger(month) || month < 1 || month > 12 || !Number.isInteger(year) || year < 2000 || year > 9999) return 'unknown';
  const remaining = Date.UTC(year, month, 1) - now.getTime();
  return remaining <= 0 ? 'expired' : remaining <= 7*86400000 ? 'expires_7_days' : remaining <= 30*86400000 ? 'expires_30_days' : 'current';
}

export async function readRecurringCardSummary({ authorization: a, secret, fetcher = fetch, now = new Date() }) {
  if (!/^pm_[A-Za-z0-9]+$/.test(a.payment_method_id) || !/^cus_[A-Za-z0-9]+$/.test(a.stripe_customer_id)) throw Error('Invalid card binding');
  const response = await connectAccountFetch(a.merchant_account_id, fetcher)(
    'https://api.stripe.com/v1/payment_methods/' + a.payment_method_id,
    { method: 'GET', headers: { Authorization: 'Bearer ' + secret }, signal: AbortSignal.timeout(5000) });
  if (!response.ok) throw Error('Card unavailable');
  const p = await response.json();
  if (p.id !== a.payment_method_id || p.customer !== a.stripe_customer_id || p.livemode !== false || p.type !== 'card') throw Error('Card binding mismatch');
  const c = p.card;
  if (!c || !/^\d{4}$/.test(c.last4) || typeof c.brand !== 'string') throw Error('Card summary unavailable');
  const status = cardExpiryStatus(c.exp_month, c.exp_year, now);
  if (status === 'unknown') throw Error('Card expiration unavailable');
  return { id: a.id, brand: c.brand, last4: c.last4, expMonth: c.exp_month, expYear: c.exp_year, status };
}
