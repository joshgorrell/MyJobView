import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { connectAccountFetch } from '../../supabase/functions/_shared/mjv-pay-direct.mjs';
import { createRecurringSetup } from '../../supabase/functions/_shared/stripe-recurring-setup.mjs';
import { executeSandboxRecurringCharge } from '../../supabase/functions/_shared/stripe-recurring-execution.mjs';
import { dispatchDueRecurring } from '../../supabase/functions/_shared/mjv-pay-recurring-dispatch.mjs';
import { settleMjvPayRecurring } from '../../supabase/functions/_shared/mjv-pay-recurring-settlement.mjs';

const org = '00000000-0000-0000-0000-000000000001';
const contact = '00000000-0000-0000-0000-000000000002';
const invoice = '00000000-0000-0000-0000-000000000003';
const other = '00000000-0000-0000-0000-000000000004';
const account = 'acct_dealer';
const secret = 'sk_test_example';

test('recurring Connect setup and execution send all Stripe operations under the same account', async () => {
  const history = [];
  const opts = { secret, merchantAccountId: account, organizationId: org, contactId: contact, consentReference: 'connect-example', maxAmountCents: 2000 };
  const authorization = {
    id: 'auth1', organization_id: org, contact_id: contact, merchant_account_id: account,
    max_amount_cents: 2000, stripe_customer_id: 'cus_dealer', payment_method_id: 'pm_dealer',
  };
  const attempt = {
    id: 'attempt1', authorization_id: authorization.id, organization_id: org, merchant_account_id: account,
    invoice_id: invoice, amount_cents: 1200, created_at: new Date().toISOString(),
  };
  const fetcher = connectAccountFetch(account, async (url, request) => {
    assert.equal(request.headers.get('Stripe-Account'), account);
    assert.equal(request.headers.get('Authorization'), 'Bearer ' + secret);
    const path = new URL(url).pathname;
    history.push([path, request.headers.get('Idempotency-Key')]);
    const responses = {
      '/v1/account': { id: account, charges_enabled: true },
      '/v1/customers': { id: 'cus_dealer', livemode: false, metadata: { organization_id: org, contact_id: contact } },
      '/v1/setup_intents': { id: 'seti_dealer', livemode: false, customer: 'cus_dealer', usage: 'off_session',
        client_secret: 'seti_dealer_secret_fixture', metadata: { consent_reference: opts.consentReference,
          organization_id: org, contact_id: contact, max_amount_cents: '2000' } },
      '/v1/payment_methods/pm_dealer': { id: 'pm_dealer', customer: 'cus_dealer', livemode: false, type: 'card' },
      '/v1/payment_intents': { id: 'pi_dealer', livemode: false, amount: 1200, currency: 'usd',
        customer: 'cus_dealer', payment_method: 'pm_dealer', status: 'succeeded',
        metadata: { attempt_id: attempt.id, organization_id: org, invoice_id: invoice, authorization_id: authorization.id } },
    };
    return Response.json(responses[path]);
  });
  assert.equal((await createRecurringSetup({ ...opts, fetcher })).customerId, 'cus_dealer');
  assert.equal((await executeSandboxRecurringCharge({ attempt, authorization, secret, fetcher })).paymentIntentId, 'pi_dealer');
  assert.deepEqual(history.filter(([, key]) => key), [
    ['/v1/customers', 'mjv-setup-customer-connect-example'],
    ['/v1/setup_intents', 'mjv-setup-intent-connect-example'],
    ['/v1/payment_intents', 'mjv-recurring-attempt1'],
  ]);
  await assert.rejects(executeSandboxRecurringCharge({ attempt, authorization: { ...authorization, revoked_at: 'now' }, secret, fetcher }));
});

test('signed-event settlement helper requires the same Connect account, intent and persisted attempt before returning a receipt', async () => {
  const attempt = { connect_direct: true, execution_state: 'submitted', merchant_account_id: account, payment_intent_id: 'pi_dealer' };
  const calls = [];
  const db = { rpc: async (name, args) => {
    calls.push(name);
    assert.deepEqual(args, { p_org: org, p_attempt: 'attempt' });
    return { data: name === 'read_mjv_pay_recurring_context' ? { attempt } : 'receipt' };
  }};
  const options = { db, secret, organizationId: org, attemptId: 'attempt', expectedIntentId: 'pi_dealer', expectedAccountId: account,
    fetcher: () => assert.fail('Existing receipt needs no Stripe calls') };
  await assert.rejects(settleMjvPayRecurring({ ...options, expectedAccountId: 'acct_other' }));
  await assert.rejects(settleMjvPayRecurring({ ...options, expectedIntentId: 'pi_other' }));
  assert.equal(await settleMjvPayRecurring(options), 'receipt');
  assert.equal(calls.filter(name => name === 'read_sandbox_recurring_settlement_receipt').length, 1);
});

