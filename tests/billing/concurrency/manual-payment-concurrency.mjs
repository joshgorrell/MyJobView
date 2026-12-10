import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawn} from 'node:child_process';

// Only a disposable GitHub Actions service container; never connect to a configured database.
const container=process.env.BILLING_TEST_CONTAINER;
if(process.env.GITHUB_ACTIONS!=='true'||!container||! /^[a-f0-9]{12,64}$/.test(container))throw Error('Disposable billing CI postgres container required');
const sql=(input)=>new Promise((resolve,reject)=>{
 const child=spawn('docker',['exec','-i',container,'psql','-X','-qAt','-v','ON_ERROR_STOP=1','-U','postgres','-d','billing_test'],{stdio:['pipe','pipe','pipe']});
 let out='',err='';
 child.stdout.on('data',data=>out+=data);child.stderr.on('data',data=>err+=data);
 child.on('error',reject);child.on('close',code=>code===0?resolve(out.trim()):reject(Error(err)));
 child.stdin.end(input);
});
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const org=id(1),contact=id(2),invoice=id(3),otherInvoice=id(4);
await sql(`create role authenticated;
create table invoices(id uuid primary key,organization_id uuid,contact_id uuid,total numeric(10,2) not null,amount_paid numeric(10,2) default 0,amount_due numeric(10,2),status text,updated_at timestamptz);
create table payments(id uuid primary key default gen_random_uuid(),organization_id uuid,company_id uuid,invoice_id uuid not null references invoices(id),amount numeric(10,2) not null,payment_method text,payment_date date,reference_number text,notes text,qbo_payment_id text,payment_processor text);
create function get_user_org_id() returns uuid language sql as 'select current_setting(''test.org'')::uuid';
insert into invoices(id,organization_id,contact_id,total,amount_due,status) values ('${invoice}','${org}','${contact}',100,100,'sent'),('${otherInvoice}','${org}','${contact}',50,50,'sent');
grant select,update on invoices to authenticated; grant select,insert on payments to authenticated;
alter table invoices enable row level security; alter table payments enable row level security;
create policy own_invoices on invoices for all to authenticated using (organization_id=get_user_org_id()) with check (organization_id=get_user_org_id());
create policy own_payments on payments for all to authenticated using (organization_id=get_user_org_id()) with check (organization_id=get_user_org_id());`);
for(const name of ['20261016145000_separate_payment_convenience_fee.sql','20261129180000_manual_payment_batch_identity.sql','20261129200000_manual_payment_batch_writer.sql'])await sql(readFileSync(new URL('../../../supabase/migrations/'+name,import.meta.url),'utf8'));
await sql('create trigger trigger_update_invoice_on_payment after insert or delete or update on payments for each row execute function update_invoice_payment_status();');
const request=(batch,rows)=>sql(`set statement_timeout='15s'; set role authenticated; set test.org='${org}'; select payment_id from record_manual_invoice_payment_batch('${batch}','${contact}','cash','2026-11-30',null,null,'${JSON.stringify(rows)}'::jsonb) order by invoice_id;`);
const allocation=(invoice_id,principal_cents,expected_due_cents)=>({invoice_id,principal_cents,expected_due_cents});
const same=[allocation(invoice,3000,10000),allocation(otherInvoice,1000,5000)];
const repeat=await Promise.all([request(id(10),same),request(id(10),[...same].reverse())]);
assert.equal(repeat[0],repeat[1]);
assert.equal(await sql('select count(*) from payments;'),'2');
assert.deepEqual((await sql('select amount_due from invoices order by id;')).split('\n').map(Number),[70,40]); 
const race=await Promise.allSettled([request(id(11),[allocation(invoice,5000,7000)]),request(id(12),[allocation(invoice,5000,7000)])]);
assert.equal(race.filter(x=>x.status==='fulfilled').length,1);
assert.match(race.find(x=>x.status==='rejected').reason.message,/Invoice balance or status changed/);
assert.equal(await sql('select count(*) from payments;'),'3');
assert.equal(Number(await sql(`select amount_due from invoices where id='${invoice}';`)),20);
// Independent invoices can be paid simultaneously without blocking unrelated work.
await Promise.all([request(id(13),[allocation(invoice,500,2000)]),request(id(14),[allocation(otherInvoice,500,4000)])]);
assert.deepEqual((await sql('select amount_due from invoices order by id;')).split('\n').map(Number),[15,35]);
// Overlapping multi-invoice requests may arrive in reverse order; exactly one can apply.
const overlap=[allocation(invoice,1000,1500),allocation(otherInvoice,1000,3500)];
const competing=await Promise.allSettled([request(id(15),overlap),request(id(16),[...overlap].reverse())]);
assert.equal(competing.filter(x=>x.status==='fulfilled').length,1);
assert.match(competing.find(x=>x.status==='rejected').reason.message,/Invoice balance or status changed/);
assert.deepEqual((await sql('select amount_due from invoices order by id;')).split('\n').map(Number),[5,25]);
assert.equal(await sql('select count(*) from payments;'),'7');
assert.deepEqual((await sql("select amount_paid::text || ':' || amount_due::text || ':' || status from invoices order by id;")).split('\n').map(line=>{const [paid,due,status]=line.split(':');return [Number(paid),Number(due),status]}),[[95,5,'partial'],[25,25,'partial']]);
// Existing historical fee-bearing receipts reduce principal only; the cash/check writer
// must settle the remaining principal without adding another fee.
const historicalInvoice=id(5);
await sql(`insert into invoices(id,organization_id,contact_id,total,amount_due,status) values ('${historicalInvoice}','${org}','${contact}',100,100,'submitted');
insert into payments(organization_id,company_id,invoice_id,amount,convenience_fee_amount,payment_method,payment_date) values ('${org}','${org}','${historicalInvoice}',61.80,1.80,'credit_card','2026-11-29');`);
assert.equal(Number(await sql(`select amount_due from invoices where id='${historicalInvoice}';`)),40);
const settle=[allocation(historicalInvoice,4000,4000)];
const settled=await Promise.all([request(id(17),settle),request(id(17),settle)]);
assert.equal(settled[0],settled[1]);
assert.equal(await sql(`select status from invoices where id='${historicalInvoice}';`),'paid');
assert.deepEqual((await sql(`select amount_paid,amount_due from invoices where id='${historicalInvoice}';`)).split('|').map(Number),[100,0]);
assert.deepEqual((await sql(`select count(*),sum(amount),sum(convenience_fee_amount) from payments where invoice_id='${historicalInvoice}';`)).split('|').map(Number),[2,101.8,1.8]);
// Simulate an accounting integration failure after the principal trigger runs.
await sql(`create function fixture_accounting_failure() returns trigger language plpgsql as $fixture$begin
if new.manual_payment_batch_id='${id(18)}' and new.invoice_id='${otherInvoice}' then
raise exception 'fixture accounting failure'; end if; return new; end$fixture$;
create trigger zz_fixture_accounting_failure after insert on payments for each row execute function fixture_accounting_failure();`);
const beforeRetry=[allocation(invoice,500,500),allocation(otherInvoice,500,2500)];
await assert.rejects(request(id(18),beforeRetry),/fixture accounting failure/);
assert.equal(await sql(`select count(*) from payments where manual_payment_batch_id='${id(18)}';`),'0');
assert.deepEqual((await sql(`select amount_due from invoices where id in ('${invoice}','${otherInvoice}') order by id;`)).split('\n').map(Number),[5,25]);
await sql('drop trigger zz_fixture_accounting_failure on payments;');
await request(id(18),beforeRetry);
assert.deepEqual((await sql(`select amount_due from invoices where id in ('${invoice}','${otherInvoice}') order by id;`)).split('\n').map(Number),[0,20]);
assert.equal(await sql(`select status from invoices where id='${invoice}';`),'paid');
console.log('Real PostgreSQL concurrency, principal accounting and atomic rollback passed');

