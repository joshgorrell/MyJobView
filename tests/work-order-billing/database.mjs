import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
const db=new PGlite();
const org='10000000-0000-0000-0000-000000000001',other='10000000-0000-0000-0000-000000000002',customer='20000000-0000-0000-0000-000000000001',a='30000000-0000-0000-0000-000000000001',b='30000000-0000-0000-0000-000000000002',part='40000000-0000-0000-0000-000000000001',product='50000000-0000-0000-0000-000000000001';
await db.exec(`create role anon;create role authenticated;create role service_role;create schema auth;create schema private;
create function auth.jwt() returns jsonb language sql as $$select '{"role":"authenticated"}'::jsonb$$;
create function auth.uid() returns uuid language sql as $$select coalesce(nullif(current_setting('test.actor',true),''),'${org}')::uuid$$;
create function public.get_user_org_id() returns uuid language sql as $$select '${org}'::uuid$$;
create function public.can_view_all_org_invoices() returns boolean language sql as $$select auth.uid()='${org}'::uuid$$;
create table organizations(id uuid primary key);
insert into organizations values('${org}'),('${other}');
create table work_orders(id uuid primary key,organization_id uuid,contact_id uuid,project_id uuid,work_order_group_id uuid,status text,type text,is_billable boolean,actual_completion_date timestamptz,assigned_to uuid);
create table products(id uuid primary key,organization_id uuid);
insert into products values('${product}','${org}');
create table service_parts_used(id uuid primary key,work_order_id uuid);
create table time_entries(id uuid default gen_random_uuid(),work_order_id uuid,organization_id uuid,total_hours numeric,clock_out timestamptz,status text);
create table invoices(id uuid primary key default gen_random_uuid(),organization_id uuid,company_id uuid,contact_id uuid,project_id uuid,created_by uuid,invoice_date date,due_date date,status text,subtotal numeric,tax_amount numeric,total numeric,amount_paid numeric,amount_due numeric,notes text,tax_environment text,tax_project_type text,tax_rate numeric,payment_terms text,billing_name text,billing_address_line1 text,billing_address_line2 text,billing_city text,billing_state text,billing_zip text,portal_visible boolean default false);
create table invoice_line_items(id uuid default gen_random_uuid(),invoice_id uuid references invoices,organization_id uuid,description text,quantity numeric,unit_price numeric,amount numeric,item_type text,is_taxable boolean,product_id uuid,sku text,cost numeric,notes text,notes_visible_on_invoice boolean,sort_order int);
create table service_requests(id uuid,work_order_id uuid,organization_id uuid,billable_by text,billable_by_user_id uuid);
create table service_billing_queue(work_order_id uuid,organization_id uuid,contact_id uuid,service_request_id uuid,billable_by text,assigned_to_user_id uuid,completed_at timestamptz,billing_deadline timestamptz,status text default 'ready_for_billing',invoice_id uuid,invoiced_at timestamptz);
create function submit_invoice(p_id uuid) returns jsonb language plpgsql set search_path=public as $$begin if exists(select 1 from invoices where id=p_id and notes='reject') then return '{"success":false,"errors":["rejected"]}'::jsonb;end if;update invoices set status='submitted',portal_visible=true where id=p_id;return '{"success":true}'::jsonb;end$$;
insert into work_orders values('${a}','${org}','${customer}',null,'${org}','completed','service',true,now(),null),('${b}','${org}','${customer}',null,'${org}','completed','service',true,now(),null);
insert into service_parts_used values('${part}','${b}');
insert into time_entries(work_order_id,total_hours,clock_out,status) values('${a}',2,now(),'draft'),('${b}',2.13,now(),'submitted');`);
await db.exec(await readFile('supabase/migrations/20261006150553_work_order_invoice_closeout.sql','utf8'));
await db.exec(`create table company_settings(organization_id uuid,portal_invoices_enabled boolean);insert into company_settings values('${org}',true);create table quickbooks_settings(id uuid);create table profiles(id uuid primary key);insert into profiles values('${org}');
alter table invoices add column invoice_number text,add column tax_snapshot_id uuid,add column tax_jurisdiction_id uuid,add column jobsite_address text,add column jobsite_city text,add column jobsite_state text,add column jobsite_zip text,add column security_billing_cycle_id uuid;`);
await db.exec(`
alter table invoices add column office_id uuid, add column proposal_id uuid;
alter table invoice_line_items add column tax_classification_id uuid;
create table tax_classifications(id uuid, code text);
create function public.resolve_tax_origin_address(uuid,uuid) returns jsonb
language sql as $$ select '{"review_required":false}'::jsonb $$;
create function public.resolve_tax_rule(text,uuid,text,text,text) returns jsonb
language sql as $$ select jsonb_build_object('taxability_status', case when $5='material' then 'taxable' when $5='credit_card_fee' then coalesce(nullif(current_setting('test.card_fee_rule',true),''),'needs_review') else 'non_taxable' end) $$;
create function public.resolve_tax_destination(text,uuid,uuid) returns jsonb
language sql as $$ select '{"collection_status":"collecting"}'::jsonb $$;
create function public.resolve_tax_exemption(uuid,text,text,text) returns table(exemption_reference text,is_exempt boolean)
language sql as $$ select null::text,false $$;`);
await db.exec(await readFile('supabase/migrations/20261112130000_fix_change_order_tax_context_schema.sql','utf8'));
await db.exec(await readFile('supabase/migrations/20261207180000_preserve_invoice_tax_destination.sql','utf8'));
await db.exec(await readFile('supabase/migrations/20261207200500_use_decimal_rates_in_document_tax_context.sql','utf8'));
await db.exec(await readFile('supabase/migrations/20261211194930_exclude_payment_fee_from_contract_tax_context.sql','utf8'));
await db.exec(`
  create table proposals (
    id uuid primary key, organization_id uuid, office_id uuid, contact_id uuid,
    tax_environment text, tax_project_type text, tax_rate numeric,
    jobsite_address text, jobsite_city text, jobsite_state text, jobsite_zip text,
    parts_total numeric, labor_total numeric, project_design_amount numeric,
    project_management_amount numeric, credit_card_fee_amount numeric
  );
  create table change_orders (
    id uuid primary key, organization_id uuid, proposal_id uuid,
    tax_environment text, tax_project_type text, tax_rate numeric
  );
  create table change_order_line_items (
    change_order_id uuid, tax_classification_id uuid, item_type text, change_amount numeric
  );
  insert into proposals values (
    '${a}', '${org}', null, '${customer}', 'commercial', 'general_installation_repair',
    0.0935, '1 Main St', 'Topeka', 'KS', '66603', 200, 100, 0, 0, 9
  );
  insert into change_orders values ('${b}', '${org}', '${a}', 'commercial', 'general_installation_repair', 0.0935);
  insert into change_order_line_items values ('${b}', null, 'material', 100), ('${b}', null, 'labor', 100);
  insert into tax_classifications values ('${part}', 'credit_card_fee');
  insert into change_order_line_items values ('${b}', '${part}', 'material', 6);
`);
for (const [type, id, expected] of [['proposal', a, 18.7], ['change_order', b, 9.35]]) {
  const { rows: [row] } = await db.query('select public.calculate_tax_context($1,$2) result', [type,id]);
  assert.equal(row.result.tax_rate, 0.0935);
  assert.equal(row.result.ccf_amount, 0, 'Legacy payment-method fees are not contract pricing');
  assert.equal(row.result.tax_calculation_status, 'ready', 'Missing card fee tax rule cannot block a contract');
  assert.equal(row.result.taxable_subtotal, type === 'proposal' ? 200 : 100);
  assert.equal(row.result.tax_amount, expected);
}
// Invoice payment-method fee classification must retain its existing behavior.
const feeInvoice='60000000-0000-0000-0000-000000000099';
await db.query(`insert into invoices(id,organization_id,contact_id,tax_environment,tax_project_type,tax_rate,jobsite_state,jobsite_zip)
  values($1,$2,$3,'commercial','general_installation_repair',0.0935,'KS','66603')`,[feeInvoice,org,customer]);