test('database scopes recurring consent and blocks cross-tenant, over-limit, duplicate, and revoked execution', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      CREATE ROLE anon;
      CREATE ROLE authenticated;
      CREATE ROLE service_role BYPASSRLS;
      CREATE TABLE organizations(id uuid PRIMARY KEY, payment_processor text);
      CREATE TABLE company_settings(organization_id uuid, cc_convenience_fee_enabled boolean DEFAULT false, portal_invoices_enabled boolean DEFAULT true);
      CREATE TABLE contacts(id uuid PRIMARY KEY, organization_id uuid);
      CREATE TABLE invoices(id uuid PRIMARY KEY, organization_id uuid, contact_id uuid, status text, amount_due numeric,
        portal_visible boolean DEFAULT true, security_billing_cycle_id uuid, qbo_payment_url text, source_type text, invoice_type text,
        created_at timestamptz DEFAULT now(), due_date date, amount_paid numeric DEFAULT 0);
      CREATE TABLE recurring_invoices(invoice_id uuid, status text);
      CREATE SCHEMA vault;
      CREATE TABLE vault.secrets(id uuid PRIMARY KEY);
      CREATE VIEW vault.decrypted_secrets AS SELECT id, 'sk_test_example'::text AS decrypted_secret FROM vault.secrets;
      CREATE TABLE invoice_provider_connections(organization_id uuid, provider text, environment text, merchant_account_id text, vault_secret_id uuid, verified_at timestamptz, enabled boolean);
      CREATE TABLE invoice_provider_routes(organization_id uuid, provider text, environment text, method text);
      INSERT INTO organizations VALUES ('${org}', NULL), ('${other}', NULL);
      INSERT INTO company_settings (organization_id) VALUES ('${org}');
      INSERT INTO contacts VALUES ('${contact}', '${org}');
      INSERT INTO invoices (id,organization_id,contact_id,status,amount_due,source_type,invoice_type)
        VALUES ('${invoice}','${org}','${contact}','sent',12,'recurring','recurring');
    `);
    for (const migration of [
      '20261203120000_invoice_checkout_attempts.sql', '20261203121500_sandbox_checkout_session_binding.sql',
      '20261204000000_stripe_recurring_authorizations.sql', '20261204001500_stripe_recurring_reservation.sql',
      '20261204002000_record_stripe_recurring_authorization.sql', '20261204003000_stripe_recurring_execution_claim.sql',
      '20261204032500_mjv_pay_connect_sandbox.sql', '20261204131000_mjv_pay_connect_provisioning.sql',
      '20261205220000_mjv_pay_connect_activation.sql', '20261205221500_mjv_pay_checkout_attempts.sql',
      '20261205223000_mjv_pay_portal_checkout_quote.sql', '20261205224500_mjv_pay_recurring.sql',
      '20261205230000_mjv_pay_recurring_dispatch.sql',
    ]) await db.exec(await readFile(new URL('../../supabase/migrations/' + migration, import.meta.url), 'utf8'));

    const scalar = async (sql, params) => (await db.query(sql + ' AS result', params)).rows[0].result;
    const enroll = (tenant = org, amount = 2000) => scalar('SELECT record_mjv_pay_recurring_authorization($1,$2,$3,$4,$5,$6,$7,$8)',
      [tenant, contact, account, 'cus_dealer', 'seti_dealer', 'pm_dealer', 'connect-reference', amount]);
    const claim = (id, tenant = org) => scalar('SELECT claim_mjv_pay_recurring_invoice($1,$2,$3)', [tenant, invoice, id]);
    await db.exec(`INSERT INTO mjv_pay_connect_accounts (organization_id,stripe_account_id,charges_enabled,payouts_enabled,
      card_active,details_submitted,requirements_due,restricted,activated_at) VALUES ('${org}','${account}',true,true,true,true,false,false,now())`);
    await assert.rejects(enroll(), /authorization unavailable/);
    await db.exec("SET mjv.isolated_payment_test_database = 'on'");
    await assert.rejects(enroll(other), /authorization unavailable/);
    const id = await enroll();
    assert.equal(await enroll(), id);
    await assert.rejects(enroll(org, 5000), /replay mismatch/);
    await assert.rejects(claim(id, other));
    await db.exec("UPDATE invoices SET amount_due=21");
    await assert.rejects(claim(id), /outside authorization/);
    await db.exec("UPDATE invoices SET amount_due=12, source_type='service'");
    await assert.rejects(claim(id), /outside authorization/);
    await db.exec("UPDATE invoices SET source_type='recurring'");
    const due = async (orgId = org, start = '2000-01-01', attemptId = null) => (await db.query(
      'SELECT * FROM find_mjv_pay_due_recurring($1,$2,2,NULL,$3)', [orgId, start, attemptId])).rows;
    const scheduledClaim = () => scalar("SELECT claim_mjv_pay_due_recurring($1,$2,$3,'2000-01-01')", [org, invoice, id]);
    await db.exec("UPDATE invoices SET due_date=(now() AT TIME ZONE 'UTC')::date, created_at=now()");
    assert.deepEqual(await due(), [], 'invoices must originate from recurring billing');
    await db.query("INSERT INTO recurring_invoices VALUES ($1,'generated')", [invoice]);

    assert.deepEqual(await due(other), []);
    assert.deepEqual(await due(org, '2999-01-01'), []);
    await db.exec("UPDATE invoices SET created_at=now()-interval '7 days'");
    assert.deepEqual(await due(), [], 'consent precedes the invoice');
    await db.exec("UPDATE invoices SET created_at=now(), due_date=(now() AT TIME ZONE 'UTC')::date+1");
    assert.deepEqual(await due(), [], 'future due dates are excluded');
    await db.exec("UPDATE invoices SET due_date=(now() AT TIME ZONE 'UTC')::date, amount_paid=1");
    assert.deepEqual(await due(), [], 'partially paid invoices need review');
    await db.exec("UPDATE invoices SET amount_paid=0");
    assert.deepEqual(await due(), [{ invoice_id: invoice, authorization_id: id, amount_cents: 1200 }]);

    const newer = await scalar('SELECT record_mjv_pay_recurring_authorization($1,$2,$3,$4,$5,$6,$7,$8)',
      [org, contact, account, 'cus_newer', 'seti_newer', 'pm_newer', 'newer-reference', 500]);
    await db.query("UPDATE stripe_recurring_authorizations SET authorized_at=now()+interval '1 second' WHERE id=$1" , [newer]);
    assert.deepEqual(await due(), [], 'never fall back to an older authorization');
    assert.equal(await scheduledClaim(), null);
    await db.query('UPDATE stripe_recurring_authorizations SET revoked_at=now() WHERE id=$1', [newer]);
    assert.deepEqual(await due(), [], 'revoking the latest consent still blocks older consent');
    await db.query("UPDATE stripe_recurring_authorizations SET authorized_at=now()-interval '2 days' WHERE id=$1", [newer]);

    const attempt = await scheduledClaim();
    assert.equal(typeof attempt, 'string');
    assert.equal(await scheduledClaim(), null);
    assert.equal(await claim(id), null);
    assert.deepEqual(await due(), [], 'the claimed invoice is excluded from later dispatch scans');
    assert.equal((await due(org, '2000-01-01', attempt)).length, 1, 'the worker can recheck its own claim');
    await assert.rejects(db.query('SELECT reserve_mjv_pay_invoice_checkout($1,$2,$3,$4,$5)', [org, invoice, contact, 'card', 1200]), /Recurring charge already reserved/);
    assert.equal(await scalar('SELECT revoke_sandbox_stripe_recurring_authorization($1,$2,$3)', [org, contact, id]), false);
    assert.equal(await scalar('SELECT revoke_mjv_pay_recurring_authorization($1,$2,$3)', [org, contact, id]), true);
    assert.equal(await scalar('SELECT read_mjv_pay_recurring_context($1,$2)', [org, attempt]), null);
    await db.exec('SET ROLE authenticated');
    await assert.rejects(claim(id), /permission denied/);
  } finally {
    await db.close();
  }
});


test('preview never claims or charges, and dispatch skips raced invoices and keeps failures for review', async () => {
  const invoices = [
    { invoice_id: 'invoice-a', authorization_id: 'auth-a', amount_cents: 100 },
    { invoice_id: 'invoice-b', authorization_id: 'auth-b', amount_cents: 200 },
  ];
  const calls = [];
  const rpc = async (action, args) => {
    calls.push([action, args]);
    if (action === 'find_mjv_pay_due_recurring') {
      if (!args.p_invoice) return invoices;
      return [invoices[1]];
    }
    return args.p_invoice === 'invoice-a' ? null : 'attempt-b';
  };
  let executions = 0;
  const options = { rpc, organizationId: org, startDate: '2026-12-06', execute: async (id, stillDue, cents) => {
    executions++;
    assert.equal(id, 'attempt-b');
    assert.equal(cents, 200);
    assert.equal(await stillDue(), true);
    throw Error('Ambiguous response');
  }};
  assert.deepEqual(await dispatchDueRecurring({ ...options, preview: true }), { preview: true, eligibleInBatch: 2 });
  assert.equal(calls.length, 1);
  assert.equal(executions, 0);
  assert.deepEqual(await dispatchDueRecurring({ ...options, preview: false }),
    { preview: false, eligibleInBatch: 2, submitted: 0, skipped: 1, review: 1, deferred: 0 });
  assert.equal(executions, 1);
  assert.equal(calls.at(-1)[1].p_attempt, 'attempt-b');
});

test('dispatcher stops taking new work after its request time budget', async () => {
  let time = 0;
  let claims = 0;
  const result = await dispatchDueRecurring({
    organizationId: org, startDate: '2026-12-06', preview: false, now: () => time,
    rpc: async action => action === 'find_mjv_pay_due_recurring'
      ? [{ invoice_id: 'a' }, { invoice_id: 'b' }]
      : (claims++, 'attempt'),
    execute: async () => { time = 30000; return 'processing'; },
  });
  assert.equal(claims, 1);
  assert.equal(result.submitted, 1);
  assert.equal(result.deferred, 1);
});