await sql(`create role anon; create role service_role;
create schema vault; create table vault.secrets(id uuid primary key);
create view vault.decrypted_secrets as select id, 'sk_test_fixture'::text as decrypted_secret from vault.secrets;
create table organizations(id uuid primary key);
alter table payments add column stripe_payment_intent_id text, add column processor_transaction_id text;
insert into organizations values ('${org}'),('${id(99)}');
insert into vault.secrets values ('${id(90)}');
create table invoice_provider_connections(organization_id uuid,provider text,environment text,merchant_account_id text,vault_secret_id uuid,enabled boolean,verified_at timestamptz);
create table invoice_provider_routes(organization_id uuid,provider text,environment text,method text);
`);
for(const name of ['20261203024500_invoice_payment_provider_details.sql','20261203120000_invoice_checkout_attempts.sql','20261203121500_sandbox_checkout_session_binding.sql','20261203123000_sandbox_invoice_settlement.sql'])await sql(readFileSync(new URL('../../../supabase/migrations/'+name,import.meta.url),'utf8'));
for(const n of [30,31,32,33])await sql(`insert into invoices(id,organization_id,contact_id,total,amount_due,status) values ('${id(n)}','${org}','${contact}',100,100,'sent');
insert into invoice_checkout_attempts(id,organization_id,invoice_id,merchant_account_id,vault_secret_id,amount_cents,method,session_id,state) values ('${id(n+20)}','${org}','${id(n)}','acct_test','${id(90)}',10000,'card','cs_test_${n}','open');`);
const settleStripe=(n,pi,tenant=org,enabled=true,role='service_role')=>sql(`set statement_timeout='15s'; ${enabled?"set mjv.isolated_payment_test_database='on';":""} set role ${role}; select record_sandbox_invoice_settlement('${tenant}','${id(n+20)}','${pi}','{}');`);
await assert.rejects(settleStripe(30,'pi_test30',org,false),/Sandbox ledger disabled/);
await assert.rejects(settleStripe(30,'pi_test30',id(99)),/Attempt unavailable/);
await assert.rejects(settleStripe(30,'pi_test30',org,true,'authenticated'),/permission denied/);
const stripeRepeat=await Promise.all([settleStripe(30,'pi_test30'),settleStripe(30,'pi_test30')]);
assert.equal(stripeRepeat[0],stripeRepeat[1]);
assert.equal(await sql("select count(*) from payments where stripe_payment_intent_id='pi_test30'"),'1');
assert.equal(await sql(`select status from invoices where id='${id(30)}'`),'paid');
await sql(`update invoices set amount_due=90 where id='${id(31)}'`);
await assert.rejects(settleStripe(31,'pi_test31'),/Invoice balance changed/);
await sql(`create function fixture_stripe_failure() returns trigger language plpgsql as $$begin if new.stripe_payment_intent_id='pi_test32' then raise exception 'fixture stripe failure'; end if; return new; end$$;
create trigger zz_fixture_stripe_failure after insert on payments for each row execute function fixture_stripe_failure();`);
await assert.rejects(settleStripe(32,'pi_test32'),/fixture stripe failure/);
assert.equal(await sql(`select state from invoice_checkout_attempts where id='${id(52)}'`),'open');
assert.equal(await sql("select count(*) from payments where stripe_payment_intent_id='pi_test32'"),'0');
assert.equal(Number(await sql(`select amount_due from invoices where id='${id(32)}'`)),100);
await sql('drop trigger zz_fixture_stripe_failure on payments');
await settleStripe(32,'pi_test32');
await assert.rejects(settleStripe(33,'pi_test32'),/Duplicate provider transaction/);
console.log('Sandbox settlement concurrency, isolation and rollback passed');

const checkoutId = id(53);
const bindSession = (tenant, session, role = 'service_role') => sql(
  `set role ${role}; select bind_sandbox_checkout_session('${checkoutId}','${tenant}','${session}','https://checkout.stripe.com/c/pay/fixture');`
);
await sql(`update invoice_checkout_attempts set state='reserved',session_id=null where id='${checkoutId}'`);
await assert.rejects(bindSession(id(99),'cs_test_fixture'),/Session binding conflict/);
await assert.rejects(bindSession(org,'cs_live_fixture'),/Invalid sandbox session/);
await assert.rejects(bindSession(org,'cs_test_fixture','authenticated'),/permission denied/);
await bindSession(org,'cs_test_fixture');
await bindSession(org,'cs_test_fixture');
await assert.rejects(bindSession(org,'cs_test_other'),/Session binding conflict/);
assert.equal(await sql(`select state,session_id from invoice_checkout_attempts where id='${checkoutId}'`),'open|cs_test_fixture');

