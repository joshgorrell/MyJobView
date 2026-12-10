import assert from 'node:assert/strict';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { authenticateConnectEvent, connectAccountFetch, readConnectPaymentMethods } from '../../supabase/functions/_shared/mjv-pay-direct.mjs';
import { executeSandboxCheckout, inspectSandboxCheckoutSession, reconcilePortalSandboxCheckout } from '../../supabase/functions/_shared/stripe-sandbox-checkout.mjs';
import { processStripeInvoiceEvent } from '../../supabase/functions/_shared/stripe-invoice-webhook-processing.mjs';

const secret = 'sk_test_fixture';
const account = 'acct_dealer';
const org = '00000000-0000-0000-0000-000000000001';
const invoice = '00000000-0000-0000-0000-000000000002';
const contact = '00000000-0000-0000-0000-000000000003';

test('Checkout creation uses the dealer account and the durable attempt key', async () => {
  const calls = [];
  const scoped = connectAccountFetch(account, async (url, options) => {
    assert.equal(options.headers.get('Stripe-Account'), account);
    assert.equal(options.headers.get('Authorization'), 'Bearer ' + secret);
    if (url.endsWith('/account')) return Response.json({ id: account, charges_enabled: true });
    assert.equal(options.body.get('line_items[0][price_data][unit_amount]'), '1200');
    calls.push(options.headers.get('Idempotency-Key'));
    return Response.json({ id: 'cs_test_fixturesession', livemode: false, url: 'https://checkout.stripe.com/c/pay/fixture' });
  });
  const attempt = { id: 'attempt', organization_id: org, invoice_id: invoice, merchant_account_id: account, created_at: new Date().toISOString(), state: 'reserved', amount_cents: 1200, method: 'card' };
  const args = { attempt, secret, fetcher: scoped, returnOrigin: 'https://sandbox.test', successUrl: 'https://sandbox.test/portal', cancelUrl: 'https://sandbox.test/portal' };
  await Promise.all([executeSandboxCheckout(args), executeSandboxCheckout(args)]);
  assert.deepEqual(calls, ['mjv-invoice-attempt', 'mjv-invoice-attempt']);
  await assert.rejects(executeSandboxCheckout({ ...args, attempt: { ...attempt, merchant_account_id: 'acct_other' } }));
  assert.throws(() => scoped('https://wrong.test/v1/account', {}));
  assert.throws(() => scoped('https://api.stripe.com/v1/account', { headers: { Authorization: 'Bearer sk_live_fixture' } }));
});

test('fresh Connect capability gates card eligibility and ACH independently', async () => {
  const verified = {
    id: account, object: 'account', details_submitted: true, charges_enabled: true, payouts_enabled: true,
    capabilities: { card_payments: 'active' },
    requirements: { currently_due: [], past_due: [], pending_verification: [] },
  };
  const check = (patch) => readConnectPaymentMethods({ secret, accountId: account, fetcher: async () => Response.json({ ...verified, ...patch }) });
  assert.deepEqual(await check(), ['card']);
  assert.deepEqual(await check({ capabilities: { ...verified.capabilities, us_bank_account_ach_payments: 'active' } }), ['card', 'ach']);
  await assert.rejects(check({ payouts_enabled: false }));
  await assert.rejects(check({ requirements: { ...verified.requirements, currently_due: ['external_account'] } }));
});

