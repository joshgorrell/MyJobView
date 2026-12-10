import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { connectAccountFetch } from '../../supabase/functions/_shared/mjv-pay-direct.mjs';
import { createRecurringSetup } from '../../supabase/functions/_shared/stripe-recurring-setup.mjs';
import { executeSandboxRecurringCharge } from '../../supabase/functions/_shared/stripe-recurring-execution.mjs';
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

test('ACH uses a verified Connect sandbox bank mandate and settles only after confirmed receipt', async () => {
  const { verifyStripeRecurringAuthorization } = await import('../../supabase/functions/_shared/stripe-recurring-authorization.mjs');
  const { retrieveRecurringSettlement, RecurringSettlementPendingError, RecurringSettlementFailedError } =
    await import('../../supabase/functions/_shared/stripe-recurring-settlement.mjs');
  const options = { secret, merchantAccountId: account, organizationId: org, contactId: contact,
    consentReference: 'connect-ach-fixture', maxAmountCents: 2200, paymentType: 'ach' };
  const metadata = { organization_id: org, contact_id: contact, consent_reference: options.consentReference,
    max_amount_cents: '2200', payment_type: 'ach' };
  const authorization = { id:'auth1',organization_id:org,merchant_account_id:account,max_amount_cents:2200,
    stripe_customer_id:'cus_bank',payment_method_id:'pm_bank',payment_type:'ach',stripe_mandate_id:'mandate_bank' };
  const attempt = { id:'attempt1',authorization_id:authorization.id,organization_id:org,merchant_account_id:account,
    invoice_id:invoice,amount_cents:1200,created_at:new Date().toISOString(),execution_state:'submitted',
    payment_intent_id:'pi_bank',connect_direct:true };
  const intent = { id:'pi_bank',livemode:false,amount:1200,currency:'usd',customer:'cus_bank',payment_method:'pm_bank',
    metadata:{attempt_id:attempt.id,authorization_id:authorization.id,organization_id:org,invoice_id:invoice} };
  let setupStatus='succeeded', mandateStatus='active', paymentStatus='processing', chargeType='us_bank_account', debits=0;
  const fetcher=connectAccountFetch(account,async(url,req)=>{
    assert.equal(req.headers.get('Stripe-Account'),account);
    const path=new URL(url).pathname;
    if(path==='/v1/setup_intents' && req.method==='POST'){
      assert.equal(req.body.get('payment_method_types[0]'),'us_bank_account');
      assert.equal(req.body.get('payment_method_options[us_bank_account][verification_method]'),'instant');
    }
    if(path==='/v1/payment_intents' && req.method==='POST'){
      debits++;
      assert.equal(req.body.get('mandate'),'mandate_bank');
      assert.equal(req.body.get('off_session'),'true');
      assert.equal(req.body.get('payment_method_types[0]'),'us_bank_account');
      assert.equal(req.headers.get('Idempotency-Key'),'mjv-recurring-attempt1');
      return Response.json({...intent,status:'processing'});
    }
    if(path.startsWith('/v1/payment_intents/')){
      return Response.json({...intent,status:paymentStatus,
        payment_method:paymentStatus==='requires_payment_method'?null:'pm_bank',
        amount_received:paymentStatus==='succeeded'?1200:0,latest_charge:paymentStatus==='succeeded'?'ch_bank':null});
    }
    if(path==='/v1/charges/ch_bank')return Response.json({id:'ch_bank',payment_intent:'pi_bank',customer:'cus_bank',
      payment_method:'pm_bank',livemode:false,paid:true,captured:true,disputed:false,refunded:false,amount_refunded:0,
      amount:1200,amount_captured:1200,currency:'usd',payment_method_details:{type:chargeType,us_bank_account:{last4:'4321'}}});
    if(path.startsWith('/v1/setup_intents'))return Response.json({id:'seti_bank',customer:'cus_bank',status:setupStatus,
      usage:'off_session',payment_method:'pm_bank',mandate:'mandate_bank',livemode:false,
      client_secret:'seti_bank_secret_fixture',metadata,payment_method_types:['us_bank_account']});
    const fixtures={
      '/v1/account':{id:account,charges_enabled:true},
      '/v1/customers':{id:'cus_bank',livemode:false,metadata:{organization_id:org,contact_id:contact}},
      '/v1/payment_methods/pm_bank':{id:'pm_bank',livemode:false,customer:'cus_bank',type:'us_bank_account',
        us_bank_account:{bank_name:'Test Bank',last4:'4321'}},
      '/v1/mandates/mandate_bank':{id:'mandate_bank',livemode:false,payment_method:'pm_bank',status:mandateStatus,
        type:'multi_use',payment_method_details:{type:'us_bank_account'}},
    };
    assert.ok(fixtures[path],path);
    return Response.json(fixtures[path]);
  });
  assert.equal((await createRecurringSetup({...options,fetcher})).setupIntentId,'seti_bank');
  const verify=()=>verifyStripeRecurringAuthorization({...options,fetcher,setupIntentId:'seti_bank',customerId:'cus_bank'});
  setupStatus='requires_action';
  await assert.rejects(verify(),/authorization mismatch/);
  setupStatus='succeeded';
  assert.deepEqual((await verify()).bank,{name:'Test Bank',last4:'4321'});
  assert.equal(debits,0,'Setup and verification never initiate a debit');
  const execute=()=>executeSandboxRecurringCharge({attempt,authorization,secret,fetcher});
  mandateStatus='inactive';
  await assert.rejects(execute(),/mandate authorization mismatch/);
  assert.equal(debits,0);
  mandateStatus='active';
  assert.equal((await execute()).status,'processing');
  const settle=()=>retrieveRecurringSettlement({attempt,authorization,secret,fetcher});
  await assert.rejects(settle(),RecurringSettlementPendingError);
  paymentStatus='requires_payment_method';
  await assert.rejects(settle(),RecurringSettlementFailedError);
  paymentStatus='succeeded';
  chargeType='card';
  await assert.rejects(settle(),/Settlement requires review/);
  chargeType='us_bank_account';
  assert.equal((await settle()).method,'ach');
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
        portal_visible boolean DEFAULT true, security_billing_cycle_id uuid, qbo_payment_url text, source_type text, invoice_type text, due_date date DEFAULT CURRENT_DATE);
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
      '20261205223000_mjv_pay_portal_checkout_quote.sql', '20261205224500_mjv_pay_recurring.sql', '20261206153000_mjv_pay_due_recurring.sql', '20261206154500_mjv_pay_due_claim_guard.sql', '20261206161500_mjv_pay_recurring_customer_issues.sql', '20261206164500_mjv_pay_expiration_reminder_ledger.sql', '20261206170000_mjv_pay_reminder_outcomes.sql', '20261206171500_mjv_pay_reminder_scan_cursor.sql', '20261206173000_mjv_pay_failure_notifications.sql', '20261206174500_mjv_pay_failure_delivery.sql', '20261206163000_mjv_pay_replace_recurring_card.sql', '20261206180000_mjv_pay_card_update_notifications.sql', '20261206181500_mjv_pay_notification_health.sql', '20261206183000_mjv_pay_platform_pricing.sql',
    ]) await db.exec(await readFile(new URL('../../supabase/migrations/' + migration, import.meta.url), 'utf8'));

    // Isolate receipt lookup for the sweep test; the actual ledger settlement has its own regression suite.
    await db.exec("CREATE FUNCTION public.read_sandbox_recurring_settlement_receipt(uuid,uuid) RETURNS uuid LANGUAGE sql AS 'SELECT NULL::uuid'");
    for(const migration of ['20261206160000_mjv_pay_recurring_settlement_sweep.sql','20261206184500_mjv_pay_settlement_fairness.sql'])
      await db.exec(await readFile(new URL('../../supabase/migrations/'+migration,import.meta.url),'utf8'));
    for(const migration of ['20261203174000_stripe_invoice_event_inbox.sql','20261206185000_mjv_pay_dispute_visibility.sql'])
      await db.exec(await readFile(new URL('../../supabase/migrations/'+migration,import.meta.url),'utf8'));
    const scalar = async (sql, params) => (await db.query(sql + ' AS result', params)).rows[0].result;
    const enroll = (tenant = org, amount = 2000) => scalar('SELECT record_mjv_pay_recurring_authorization($1,$2,$3,$4,$5,$6,$7,$8)',
      [tenant, contact, account, 'cus_dealer', 'seti_dealer', 'pm_dealer', 'connect-reference', amount]);
    const claim = (id, tenant = org) => scalar('SELECT claim_mjv_pay_recurring_invoice($1,$2,$3)', [tenant, invoice, id]);
    await db.exec(`INSERT INTO mjv_pay_connect_accounts (organization_id,stripe_account_id,charges_enabled,payouts_enabled,
      card_active,details_submitted,requirements_due,restricted,activated_at) VALUES ('${org}','${account}',true,true,true,true,false,false,now())`);
    await assert.rejects(enroll(), /authorization unavailable/);
    await db.exec("SET mjv.isolated_payment_test_database = 'on'");
    await assert.rejects(enroll(other), /authorization unavailable/);
    const lease=await scalar('SELECT claim_mjv_pay_reminder_scan()',[]);
    assert.ok(lease.token);
    assert.equal(await scalar('SELECT claim_mjv_pay_reminder_scan()',[]),null);
    assert.equal(await scalar('SELECT finish_mjv_pay_reminder_scan($1,$2,$3)',[other,contact,true]),false);
    assert.equal(await scalar('SELECT finish_mjv_pay_reminder_scan($1,$2,$3)',[lease.token,contact,true]),true);
    const resumed=await scalar('SELECT claim_mjv_pay_reminder_scan()',[]);
    assert.equal(resumed.cursor,contact);
    assert.equal(await scalar('SELECT finish_mjv_pay_reminder_scan($1,$2,$3)',[resumed.token,null,true]),true);
    const original = await enroll();
    assert.equal(await enroll(), original);
    const replace = (tenant=org, max=2000, old=original) => scalar('SELECT replace_mjv_pay_recurring_authorization($1,$2,$3,$4,$5,$6,$7,$8,$9)',[tenant,contact,old,account,'cus_replacement','seti_replacement','pm_replacement','connect-replacement',max]);
    await assert.rejects(replace(other));
    await assert.rejects(replace(org,3000));
    const id=await replace();
    assert.notEqual(id,original);
    assert.equal(await replace(),id);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM stripe_recurring_authorizations WHERE revoked_at IS NULL')).rows[0].n,1);
    const confirmation=await scalar('SELECT claim_mjv_pay_card_update_notification()',[]);
    assert.equal(confirmation.authorization_id,id);
    assert.equal(await scalar('SELECT claim_mjv_pay_card_update_notification()',[]),null);
    assert.equal(await scalar('SELECT finish_mjv_pay_card_update_notification($1,$2,$3)',[other,id,'accepted']),false);
    assert.equal(await scalar('SELECT finish_mjv_pay_card_update_notification($1,$2,$3)',[org,id,'accepted']),true);
    const reserveReminder = (tenant = org, stage = 'expired') => scalar("SELECT reserve_mjv_pay_expiration_reminder($1,$2,(date_trunc('month',now() AT TIME ZONE 'UTC')-interval '2 months')::date,$3)", [tenant,id,stage]);
    assert.equal(await reserveReminder(other), false);
    assert.equal(await reserveReminder(org,'expires_7_days'), false);
    assert.equal(await reserveReminder(), true);
    assert.equal(await reserveReminder(), false);
    const outcome = status => scalar("SELECT record_mjv_pay_reminder_outcome($1,$2,(date_trunc('month',now() AT TIME ZONE 'UTC')-interval '2 months')::date,'expired',$3)",[org,id,status]);
    assert.equal(await outcome('accepted'),true);
    assert.equal(await outcome('review_required'),false);
    await assert.rejects(replace(org, 5000), /Replacement limit mismatch/);
    await assert.rejects(claim(id, other));
    await db.exec("UPDATE invoices SET amount_due=21");
    await assert.rejects(claim(id), /outside authorization/);
    await db.exec("UPDATE invoices SET amount_due=12, source_type='service'");
    await assert.rejects(claim(id), /outside authorization/);
    await db.exec("UPDATE invoices SET source_type='recurring'");
    const due = async () => (await db.query('SELECT * FROM list_mjv_pay_due_recurring(10)')).rows;
    assert.equal((await due()).length, 1);
    assert.equal((await due())[0].authorization_id, id);
    await db.exec("UPDATE invoices SET due_date=CURRENT_DATE+1");
    assert.equal((await due()).length, 0);
    await assert.rejects(claim(id), /outside authorization/);
    await db.exec("UPDATE invoices SET due_date=NULL");
    await assert.rejects(claim(id), /outside authorization/);
    await db.exec("UPDATE invoices SET due_date=CURRENT_DATE, amount_due=21");
    assert.equal((await due()).length, 0);
    await db.exec("UPDATE invoices SET amount_due=12");
    const attempt = await claim(id);
    assert.equal((await due()).length, 0);
    assert.equal(typeof attempt, 'string');
    await assert.rejects(scalar('SELECT replace_mjv_pay_recurring_authorization($1,$2,$3,$4,$5,$6,$7,$8,$9)',[org,contact,id,account,'cus_third','seti_third','pm_third','connect-third',2000]), /Payment attempt requires review/);
    assert.equal((await db.query("SELECT count(*)::int AS n FROM stripe_recurring_authorizations WHERE setup_intent_id='seti_third'")).rows[0].n,0);
    assert.equal(await claim(id), null);
    await assert.rejects(db.query('SELECT reserve_mjv_pay_invoice_checkout($1,$2,$3,$4,$5)', [org, invoice, contact, 'card', 1200]), /Recurring charge already reserved/);
    assert.equal(await scalar('SELECT revoke_sandbox_stripe_recurring_authorization($1,$2,$3)', [org, contact, id]), false);
    assert.equal(await scalar('SELECT revoke_mjv_pay_recurring_authorization($1,$2,$3)', [org, contact, id]), true);
    assert.equal(await scalar('SELECT read_mjv_pay_recurring_context($1,$2)', [org, attempt]), null);
    const issues = async (tenant = org, customer = contact) => (await db.query('SELECT * FROM list_mjv_pay_customer_recurring_issues($1,$2)', [tenant, customer])).rows;
    assert.equal((await issues()).length, 0);
    await db.query("UPDATE stripe_recurring_attempts SET execution_state='submitted',payment_intent_id='pi_fixture',provider_status='processing' WHERE id=$1",[attempt]);
    assert.equal((await db.query('SELECT * FROM list_mjv_pay_recurring_settlements(10)')).rows.length,1);
    assert.equal(await scalar('SELECT claim_mjv_pay_settlement_check($1,$2)',[other,attempt]),false);
    assert.equal(await scalar('SELECT claim_mjv_pay_settlement_check($1,$2)',[org,attempt]),true);
    assert.equal(await scalar('SELECT claim_mjv_pay_settlement_check($1,$2)',[org,attempt]),false);
    assert.equal((await db.query('SELECT * FROM list_mjv_pay_recurring_settlements(10)')).rows.length,0);
    await db.query("UPDATE stripe_recurring_attempts SET mjv_settlement_checked_at=now()-interval '2 minutes' WHERE id=$1",[attempt]);
    assert.equal((await db.query('SELECT * FROM list_mjv_pay_recurring_settlements(10)')).rows.length,1);
    await db.query("UPDATE stripe_recurring_attempts SET execution_state='review',provider_status='requires_payment_method' WHERE id=$1", [attempt]);
    assert.equal((await issues())[0].issue, 'card_declined');
    await db.query("UPDATE stripe_recurring_attempts SET payment_intent_id='pi_dispute' WHERE id=$1",[attempt]);
    await db.query("INSERT INTO stripe_invoice_event_inbox(organization_id,merchant_account_id,event_id,kind,payment_intent_id) VALUES ($1,$2,'evt_one','dispute_review','pi_dispute'),($1,$2,'evt_two','dispute_review','pi_dispute'),($1,$2,'evt_three','dispute_review','pi_unrelated')",[org,account]);
    assert.equal((await scalar('SELECT read_mjv_pay_dispute_activity($1)',[org])).affected_payments,1);
    assert.equal((await scalar('SELECT read_mjv_pay_dispute_activity($1)',[other])).affected_payments,0);
    assert.equal(await scalar('SELECT queue_mjv_pay_failure_notifications(20)',[]),1);
    assert.equal(await scalar('SELECT queue_mjv_pay_failure_notifications(20)',[]),0);
    const queued=(await db.query('SELECT organization_id,contact_id,issue FROM mjv_pay_failure_notifications')).rows;
    assert.deepEqual(queued,[{organization_id:org,contact_id:contact,issue:'card_declined'}]);
    const failure=await scalar('SELECT claim_mjv_pay_failure_notification()',[]);
    assert.equal(failure.attempt_id,attempt);
    assert.equal(await scalar('SELECT claim_mjv_pay_failure_notification()',[]),null);
    assert.equal(await scalar('SELECT finish_mjv_pay_failure_notification($1,$2,$3)',[other,attempt,'accepted']),false);
    assert.equal(await scalar('SELECT finish_mjv_pay_failure_notification($1,$2,$3)',[org,attempt,'accepted']),true);
    assert.equal((await issues(other)).length, 0);
    assert.equal((await issues(org, other)).length, 0);
    await db.exec("UPDATE invoices SET amount_due=0");
    assert.equal((await issues()).length, 0);
    const health=await scalar('SELECT read_mjv_pay_notification_health($1)',[org]);
    assert.equal(health.failures.accepted,1);
    assert.equal(health.expiration.accepted,1);
    assert.deepEqual((await scalar('SELECT read_mjv_pay_notification_health($1)',[other])).failures,{});
    const price=await scalar("SELECT schedule_mjv_pay_dealer_pricing($1,now()+interval '1 day',290,30,80,0,500)",[org]);
    assert.ok(price);
    assert.equal(await scalar('SELECT read_mjv_pay_dealer_pricing($1,now())',[org]),null);
    assert.equal((await scalar("SELECT read_mjv_pay_dealer_pricing($1,now()+interval '2 days')",[org])).card_basis_points,290);
    assert.equal(await scalar("SELECT read_mjv_pay_dealer_pricing($1,now()+interval '2 days')",[other]),null);
    assert.equal((await db.query('SELECT * FROM list_mjv_pay_platform_dealers(NULL,1)')).rows.length,1);
    await assert.rejects(scalar("SELECT schedule_mjv_pay_dealer_pricing($1,now()-interval '1 day',290,30,80,0,500)",[org]));
    await db.exec(`ALTER TABLE stripe_recurring_attempts ADD COLUMN settled_payment_id uuid;
      ALTER TABLE invoices ADD COLUMN sandbox_payment_channel text, ADD COLUMN qbo_invoice_id text;
      ALTER TABLE invoice_checkout_attempts ADD COLUMN quoted_balance_cents bigint;
      CREATE TABLE payments(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),organization_id uuid,company_id uuid,
        invoice_id uuid,amount numeric,convenience_fee_amount numeric,payment_method text,payment_date date,
        payment_processor text,processor_transaction_id text,stripe_payment_intent_id text,
        provider_environment text,provider_merchant_account_id text,provider_details jsonb)`);
    for(const migration of ['20261208123000_mjv_pay_shared_recurring.sql','20261209222000_mjv_pay_sandbox_recurring_ach.sql'])
      await db.exec(await readFile(new URL('../../supabase/migrations/'+migration,import.meta.url),'utf8'));
    await db.exec(`CREATE OR REPLACE FUNCTION public.read_mjv_pay_checkout_quote(p_org uuid,p_invoice uuid,p_contact uuid)
      RETURNS TABLE(amount_cents bigint,card_available boolean,ach_available boolean,stripe_account_id text)
      LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
        SELECT q.amount_cents,q.card_available,q.ach_available,q.stripe_account_id
        FROM public.read_mjv_pay_portal_amounts(p_org,p_invoice,p_contact) q
      $$;
      RESET mjv.isolated_payment_test_database;`);
    const achInvoice='00000000-0000-0000-0000-000000000801';
    const achArguments=[org,contact,account,'cus_bank','seti_bank','pm_bank','connect-ach-reference',2000,'mandate_test'];
    const enrollAch=(args=achArguments)=>scalar('SELECT record_mjv_pay_recurring_ach_authorization($1,$2,$3,$4,$5,$6,$7,$8,$9)',args);
    await assert.rejects(enrollAch(),/authorization unavailable/);
    await db.exec(`UPDATE mjv_pay_connect_accounts SET ach_active=true;
      INSERT INTO invoices(id,organization_id,contact_id,status,amount_due,source_type,invoice_type)
      VALUES('${achInvoice}','${org}','${contact}','sent',12,'recurring','recurring');`);
    const bankAuthorization=await enrollAch();
    assert.equal(await enrollAch(),bankAuthorization);
    await assert.rejects(enrollAch([...achArguments.slice(0,-1),'mandate_other']),/replay mismatch/);
    assert.equal((await due())[0].authorization_id,bankAuthorization);
    const bankAttempt=await scalar('SELECT claim_mjv_pay_recurring_invoice($1,$2,$3)',[org,achInvoice,bankAuthorization]);
    assert.equal((await db.query('SELECT * FROM read_mjv_pay_checkout_quote($1,$2,$3)',[org,achInvoice,contact])).rows.length,0);
    assert.equal((await scalar('SELECT read_mjv_pay_recurring_context($1,$2)',[org,bankAttempt])).attempt.id,bankAttempt);
    await db.query('UPDATE invoices SET amount_due=13 WHERE id=$1',[achInvoice]);
    assert.equal(await scalar('SELECT read_mjv_pay_recurring_context($1,$2)',[org,bankAttempt]),null);
    await db.query('UPDATE invoices SET amount_due=12 WHERE id=$1',[achInvoice]);
    await db.query("UPDATE stripe_recurring_attempts SET execution_state='submitted',payment_intent_id='pi_bank',provider_status='processing' WHERE id=$1",[bankAttempt]);
    await assert.rejects(scalar("SELECT record_sandbox_recurring_settlement($1,$2,'pi_bank','credit_card','{}')",[org,bankAttempt]),/does not match consent/);
    assert.equal(await scalar("SELECT record_mjv_pay_recurring_ach_failure($1,$2,'pi_bank','requires_payment_method')",[other,bankAttempt]),false);
    assert.equal(await scalar("SELECT record_mjv_pay_recurring_ach_failure($1,$2,'pi_bank','requires_payment_method')",[org,bankAttempt]),true);
    assert.equal(await scalar('SELECT claim_mjv_pay_recurring_invoice($1,$2,$3)',[org,achInvoice,bankAuthorization]),null);
    const secondBankInvoice='00000000-0000-0000-0000-000000000802';
    await db.query(`INSERT INTO invoices(id,organization_id,contact_id,status,amount_due,source_type,invoice_type,security_billing_cycle_id)
      VALUES($1,$2,$3,'sent',12,'recurring','recurring',$4)`,[secondBankInvoice,org,contact,other]);
    await assert.rejects(scalar('SELECT claim_mjv_pay_recurring_invoice($1,$2,$3)',[org,secondBankInvoice,bankAuthorization]),/outside authorization/);
    await db.query('UPDATE invoices SET security_billing_cycle_id=NULL WHERE id=$1',[secondBankInvoice]);
    const secondAttempt=await scalar('SELECT claim_mjv_pay_recurring_invoice($1,$2,$3)',[org,secondBankInvoice,bankAuthorization]);
    await db.query("UPDATE stripe_recurring_attempts SET execution_state='submitted',payment_intent_id='pi_bank2',provider_status='processing' WHERE id=$1",[secondAttempt]);
    const postBankReceipt=()=>scalar("SELECT record_sandbox_recurring_settlement($1,$2,'pi_bank2','ach','{}')",[org,secondAttempt]);
    const bankReceipt=await postBankReceipt();
    assert.equal(await postBankReceipt(),bankReceipt);
    const entries=(await db.query('SELECT payment_method,provider_environment,provider_merchant_account_id FROM payments')).rows;
    assert.deepEqual(entries,[{payment_method:'ach',provider_environment:'sandbox',provider_merchant_account_id:account}]);

    await db.exec('SET ROLE authenticated');
    await assert.rejects(db.query('SELECT * FROM list_mjv_pay_platform_dealers(NULL,50)'), /permission denied/);
    await assert.rejects(scalar('SELECT read_mjv_pay_notification_health($1)',[org]), /permission denied/);
    await assert.rejects(issues(), /permission denied/);
    await assert.rejects(scalar('SELECT read_mjv_pay_dispute_activity($1)',[org]), /permission denied/);
    await assert.rejects(scalar('SELECT queue_mjv_pay_failure_notifications(20)',[]), /permission denied/);
    await assert.rejects(reserveReminder(), /permission denied/);
    await assert.rejects(claim(id), /permission denied/);
    await assert.rejects(due(), /permission denied/);
  } finally {
    await db.close();
  }
});