const readCheckoutSecret = (tenant, role = 'service_role') => sql(
  `set role ${role}; select coalesce(read_sandbox_checkout_secret('${checkoutId}','${tenant}'),'absent');`
);
assert.equal(await readCheckoutSecret(org),'sk_test_fixture');
assert.equal(await readCheckoutSecret(id(99)),'absent');
await assert.rejects(readCheckoutSecret(org,'authenticated'),/permission denied/);
await sql(`update invoice_checkout_attempts set state='review' where id='${checkoutId}'`);
assert.equal(await readCheckoutSecret(org),'absent');

await sql(readFileSync(new URL('../../../supabase/migrations/20261203192000_stripe_refund_reconciliation.sql',import.meta.url),'utf8'));
const refundEvidence=(refund,cents,tenant=org,merchant='acct_test',enabled=true,role='service_role')=>sql(`set statement_timeout='15s'; ${enabled?"set mjv.isolated_payment_test_database='on';":""} set role ${role}; select record_sandbox_stripe_refund_evidence('${tenant}','${merchant}','pi_test30','${refund}',${cents});`);
await assert.rejects(refundEvidence('re_first',2500,org,'acct_test',false),/Sandbox ledger disabled/);
await assert.rejects(refundEvidence('re_first',2500,id(99)),/no rows/);
await assert.rejects(refundEvidence('re_first',2500,org,'acct_other'),/no rows/);
await assert.rejects(refundEvidence('re_first',2500,org,'acct_test',true,'authenticated'),/permission denied/);
const refunds=await Promise.all([refundEvidence('re_first',2500),refundEvidence('re_first',2500)]);
assert.equal(refunds[0],refunds[1]);
await assert.rejects(refundEvidence('re_first',2600),/Refund evidence mismatch/);
await assert.rejects(refundEvidence('re_second',7501),/Refund exceeds payment/);
await refundEvidence('re_second',7500);
assert.equal(await sql('select sum(amount_cents) from stripe_payment_refund_evidence'),'10000');
assert.equal(await sql(`select status from invoices where id='${id(30)}'`),'paid');
console.log('Refund evidence concurrency and isolation passed');

await sql(readFileSync(new URL('../../../supabase/migrations/20261203200000_stripe_refund_bound_secret.sql',import.meta.url),'utf8'));
const refundSecret=(tenant,merchant,intent,role='service_role')=>sql(`set role ${role}; select coalesce(read_sandbox_refund_secret('${tenant}','${merchant}','${intent}'),'absent');`);
assert.equal(await refundSecret(org,'acct_test','pi_test30'),'sk_test_fixture');
assert.equal(await refundSecret(id(99),'acct_test','pi_test30'),'absent');
assert.equal(await refundSecret(org,'acct_other','pi_test30'),'absent');
assert.equal(await refundSecret(org,'acct_test','pi_unknown'),'absent');
await assert.rejects(refundSecret(org,'acct_test','pi_test30','authenticated'),/permission denied/);

await sql(readFileSync(new URL('../../../supabase/migrations/20261203203000_stripe_refund_principal_preview.sql',import.meta.url),'utf8'));
const previewRefund=(tenant,payment,role='service_role')=>sql(`set role ${role}; select * from preview_sandbox_stripe_refund_principal('${tenant}','${payment}');`);
const fullyRefundedPayment=await sql("select id from payments where stripe_payment_intent_id='pi_test30'");
const untouchedPayment=await sql("select id from payments where stripe_payment_intent_id='pi_test32'");
assert.equal(await previewRefund(org,fullyRefundedPayment),'10000|10000|0|f');
assert.equal(await previewRefund(org,untouchedPayment),'10000|0|10000|f');
assert.equal(await previewRefund(id(99),fullyRefundedPayment),'');
await assert.rejects(previewRefund(org,fullyRefundedPayment,'authenticated'),/permission denied/);
await sql(`update payments set convenience_fee_amount=5 where id='${untouchedPayment}'`);
assert.equal(await previewRefund(org,untouchedPayment),'10000|0||t');
await sql(`update payments set convenience_fee_amount=0 where id='${untouchedPayment}'`);

await sql(readFileSync(new URL('../../../supabase/migrations/20261203210000_sandbox_refund_balance.sql',import.meta.url),'utf8'));
const applyRefund=(tenant,payment,enabled=true,role='service_role')=>sql(`set statement_timeout='15s'; ${enabled?"set mjv.isolated_payment_test_database='on';":""} set role ${role}; select apply_sandbox_stripe_refund_balance('${tenant}','${payment}');`);
await assert.rejects(applyRefund(org,fullyRefundedPayment,false),/Sandbox ledger disabled/);
await assert.rejects(applyRefund(id(99),fullyRefundedPayment),/no rows/);
await assert.rejects(applyRefund(org,fullyRefundedPayment,true,'authenticated'),/permission denied/);
const posted=await Promise.all([applyRefund(org,fullyRefundedPayment),applyRefund(org,fullyRefundedPayment)]);
assert.equal(Number(posted[0]),0);assert.equal(Number(posted[1]),0);
assert.equal(await sql(`select status from invoices where id='${id(30)}'`),'submitted');
assert.equal(Number(await sql(`select amount_due from invoices where id='${id(30)}'`)),100);
assert.equal(Number(await sql(`select amount from payments where id='${fullyRefundedPayment}'`)),100);
assert.equal(Number(await applyRefund(org,untouchedPayment)),100);