test('webhook requires a valid signature, sandbox mode, and a connected account', async () => {
  const signingSecret = 'whsec_fixture';
  const time = 1796510000;
  const signed = async (event, tamper = false) => {
    const raw = JSON.stringify(event);
    const signature = await crypto.subtle.sign('HMAC', await crypto.subtle.importKey('raw', Buffer.from(signingSecret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']), Buffer.from(time + '.' + raw));
    return new Request('https://sandbox.test/webhook', {
      method: 'POST', body: tamper ? raw.replace(account, 'acct_other') : raw,
      headers: { 'stripe-signature': 't=' + time + ',v1=' + Buffer.from(signature).toString('hex') },
    });
  };
  const event = { id: 'evt_fixture', account, livemode: false, type: 'checkout.session.completed' };
  assert.equal((await authenticateConnectEvent(await signed(event), signingSecret, time * 1000)).account, account);
  for (const payload of [{ ...event, account: undefined }, { ...event, livemode: true }]) {
    await assert.rejects(authenticateConnectEvent(await signed(payload), signingSecret, time * 1000));
  }
  await assert.rejects(authenticateConnectEvent(await signed(event, true), signingSecret, time * 1000));
});

test('Connect settlement revalidates the charge bundle under the bound account and retries early events', async () => {
  const binding = { organization_id: org, merchant_account_id: account };
  const normalized = { eventId: 'evt_fixture', kind: 'settlement', sessionId: 'cs_test_fixture', intentId: 'pi_fixture' };
  const result = { id: 'attempt', organization_id: org, invoice_id: invoice, merchant_account_id: account, amount_cents: 1200, method: 'card', state: 'open', session_id: normalized.sessionId };
  const metadata = { attempt_id: 'attempt', organization_id: org, invoice_id: invoice };
  const responses = {
    '/v1/account': { id: account, charges_enabled: false },
    '/v1/checkout/sessions/cs_test_fixture': { id: normalized.sessionId, mode: 'payment', livemode: false, status: 'complete', payment_status: 'paid', amount_total: 1200, currency: 'usd', client_reference_id: invoice, metadata, payment_intent: normalized.intentId },
    '/v1/payment_intents/pi_fixture': { id: normalized.intentId, livemode: false, status: 'succeeded', amount: 1200, amount_received: 1200, currency: 'usd', metadata, latest_charge: 'ch_fixture' },
    '/v1/charges/ch_fixture': { id: 'ch_fixture', livemode: false, paid: true, refunded: false, amount_refunded: 0, amount: 1200, currency: 'usd', payment_intent: normalized.intentId, disputed: false, captured: true, amount_captured: 1200, payment_method_details: { type: 'card' } },
  };
  let row = null;
  let recorded = 0;
  const db = {
    from(table) {
      if (table === 'stripe_invoice_event_inbox') return { upsert: async () => ({}) };
      assert.equal(table, 'invoice_checkout_attempts');
      const filters = {};
      const query = {
        select: () => query,
        eq: (key, value) => { filters[key] = value; return query; },
        maybeSingle: async () => {
          assert.deepEqual(filters, { ...binding, connect_direct: true, session_id: normalized.sessionId });
          return { data: row };
        },
      };
      return query;
    },
    rpc: async (action, args) => {
      assert.equal(action, 'record_sandbox_invoice_settlement');
      assert.equal(args.p_org, org);
      assert.equal(args.p_intent, 'pi_fixture');
      row.state = 'verified';
      recorded++;
      return {};
    },
  };
  const options = {
    db, binding, event: { data: { object: { payment_status: 'paid' } } }, normalized, connectDirect: true,
    checkoutSecret: async () => secret,
    fetcher: connectAccountFetch(account, async (url, request) => {
      assert.equal(request.headers.get('Stripe-Account'), account);
      return Response.json(responses[new URL(url).pathname]);
    }),
  };
  assert.equal((await processStripeInvoiceEvent(options)).status, 503);
  row = result;
  assert.equal((await processStripeInvoiceEvent(options)).status, 204);
  assert.equal((await processStripeInvoiceEvent(options)).status, 204);
  assert.equal(recorded, 1);
});

test('database reserves only activated tenant invoices and shares duplicate protection with merchant checkout', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      CREATE ROLE anon;
      CREATE ROLE authenticated;
      CREATE ROLE service_role BYPASSRLS;
      CREATE TABLE organizations(id uuid PRIMARY KEY, payment_processor text);
      CREATE TABLE company_settings(organization_id uuid, cc_convenience_fee_enabled boolean DEFAULT false, portal_invoices_enabled boolean DEFAULT true);
      CREATE TABLE invoices(id uuid PRIMARY KEY, organization_id uuid, contact_id uuid, status text, amount_due numeric, portal_visible boolean DEFAULT true, security_billing_cycle_id uuid, qbo_payment_url text);
      CREATE SCHEMA vault;
      CREATE TABLE vault.secrets(id uuid PRIMARY KEY);
      CREATE VIEW vault.decrypted_secrets AS SELECT id, 'sk_test_fixture'::text AS decrypted_secret FROM vault.secrets;
      CREATE TABLE invoice_provider_connections(id uuid, organization_id uuid, provider text, environment text, merchant_account_id text, vault_secret_id uuid, verified_at timestamptz, enabled boolean);
      CREATE TABLE invoice_provider_routes(organization_id uuid, provider text, environment text, method text);
      INSERT INTO organizations VALUES ('${org}');
      INSERT INTO company_settings (organization_id) VALUES ('${org}');
      INSERT INTO invoices (id,organization_id,contact_id,status,amount_due) VALUES ('${invoice}','${org}','${contact}','sent',12);
    `);
    for (const migration of [
      '20261203120000_invoice_checkout_attempts.sql', '20261203121500_sandbox_checkout_session_binding.sql',
      '20261204032500_mjv_pay_connect_sandbox.sql', '20261204131000_mjv_pay_connect_provisioning.sql',
      '20261205220000_mjv_pay_connect_activation.sql', '20261205221500_mjv_pay_checkout_attempts.sql',
    ]) await db.exec(await readFile(new URL('../../supabase/migrations/' + migration, import.meta.url), 'utf8'));
    await db.query('INSERT INTO mjv_pay_connect_accounts (organization_id,stripe_account_id) VALUES ($1,$2)', [org, account]);
    const reserve = (method = 'card', customer = contact) => db.query('SELECT (reserve_mjv_pay_invoice_checkout($1,$2,$3,$4)).*', [org, invoice, customer, method]);
    await assert.rejects(reserve(), /Sandbox ledger disabled/);
    await db.exec("SET mjv.isolated_payment_test_database = 'on'; SET ROLE service_role");
    await assert.rejects(reserve(), /MJV Pay unavailable/);
    await db.exec('UPDATE mjv_pay_connect_accounts SET charges_enabled=true, payouts_enabled=true, card_active=true, details_submitted=true, requirements_due=false, restricted=false, activated_at=now()');
    await assert.rejects(reserve('ach'), /MJV Pay unavailable/);
    await assert.rejects(reserve('card', invoice), /Invoice unavailable/);
    const { rows: [attempt] } = await reserve();
    assert.equal(attempt.connect_direct, true);
    assert.equal(attempt.vault_secret_id, null);
    assert.equal((await reserve()).rows[0].id, attempt.id);
    await assert.rejects(db.query('INSERT INTO invoice_checkout_attempts (organization_id,invoice_id,merchant_account_id,vault_secret_id,amount_cents,method) SELECT organization_id,invoice_id,merchant_account_id,$1,amount_cents,method FROM invoice_checkout_attempts', [invoice]), /duplicate key/);
    await db.exec('SET ROLE authenticated');
    await assert.rejects(reserve(), /permission denied/);
    await db.exec('RESET ROLE');
    await db.exec(await readFile(new URL('../../supabase/migrations/20261205223000_mjv_pay_portal_checkout_quote.sql', import.meta.url), 'utf8'));
    const readQuote = (customer = contact) => db.query('SELECT * FROM read_mjv_pay_checkout_quote($1,$2,$3)', [org, invoice, customer]);
    const confirm = (cents = 1200, method = 'card') => db.query('SELECT (reserve_mjv_pay_invoice_checkout($1,$2,$3,$4,$5)).*', [org, invoice, contact, method, cents]);
    assert.deepEqual((await readQuote(invoice)).rows, []);
    assert.equal((await readQuote()).rows[0].amount_cents, 1200);
    await assert.rejects(confirm(1199), /Checkout quote changed/);
    await assert.rejects(confirm(1200, 'ach'), /Checkout quote changed/);
    assert.equal((await confirm()).rows[0].portal_checkout, false, 'existing idempotency payload remains unchanged');
    await db.exec("UPDATE invoices SET qbo_payment_url = 'https://example.test/checkout'");
    assert.deepEqual((await readQuote()).rows, []);
    await assert.rejects(confirm(), /Checkout quote changed/);
    await db.exec("UPDATE invoices SET qbo_payment_url = NULL, portal_visible = false");
    assert.deepEqual((await readQuote()).rows, []);
    await db.exec("UPDATE invoices SET portal_visible = true; UPDATE organizations SET payment_processor = 'stripe'");
    assert.deepEqual((await readQuote()).rows, []);
    await db.exec("UPDATE organizations SET payment_processor = NULL; UPDATE company_settings SET cc_convenience_fee_enabled = true");
    assert.equal((await readQuote()).rows[0].card_available, false);
    await assert.rejects(confirm(), /Checkout quote changed/);
    await db.exec("UPDATE company_settings SET cc_convenience_fee_enabled = false; DELETE FROM invoice_checkout_attempts");
    assert.equal((await confirm()).rows[0].portal_checkout, true, 'new attempts use the portal return links');
    await db.exec('ALTER TABLE invoices ADD COLUMN qbo_invoice_id text; CREATE TABLE stripe_recurring_attempts(organization_id uuid,invoice_id uuid,connect_direct boolean)');
    await db.exec(await readFile(new URL('../../supabase/migrations/20261206224000_mjv_pay_qbo_invoice_coexistence.sql', import.meta.url), 'utf8'));
    const reserveAccounting = (sandbox = true, enabled = true, mapped = false, invoiceId = invoice) =>
      db.query('SELECT reserve_invoice_qbo_payment_channel($1,$2,$3,$4,$5) AS channel',[org,invoiceId,sandbox,enabled,mapped]);
    assert.equal((await reserveAccounting()).rows[0].channel,'mjv_pay');
    await db.exec("UPDATE invoices SET qbo_invoice_id='392'");
    assert.equal((await readQuote()).rows[0].amount_cents,1200);
    assert.equal((await confirm()).rows[0].connect_direct,true);
    assert.equal((await reserveAccounting(true,false,true)).rows[0].channel,'mjv_pay');
    await assert.rejects(reserveAccounting(false),/sandbox accounting connection/);
    await assert.rejects(db.exec("UPDATE invoices SET qbo_payment_url='https://example.test/other'"),/has_no_qbo_checkout/);
    const hosted='00000000-0000-0000-0000-000000000010';
    const second='00000000-0000-0000-0000-000000000011';
    await db.query("INSERT INTO invoices(id,organization_id,contact_id,status,amount_due,qbo_invoice_id) VALUES ($1,$2,$3,'sent',12,'393')",[hosted,org,contact]);
    assert.equal((await reserveAccounting(true,true,false,hosted)).rows[0].channel,'quickbooks');
    assert.deepEqual((await db.query('SELECT * FROM read_mjv_pay_checkout_quote($1,$2,$3)',[org,hosted,contact])).rows,[]);
    await db.query("INSERT INTO invoices(id,organization_id,contact_id,status,amount_due) VALUES ($1,$2,$3,'sent',12)",[second,org,contact]);
    await db.query("INSERT INTO invoice_provider_routes VALUES ($1,'stripe','sandbox','card')",[org]);
    await assert.rejects(reserveAccounting(true,true,false,second),/Configured Stripe checkout/);
    await db.exec('DELETE FROM invoice_provider_routes');
    await db.query("INSERT INTO invoice_provider_routes VALUES ($1,'quickbooks','sandbox','card')",[org]);
    assert.equal((await reserveAccounting(true,true,false,second)).rows[0].channel,'quickbooks');
    await db.exec('DELETE FROM invoice_provider_routes');
    await assert.rejects(db.query('SELECT reserve_mjv_pay_invoice_checkout($1,$2,$3,$4,$5)',[org,second,contact,'card',1200]),/quote changed/);
    await assert.rejects(db.query('INSERT INTO stripe_recurring_attempts VALUES ($1,$2,true)',[org,second]),/different payment channel/);
    const recurring='00000000-0000-0000-0000-000000000012';
    await db.query("INSERT INTO invoices(id,organization_id,contact_id,status,amount_due) VALUES ($1,$2,$3,'sent',12)",[recurring,org,contact]);
    await db.query('INSERT INTO stripe_recurring_attempts VALUES ($1,$2,true)',[org,recurring]);
    assert.equal((await reserveAccounting(true,false,false,recurring)).rows[0].channel,'mjv_pay');
    await db.exec('SET ROLE authenticated');
    await assert.rejects(reserveAccounting(),/permission denied/);
    await db.exec('RESET ROLE');
    await db.exec(await readFile(new URL('../../supabase/migrations/20261206226000_mjv_pay_expired_checkout.sql', import.meta.url), 'utf8'));
    const previous=(await confirm()).rows[0].id;
    const session='cs_test_expired';
    const binder=id=>db.query('SELECT bind_sandbox_checkout_session($1,$2,$3,$4)',[id,org,session,'https://checkout.stripe.com/old']);
    await binder(previous);
    const lookup=(customer=contact)=>db.query('SELECT * FROM read_open_mjv_pay_invoice_session($1,$2,$3)',[org,invoice,customer]);
    const release=(customer=contact,boundSession=session)=>db.query('SELECT release_expired_mjv_pay_invoice_session($1,$2,$3,$4,$5,$6)',[org,invoice,customer,previous,account,boundSession]);
    assert.equal((await lookup()).rows[0].id,previous);
    assert.deepEqual((await lookup(invoice)).rows,[]);
    await assert.rejects(release(invoice),/attempt changed/);
    await assert.rejects(release(contact,'cs_test_other'),/attempt changed/);
    await db.exec('SET ROLE authenticated');
    await assert.rejects(release(),/permission denied/);
    await db.exec('RESET ROLE');
    await release();
    const replacement=(await confirm()).rows[0];
    assert.notEqual(replacement.id,previous);
    assert.equal(replacement.portal_checkout,true);
    assert.equal((await confirm()).rows[0].id,replacement.id);
    await release();
    assert.equal((await confirm()).rows[0].id,replacement.id);
    await assert.rejects(binder(previous),/binding conflict/);
    const history=(await db.query('SELECT state,session_id FROM invoice_checkout_attempts WHERE id=$1',[previous])).rows[0];
    assert.deepEqual(history,{state:'expired',session_id:session});
    await db.exec(await readFile(new URL('../../supabase/migrations/20261206227000_mjv_pay_confirmed_checkout_status.sql', import.meta.url), 'utf8'));
    const confirmed=(attemptId=replacement.id, customer=contact)=>db.query('SELECT read_confirmed_mjv_pay_invoice_session($1,$2,$3,$4) AS found',[org,invoice,customer,attemptId]);
    assert.equal((await confirmed()).rows[0].found,false);
    await db.query("UPDATE invoice_checkout_attempts SET state='verified',payment_intent_id='pi_replacement' WHERE id=$1",[replacement.id]);
    assert.equal((await confirmed()).rows[0].found,true);
    assert.equal((await confirmed(previous)).rows[0].found,false);
    assert.equal((await confirmed(replacement.id, invoice)).rows[0].found,false);
    await db.exec('SET ROLE authenticated');
    await assert.rejects(confirmed(),/permission denied/);
    await db.exec('RESET ROLE');

    await db.exec('SET ROLE service_role');
    await assert.rejects(db.query('SELECT reserve_mjv_pay_invoice_checkout_internal($1,$2,$3,$4)', [org, invoice, contact, 'card']), /permission denied/);
    await db.exec('SET ROLE authenticated');
    await assert.rejects(readQuote(), /permission denied/);
    await assert.rejects(confirm(), /permission denied/);
  } finally {
    await db.close();
  }
});

test('Connect refunds and ACH returns verify account-scoped evidence before posting',async()=>{
 const binding={organization_id:org,merchant_account_id:account};
 const payment={amount:12,payment_method:'ach',payment_processor:'stripe',provider_environment:'sandbox',provider_merchant_account_id:account,stripe_payment_intent_id:'pi_fixture'};
 let refund={id:'re_fixture',livemode:false,payment_intent:'pi_fixture',currency:'usd',status:'succeeded',amount:400};
 let dispute={id:'dp_fixture',status:'lost',currency:'usd',payment_intent:'pi_fixture',charge:'ch_fixture',amount:1200};
 const charge={id:'ch_fixture',payment_intent:'pi_fixture',livemode:false,currency:'usd',payment_method_details:{type:'us_bank_account'},disputed:true,amount:1200};
 let calls=[],bound=true,found=true;
 const db={from(table){
  if(table==='stripe_invoice_event_inbox')return {upsert:async row=>{assert.equal(row.organization_id,org);assert.equal(row.merchant_account_id,account);return {};}};
  assert.equal(table,'payments');
  const filters={},q={select:()=>q,eq:(k,v)=>{filters[k]=v;return q;},maybeSingle:async()=>{assert.deepEqual(filters,{organization_id:org,provider_merchant_account_id:account,provider_environment:'sandbox',payment_processor:'stripe',stripe_payment_intent_id:'pi_fixture'});return {data:found?payment:null};}};return q;
 },rpc:async(name,args)=>{calls.push([name,args]);return {};}};
 const options={db,binding,connectDirect:true,refundSecret:async()=>bound?secret:null,fetcher:connectAccountFetch(account,async(url,init)=>{
  assert.equal(init.headers.get('Stripe-Account'),account);
  assert.equal(init.method,'GET');
  return Response.json({'/v1/account':{id:account,charges_enabled:false},'/v1/refunds/re_fixture':refund,'/v1/disputes/dp_fixture':dispute,'/v1/charges/ch_fixture':charge}[new URL(url).pathname]);
 })};
 const runRefund=postReversals=>processStripeInvoiceEvent({...options,postReversals,event:{type:'refund.updated',data:{object:{object:'refund',id:'re_fixture',status:'succeeded'}}},normalized:{eventId:'evt_refund',kind:'refund_review',intentId:'pi_fixture',sessionId:null}});
 const runReturn=postReversals=>processStripeInvoiceEvent({...options,postReversals,event:{type:'charge.dispute.closed',data:{object:{id:'dp_fixture',status:'lost'}}},normalized:{eventId:'evt_return',kind:'dispute_review',intentId:'pi_fixture',sessionId:null}});
 assert.equal((await runRefund(false)).status,204);
 assert.equal(calls[0][0],'record_sandbox_stripe_refund_evidence');
 assert.equal((await runRefund(true)).status,204);
 assert.deepEqual(calls[1],['reconcile_sandbox_stripe_refund',{p_org:org,p_merchant:account,p_intent:'pi_fixture',p_refund:'re_fixture',p_cents:400}]);
 const requested='00000000-0000-0000-0000-000000000010';
 refund={...refund,metadata:{mjv_invoice_refund_request:requested}};
 assert.equal((await runRefund(false)).status,503);
 assert.equal((await runRefund(true)).status,204);
 assert.deepEqual(calls.pop(),['reconcile_requested_mjv_pay_invoice_refund',
   {p_org:org,p_merchant:account,p_intent:'pi_fixture',p_refund:'re_fixture',p_cents:400,p_request:requested}]);
 refund={...refund,metadata:{}};

 assert.equal((await runReturn(false)).status,204);
 assert.equal(calls[2][0],'record_sandbox_stripe_ach_return');
 assert.equal((await runReturn(true)).status,204);
 assert.deepEqual(calls[3],['reconcile_sandbox_stripe_ach_return',{p_org:org,p_merchant:account,p_intent:'pi_fixture',p_dispute:'dp_fixture',p_charge:'ch_fixture',p_cents:1200}]);
 refund={...refund,livemode:true};assert.equal((await runRefund(true)).status,503);
 refund={...refund,livemode:false,payment_intent:'pi_other'};assert.equal((await runRefund(true)).status,503);
 dispute={...dispute,status:'needs_response'};assert.equal((await runReturn(true)).status,503);
 bound=false;assert.equal((await runRefund(true)).status,503);
 found=false;assert.equal((await runReturn(true)).status,503);
 assert.equal(calls.length,4);
});

test('invoice refund reservation, Stripe replay and QuickBooks export share one payment ledger', async () => {
 const db=new PGlite();
 const actor='00000000-0000-0000-0000-000000000020';
 const payment='00000000-0000-0000-0000-000000000021';
 const request='00000000-0000-0000-0000-000000000022';
 const next='00000000-0000-0000-0000-000000000023';
 try{
   await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('test.uid',true),'')::uuid $$;
    CREATE TABLE profiles(id uuid PRIMARY KEY, organization_id uuid, role text, is_active boolean);
    CREATE TABLE invoices(id uuid PRIMARY KEY, organization_id uuid, total numeric, amount_paid numeric, amount_due numeric,
      status text, security_billing_cycle_id uuid, updated_at timestamptz, contact_id uuid, qbo_invoice_id text, invoice_number text);
    CREATE TABLE contacts(id uuid PRIMARY KEY, organization_id uuid, qbo_customer_id text);
    CREATE TABLE quickbooks_settings(organization_id uuid, realm_id text, is_connected boolean, environment text);
    CREATE TABLE payments(id uuid PRIMARY KEY, organization_id uuid, invoice_id uuid, amount numeric, convenience_fee_amount numeric,
      payment_method text, payment_processor text, provider_environment text, provider_merchant_account_id text, stripe_payment_intent_id text, qbo_payment_id text, payment_date date);
    CREATE TABLE mjv_pay_connect_accounts(organization_id uuid, environment text, stripe_account_id text);
    CREATE TABLE invoice_checkout_attempts(organization_id uuid, invoice_id uuid, connect_direct boolean, state text, merchant_account_id text, payment_intent_id text);
    CREATE TABLE stripe_recurring_attempts(organization_id uuid, invoice_id uuid, connect_direct boolean, settled_payment_id uuid, merchant_account_id text, payment_intent_id text);
    INSERT INTO invoices VALUES ('${invoice}','${org}',100,100,0,'paid',null,now(),'${contact}','20','INV-20');
    INSERT INTO contacts VALUES ('${contact}','${org}','21');
    INSERT INTO quickbooks_settings VALUES ('${org}','900',true,'sandbox');
    INSERT INTO payments VALUES ('${payment}','${org}','${invoice}',100,0,'credit_card','stripe','sandbox','${account}','pi_invoice',null,'2026-12-07');
    INSERT INTO profiles VALUES ('${actor}','${org}','finance',true),('${contact}','${org}','manager',true);
    INSERT INTO mjv_pay_connect_accounts VALUES ('${org}','sandbox','${account}');
    INSERT INTO invoice_checkout_attempts VALUES ('${org}','${invoice}',true,'verified','${account}','pi_invoice');
   `);
   for(const file of ['20261203192000_stripe_refund_reconciliation.sql','20261203203000_stripe_refund_principal_preview.sql',
    '20261203210000_sandbox_refund_balance.sql','20261203213000_durable_sandbox_refund_posting.sql',
    '20261203220000_atomic_sandbox_refund_webhook.sql','20261203223000_stripe_ach_return_evidence.sql',
    '20261203230000_sandbox_ach_return_posting.sql','20261206185500_mjv_pay_qbo_binding.sql','20261206190000_mjv_pay_qbo_export_reservation.sql',
    '20261206225000_mjv_pay_invoice_refunds.sql','20261206191000_mjv_pay_qbo_export_batch.sql','20261206192000_mjv_pay_qbo_scheduled_candidates.sql','20261206228000_mjv_pay_qbo_export_recovery.sql','20261206229000_mjv_pay_qbo_inbound_confirmation.sql']){
      await db.exec(await readFile(new URL('../../supabase/migrations/'+file,import.meta.url),'utf8'));
   }
   const reserve=(id=request,cents=2500,user=actor)=>db.query('SELECT reserve_mjv_pay_invoice_refund($1,$2,$3,$4,$5,$6) AS result',[org,invoice,payment,user,id,cents]);
   const reconcile=(cents=2500, ref='re_requested', merchant=account)=>db.query('SELECT reconcile_requested_mjv_pay_invoice_refund($1,$2,$3,$4,$5,$6)',
     [org,merchant,'pi_invoice',ref,cents,request]);
   const quote=()=>db.query('SELECT * FROM read_finance_mjv_pay_invoice_refunds($1)',[invoice]);
   await assert.rejects(reserve(),/unavailable/);
   await db.exec("SET mjv.isolated_payment_test_database='on'; SET test.uid='"+contact+"'; SET ROLE authenticated");
   assert.deepEqual((await quote()).rows,[]);
   await assert.rejects(reserve(),/permission denied/);
   await db.exec("RESET ROLE; SET test.uid='"+actor+"'; SET ROLE authenticated");
   assert.equal(Number((await quote()).rows[0].available_cents),10000);
   await db.exec('RESET ROLE');
   await assert.rejects(reserve(request,2500,contact),/unavailable/);
   assert.equal((await reserve()).rows[0].result.status,'reserved');
   assert.equal((await reserve()).rows[0].result.status,'review_required');
   await assert.rejects(reserve(next),/Finance review/);
   await assert.rejects(reserve(request,2501),/replay mismatch/);
   await assert.rejects(db.query('SELECT reserve_sandbox_mjv_pay_qbo_export($1,$2)',[org,payment]),/accounting review/);
   await assert.rejects(db.query("SELECT bind_sandbox_mjv_pay_qbo_payment($1,$2,$3,'pi_invoice','71',$4,10000)",
     [org,payment,account,invoice]),/accounting review/);
   await assert.rejects(reconcile(2501),/does not match/);
   await assert.rejects(reconcile(2500,'re_requested','acct_other'),/no rows/);
   await reconcile(); await reconcile();
   await assert.rejects(reconcile(2500,'re_other'),/does not match/);
   assert.equal((await reserve()).rows[0].result.status,'confirmed');
   assert.equal(Number((await db.query('SELECT amount_paid FROM invoices')).rows[0].amount_paid),75);
   assert.equal(Number((await db.query('SELECT amount FROM payments')).rows[0].amount),100);
   assert.equal(Number((await quote()).rows[0].available_cents),7500);
   await assert.rejects(reserve(next,7501),/Finance review/);
   const mapped='00000000-0000-0000-0000-000000000024';
   const pending='00000000-0000-0000-0000-000000000025';
   const legacy='00000000-0000-0000-0000-000000000026';
   for(const [id,intent] of [[mapped,'pi_mapped'],[pending,'pi_pending'],[legacy,'pi_legacy']]){
     await db.query("INSERT INTO payments VALUES ($1,$2,$3,100,0,'credit_card','stripe','sandbox',$4,$5,null,'2026-12-07')",[id,org,invoice,account,intent]);
   }
   const candidates=()=>db.query('SELECT * FROM list_sandbox_mjv_pay_qbo_export_candidates($1)',[org]);
   assert.equal((await candidates()).rows.length,3);
   await db.exec("UPDATE contacts SET qbo_customer_id=NULL");
   assert.equal((await candidates()).rows.length,0);
   await db.exec("UPDATE contacts SET qbo_customer_id='21'");
   await db.query("INSERT INTO invoice_checkout_attempts VALUES ($1,$2,true,'verified',$3,'pi_pending')",[org,invoice,account]);
   await db.query('SELECT reserve_mjv_pay_invoice_refund($1,$2,$3,$4,$5,100)',[org,invoice,pending,actor,next]);
   assert.equal((await candidates()).rows.length,2);
   const reserveExport=(realm='900')=>db.query('SELECT reserve_sandbox_mjv_pay_qbo_export($1,$2,$3) AS request',[org,mapped,realm]);
   await assert.rejects(reserveExport('901'),/connection changed/);
   assert.equal((await reserveExport()).rows[0].request,'mjv-'+mapped);
   const claim=()=>db.query('SELECT * FROM claim_sandbox_mjv_pay_qbo_recovery_candidates()');
   assert.deepEqual((await claim()).rows,[]);
   await db.query('SELECT reserve_sandbox_mjv_pay_qbo_export($1,$2)',[org,legacy]);
   await db.exec("UPDATE mjv_pay_qbo_exports SET created_at=now()-interval '10 minutes'");
   const review=(tenant=org,realm='900')=>db.query('SELECT * FROM list_sandbox_mjv_pay_qbo_export_review($1,$2)',[tenant,realm]);
   assert.deepEqual((await review(invoice)).rows,[]);
   assert.equal((await review()).rows.find(row=>row.payment_id===mapped).invoice_number,'INV-20');
   assert.equal((await review()).rows.find(row=>row.payment_id===mapped).can_find,true);
   assert.equal((await review()).rows.find(row=>row.payment_id===legacy).can_find,false);
   assert.equal((await review(org,'901')).rows.find(row=>row.payment_id===mapped).can_find,false);

   await db.exec("UPDATE quickbooks_settings SET realm_id='901'");
   assert.deepEqual((await claim()).rows,[]);
   const finish=(realm='900')=>db.query("SELECT finish_sandbox_mjv_pay_qbo_export($1,$2,'51',$3) AS confirmed",[org,mapped,realm]);
   await assert.rejects(finish(),/connection changed/);
   await assert.rejects(finish('901'),/another QuickBooks company/);
   const inbound=(receipt=mapped,intent='pi_mapped',qbo='51',realm='900',amount=10000)=>db.query(
     'SELECT confirm_sandbox_mjv_pay_qbo_import($1,$2,$3,$4,$5,$6,$7,$8) AS receipt',
     [org,receipt,account,intent,qbo,invoice,amount,realm]);
   await assert.rejects(inbound(),/connection changed/);
   await assert.rejects(inbound(mapped,'pi_mapped','51','901'),/another QuickBooks company/);

   await db.exec("UPDATE quickbooks_settings SET realm_id='900'");
   assert.deepEqual((await claim()).rows,[{organization_id:org,payment_id:mapped}]);
   assert.deepEqual((await claim()).rows,[]);
   await assert.rejects(inbound(mapped,'pi_mapped','51','900',1),/principal mismatch/);
   await assert.rejects(inbound(pending,'pi_pending','52'),/accounting review/);
   assert.equal((await inbound()).rows[0].receipt,mapped);
   assert.equal((await inbound()).rows[0].receipt,mapped);
   await assert.rejects(inbound(mapped,'pi_mapped','59'),/already confirmed/);
   assert.equal((await finish()).rows[0].confirmed,true);
   assert.equal((await finish()).rows[0].confirmed,true);
   assert.equal((await db.query('SELECT qbo_payment_id FROM payments WHERE id=$1',[mapped])).rows[0].qbo_payment_id,'51');
 }finally{await db.close();}
});