await db.query(`insert into invoice_line_items(invoice_id,amount,item_type,is_taxable,tax_classification_id)
  values($1,100,'material',true,null),($1,3,'material',true,$2)`,[feeInvoice,part]);
const invoiceFeeContext=async()=>(await db.query("select public.calculate_tax_context('invoice',$1) result",[feeInvoice])).rows[0].result;
const needsReview=await invoiceFeeContext();
assert.equal(needsReview.ccf_amount,3);
assert.equal(needsReview.tax_calculation_status,'review_required');
assert.ok(needsReview.review_reasons.some(reason=>reason.classification==='credit_card_fee'));
await db.exec("set test.card_fee_rule='taxable'");
const taxableFee=await invoiceFeeContext();
assert.equal(taxableFee.ccf_amount,3);
assert.equal(taxableFee.taxable_subtotal,103);
assert.equal(taxableFee.tax_amount,9.63);
await db.exec("reset test.card_fee_rule");
await db.query('delete from invoice_line_items where invoice_id=$1',[feeInvoice]);
await db.query('delete from invoices where id=$1',[feeInvoice]);
const deliverySql=await readFile('supabase/migrations/20261006152705_invoice_portal_delivery.sql','utf8');
assert.doesNotMatch(deliverySql,/cron\.schedule\s*\(\s*['"]invoice-portal-delivery-every-minute/,'Legacy migration must not activate customer email delivery');
const deliveryScheduleCleanup=await readFile('supabase/migrations/20261202170000_disable_invoice_portal_delivery_schedule.sql','utf8');
assert.match(deliveryScheduleCleanup,/cron\.unschedule\s*\(\s*['"]invoice-portal-delivery-every-minute/,'Cleanup must disable an already-applied scheduler');
await db.exec(deliverySql.slice(0,deliverySql.indexOf('-- Reuse')));
await db.exec(await readFile('supabase/migrations/20261006153642_invoice_submission_unlock.sql','utf8'));
await db.exec('create table payments(id uuid default gen_random_uuid(),invoice_id uuid references invoices,amount numeric);grant all on payments to authenticated');
await db.exec(await readFile('supabase/migrations/20261006183831_invoice_draft_default.sql','utf8'));
await db.exec(await readFile('supabase/migrations/20261006184350_invoice_internal_visibility.sql','utf8'));
await db.exec('create trigger trg_prevent_post_submit_changes before update on invoices for each row execute function prevent_post_submit_field_changes()');
await db.exec(`create table contacts(id uuid primary key,organization_id uuid,portal_user_id uuid);insert into contacts values('${customer}','${org}','70000000-0000-0000-0000-000000000001');grant select on contacts to authenticated;alter table invoices enable row level security;create policy finance_test on invoices for all to authenticated using(organization_id=public.get_user_org_id() and public.can_view_all_org_invoices()) with check(organization_id=public.get_user_org_id() and public.can_view_all_org_invoices());`);
const baseline=await readFile('supabase/migrations/20260923134130_invoice_cutover_submit_void_rls_locking.sql','utf8');
const policyStart=baseline.indexOf('CREATE POLICY "Portal users can view their invoices"');
const policyEnd=baseline.indexOf('-- ============================================================',policyStart);
await db.exec(baseline.slice(policyStart,policyEnd));
await db.exec('grant usage on schema public,auth to authenticated;grant all on company_settings,organizations,profiles,work_orders,products,service_parts_used,time_entries,invoices,invoice_line_items,service_requests,service_billing_queue to authenticated;set role authenticated');

// Defaults and legacy callers cannot publish an invoice during creation.
for (const attemptedStatus of [null,'submitted','paid','sent']) {
 const created=(await db.query('insert into invoices(organization_id,company_id,contact_id,status,portal_visible) values($1,$1,$2,$3,true) returning id,status,portal_visible',[org,customer,attemptedStatus])).rows[0];
 assert.equal(created.status,'draft');assert.equal(created.portal_visible,false);
 await assert.rejects(db.query("update invoices set status='submitted' where id=$1",[created.id]),/Use Submit/);
 await assert.rejects(db.query('insert into payments(invoice_id,amount) values($1,1)',[created.id]),/Submit the invoice/);
 assert.equal((await db.query('select count(*) n from invoice_portal_deliveries where invoice_id=$1',[created.id])).rows[0].n,0);
 await db.query('delete from invoices where id=$1',[created.id]);
}
const defaultDraft=(await db.query('insert into invoices(organization_id,company_id,contact_id) values($1,$1,$2) returning id,status,portal_visible',[org,customer])).rows[0];
assert.equal(defaultDraft.status,'draft');assert.equal(defaultDraft.portal_visible,false);
await db.query('delete from invoices where id=$1',[defaultDraft.id]);

const header={invoice_date:'2026-10-06',due_date:'2026-10-06',tax_amount:10,tax_rate:.1};
const lines=[{description:'Service labor',quantity:4.25,unit_price:100,item_type:'labor'},{description:'Part',quantity:2,unit_price:100,cost:20,item_type:'material',source_part_id:part,product_id:product,notes:'internal',notes_visible_on_invoice:false}];
const save=async(request,opts={})=>(await db.query('select save_work_order_invoice($1,$2,$3,$4,$5,$6,$7) id',[request,[a],{...header,...opts.header},opts.lines||lines,opts.publish??false,opts.portal??true,opts.invoice??null])).rows[0].id;
const request='60000000-0000-0000-0000-000000000001';
const taxLocation = { tax_environment: 'residential', jobsite_address: '1 Main St', jobsite_city: 'Topeka', jobsite_state: 'KS', jobsite_zip: '66603' };
const invoice=await save(request, { header: taxLocation });
assert.deepEqual((await db.query('select jobsite_zip,billing_zip from invoices where id=$1',[invoice])).rows[0],
  {jobsite_zip:'66603',billing_zip:null});
const calculated = (await db.query("select calculate_tax_context('invoice',$1) result",[invoice])).rows[0].result;
assert.deepEqual(calculated.destination_result,
  {street:'1 Main St',city:'Topeka',state:'KS',zip:'66603',collection_status:'collecting'});
assert.equal(calculated.taxable_subtotal, 200);
assert.equal(calculated.tax_amount, 20);
await save(request, { invoice, header: { ...taxLocation, jobsite_zip: '66604' }, lines: [lines[0], {...lines[1], is_taxable: false}] });
const nontaxable = (await db.query("select calculate_tax_context('invoice',$1) result",[invoice])).rows[0].result;
assert.equal(nontaxable.taxable_subtotal, 0);
assert.equal(nontaxable.tax_amount, 0);
assert.equal((await db.query('select jobsite_zip from invoices where id=$1',[invoice])).rows[0].jobsite_zip,'66604');
assert.equal((await db.query('select count(*) n from invoice_portal_deliveries')).rows[0].n,0,'Drafts queue no customer notification');
await db.exec("set test.actor='70000000-0000-0000-0000-000000000001'");assert.equal((await db.query('select count(*) n from invoices')).rows[0].n,0,'Portal customer cannot see the open draft');await assert.rejects(db.query('select submit_invoice($1)',[invoice]),/Billing permission/);await db.exec("set test.actor=''");
assert.equal(await save(request),invoice,'Same retry returns original invoice');
assert.equal((await db.query('select count(*) n from invoices')).rows[0].n,1);
assert.equal((await db.query('select sum(actual_hours) n,count(*) c from work_order_invoice_links')).rows[0].n,'4.13');
assert.equal((await db.query('select count(*) n from service_billing_queue where invoice_id=$1',[invoice])).rows[0].n,2);
assert.equal((await db.query('select total from invoices')).rows[0].total,'635.00');
assert.equal((await db.query("select notes_visible_on_invoice from invoice_line_items where item_type='material'")).rows[0].notes_visible_on_invoice,false);
await assert.rejects(save('60000000-0000-0000-0000-000000000002'),/already invoiced/);
await assert.rejects(save(request,{invoice,publish:true,header:{notes:'reject'}}),/rejected/);
assert.equal((await db.query('select status from invoices')).rows[0].status,'draft','Rejected publication rolls back');
await db.exec(`insert into time_entries(work_order_id,total_hours,status) values('${b}',0,'draft')`);
await save(request,{invoice});
await assert.rejects(save(request,{invoice,publish:true}),/Clock out/);
await db.exec('delete from time_entries where clock_out is null');
await save(request,{invoice,portal:false});
assert.equal((await db.query('select customer_visible_on_submit from invoices where id=$1',[invoice])).rows[0].customer_visible_on_submit,false);
await save(request,{invoice,publish:true,portal:false,lines:[{...lines[0],quantity:4.5},lines[1]]});
assert.equal((await db.query('select total,portal_visible from invoices')).rows[0].total,'660.00');
assert.equal((await db.query('select portal_visible from invoices')).rows[0].portal_visible,false);
assert.equal((await db.query('select count(*) n from invoice_portal_deliveries')).rows[0].n,0,'Internal submission queues no notification');
assert.equal((await db.query('select sum(total_hours) n from time_entries')).rows[0].n,'4.13','Billing never edits actual time');
await assert.rejects(save(request,{invoice}),/draft invoice/);
await assert.rejects(db.query('update invoice_line_items set quantity=9 where invoice_id=$1',[invoice]),/locked/);
await assert.rejects(db.query("update invoices set total=1,status='overdue' where id=$1",[invoice]),/locked/,'Changing status cannot bypass the accounting lock');
await assert.rejects(db.query("update invoices set status='draft' where id=$1",[invoice]),/Unlock/);
await db.query('select unlock_invoice_for_changes($1,$2)',[invoice,'Correct parts quantity']);
assert.equal((await db.query('select status,portal_visible from invoices')).rows[0].status,'draft');
assert.equal((await db.query('select portal_visible from invoices')).rows[0].portal_visible,false);
await assert.rejects(db.query('update invoices set portal_visible=true where id=$1',[invoice]),/portal/);
await db.query('update invoice_line_items set description=$2 where invoice_id=$1',[invoice,'Corrected service']);
await save(request,{invoice,publish:true});
assert.equal((await db.query('select revision from invoice_portal_deliveries')).rows[0].revision,1,'Resubmission queues a revised notification');
await db.query("update invoices set amount_paid=1,status='partial' where id=$1",[invoice]);
await assert.rejects(db.query('select unlock_invoice_for_changes($1,$2)',[invoice,'Change paid invoice']),/unpaid/);
await assert.rejects(db.query('delete from service_parts_used where id=$1',[part]),/locked/,'Billed source parts cannot be removed through a cascading deletion');
await assert.rejects(db.query('select private.submit_invoice_engine($1)',[invoice]),/permission denied/);
await assert.rejects(db.query('select * from claim_invoice_portal_deliveries()'),/permission denied/);
await db.exec("set test.actor='70000000-0000-0000-0000-000000000001'");assert.equal((await db.query('select count(*) n from invoices')).rows[0].n,1,'Portal customer can see only the submitted invoice');await db.exec("set test.actor=''");
await db.query('insert into payments(invoice_id,amount) values($1,1)',[invoice]);
const internal=(await db.query('insert into invoices(organization_id,company_id,contact_id,customer_visible_on_submit) values($1,$1,$2,false) returning id',[org,customer])).rows[0].id;
const internalResult=(await db.query('select submit_invoice($1) result',[internal])).rows[0].result;
assert.equal(internalResult.success,true);assert.equal(internalResult.portal_visible,false);
assert.equal((await db.query('select status,portal_visible from invoices where id=$1',[internal])).rows[0].status,'submitted');
assert.equal((await db.query('select count(*) n from invoice_portal_deliveries where invoice_id=$1',[internal])).rows[0].n,0);
await db.query('insert into payments(invoice_id,amount) values($1,1)',[internal]);
await db.close();console.log('Linked visit, actual hours, selling prices, editable drafts, retry prevention rollback, draft privacy, submission locks and intentional unlock checks passed.');