await sql(readFileSync(new URL('../../../supabase/migrations/20261203213000_durable_sandbox_refund_posting.sql',import.meta.url),'utf8'));
const persistRefund=()=>sql(`set mjv.isolated_payment_test_database='on'; set role service_role; select persist_sandbox_refund_posting('${org}','${fullyRefundedPayment}');`);
assert.equal(Number(await persistRefund()),0);
assert.equal(Number(await persistRefund()),0);
const laterPayment=id(98);
const laterInsert=`insert into payments(id,organization_id,company_id,invoice_id,amount,payment_method) values ('${laterPayment}','${org}','${org}','${id(30)}',40,'cash');`;
await assert.rejects(sql(laterInsert),/Sandbox ledger disabled/);
await sql("set mjv.isolated_payment_test_database='on'; "+laterInsert);
assert.equal(Number(await sql(`select amount_due from invoices where id='${id(30)}'`)),60);
await sql(`set mjv.isolated_payment_test_database='on'; delete from payments where id='${laterPayment}';`);
assert.equal(Number(await sql(`select amount_due from invoices where id='${id(30)}'`)),100);

await sql(readFileSync(new URL('../../../supabase/migrations/20261203220000_atomic_sandbox_refund_webhook.sql',import.meta.url),'utf8'));
const atomicRefund=(refund,cents)=>sql(`set statement_timeout='15s'; set mjv.isolated_payment_test_database='on'; set role service_role; select reconcile_sandbox_stripe_refund('${org}','acct_test','pi_test32','${refund}',${cents});`);
await sql(`create function fixture_refund_failure() returns trigger language plpgsql as $$begin if new.id='${id(32)}' and new.amount_due>0 then raise exception 'fixture refund failure'; end if; return new; end$$; create trigger fixture_refund_failure after update on invoices for each row execute function fixture_refund_failure();`);
await assert.rejects(atomicRefund('re_atomic',2500),/fixture refund failure/);
assert.equal(await sql("select count(*) from stripe_payment_refund_evidence where refund_id='re_atomic'"),'0');
assert.equal(await sql(`select count(*) from sandbox_stripe_refund_postings where payment_id='${untouchedPayment}'`),'0');
await sql('drop trigger fixture_refund_failure on invoices');
const atomicReplay=await Promise.all([atomicRefund('re_atomic',2500),atomicRefund('re_atomic',2500)]);
assert.equal(atomicReplay[0],atomicReplay[1]);
assert.equal(Number(await sql(`select amount_due from invoices where id='${id(32)}'`)),25);

await sql(readFileSync(new URL('../../../supabase/migrations/20261203223000_stripe_ach_return_evidence.sql',import.meta.url),'utf8'));
await sql(`insert into invoices(id,organization_id,contact_id,total,amount_due,status) values ('${id(70)}','${org}','${contact}',100,100,'sent');
insert into invoice_checkout_attempts(id,organization_id,invoice_id,merchant_account_id,vault_secret_id,amount_cents,method,session_id,state) values ('${id(71)}','${org}','${id(70)}','acct_test','${id(90)}',10000,'ach','cs_test_70','open');`);
await sql(`set mjv.isolated_payment_test_database='on'; set role service_role; select record_sandbox_invoice_settlement('${org}','${id(71)}','pi_ach70','{}');`);
const achReturn=(dispute,cents,tenant=org,role='service_role')=>sql(`set statement_timeout='15s'; set mjv.isolated_payment_test_database='on'; set role ${role}; select record_sandbox_stripe_ach_return('${tenant}','acct_test','pi_ach70','${dispute}','ch_ach70',${cents});`);
await assert.rejects(achReturn('dp_first',10000,id(99)),/no rows/);
await assert.rejects(achReturn('dp_first',10000,org,'authenticated'),/permission denied/);
const returned=await Promise.all([achReturn('dp_first',10000),achReturn('dp_first',10000)]);
assert.equal(returned[0],returned[1]);
await assert.rejects(achReturn('dp_first',9000),/Return evidence mismatch/);
await assert.rejects(achReturn('dp_second',1),/Return exceeds payment/);
await assert.rejects(sql(`set mjv.isolated_payment_test_database='on'; set role service_role; select record_sandbox_stripe_refund_evidence('${org}','acct_test','pi_ach70','re_mixed',100);`),/Mixed reversal requires review/);
assert.equal(await sql('select count(*) from stripe_payment_ach_return_evidence'),'1');

await sql(readFileSync(new URL('../../../supabase/migrations/20261203230000_sandbox_ach_return_posting.sql',import.meta.url),'utf8'));
const postAch=()=>sql(`set mjv.isolated_payment_test_database='on'; set role service_role; select reconcile_sandbox_stripe_ach_return('${org}','acct_test','pi_ach70','dp_first','ch_ach70',10000);`);
const achPosted=await Promise.all([postAch(),postAch()]);
assert.equal(achPosted[0],achPosted[1]);
assert.equal(Number(await sql(`select amount_due from invoices where id='${id(70)}'`)),100);
await sql(`set mjv.isolated_payment_test_database='on'; insert into payments(organization_id,company_id,invoice_id,amount,payment_method) values ('${org}','${org}','${id(70)}',25,'cash');`);
assert.equal(Number(await sql(`select amount_due from invoices where id='${id(70)}'`)),75);

await sql(`create function vault.create_secret(secret text,name text,description text) returns uuid language plpgsql as $$declare v uuid:=gen_random_uuid();begin insert into vault.secrets(id) values(v);return v;end$$;
insert into organizations(id) values ('${id(97)}');
insert into invoice_provider_connections(organization_id,provider,environment,merchant_account_id,vault_secret_id,enabled,verified_at) values ('${id(97)}','stripe','sandbox','acct_rotation','${id(90)}',false,now());`);
await sql(readFileSync(new URL('../../../supabase/migrations/20261203233000_rotate_sandbox_invoice_stripe_key.sql',import.meta.url),'utf8'));
const rotateKey=(account='acct_rotation',role='service_role')=>sql(`set statement_timeout='15s'; set role ${role}; select rotate_sandbox_invoice_stripe_key('${id(97)}','${account}','${id(90)}','sk_test_rotated');`);
await assert.rejects(rotateKey('acct_other'),/Merchant binding changed/);
await assert.rejects(rotateKey('acct_rotation','authenticated'),/permission denied/);
const rotations=await Promise.allSettled([rotateKey(),rotateKey()]);
assert.equal(rotations.filter(x=>x.status==='fulfilled').length,1);
assert.match(rotations.find(x=>x.status==='rejected').reason.message,/Merchant binding changed/);
assert.equal(await sql(`select enabled from invoice_provider_connections where organization_id='${id(97)}'`),'f');
assert.equal(await sql(`select count(*) from vault.secrets where id='${id(90)}'`),'1');