test('scheduler dispatch is opt-in, isolated, authenticated and failure-safe', async () => {
  const { dispatchRecurringSandboxAfterGeneration: dispatch } = await import('../../supabase/functions/_shared/mjv-pay-recurring-scheduler.mjs');
  const config = {
    SUPABASE_URL: 'https://sandbox.example.test',
    MJV_PAY_CONNECT_SANDBOX_PROJECT_URL: 'https://sandbox.example.test',
    MJV_PAY_STRIPE_SANDBOX_SECRET: 'sk_test_fixture',
    MJV_PAY_SANDBOX_SCHEDULER_ENABLED: 'true',
    MJV_PAY_SANDBOX_RECURRING_ENABLED: 'true',
    MJV_PAY_CONNECT_WEBHOOK_SECRET: 'whsec_fixture',
    SUPABASE_SERVICE_ROLE_KEY: 'fixture-service',
  };
  for (const key of Object.keys(config)) {
    assert.deepEqual(await dispatch(k => k === key ? undefined : config[k], () => assert.fail('Disabled dispatch made a request')), { status: 'disabled' });
  }
  assert.deepEqual(await dispatch(k => k === 'SUPABASE_URL' ? 'https://production.example.test' : config[k], () => assert.fail('Wrong project')), { status: 'disabled' });
  assert.deepEqual(await dispatch(k => config[k], async (url, init) => {
    assert.equal(url, config.SUPABASE_URL + '/functions/v1/mjv-pay-recurring-worker');
    assert.equal(init.headers.authorization, 'Bearer fixture-service');
    assert.equal(init.redirect, 'error');
    assert.deepEqual(JSON.parse(init.body), { action: 'dispatch_due' });
    return new Response('{}', { status: 200 });
  }), { status: 'dispatched', httpStatus: 200 });
  assert.deepEqual(await dispatch(k => config[k], async (_url, init) => {
    assert.deepEqual(JSON.parse(init.body), { action: 'reconcile_due' });
    return new Response('{}', { status: 200 });
  }, 'reconcile_due'), { status: 'dispatched', httpStatus: 200 });
  assert.deepEqual(await dispatch(k => config[k], async () => new Response('', { status: 503 })), { status: 'review_required', httpStatus: 503 });
  assert.deepEqual(await dispatch(k => config[k], async () => { throw Error('network'); }), { status: 'review_required' });
});