test('checkout recovery only releases provider-verified unpaid expirations',async()=>{
 const attempt={id:'attempt',organization_id:org,invoice_id:invoice,merchant_account_id:account,
   connect_direct:true,state:'open',session_id:'cs_test_fixture',amount_cents:1200};
 const metadata={attempt_id:attempt.id,organization_id:org,invoice_id:invoice};
 const session={id:attempt.session_id,livemode:false,mode:'payment',currency:'usd',amount_total:1200,
   client_reference_id:invoice,metadata,status:'expired',payment_status:'unpaid',payment_intent:null};
 const intent={id:'pi_fixture',livemode:false,currency:'usd',status:'canceled',amount:1200,amount_received:0,latest_charge:null,metadata};
 const run=(sessionPatch={},intentPatch={})=>inspectSandboxCheckoutSession({attempt,secret,
   fetcher:connectAccountFetch(account,async(url,req)=>{
     assert.equal(req.headers.get('Stripe-Account'),account);
     assert.equal(req.method,'GET');
     return Response.json(url.includes('checkout/sessions')?{...session,...sessionPatch}:{...intent,...intentPatch});
   })});
 assert.equal(await run(),'expired');
 assert.equal(await run({payment_intent:intent.id}),'expired');
 assert.equal(await run({status:'open'}),'open');
 assert.equal(await run({status:'complete',payment_intent:intent.id}),'payment_pending');
 await assert.rejects(run({payment_status:'paid'}),/requires review/);
 await assert.rejects(run({status:'complete',payment_status:'no_payment_required'}),/requires review/);
 await assert.rejects(run({payment_intent:intent.id},{amount:1300}),/payment requires review/);
 await assert.rejects(run({payment_intent:intent.id},{amount:undefined}),/payment requires review/);
 await assert.rejects(run({livemode:true}),/session mismatch/);
 await assert.rejects(run({metadata:{...metadata,organization_id:'other'}}),/session mismatch/);
 await assert.rejects(run({payment_intent:intent.id},{status:'processing'}),/payment requires review/);
 await assert.rejects(run({payment_intent:intent.id},{latest_charge:'ch_fixture'}),/payment requires review/);
});