await sql('create table if not exists contacts(id uuid primary key,organization_id uuid);');
await sql(`insert into contacts(id,organization_id) values ('${contact}','${org}'); insert into invoice_provider_routes(organization_id,provider,environment,method) values ('${org}','stripe','sandbox','recurring'); insert into invoices(id,organization_id,contact_id,total,amount_due,status) values ('${id(81)}','${org}','${contact}',50,50,'sent');`);
for(const migration of ['20261204000000_stripe_recurring_authorizations','20261204001500_stripe_recurring_reservation','20261204002000_record_stripe_recurring_authorization'])await sql(readFileSync(new URL('../../../supabase/migrations/'+migration+'.sql',import.meta.url),'utf8'));
await sql(`insert into vault.secrets(id) values ('${id(91)}'); insert into invoice_provider_connections(organization_id,provider,environment,merchant_account_id,vault_secret_id,enabled,verified_at) values ('${org}','stripe','sandbox','acct_test','${id(91)}',true,now());`);
const consent=()=>sql(`set mjv.isolated_payment_test_database='on'; set role service_role; select record_sandbox_stripe_recurring_authorization('${org}','${contact}','acct_test','cus_test','seti_test','pm_test','consent1',5000);`);
const authorization=await consent();assert.equal(await consent(),authorization);
const reserveRecurring=()=>sql(`set mjv.isolated_payment_test_database='on'; set role service_role; select (reserve_sandbox_stripe_recurring('${org}','${id(81)}','${authorization}')).id;`);
const recurring=await Promise.all([reserveRecurring(),reserveRecurring()]);assert.equal(recurring[0],recurring[1]);
await assert.rejects(sql(`set mjv.isolated_payment_test_database='on'; set role service_role; select reserve_sandbox_stripe_recurring('${org}','${id(70)}','${authorization}');`));
await sql(`set role service_role; select revoke_sandbox_stripe_recurring_authorization('${org}','${contact}','${authorization}');`);
await assert.rejects(reserveRecurring(),/no rows/);
await assert.rejects(consent(),/Authorization replay mismatch/);

await sql(readFileSync(new URL('../../../supabase/migrations/20261204003000_stripe_recurring_execution_claim.sql',import.meta.url),'utf8'));
const claimRecurring=()=>sql(`set statement_timeout='15s'; set mjv.isolated_payment_test_database='on'; set role service_role; select claim_sandbox_stripe_recurring('${org}','${recurring[0]}');`);
await assert.rejects(claimRecurring(),/no rows/);
const auth2=await sql(`set mjv.isolated_payment_test_database='on'; set role service_role; select record_sandbox_stripe_recurring_authorization('${org}','${contact}','acct_test','cus_test','seti_second','pm_test','consent2',5000);`);
await sql(`insert into invoices(id,organization_id,contact_id,total,amount_due,status) values ('${id(82)}','${org}','${contact}',50,50,'sent');`);
const attempt2=await sql(`set mjv.isolated_payment_test_database='on'; set role service_role; select (reserve_sandbox_stripe_recurring('${org}','${id(82)}','${auth2}')).id;`);
const claim2=()=>sql(`set statement_timeout='15s'; set mjv.isolated_payment_test_database='on'; set role service_role; select claim_sandbox_stripe_recurring('${org}','${attempt2}');`);
assert.deepEqual((await Promise.all([claim2(),claim2()])).sort(),['f','t']);
const bind2=(intent='pi_recurring82')=>sql(`set mjv.isolated_payment_test_database='on'; set role service_role; select bind_sandbox_stripe_recurring_result('${org}','${attempt2}','${intent}','processing');`);
assert.equal(await bind2(),'t');assert.equal(await bind2(),'t');
await assert.rejects(bind2('pi_other'),/Result requires reconciliation/);
assert.equal(await claim2(),'f');

await sql(readFileSync(new URL('../../../supabase/migrations/20261204004000_stripe_recurring_settlement.sql',import.meta.url),'utf8'));
const settleRecurring=(intent='pi_recurring82',tenant=org)=>sql(`set statement_timeout='15s'; set mjv.isolated_payment_test_database='on'; set role service_role; select record_sandbox_recurring_settlement('${tenant}','${attempt2}','${intent}','credit_card','{}');`);
await assert.rejects(settleRecurring('pi_wrong'),/Settlement conflict/);
await assert.rejects(settleRecurring('pi_recurring82',id(99)),/no rows/);
const settledRecurring=await Promise.all([settleRecurring(),settleRecurring()]);
assert.equal(settledRecurring[0],settledRecurring[1]);
assert.equal(Number(await sql(`select amount_due from invoices where id='${id(82)}'`)),0);
assert.equal(await sql(`select count(*) from payments where stripe_payment_intent_id='pi_recurring82'`),'1');

await sql(readFileSync(new URL('../../../supabase/migrations/20261204010000_stripe_recurring_enrollment.sql',import.meta.url),'utf8'));
const enrollmentContext=(tenant=org,customer=contact,role='service_role')=>sql(`set mjv.isolated_payment_test_database='on'; set role ${role}; select coalesce(read_sandbox_recurring_enrollment_merchant('${tenant}','${customer}')->>'merchantAccountId','none');`);
assert.equal(await enrollmentContext(),'acct_test');
assert.equal(await enrollmentContext(id(97)),'none');
assert.equal(await enrollmentContext(org,id(99)),'none');
await assert.rejects(enrollmentContext(org,contact,'authenticated'),/permission denied/);