test('card expiry uses end of expiration month and current account-scoped Stripe data', async () => {
  const { cardExpiryStatus, readRecurringCardSummary } = await import('../../supabase/functions/_shared/mjv-pay-recurring-card-summary.mjs');
  const now = new Date('2026-12-06T00:00:00Z');
  assert.equal(cardExpiryStatus(11, 2026, now), 'expired');
  assert.equal(cardExpiryStatus(12, 2026, now), 'expires_30_days');
  assert.equal(cardExpiryStatus(12, 2026, new Date('2026-12-26T00:00:00Z')), 'expires_7_days');
  assert.equal(cardExpiryStatus(1, 2027, now), 'current');
  assert.equal(cardExpiryStatus(13, 2026, now), 'unknown');
  const authorization = { id: 'auth1', merchant_account_id: 'acct_dealer', stripe_customer_id: 'cus_dealer', payment_method_id: 'pm_dealer' };
  const method = { id: 'pm_dealer', customer: 'cus_dealer', livemode: false, type: 'card', card: { brand: 'visa', last4: '4242', exp_month: 12, exp_year: 2026 } };
  const read = patch => readRecurringCardSummary({ authorization, secret: 'sk_test_fixture', now, fetcher: async (_url, init) => {
    assert.equal(new Headers(init.headers).get('Stripe-Account'), 'acct_dealer');
    return Response.json({ ...method, ...patch });
  }});
  assert.deepEqual(await read({}), { id: 'auth1', brand: 'visa', last4: '4242', expMonth: 12, expYear: 2026, status: 'expires_30_days' });
  await assert.rejects(read({ customer: 'cus_other' }));
  await assert.rejects(read({ livemode: true }));
});