test('portal settlement verifies a paid checkout and posts through the existing idempotent ledger', async () => {
 const attempt={id:'attempt',organization_id:org,invoice_id:invoice,merchant_account_id:account,
   connect_direct:true,state:'open',session_id:'cs_test_fixture',amount_cents:1200,method:'ach'};
 const metadata={attempt_id:attempt.id,organization_id:org,invoice_id:invoice};
 const session={id:attempt.session_id,livemode:false,mode:'payment',currency:'usd',amount_total:1200,
   client_reference_id:invoice,metadata,status:'complete',payment_status:'paid',payment_intent:'pi_fixture'};
 const intent={id:'pi_fixture',livemode:false,currency:'usd',status:'succeeded',amount:1200,amount_received:1200,latest_charge:'ch_fixture',metadata};
 const charge={id:'ch_fixture',payment_intent:intent.id,livemode:false,currency:'usd',amount:1200,amount_captured:1200,
   paid:true,captured:true,disputed:false,refunded:false,amount_refunded:0,payment_method_details:{type:'us_bank_account'}};
 const posts=[];
 const run=(sessionPatch={},chargePatch={},postSettlement=async evidence=>{posts.push(evidence);})=>reconcilePortalSandboxCheckout({
   attempt,secret,postSettlement,fetcher:connectAccountFetch(account,async(url,req)=>{
     assert.equal(req.headers.get('Stripe-Account'),account);
     const path=new URL(url).pathname;
     return Response.json(path==='/v1/account'?{id:account,charges_enabled:false}
       :path.includes('/checkout/')?{...session,...sessionPatch}:path.includes('/payment_intents/')?intent:{...charge,...chargePatch});
   }),
 });
 assert.equal(await run({payment_status:'unpaid'}),'payment_pending');
 assert.equal(posts.length,0);
 await assert.rejects(run({},{refunded:true}),/Settlement requires review/);
 assert.equal(posts.length,0);
 assert.equal(await run(),'payment_confirmed');
 assert.equal(posts[0].paymentIntentId,intent.id);
 await assert.rejects(run({}, {}, async()=>{throw Error('Ledger unavailable');}),/Ledger unavailable/);
});