await sql(readFileSync(new URL('../../../supabase/migrations/20261204020000_stripe_recurring_setup_retry.sql',import.meta.url),'utf8'));
const setupRetry=(amount=5000,tenant=org,merchant='acct_test')=>sql(`set mjv.isolated_payment_test_database='on'; set role service_role; select reserve_sandbox_stripe_setup_retry('${tenant}','${contact}','${id(98)}','${merchant}',${amount});`);
assert.deepEqual(await Promise.all([setupRetry(),setupRetry()]),['t','t']);
assert.equal(await setupRetry(6000),'f');
assert.equal(await setupRetry(5000,org,'acct_other'),'f');
assert.equal(await setupRetry(6000,id(97)),'t');
await sql(`update stripe_recurring_setup_requests set created_at=clock_timestamp()-interval '24 hours' where organization_id='${org}';`);
assert.equal(await setupRetry(),'f');
assert.equal(await setupRetry(6000,id(97)),'t');

await sql(readFileSync(new URL('../../../supabase/migrations/20261204021000_stripe_recurring_settlement_receipt.sql',import.meta.url),'utf8'));
const recurringReceipt=(dealer=org,isolated='on',role='service_role')=>sql(`set mjv.isolated_payment_test_database='${isolated}'; set role ${role}; select coalesce(read_sandbox_recurring_settlement_receipt('${dealer}','${attempt2}')::text,'none');`);
assert.equal(await recurringReceipt(),await sql("select id from payments where stripe_payment_intent_id='pi_recurring82'"));
assert.equal(await recurringReceipt(id(97)),'none');
assert.equal(await recurringReceipt(org,'off'),'none');
await assert.rejects(recurringReceipt(org,'on','authenticated'),/permission denied/);

 // Exercise the shared ledger using actual Connect-bound checkout attempts (no merchant vault).
for(const migration of ['20261204032500_mjv_pay_connect_sandbox','20261204131000_mjv_pay_connect_provisioning','20261205220000_mjv_pay_connect_activation','20261205221500_mjv_pay_checkout_attempts'])
 await sql(readFileSync(new URL('../../../supabase/migrations/'+migration+'.sql',import.meta.url),'utf8'));
await sql(`insert into invoices(id,organization_id,contact_id,total,amount_due,status) values ('${id(83)}','${org}','${contact}',100,100,'sent');
insert into invoice_checkout_attempts(id,organization_id,invoice_id,merchant_account_id,vault_secret_id,amount_cents,method,session_id,state,connect_direct) values ('${id(84)}','${org}','${id(83)}','acct_connect',null,10000,'card','cs_test_connect83','open',true);`);
const connectSettle=()=>sql(`set statement_timeout='15s'; set mjv.isolated_payment_test_database='on'; set role service_role; select record_sandbox_invoice_settlement('${org}','${id(84)}','pi_connect83','{}');`);
const connectPayments=await Promise.all([connectSettle(),connectSettle()]);
assert.equal(connectPayments[0],connectPayments[1]);
assert.equal(await sql("select count(*) from payments where stripe_payment_intent_id='pi_connect83'"),'1');
assert.equal(Number(await sql(`select amount_due from invoices where id='${id(83)}'`)),0);
const connectRefund=(merchant='acct_connect')=>sql(`set statement_timeout='15s'; set mjv.isolated_payment_test_database='on'; set role service_role; select reconcile_sandbox_stripe_refund('${org}','${merchant}','pi_connect83','re_connect83',2500);`);
await assert.rejects(connectRefund('acct_other'),/no rows/);
const connectRefunds=await Promise.all([connectRefund(),connectRefund()]);
assert.equal(connectRefunds[0],connectRefunds[1]);
assert.equal(Number(await sql(`select amount_due from invoices where id='${id(83)}'`)),25);
assert.equal(await sql("select count(*) from stripe_payment_refund_evidence where refund_id='re_connect83'"),'1');

await sql(readFileSync(new URL('../../../supabase/migrations/20261206185500_mjv_pay_qbo_binding.sql',import.meta.url),'utf8'));
const bindAccounting=(qbo='123',cents=10000,tenant=org,role='service_role')=>sql(`set statement_timeout='15s'; set mjv.isolated_payment_test_database='on'; set role ${role}; select bind_sandbox_mjv_pay_qbo_payment('${tenant}','${connectPayments[0]}','acct_connect','pi_connect83','${qbo}','${id(83)}',${cents});`);
await assert.rejects(bindAccounting('123',9999),/Accounting principal mismatch/);
await assert.rejects(bindAccounting('123',10000,id(97)),/Invoice unavailable/);
await assert.rejects(bindAccounting('123',10000,org,'authenticated'),/permission denied/);
const bindings=await Promise.all([bindAccounting(),bindAccounting()]);
assert.equal(bindings[0],bindings[1]);
await assert.rejects(bindAccounting('456'),/Accounting identity already bound/);
assert.equal(await sql("select qbo_payment_id from payments where stripe_payment_intent_id='pi_connect83'"),'123');
assert.equal(Number(await sql(`select amount_due from invoices where id='${id(83)}'`)),25);
assert.equal(await sql("select count(*) from payments where stripe_payment_intent_id='pi_connect83'"),'1');

await sql(readFileSync(new URL('../../../supabase/migrations/20261206190000_mjv_pay_qbo_export_reservation.sql',import.meta.url),'utf8'));
await sql(`insert into invoices(id,organization_id,contact_id,total,amount_due,status) values ('${id(85)}','${org}','${contact}',50,50,'sent');
insert into invoice_checkout_attempts(id,organization_id,invoice_id,merchant_account_id,vault_secret_id,amount_cents,method,session_id,state,connect_direct) values ('${id(86)}','${org}','${id(85)}','acct_connect',null,5000,'card','cs_test_connect85','open',true);`);
const exportReceipt=await sql(`set mjv.isolated_payment_test_database='on'; set role service_role; select record_sandbox_invoice_settlement('${org}','${id(86)}','pi_connect85','{}');`);
const reserveExport=(receipt=exportReceipt,tenant=org,role='service_role',isolated='on')=>sql(`set statement_timeout='15s'; set mjv.isolated_payment_test_database='${isolated}'; set role ${role}; select reserve_sandbox_mjv_pay_qbo_export('${tenant}','${receipt}');`);
await assert.rejects(reserveExport(exportReceipt,id(97)),/no rows/);
await assert.rejects(reserveExport(exportReceipt,org,'authenticated'),/permission denied/);
await assert.rejects(reserveExport(exportReceipt,org,'service_role','off'),/Sandbox ledger disabled/);
await assert.rejects(reserveExport(connectPayments[0]),/Receipt requires accounting review/);
const exportReservations=await Promise.all([reserveExport(),reserveExport()]);
assert.deepEqual(exportReservations.sort(),['','mjv-'+exportReceipt]);
assert.equal(await reserveExport(),'');
assert.equal(await sql('select count(*) from mjv_pay_qbo_exports'),'1');
assert.equal(Number(await sql(`select amount_due from invoices where id='${id(85)}'`)),0);