test('expiration reminder stages are stable and exclude revoked or updated cards', async () => {
 const { expirationReminder } = await import('../../supabase/functions/_shared/mjv-pay-expiration-reminder.mjs');
 const authorization = { id: 'auth1', organization_id: org, contact_id: contact, connect_direct: true, revoked_at: null };
 const card = { id: 'auth1', last4: '4242', expMonth: 12, expYear: 2026 };
 const at = (date, a = authorization, c = card) => expirationReminder({ authorization: a, card: c, now: new Date(date) });
 const first = at('2026-12-06T00:00:00Z');
 assert.equal(first.stage, 'expires_30_days');
 assert.equal(first.key, at('2026-12-07T00:00:00Z').key);
 assert.equal(at('2026-12-26T00:00:00Z').stage, 'expires_7_days');
 assert.notEqual(first.key, at('2026-12-26T00:00:00Z').key);
 assert.equal(at('2027-01-01T00:00:00Z').stage, 'expired');
 assert.equal(at('2026-12-26T00:00:00Z', authorization, { ...card, expYear: 2028 }), null);
 assert.equal(at('2026-12-26T00:00:00Z', { ...authorization, revoked_at: '2026-12-20' }), null);
 assert.equal(at('2026-12-26T00:00:00Z', { ...authorization, connect_direct: false }), null);
 assert.equal(at('2026-12-26T00:00:00Z', authorization, { ...card, id: 'other' }), null);
 assert.equal(at('2026-12-26T00:00:00Z', authorization, null), null);
});