test('QuickBooks invoice imports honor ledger principal, credits, and duplicate identity',async()=>{
 const db=new PGlite();
 try{
   await db.exec(`
     CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
     CREATE TABLE invoices(id uuid PRIMARY KEY,organization_id uuid,status text,total numeric,credit_applied_amount numeric,amount_due numeric);
     CREATE TABLE payments(id uuid DEFAULT gen_random_uuid() PRIMARY KEY,invoice_id uuid,organization_id uuid,
       qbo_payment_id text,payment_method text,amount numeric,convenience_fee_amount numeric DEFAULT 0,
       UNIQUE(invoice_id,qbo_payment_id));
     CREATE TABLE sandbox_stripe_refund_postings(payment_id uuid PRIMARY KEY,principal_cents bigint);
     INSERT INTO invoices VALUES ('${invoice}','${org}','paid',100,25,0);
     INSERT INTO payments(invoice_id,organization_id,payment_method,amount,convenience_fee_amount)
       VALUES ('${invoice}','${org}','cash',55,5);
   `);
   await db.exec(await readFile(new URL('../../supabase/migrations/20261206230000_qbo_invoice_payment_credit_capacity.sql',import.meta.url),'utf8'));
   const record=(id,amount,tenant=org)=>db.query(
     "INSERT INTO payments(invoice_id,organization_id,qbo_payment_id,payment_method,amount) VALUES ($1,$2,$3,'qbo_payments',$4)",
     [invoice,tenant,id,amount]);
   await assert.rejects(record('1',25.01),/exceeds remaining/);
   await assert.rejects(record('1',25,contact),/no rows/);
   await record('1',25);
   await assert.rejects(record('1',25),/duplicate key/);
   await assert.rejects(record('2',0.01),/exceeds remaining/);
   await db.exec("INSERT INTO sandbox_stripe_refund_postings SELECT id,1000 FROM payments WHERE payment_method='cash'");
   await record('2',10);
   await db.exec("UPDATE invoices SET status='void'");
   await assert.rejects(record('3',1),/requires reconciliation review/);
   assert.equal((await db.query("SELECT count(*)::int AS n FROM payments WHERE payment_method='qbo_payments'")).rows[0].n,2);
 } finally { await db.close(); }
});

 test('portal status releases verified expiration before reporting it', async()=>{
 const source=await readFile(new URL('../../supabase/functions/mjv-pay-invoice-checkout/index.ts',import.meta.url),'utf8');
 const block=source.slice(source.indexOf("if (state === 'payment_pending'"),source.indexOf("const { data, error } = await db.rpc('read_mjv_pay_portal_amounts'"));
 assert.match(block,/if \(isStatus && state !== 'expired'\)/);
 assert.match(block,/release_expired_mjv_pay_invoice_session[\s\S]*if \(releaseError\)[\s\S]*if \(isStatus\) return reply\(200, \{ status: 'expired' \}\)/);
 });

 test('portal checkout requires return identity and exact reserved amount',async()=>{
 const source=await readFile(new URL('../../src/components/Portal/MjvPayCheckout.tsx',import.meta.url),'utf8');
 assert.ok(source.includes('amountCents === quote.reservedCents'));
 assert.ok(source.includes('data.amountCents > 9999999999'));
 assert.match(source,/if \(typeof data.attemptId !== 'string'[^\n]+throw new Error\(\);\s+if \(!storeMjvPayReturn\([^\n]+\)\) \{[\s\S]*?return;\s+\}\s+window.location.assign/);
 });

 test('portal reconciles canceled and completed Stripe returns',async()=>{
 const source=await readFile(new URL('../../src/components/Portal/PortalInvoices.tsx',import.meta.url),'utf8');
 assert.ok(source.includes("['returned', 'canceled'].includes(new URLSearchParams"));
 assert.ok(source.includes('checkoutReturned ? readMjvPayReturn() : null'));
 });