const finishExport=(qbo='456',tenant=org,role='service_role')=>sql(`set mjv.isolated_payment_test_database='on'; set role ${role}; select finish_sandbox_mjv_pay_qbo_export('${tenant}','${exportReceipt}',${qbo===null?'null':"'"+qbo+"'"});`);
await assert.rejects(finishExport('456',id(97)),/no rows/);
await assert.rejects(finishExport('456',org,'authenticated'),/permission denied/);
assert.equal(await finishExport(null),'f');
assert.equal(await sql("select state from mjv_pay_qbo_exports"),'review_required');
assert.deepEqual(await Promise.all([finishExport(),finishExport()]),['t','t']);
assert.equal(await finishExport('789'),'f');
assert.equal(await sql("select state from mjv_pay_qbo_exports"),'confirmed');
assert.equal(await sql("select qbo_payment_id from payments where stripe_payment_intent_id='pi_connect85'"),'456');

await sql(readFileSync(new URL('../../../supabase/migrations/20261206191000_mjv_pay_qbo_export_batch.sql',import.meta.url),'utf8'));
const exportStatus=(tenant=org,role='service_role')=>sql(`set mjv.isolated_payment_test_database='on'; set role ${role}; select read_sandbox_mjv_pay_qbo_export_status('${tenant}');`);
assert.deepEqual(JSON.parse(await exportStatus()),{confirmed:1,review_required:0,reserved:0});
assert.deepEqual(JSON.parse(await exportStatus(id(97))),{confirmed:0,review_required:0,reserved:0});
await assert.rejects(exportStatus(org,'authenticated'),/permission denied/);
assert.equal(await sql(`set mjv.isolated_payment_test_database='on'; set role service_role; select count(*) from list_sandbox_mjv_pay_qbo_export_candidates('${id(97)}');`),'0');

await sql(`alter table organizations add column payment_processor text;
alter table invoices add column portal_visible boolean not null default true, add column security_billing_cycle_id uuid,
 add column qbo_payment_url text, add column qbo_invoice_id text;
create table company_settings(organization_id uuid, cc_convenience_fee_enabled boolean, portal_invoices_enabled boolean);
insert into company_settings values ('${org}',false,true);
insert into mjv_pay_connect_accounts
 (organization_id,stripe_account_id,environment,details_submitted,charges_enabled,payouts_enabled,card_active,ach_active,requirements_due,restricted,activated_at)
 values ('${org}','acct_connect','sandbox',true,true,true,true,true,false,false,now());`);
await sql(`alter table invoices add column invoice_type text;
create table profiles(id uuid primary key, organization_id uuid, role text, is_active boolean);
create schema auth;
create function auth.uid() returns uuid language sql as 'select null::uuid';`);
for (const name of [
 '20261205223000_mjv_pay_portal_checkout_quote.sql',
 '20261205224500_mjv_pay_recurring.sql',
 '20261206224000_mjv_pay_qbo_invoice_coexistence.sql',
 '20261206226000_mjv_pay_expired_checkout.sql',
 '20261206227000_mjv_pay_confirmed_checkout_status.sql',
 '20261206225000_mjv_pay_invoice_refunds.sql',
 '20261206231000_mjv_pay_partial_checkout.sql',
 '20261207190000_mjv_pay_shared_invoice_sandbox.sql',
]) await sql(readFileSync(new URL('../../../supabase/migrations/'+name,import.meta.url),'utf8'));

await sql(`create schema private;
create table commission_records (
  invoice_id uuid, organization_id uuid, basis_type text, basis_amount numeric,
  commission_rate numeric, total_potential_commission numeric, amount_collected numeric,
  amount_earned numeric, amount_paid numeric, status text, approval_status text,
  compensation_program_revision integer, updated_at timestamptz
);
create table employee_action_reward_settings(organization_id uuid, enabled boolean, invoice_points_per_dollar numeric);
create table private.employee_payment_reward_accounts(organization_id uuid, user_id uuid, posted_points integer, revision integer);
create function public.commissionable_invoice_amount(i public.invoices) returns numeric
language sql as 'select i.total';`);
for (const name of [
 '20261202130000_protect_paid_commission_reconciliation.sql',
 '20261207190100_mjv_pay_sandbox_compensation.sql',
]) await sql(readFileSync(new URL('../../../supabase/migrations/'+name,import.meta.url),'utf8'));
await sql(`create trigger fixture_commission after update of amount_paid on invoices
  for each row execute function private.security_invoice_commission_update();`);

const portalInvoice=id(87), hostedInvoice=id(88);
await sql(`insert into invoices(id,organization_id,contact_id,total,amount_due,status,qbo_payment_url) values
 ('${portalInvoice}','${org}','${contact}',100,100,'sent',null),
 ('${hostedInvoice}','${org}','${contact}',100,100,'sent','https://hosted.example.test');`);
await sql(`insert into profiles values ('${contact}','${org}','finance',true);
insert into commission_records(invoice_id,organization_id,basis_type,basis_amount,commission_rate,total_potential_commission,
 amount_collected,amount_earned,amount_paid,status,approval_status,compensation_program_revision)
 values ('${portalInvoice}','${org}','gross',100,6,6,0,0,0,'pending','pending_approval',1);`);
