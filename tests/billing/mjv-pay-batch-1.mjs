import assert from 'node:assert/strict';
import test from 'node:test';
import { createClient } from '@supabase/supabase-js';
import { createMjvPayHandler } from '../../supabase/functions/_shared/mjv-pay-handler.mjs';

const dealer = '00000000-0000-0000-0000-000000000001';
const otherDealer = '00000000-0000-0000-0000-000000000002';
const app = 'https://northside.myjobview.com';
const project = 'https://sandbox.example.test';
const verified = {
  object: 'account', id: 'acct_dealer', details_submitted: true,
  payouts_enabled: true, charges_enabled: true,
  capabilities: { card_payments: 'active', us_bank_account_ach_payments: 'inactive' },
  requirements: { currently_due: [], past_due: [], pending_verification: [], disabled_reason: null },
};

function fixture(options = {}) {
  const env = {
    SUPABASE_URL: project,
    SUPABASE_ANON_KEY: 'anon',
    SUPABASE_SERVICE_ROLE_KEY: 'service',
    MJV_PAY_STRIPE_SANDBOX_SECRET: 'sk_test_fixture',
    MJV_PAY_CONNECT_SANDBOX_PROJECT_URL: project,
    ...options.env,
  };
  const rows = new Map([[otherDealer, { organization_id: otherDealer, stripe_account_id: 'acct_other', revision: 0 }]]);
  const reservation = new Map();
  const providerKeys = new Set();
  const links = [];
  let stripeAccount = verified;
  let omitResponse = false;
  let lateAccountRead;
  let createCalls = 0;
  if (options.bound) rows.set(dealer, { organization_id: dealer, stripe_account_id: 'acct_dealer', revision: 0, activated_at: null });
  if (options.expired) reservation.set(dealer, 'expired');

  const rest = async (input, init) => {
    const url = new URL(input);
    const headers = new Headers(init.headers);
    if (url.pathname === '/auth/v1/user') {
      assert.equal(headers.get('apikey'), 'anon');
      const authenticated = headers.get('authorization') === 'Bearer session';
      return authenticated ? Response.json({ id: 'admin' }) : Response.json({ message: 'invalid' }, { status: 401 });
    }
    assert.equal(headers.get('apikey'), 'service');
    if (url.pathname.endsWith('/profiles')) {
      assert.equal(url.searchParams.get('id'), 'eq.admin');
      return Response.json([{ organization_id: dealer, is_active: true, role: 'admin', ...options.profile }]);
    }
    if (url.pathname.endsWith('/organizations')) {
      assert.equal(url.searchParams.get('id'), 'eq.' + dealer);
      return Response.json([{ subdomain: 'northside', ...options.organization }]);
    }
    if (url.pathname.endsWith('/rpc/reserve_mjv_pay_connect_account')) {
      const args = JSON.parse(init.body);
      assert.equal(args.p_organization_id, dealer);
      if (!reservation.has(dealer)) reservation.set(dealer, args.p_platform_account_id);
      return Response.json(!rows.has(dealer) && reservation.get(dealer) === args.p_platform_account_id);
    }
    assert.ok(url.pathname.endsWith('/mjv_pay_connect_accounts'));
    if (init.method === 'POST') {
      const row = JSON.parse(init.body);
      assert.equal(row.organization_id, dealer);
      if (!rows.has(dealer)) rows.set(dealer, { ...row, revision: 0, activated_at: null });
      return new Response(null, { status: 201 });
    }
    assert.equal(url.searchParams.get('organization_id'), 'eq.' + dealer);
    const row = rows.get(dealer);
    if (init.method === 'PATCH') {
      if (!row || url.searchParams.get('revision') !== 'eq.' + row.revision) {
        return Response.json({ code: 'PGRST116', details: 'The result contains 0 rows' }, { status: 406 });
      }
      assert.equal(url.searchParams.get('stripe_account_id'), 'eq.' + row.stripe_account_id);
      Object.assign(row, JSON.parse(init.body));
      return Response.json(row);
    }
    return Response.json(row ? [row] : []);
  };

  const fetcher = async (url, request) => {
    assert.equal(request.headers.Authorization, 'Bearer sk_test_fixture');
    if (url === 'https://api.stripe.com/v1/account') return Response.json({ object: 'account', id: 'acct_platform' });
    if (url === 'https://api.stripe.com/v1/accounts') {
      createCalls++;
      providerKeys.add(request.headers['Idempotency-Key']);
      assert.equal(request.body.get('metadata[mjv_organization_id]'), dealer);
      if (omitResponse) {
        omitResponse = false;
        throw new Error('lost response after creation');
      }
      return Response.json({ ...verified, metadata: { mjv_organization_id: dealer } });
    }
    if (url === 'https://api.stripe.com/v1/account_links') {
      links.push(Object.fromEntries(request.body));
      return Response.json({ object: 'account_link', url: 'https://connect.stripe.com/setup/' + links.length, expires_at: Math.floor(Date.now() / 1000) + 300 });
    }
    assert.equal(url, 'https://api.stripe.com/v1/accounts/acct_dealer');
    const current = stripeAccount;
    if (lateAccountRead) {
      const wait = lateAccountRead;
      lateAccountRead = null;
      await wait();
    }
    return Response.json(current);
  };
  const handle = createMjvPayHandler({
    env: key => env[key],
    createClient: (url, key, config) => createClient(url, key, { ...config, global: { fetch: rest } }),
    fetcher,
  });
  const call = async (action, { token = 'session', origin = app } = {}) => {
    const response = await handle(new Request(project + '/functions/v1/mjv-pay-connect-status?action=' + action, {
      method: 'POST', headers: { authorization: 'Bearer ' + token, origin },
      body: JSON.stringify({ organization_id: otherDealer, account_id: 'acct_other', return_url: 'https://bad.test' }),
    }));
    return { status: response.status, body: await response.json() };
  };
  return {
    call, rows, links, providerKeys, createCalls: () => createCalls,
    setAccount: value => { stripeAccount = value; },
    loseResponse: () => { omitResponse = true; },
    delayRead: handler => { lateAccountRead = handler; },
  };
}

