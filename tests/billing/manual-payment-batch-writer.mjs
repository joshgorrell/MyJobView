import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
const db=new PGlite();
const org='00000000-0000-4000-8000-000000000001',other='00000000-0000-4000-8000-000000000002',contact='00000000-0000-4000-8000-000000000003',i1='00000000-0000-4000-8000-000000000004',i2='00000000-0000-4000-8000-000000000005',i3='00000000-0000-4000-8000-000000000006',batch='00000000-0000-4000-8000-000000000007',next='00000000-0000-4000-8000-000000000008';
await db.exec(`create role authenticated; create role anon; create table invoices(id uuid primary key,organization_id uuid,contact_id uuid,amount_due numeric,status text); create table payments(id uuid primary key default gen_random_uuid(),organization_id uuid,company_id uuid,invoice_id uuid,amount numeric,convenience_fee_amount numeric,payment_method text,payment_date date,reference_number text,notes text,qbo_payment_id text,payment_processor text); create function get_user_org_id() returns uuid language sql as 'select current_setting(''test.org'')::uuid'; create function pay_balance() returns trigger language plpgsql as 'begin update invoices set amount_due=amount_due-new.amount where id=new.invoice_id; return new; end'; create trigger pay after insert on payments for each row execute function pay_balance();`);
await db.query("select set_config('test.org',$1,false)",[org]);
await db.query("insert into invoices values ($1,$4,$6,100,'sent'),($2,$4,$6,50,'partial'),($3,$5,$6,100,'sent')",[i1,i2,i3,org,other,contact]);
for(const name of ['20261129180000_manual_payment_batch_identity.sql','20261129200000_manual_payment_batch_writer.sql'])await db.exec(readFileSync(new URL('../../supabase/migrations/'+name,import.meta.url),'utf8'));
await db.exec(`grant select,update on invoices to authenticated; grant select,insert on payments to authenticated;
alter table invoices enable row level security; alter table payments enable row level security;
create policy own_invoices on invoices for all to authenticated using (organization_id=get_user_org_id()) with check (organization_id=get_user_org_id());
create policy own_payments on payments for all to authenticated using (organization_id=get_user_org_id()) with check (organization_id=get_user_org_id());
set role authenticated;`);
const allocation=(invoice_id,principal_cents,expected_due_cents)=>({invoice_id,principal_cents,expected_due_cents});
const request=[allocation(i1,3000,10000),allocation(i2,2000,5000)];
const run=(id,rows)=>db.query("select * from record_manual_invoice_payment_batch($1,$2,'cash','2026-11-29',null,null,$3::jsonb)",[id,contact,JSON.stringify(rows)]);
const first=await run(batch,request);assert.equal(first.rows.length,2);
const repeat=await run(batch,request);assert.deepEqual(new Set(repeat.rows.map(x=>x.payment_id)),new Set(first.rows.map(x=>x.payment_id)));
await assert.rejects(run(batch,[allocation(i1,1000,10000),request[1]]),/requires review/);
await assert.rejects(run(next,[allocation(i1,1000,10000)]),/balance or status changed/);
await assert.rejects(run(next,[allocation(i1,1000,7000),allocation(i3,1000,10000)]),/selection unavailable/);
assert.equal((await db.query('select count(*)::int n from payments')).rows[0].n,2);
assert.equal((await db.query('select count(*)::int n from invoices')).rows[0].n,2);
await db.query("select set_config('test.org',$1,false)",[other]);
assert.equal((await db.query('select count(*)::int n from payments')).rows[0].n,0);
const otherBatch=await run(batch,[allocation(i3,1000,10000)]);
assert.equal(otherBatch.rows.length,1);
assert.notEqual(otherBatch.rows[0].payment_id,first.rows[0].payment_id);
await db.exec('reset role; set role anon');
await assert.rejects(run(next,[allocation(i3,1000,9000)]),/permission denied for function/);
await db.exec('reset role');
assert.equal((await db.query('select count(*)::int n from payments')).rows[0].n,3);
// Inject a downstream trigger failure after both invoice updates have taken place.
await db.exec(`create function reject_batch_fixture() returns trigger language plpgsql as 'begin
if exists (select 1 from payments where manual_payment_batch_id=new.manual_payment_batch_id and invoice_id<>new.invoice_id) then
raise exception ''fixture downstream failure''; end if; return new; end';
create trigger zz_reject_batch after insert on payments for each row execute function reject_batch_fixture();
set role authenticated;`);
await db.query("select set_config('test.org',$1,false)",[org]);
const balances=async()=> (await db.query('select id,amount_due from invoices order by id')).rows;
const before=await balances();
await assert.rejects(run(next,[allocation(i1,1000,7000),allocation(i2,1000,3000)]),/fixture downstream failure/);
assert.deepEqual(await balances(),before);
assert.equal((await db.query('select count(*)::int n from payments where manual_payment_batch_id=$1',[next])).rows[0].n,0);
// A corrected retry can record the original request once, with no partial prior writes.
await db.exec('reset role; drop trigger zz_reject_batch on payments; set role authenticated');
const recovered=await run(next,[allocation(i1,1000,7000),allocation(i2,1000,3000)]);
assert.equal(recovered.rows.length,2);
assert.deepEqual((await balances()).map(x=>Number(x.amount_due)),[60,20]);
// Missing or non-payable invoice facts must fail closed before writing any ledger rows.
const invalidBatch='00000000-0000-4000-8000-000000000009';
for(const [status,due] of [[null,60],['sent',null],['draft',60],['void',60],['paid',60],['sent',60.001]]){
  await db.query('update invoices set status=$1,amount_due=$2 where id=$3',[status,due,i1]);
  await assert.rejects(run(invalidBatch,[allocation(i1,1000,6000)]),/balance or status changed/);
}
await db.query("update invoices set status='partial',amount_due=60 where id=$1",[i1]);
assert.equal((await db.query('select count(*)::int n from payments where manual_payment_batch_id=$1',[invalidBatch])).rows[0].n,0);
assert.deepEqual((await balances()).map(x=>Number(x.amount_due)),[60,20]);
// The fee-free writer is deliberately limited to cash and checks until merchant validation.
const checkBatch='00000000-0000-4000-8000-000000000010';
const methodRun=(method,ref)=>db.query("select * from record_manual_invoice_payment_batch($1,$2,$3,'2026-11-29',$4,null,$5::jsonb)",[checkBatch,contact,method,ref,JSON.stringify([allocation(i1,1000,6000)])]);
for(const method of ['credit_card','bank_transfer','ach',null]) await assert.rejects(methodRun(method,'ref'),/Invalid manual payment request/);
for(const ref of [null,'','   ']) await assert.rejects(methodRun('check',ref),/Invalid manual payment request/);
const check=await methodRun('check','check-123');
assert.equal(check.rows.length,1);
assert.deepEqual((await methodRun('check','check-123')).rows,check.rows);
await assert.rejects(methodRun('check','check-456'),/requires review/);
assert.deepEqual((await balances()).map(x=>Number(x.amount_due)),[50,20]);
// Reject malformed or oversized requests before any ledger change.
for(const rows of [[],[allocation(i1,0,5000)],[allocation(i1,-1,5000)],[allocation(i1,5001,5000)],[allocation(i1,100,10000000000)],[allocation(i1,100,9007199254740992)],[allocation(i1,9007199254740991,9007199254740991),allocation(i2,1,2000)],[allocation(i1,100,5000),allocation(i1,100,5000)],Array.from({length:101},()=>allocation(i1,100,5000))]){
  await assert.rejects(run(invalidBatch,rows),/Invalid allocation/);
}
assert.equal((await db.query('select count(*)::int n from payments where manual_payment_batch_id=$1',[invalidBatch])).rows[0].n,0);
assert.deepEqual((await balances()).map(x=>Number(x.amount_due)),[50,20]);
await db.close();
console.log('Manual payment transaction SQL regression passed');