const commissionCollected = () => sql(`select amount_collected::int,amount_earned::int,status from commission_records where invoice_id='${portalInvoice}';`);
const portalSql=(query,role='service_role')=>sql(`set statement_timeout='15s'; set role ${role}; ${query}`);
const reservePortal=(amount,balance,method='card',inv=portalInvoice,owner=contact)=>portalSql(
 `select id from reserve_mjv_pay_invoice_checkout('${org}','${inv}','${owner}','${method}',${amount},${balance});`);
const quotePortal=(owner=contact,role='service_role')=>portalSql(
 `select amount_cents,reserved_cents from read_mjv_pay_portal_amounts('${org}','${portalInvoice}','${owner}');`,role);
assert.equal(await quotePortal(),'10000|');
assert.equal(await quotePortal(id(97)),'');
await assert.rejects(quotePortal(contact,'authenticated'),/permission denied/);
await assert.rejects(reservePortal(3000,10000,'card',hostedInvoice),/Checkout quote changed/);
await assert.rejects(reservePortal(3000,10000,'card',portalInvoice,id(97)),/Invoice unavailable/);
await assert.rejects(reservePortal(10001,10000),/Checkout quote changed/);
await assert.rejects(reservePortal(9999,10000),/Checkout quote changed/);
const firstAttempts=await Promise.all([reservePortal(3000,10000),reservePortal(3000,10000)]);
assert.equal(firstAttempts[0],firstAttempts[1]);
const firstAttempt=firstAttempts[0];
assert.equal(await quotePortal(),'10000|3000');
await assert.rejects(reservePortal(4000,10000),/Checkout quote changed/);
await assert.rejects(reservePortal(3000,10000,'ach'),/Checkout quote changed/);
const bindPortal=(attempt,session)=>portalSql(`select bind_sandbox_checkout_session('${attempt}','${org}','${session}','https://checkout.stripe.com/test');`);
const settlePortal=(attempt,intent)=>portalSql(`select record_sandbox_invoice_settlement('${org}','${attempt}','${intent}','{}');`);
await bindPortal(firstAttempt,'cs_test_partial87');
await sql(`update invoices set amount_due=99 where id='${portalInvoice}';`);
await assert.rejects(settlePortal(firstAttempt,'pi_partial87'),/Invoice balance changed/);
await sql(`update invoices set amount_due=100 where id='${portalInvoice}';`);
const firstPayment=await settlePortal(firstAttempt,'pi_partial87');
assert.equal(await quotePortal(),'7000|');
assert.equal(await commissionCollected(),'0|0|pending');
await assert.rejects(reservePortal(3000,10000),/Checkout quote changed/);
const remainderAttempt=await reservePortal(7000,7000,'ach');
assert.notEqual(remainderAttempt,firstAttempt);
await bindPortal(remainderAttempt,'cs_test_remainder87');
assert.equal(await portalSql(`select read_confirmed_mjv_pay_invoice_session('${org}','${portalInvoice}','${contact}','${firstAttempt}');`),'t');
await settlePortal(remainderAttempt,'pi_remainder87');
assert.equal(await settlePortal(firstAttempt,'pi_partial87'),firstPayment);
assert.deepEqual((await sql(`select amount_paid,amount_due,status from invoices where id='${portalInvoice}';`)).split('|').map((part,i)=>i<2?Number(part):part),[100,0,'paid']);
assert.equal(await sql(`select count(*) from payments where invoice_id='${portalInvoice}' and convenience_fee_amount=0;`),'2');
assert.equal(await quotePortal(),'');
assert.equal(await commissionCollected(),'0|0|pending');
assert.equal(await sql(`select sum(amount_due)::int from invoices where contact_id='${contact}' and id='${portalInvoice}';`), '0');
assert.equal(await sql(`select available_cents from read_mjv_pay_invoice_refund_capacity('${org}','${portalInvoice}') where payment_id='${firstPayment}';`), '3000');
await assert.rejects(sql(`set role service_role; select reserve_mjv_pay_invoice_refund('${id(99)}','${portalInvoice}','${firstPayment}','${contact}','${id(96)}',3000);`), /Invoice refund unavailable/);
console.log('MJV Pay partial checkout, competing quotes, bound receipts and hosted route isolation passed');

const liveChannel = inv => portalSql(`select reserve_invoice_qbo_payment_channel('${org}','${inv}',false,true,false);`);
await assert.rejects(liveChannel(portalInvoice), /Sandbox invoice payment route unavailable/);
assert.equal(await liveChannel(hostedInvoice), 'quickbooks');
const refund = () => portalSql(`select reconcile_sandbox_stripe_refund('${org}','acct_connect','pi_partial87','re_partial87',3000);`);
const achReturnPortal = () => portalSql(`select reconcile_sandbox_stripe_ach_return('${org}','acct_connect','pi_remainder87','dp_remainder87','ch_remainder87',7000);`);
assert.equal(await refund(), firstPayment);
assert.equal(await refund(), firstPayment);
assert.equal(await sql(`select amount_due::int from invoices where id='${portalInvoice}';`), '30');
assert.equal((await Promise.all([achReturnPortal(), achReturnPortal()]))[0], await achReturnPortal());
assert.equal(await sql(`select amount_due::int,status from invoices where id='${portalInvoice}';`), '100|submitted');
assert.equal(await sql(`select count(*) from payments where invoice_id='${portalInvoice}' and provider_environment='sandbox';`), '2');

await sql(`update mjv_pay_connect_accounts set activated_at=null where organization_id='${org}';`);
assert.equal(await quotePortal(), '');
await assert.rejects(sql(`update payments set provider_environment='production' where id='${firstPayment}';`), /immutable/);
await sql(`insert into payments(organization_id,company_id,invoice_id,amount,payment_method)
 values ('${org}','${org}','${portalInvoice}',40,'cash');`);
assert.equal(await sql(`select amount_due::int,status from invoices where id='${portalInvoice}';`), '60|partial');
assert.equal(await commissionCollected(), '40|2|accruing');
console.log('Shared sandbox reversals, immutable receipts, live accounting isolation and cash-only commission passed');