test('provisions on first setup, retries with the same provider key, and keeps one binding during concurrent requests', async () => {
  const f = fixture();
  assert.equal((await f.call('status')).body.connected, false);
  assert.equal(f.createCalls(), 0);
  f.loseResponse();
  assert.equal((await f.call('start_onboarding')).status, 503);
  const results = await Promise.all([f.call('start_onboarding'), f.call('start_onboarding')]);
  assert.deepEqual(results.map(result => result.status), [200, 200]);
  assert.deepEqual([...f.providerKeys], ['mjv-connect-sandbox-v1-' + dealer]);
  assert.equal(f.rows.get(dealer).stripe_account_id, 'acct_dealer');
  assert.equal(f.rows.get(otherDealer).stripe_account_id, 'acct_other');
  assert.equal((await f.call('provision')).status, 200);
  assert.equal(f.providerKeys.size, 1);
});

test('refresh creates a fresh link for an existing authenticated binding and never provisions', async () => {
  const f = fixture({ bound: true });
  const start = await f.call('start_onboarding');
  const refresh = await f.call('refresh');
  assert.notEqual(start.body.url, refresh.body.url);
  assert.deepEqual(f.links[0], f.links[1]);
  assert.equal(f.links[0].account, 'acct_dealer');
  assert.equal(new URL(f.links[0].return_url).searchParams.get('mjvPay'), 'return');
  assert.equal(new URL(f.links[0].refresh_url).searchParams.get('mjvPay'), 'refresh');
  assert.equal(f.createCalls(), 0);
  const unbound = fixture();
  assert.equal((await unbound.call('refresh')).status, 409);
  assert.equal(unbound.createCalls(), 0);
});