test('reminder preview verifies account scope and never reserves or sends mail', async () => {
 const { previewExpirationReminders } = await import('../../supabase/functions/_shared/mjv-pay-reminder-preview.mjs');
 const config = { SUPABASE_URL:'https://sandbox.example.test', MJV_PAY_CONNECT_SANDBOX_PROJECT_URL:'https://sandbox.example.test', MJV_PAY_STRIPE_SANDBOX_SECRET:secret, MJV_PAY_SANDBOX_REMINDER_PREVIEW_ENABLED:'true' };
 const a = { id:'auth1',organization_id:org,contact_id:contact,merchant_account_id:account,stripe_customer_id:'cus_dealer',payment_method_id:'pm_dealer',connect_direct:true,revoked_at:null };
 const query = { select:()=>query,eq:()=>query,is:()=>query,order:()=>query,limit:()=>query,gt:()=>query,then:resolve=>resolve({data:[a]}) };
 const db = { from:name=>{assert.equal(name,'stripe_recurring_authorizations');return query;},rpc:async(name)=>{assert.equal(name,'read_mjv_pay_recurring_account');return {data:account};} };
 const opts = {db,env:k=>config[k],now:new Date('2026-12-06T00:00:00Z'),fetcher:async(url)=>{assert.equal(new URL(url).hostname,'api.stripe.com');return Response.json({id:'pm_dealer',customer:'cus_dealer',livemode:false,type:'card',card:{brand:'visa',last4:'4242',exp_month:12,exp_year:2026}});}};
 assert.deepEqual(await previewExpirationReminders(opts),{status:'preview',eligible:1,current:0,review:0,next:null});
 assert.deepEqual(await previewExpirationReminders({...opts,env:()=>undefined,fetcher:()=>assert.fail('disabled')}),{status:'disabled'});
 assert.deepEqual(await previewExpirationReminders({...opts,db:{...db,rpc:async()=>({data:'acct_other'})},fetcher:()=>assert.fail('wrong account')}),{status:'preview',eligible:0,current:0,review:1,next:null});
});

test('sandbox reminder delivery uses only configured test recipient and reserves before sending', async () => {
 const {deliverExpirationReminder}=await import('../../supabase/functions/_shared/mjv-pay-reminder-delivery.mjs');
 const config={SUPABASE_URL:'https://sandbox.example.test',MJV_PAY_CONNECT_SANDBOX_PROJECT_URL:'https://sandbox.example.test',MJV_PAY_STRIPE_SANDBOX_SECRET:secret,MJV_PAY_SANDBOX_REMINDER_DELIVERY_ENABLED:'true',MJV_PAY_SANDBOX_REMINDER_TEST_EMAIL:'test@example.test',MJV_PAY_SANDBOX_REMINDER_FROM_EMAIL:'sender@example.test'};
 const authorization={id:'auth1',organization_id:org,contact_id:contact,merchant_account_id:account,stripe_customer_id:'cus_dealer',payment_method_id:'pm_dealer',connect_direct:true,revoked_at:null};
 let reserved=false,sends=0;
 const db={rpc:async(name,args)=>{if(name==='read_mjv_pay_recurring_account')return {data:account};if(name==='record_mjv_pay_reminder_outcome'){assert.equal(args.p_status,'accepted');return {data:true};}assert.equal(name,'reserve_mjv_pay_expiration_reminder');assert.equal(args.p_org,org);assert.equal(args.p_stage,'expires_30_days');if(reserved)return {data:false};reserved=true;return {data:true};}};
 const opts={db,authorization,env:k=>config[k],now:new Date('2026-12-06T00:00:00Z'),fetcher:async()=>Response.json({id:'pm_dealer',customer:'cus_dealer',livemode:false,type:'card',card:{brand:'visa',last4:'4242',exp_month:12,exp_year:2026}}),sendEmail:async(init)=>{assert.equal(reserved,true);assert.deepEqual(JSON.parse(init.body).to,['test@example.test']);assert.ok(init.headers['Idempotency-Key']);sends++;return new Response('{}');}};
 assert.equal(await deliverExpirationReminder({...opts,env:()=>undefined}),'disabled');
 assert.equal(await deliverExpirationReminder(opts),'accepted');
 assert.equal(await deliverExpirationReminder(opts),'already_reserved');
 assert.equal(sends,1);
});