test('blocks live keys, mismatched projects, foreign origins, stale reservations, inactive staff and invalid sessions', async () => {
  const cases = [
    [fixture({ env: { MJV_PAY_STRIPE_SANDBOX_SECRET: 'sk_live_bad' } }), {}, 503],
    [fixture({ env: { MJV_PAY_CONNECT_SANDBOX_PROJECT_URL: 'https://other.test' } }), {}, 503],
    [fixture(), { origin: 'https://other.test' }, 403],
    [fixture({ expired: true }), {}, 409],
    [fixture({ profile: { is_active: false } }), {}, 403],
    [fixture({ profile: { role: 'staff' } }), {}, 403],
    [fixture(), { token: 'fake' }, 401],
  ];
  for (const [f, request, status] of cases) {
    assert.equal((await f.call('start_onboarding', request)).status, status);
    assert.equal(f.createCalls(), 0);
    assert.deepEqual(f.links, []);
  }
});

test('requires explicit activation with fresh Stripe evidence and clears it when eligibility is lost', async () => {
  const f = fixture({ bound: true });
  const state = await f.call('status');
  assert.equal(state.body.ready, true);
  assert.equal(state.body.activated, false);
  assert.equal(state.body.ach_active, false);
  assert.equal('stripe_account_id' in state.body, false);

  for (const patch of [
    { details_submitted: false }, { payouts_enabled: false }, { charges_enabled: false },
    { requirements: { ...verified.requirements, currently_due: ['external_account'] } },
    { requirements: { ...verified.requirements, pending_verification: ['company.verification.document'] } },
    { requirements: { ...verified.requirements, disabled_reason: 'requirements.pending_verification' } },
    { requirements: { ...verified.requirements, disabled_reason: 'requirements.past_due' } },
    { requirements: { ...verified.requirements, disabled_reason: 'rejected.fraud' } },
    { capabilities: { card_payments: 'inactive', us_bank_account_ach_payments: 'active' } },
  ]) {
    f.setAccount({ ...verified, ...patch });
    assert.equal((await f.call('activate')).body.activated, false);
    assert.equal(f.rows.get(dealer).activated_at, null);
  }
  f.setAccount(verified);
  const active = await f.call('activate');
  assert.equal(active.body.activated, true);
  assert.equal(active.body.enabled, false);
  f.setAccount({ ...verified, payouts_enabled: false });
  assert.equal((await f.call('status')).body.activated, false);
  f.setAccount(verified);
  assert.equal((await f.call('status')).body.activated, false);
});

test('a slow activation cannot overwrite deactivation from another tab', async () => {
  const f = fixture({ bound: true });
  let release;
  let reading;
  const started = new Promise(resolve => { reading = resolve; });
  f.delayRead(() => new Promise(resolve => { release = resolve; reading(); }));
  const activation = f.call('activate');
  await started;
  assert.equal((await f.call('deactivate')).body.activated, false);
  release();
  assert.equal((await activation).status, 409);
  assert.equal(f.rows.get(dealer).activated_at, null);
});

test('derives callbacks from the signed-in dealer and supports the shared MyJobView origin', async () => {
  const f = fixture({ bound: true, organization: { subdomain: 'summit-av' } });
  for (const origin of [app, 'https://summit-av.myjobview.com.example.test', 'http://summit-av.myjobview.com', 'null']) {
    assert.equal((await f.call('start_onboarding', { origin })).status, 403);
  }
  assert.deepEqual(f.links, []);
  assert.equal((await f.call('start_onboarding', { origin: 'https://summit-av.myjobview.com' })).status, 200);
  assert.equal(new URL(f.links[0].return_url).origin, 'https://summit-av.myjobview.com');
  assert.equal(new URL(f.links[0].refresh_url).pathname, '/settings/integrations');
  const shared = fixture({ bound: true, organization: { subdomain: null } });
  assert.equal((await shared.call('refresh', { origin: 'https://myjobview.com' })).status, 200);
  assert.equal(new URL(shared.links[0].return_url).origin, 'https://myjobview.com');
});