test('card update confirmation uses sandbox inbox and persists outcome',async()=>{
 const {deliverCardUpdateNotification}=await import('../../supabase/functions/_shared/mjv-pay-card-update-delivery.mjs');
 const cfg={SUPABASE_URL:'https://sandbox.example.test',MJV_PAY_CONNECT_SANDBOX_PROJECT_URL:'https://sandbox.example.test',MJV_PAY_STRIPE_SANDBOX_SECRET:'sk_test_fixture',MJV_PAY_SANDBOX_REMINDER_DELIVERY_ENABLED:'true',MJV_PAY_SANDBOX_REMINDER_TEST_EMAIL:'test@example.test',MJV_PAY_SANDBOX_REMINDER_FROM_EMAIL:'sender@example.test'};
 let finished=false;
 const db={rpc:async(name,args)=>{if(name==='claim_mjv_pay_card_update_notification')return {data:{organization_id:'org',authorization_id:'auth'}};assert.equal(name,'finish_mjv_pay_card_update_notification');assert.equal(args.p_status,'accepted');finished=true;return {data:true};}};
 const result=await deliverCardUpdateNotification({db,env:k=>cfg[k],sendEmail:async init=>{assert.deepEqual(JSON.parse(init.body).to,['test@example.test']);assert.equal(init.headers['Idempotency-Key'],'mjv-pay-card-update:org:auth');return new Response('{}');}});
 assert.equal(result,'accepted');assert.equal(finished,true);
});

test('notification links are token-free and draining is bounded',async()=>{
 const {sandboxPortalLink,drainNotificationQueue}=await import('../../supabase/functions/_shared/mjv-pay-notification-utils.mjs');
 assert.equal(sandboxPortalLink(()=> 'https://sandbox.example.test'),'https://sandbox.example.test/portal?tab=invoices');
 for(const bad of ['http://sandbox.example.test','https://user:pass@sandbox.example.test','https://sandbox.example.test/?token=secret','https://sandbox.example.test/other'])assert.equal(sandboxPortalLink(()=>bad),null);
 let calls=0;
 assert.deepEqual(await drainNotificationQueue(async()=>{calls++;return 'accepted';},{}),{accepted:3});
 assert.equal(calls,3);
 assert.deepEqual(await drainNotificationQueue(async()=> 'empty',{}),{empty:1});
});

test('dealer health handler derives tenant from active admin profile, never request body',async()=>{
 const {createMjvPayHandler}=await import('../../supabase/functions/_shared/mjv-pay-handler.mjs');
 const cfg={SUPABASE_URL:'https://sandbox.example.test',MJV_PAY_CONNECT_SANDBOX_PROJECT_URL:'https://sandbox.example.test',SUPABASE_ANON_KEY:'anon',SUPABASE_SERVICE_ROLE_KEY:'service',MJV_PAY_STRIPE_SANDBOX_SECRET:'sk_test_fixture'};
 let role='admin',active=true,calls=0;
 const handler=createMjvPayHandler({env:k=>cfg[k],fetcher:()=>assert.fail('Health must not call Stripe'),createClient:(_url,key)=>key==='anon'?{auth:{getUser:async()=>({data:{user:{id:'user'}}})}}:{from:()=>({select:()=>({eq:()=>({maybeSingle:async()=>({data:{organization_id:org,role,is_active:active}})})})}),rpc:async(name,args)=>{calls++;assert.equal(name,'read_mjv_pay_notification_health');assert.deepEqual(args,{p_org:org});return {data:{active_authorizations:1}};}}});
 const request=()=>new Request('https://sandbox.example.test/status?action=health',{method:'POST',headers:{authorization:'Bearer fixture'},body:JSON.stringify({organizationId:other})});
 assert.equal((await handler(request())).status,200);
 role='customer';assert.equal((await handler(request())).status,403);
 role='admin';active=false;assert.equal((await handler(request())).status,403);
 assert.equal(calls,1);
});

test('Stripe-managed account model is verified independently of commercial revenue sharing',async()=>{
 const {readStripeManagedAccountModel:read,stripeManagedAccountModel:model}=await import('../../supabase/functions/_shared/mjv-pay-connect.mjs');
 const controller={fees:{payer:'account'},losses:{payments:'stripe'},stripe_dashboard:{type:'full'},requirement_collection:'stripe'};
 assert.equal(model({controller}),'stripe_managed');
 assert.equal(model({}),'unverified');
 assert.equal(model({controller:{...controller,fees:{payer:'application'}}}),'different');
 assert.equal(await read({secret,accountId:account,fetcher:async(url,init)=>{
 assert.equal(url,'https://api.stripe.com/v1/accounts/'+account);
 assert.equal(init.method,'GET');
 return Response.json({object:'account',id:account,controller});
 }}),'stripe_managed');
 await assert.rejects(read({secret,accountId:account,fetcher:async()=>Response.json({object:'account',id:'acct_other',controller})}));
 await assert.rejects(read({secret:'sk_live_fixture',accountId:account,fetcher:()=>assert.fail('live request')}));
});
