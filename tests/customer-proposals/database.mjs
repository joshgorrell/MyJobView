process.on('uncaughtException', e => { console.error(e.message,e.code,e.where); process.exit(1); });
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
let db;
if (process.env.CUSTOMER_DATABASE_URL) { const { Client } = await import('pg'); const client = new Client({ connectionString: process.env.CUSTOMER_DATABASE_URL }); await client.connect(); db = { exec: q => client.query(q), query: (q,p) => client.query(q,p), close: () => client.end() }; }
else db = new PGlite();
const id = n => `10000000-0000-0000-0000-${String(n).padStart(12,'0')}`;
const org=id(1), other=id(2), rep=id(10), creator=id(11), portal=id(12), stranger=id(13), inactive=id(14), customer=id(20), legacy=id(21), office=id(30), company=id(40);
const read = p => readFile(p,'utf8');
await db.exec(`CREATE ROLE authenticated;CREATE ROLE anon;CREATE ROLE service_role;CREATE SCHEMA auth;CREATE SCHEMA private;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$SELECT nullif(current_setting('test.uid',true),'')::uuid$$;
CREATE TABLE organizations(id uuid PRIMARY KEY); CREATE TABLE profiles(id uuid PRIMARY KEY,organization_id uuid,role text,is_active boolean,full_name text,email text);
CREATE TABLE company_settings(id uuid PRIMARY KEY,organization_id uuid);CREATE TABLE company_offices(id uuid PRIMARY KEY,organization_id uuid,phone text);
CREATE FUNCTION get_user_org_id() RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER AS $$SELECT organization_id FROM profiles WHERE id=auth.uid()$$;
CREATE FUNCTION flow_has_module_access(text) RETURNS boolean LANGUAGE sql AS $$SELECT true$$;
CREATE FUNCTION generate_sales_order_number(text) RETURNS text LANGUAGE sql AS $$SELECT 'SO-'||gen_random_uuid()::text$$;
CREATE FUNCTION generate_invoice_number() RETURNS text LANGUAGE sql AS $$SELECT 'INV-'||gen_random_uuid()::text$$;
CREATE FUNCTION get_next_project_number() RETURNS text LANGUAGE sql AS $$SELECT 'PROJECT-'||gen_random_uuid()::text$$;
`);
const appliedBundle=await read('supabase/migrations/20261023100312_customer_proposals_verified_rollout.sql');
for(const filename of await readdir('supabase/rollouts/customer-proposals')) assert.ok(appliedBundle.includes(await read('supabase/rollouts/customer-proposals/'+filename)), 'Applied bundle contains exact tested source '+filename);
const columns=JSON.parse(await read('tests/customer-proposals/live-column-contract.json'));
for (const [table, fields] of Object.entries(columns)) {
  const defs=fields.map(f=>`"${f.name}" ${f.type==='ARRAY'?'text[]':f.type}${f.nullable==='NO'?' NOT NULL':''}${f.default?' DEFAULT '+f.default:''}${f.name==='id'?' PRIMARY KEY':''}`);
  await db.exec(`CREATE TABLE public.${table}(${defs.join(',')})`);
}
await db.exec(`CREATE TABLE invoice_payments(company_id uuid, invoice_id uuid, proposal_id uuid, payment_date timestamptz, amount numeric, payment_method text, reference_number text, notes text, created_by uuid);
CREATE TABLE proposal_rooms(id uuid PRIMARY KEY,proposal_id uuid,organization_id uuid,name text,sort_order integer);
CREATE TABLE proposal_line_items(id uuid PRIMARY KEY,proposal_id uuid,organization_id uuid,sort_order integer,line_total numeric,labor_total numeric);
CREATE TABLE proposal_report_templates(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),organization_id uuid DEFAULT get_user_org_id(),company_id uuid,created_by uuid,is_personal boolean DEFAULT false,is_default boolean DEFAULT false,name text);
ALTER TABLE proposal_activity ADD CONSTRAINT proposal_activity_activity_type_check CHECK(activity_type IN ('viewed','downloaded','shared','accepted','declined','time_spent'));
ALTER TABLE proposal_loss_feedback ADD CONSTRAINT proposal_loss_feedback_source_check CHECK(source IN ('phone','email','staff_assessment'));
ALTER TABLE notifications ADD CONSTRAINT notification_contract CHECK(type IN ('proposal','proposal_approval','message','invoice'));
GRANT USAGE ON SCHEMA public,auth,private TO authenticated,anon;GRANT ALL ON ALL TABLES IN SCHEMA public TO authenticated;
INSERT INTO organizations VALUES('${org}'),('${other}');
INSERT INTO profiles VALUES('${rep}','${org}','sales',true,'Customer owner','owner@example.com'),('${creator}','${org}','admin',true,'Proposal author',NULL),('${portal}','${org}','portal_user',true,'Customer',NULL),('${stranger}','${other}','portal_user',true,'Other customer',NULL),('${inactive}','${org}','portal_user',false,'Inactive',NULL);
INSERT INTO company_settings VALUES('${company}','${org}');INSERT INTO company_offices VALUES('${office}','${org}','5551234'),('${id(31)}','${other}',NULL);
INSERT INTO contacts(id,contact_name,username,office_id,assigned_to,portal_user_id,organization_id) VALUES('${customer}','Customer','customer','${office}','${rep}','${portal}','${org}'),('${legacy}','Legacy owner missing','legacy','${office}',NULL,NULL,'${org}');
`);
await db.exec(await read('supabase/migrations/20261022181427_secure_proposal_template_ownership_and_display.sql'));
const required=await read('supabase/rollouts/customer-proposals/20261022160000_require_customer_rep_and_office.sql');
await assert.rejects(()=>db.exec(required),'Unassigned historical customer must be repaired before rollout');
await db.query('update contacts set assigned_to=$1 where id=$2',[rep,legacy]);
for (const suffix of ['160000_require_customer_rep_and_office','163000_validate_customer_owner_office_organization','170000_customer_assignment_audit']) await db.exec(await read(`supabase/rollouts/customer-proposals/20261022${suffix}.sql`));
// Reuse the real prior engagement ownership predicate; the new migration extends only its allowlist.
const prior=await read('supabase/migrations/20261012130517_proposal_engagement_sessions.sql');const start=prior.indexOf('CREATE FUNCTION private.proposal_engagement_customer('),end=prior.indexOf('$$;',start)+3;await db.exec(prior.slice(start,end));
await db.exec(await read('supabase/rollouts/customer-proposals/20261022100000_proposal_reconsideration_engagement.sql'));
await db.exec(await read('supabase/rollouts/customer-proposals/20261022101500_proposal_decision_breadcrumbs.sql'));
await db.exec(await read('supabase/rollouts/customer-proposals/20261022190730_customer_proposal_decisions.sql'));
await db.exec(await read('supabase/migrations/20261023103044_customer_representative_office_contact.sql'));
await db.exec(await read('supabase/migrations/20261023103445_customer_proposal_account_organization.sql'));
await db.exec('CREATE TRIGGER approval BEFORE UPDATE ON proposals FOR EACH ROW EXECUTE FUNCTION handle_unified_proposal_approval(); CREATE TRIGGER pending AFTER UPDATE ON proposals FOR EACH ROW EXECUTE FUNCTION notify_pending_deposit(); CREATE TRIGGER deposit AFTER UPDATE ON proposals FOR EACH ROW EXECUTE FUNCTION notify_deposit_completed();');
// Install the same presentation and validity stack applied in production.
await db.exec("ALTER TABLE organizations ADD COLUMN phone text; CREATE TABLE contracts(id uuid, organization_id uuid, name text, content text);");
await db.exec("ALTER TABLE proposals ADD COLUMN IF NOT EXISTS valid_until date; ALTER TABLE proposals ADD COLUMN IF NOT EXISTS include_promise_page boolean DEFAULT true; ALTER TABLE proposal_settings ADD COLUMN IF NOT EXISTS contract_id uuid;");
const originalValidity = await read('supabase/migrations/20251122042119_add_proposal_expiration_and_renewal.sql');
await db.exec(originalValidity.slice(originalValidity.indexOf('CREATE OR REPLACE FUNCTION sync_valid_until'), originalValidity.indexOf('-- Update existing sent proposals')));
for (const file of [
  '20261201160000_proposal_representative_direct_phone.sql',
  '20261201201000_proposal_specific_display_overrides.sql',
  '20261201201200_expand_proposal_display_overrides.sql',
  '20261208163000_align_proposal_validity_and_presentation.sql',
  '20261209235500_defer_manual_proposal_billing.sql',
  '20261211102000_guard_customer_decision_publication_race.sql',
]) await db.exec(await read('supabase/migrations/' + file));
const scalar=async(q,p=[])=>Object.values((await db.query(q,p)).rows[0])[0];
const as=async actor=>db.exec(`RESET ROLE;SELECT set_config('test.uid','${actor??''}',false);SET ROLE authenticated`);
const denied=async(q,p=[])=>assert.rejects(()=>db.query(q,p));
const seed=async(n, overrides={})=>{
 await db.exec('RESET ROLE');
 const row={id:id(n),company_id:company,contact_id:customer,proposal_number:'P-'+n,title:'Installation',status:'sent',created_by:creator,organization_id:org,is_portal_visible:true,is_active_revision:true,current_portal_version:2,sent_at:'2026-01-01',expires_at:'2099-01-01',total:525,subtotal:525,deposit_amount_due:250,jobsite_address:'123 Main',jobsite_city:'Wichita',jobsite_state:'KS',jobsite_zip:'67201',...overrides};
 const keys=Object.keys(row);await db.query(`INSERT INTO proposals(${keys.join(',')}) VALUES(${keys.map((_,i)=>'$'+(i+1)).join(',')})`,Object.values(row));
 await db.query('INSERT INTO proposal_line_items VALUES($1,$2,$3,0,300,225)',[id(n+1000),id(n),org]);
 await as(portal); return id(n);
};
const decide=(proposal,action,details={},request=id(900),version=2)=>scalar('select submit_customer_proposal_decision($1,$2,$3,$4,$5)',[proposal,version,request,action,JSON.stringify(details)]);
let proposal=await seed(100,{total:567.19});
const contactCard=await scalar('select get_customer_proposal_representative($1)',[proposal]);assert.equal(contactCard.phone,'5551234');assert.equal(contactCard.phone_kind,'office');assert.equal(contactCard.email,'owner@example.com');
assert.equal(await scalar("select record_proposal_decision_step($1,'decline_started')",[proposal]),true);
assert.equal(await scalar("select record_proposal_decision_step($1,NULL)",[proposal]),false);
let receipt=await decide(proposal,'approve',{method:'payment'});assert.equal(receipt.status,'approved');assert.ok(receipt.sales_order_id);assert.ok(receipt.deposit_invoice_id);
assert.deepEqual(await decide(proposal,'approve',{method:'payment'}),receipt,'Retry returns the original result');
await denied('select submit_customer_proposal_decision($1,2,$2,\'decline\',$3)',[proposal,id(900),JSON.stringify({reason:'other',promise_acknowledged:true})]);
await db.exec('RESET ROLE');
assert.equal(await scalar('select count(*)::int from sales_orders'),1);assert.equal(await scalar('select count(*)::int from invoices'),1);
assert.equal(await scalar('select proposal_id from sales_orders where id=$1',[receipt.sales_order_id]),proposal);
assert.equal(await scalar('select contract_total::text from sales_orders where id=$1',[receipt.sales_order_id]),'567.19','Sales order carries the approved total, including cents');
assert.equal(await scalar('select sales_order_id from invoices where id=$1',[receipt.deposit_invoice_id]),receipt.sales_order_id);
assert.equal(Number(await scalar('select amount_due from invoices')),250);assert.equal(await scalar('select status from invoices'),'submitted');assert.equal(await scalar('select deposit_paid from proposals where id=$1',[proposal]),false);
assert.deepEqual(await scalar('select job_site_address from projects'),{street:'123 Main',city:'Wichita',state:'KS',zip:'67201'});
assert.equal(await scalar('select user_id from notifications where type=\'proposal_approval\''),rep,'Approval notifies customer owner instead of author');
assert.equal(await scalar('select count(*)::int from private.proposal_customer_decisions'),1);
assert.equal(await scalar("select user_id from notifications where title='Deposit Payment Needed'"),rep);
await db.query('update proposals set deposit_paid=true where id=$1',[proposal]);
assert.equal(await scalar("select user_id from notifications where title='Deposit Payment Received'"),rep);
await as(portal);await denied('update proposals set total=1 where id=$1',[proposal]);await denied('select * from private.proposal_customer_decisions');
proposal=await seed(101,{acceptance_methods:['purchase_order']});await assert.rejects(()=>decide(proposal,'approve',{method:'payment'}));await assert.rejects(()=>decide(proposal,'approve',{method:'purchase_order'}));
await assert.rejects(()=>decide(proposal,'approve',{method:'purchase_order',po_number:'PO-99',po_document_url:'javascript:alert(1)'}));
receipt=await decide(proposal,'approve',{method:'purchase_order',po_number:'PO-99'});assert.equal(receipt.deposit_invoice_id,null);
proposal=await seed(102);await assert.rejects(()=>decide(proposal,'decline',{reason:'other'}));
receipt=await decide(proposal,'decline',{reason:'price_too_high',notes:'Budget',promise_acknowledged:true});assert.equal(receipt.status,'declined');
await db.exec('RESET ROLE');assert.equal(await scalar('select source from proposal_loss_feedback'),'customer_portal');assert.equal(await scalar('select declined_by from proposals where id=$1',[proposal]),portal);await as(portal);
await denied('select record_proposal_decline($1,\'other\',\'\',\'customer_portal\')',[proposal]);
proposal=await seed(103);receipt=await decide(proposal,'request_changes',{message:'Please adjust the room'});assert.ok(receipt.thread_id);assert.deepEqual(await decide(proposal,'request_changes',{message:'Please adjust the room'}),receipt);
await db.exec('RESET ROLE');assert.equal(await scalar('select count(*)::int from messages'),1);assert.equal(await scalar('select assigned_sales_rep_id from message_threads'),rep);assert.equal(await scalar('select customer_change_requested_version from proposals where id=$1',[proposal]),2);await as(portal);
await assert.rejects(()=>decide(proposal,'approve',{method:'payment'},id(901),1));
for(const bad of [stranger,inactive,null]) {await as(bad);await assert.rejects(()=>decide(proposal,'approve',{method:'payment'},id(902)));}
await as(portal);
await db.exec('RESET ROLE');await db.query('update contacts set notes=\'Ordinary edit\' where id=$1',[legacy]);
await denied('update contacts set assigned_to=$1 where id=$2',[stranger,legacy]);await db.query('update contacts set assigned_to=$1 where id=$2',[rep,legacy]);
await denied('update contacts set assigned_to=NULL where id=$1',[legacy]);await denied('update contacts set office_id=$1 where id=$2',[id(31),legacy]);
await db.exec('RESET ROLE');await db.query('update contacts set portal_user_id=$1 where id=$2',[stranger,customer]);await as(stranger);await denied('select ensure_customer_proposal_thread($1)',[proposal]);await db.exec('RESET ROLE');await db.query('update contacts set portal_user_id=$1 where id=$2',[portal,customer]);
await denied('insert into contacts(contact_name,username,office_id,organization_id)values(\'Unassigned\',\'new\',$1,$2)',[office,org]);
proposal=await seed(104,{expires_at:'2020-01-01'});await assert.rejects(()=>decide(proposal,'approve',{method:'payment'}));
proposal=await seed(105,{is_active_revision:false});await assert.rejects(()=>decide(proposal,'approve',{method:'payment'}));
proposal=await seed(106);await as(creator);await scalar('select record_proposal_decline($1,\'other\',\'Manual assessment\',\'staff_assessment\')',[proposal]);
await db.exec('RESET ROLE');
const mismatched = await seed(108, { valid_until: '2020-10-07' });
await assert.rejects(() => decide(mismatched, 'approve', { method: 'payment' }), /no longer available/);
await db.exec('RESET ROLE');
assert.equal(await scalar("select (expires_at at time zone 'UTC')::date::text from proposals where id=$1", [mismatched]), '2020-10-07');
await assert.rejects(() => db.query("insert into invoices (proposal_id, invoice_type) values ($1, 'deposit')", [mismatched]), /Renew the expired proposal/);
await assert.rejects(() => db.query("update proposals set status='approved' where id=$1", [mismatched]), /Renew the expired proposal before approval/);
await db.query("update proposals set expires_at='2099-10-07T16:00:00Z' where id=$1", [mismatched]);
await as(portal);
assert.equal((await decide(mismatched, 'approve', { method: 'payment' })).status, 'approved');

await db.exec('RESET ROLE');
await db.query("update profiles set customer_contact_phone='785-555-0101' where id=$1", [rep]);
await as(portal);
assert.equal((await scalar('select get_customer_proposal_representative($1)', [mismatched])).rep_phone, '785-555-0101');
await as(stranger);
await denied('select get_customer_proposal_representative($1)', [mismatched]);

const draft = await seed(109, { status: 'designing' });
await as(creator);
await db.query("update proposals set report_display_overrides='{\"show_product_images\":false}' where id=$1", [draft]);
assert.equal(await scalar("select get_proposal_display_template($1,null)->'template'->'show_product_images'", [draft]), false);
await denied('update proposals set include_promise_page=false where id=$1', [mismatched]);
await db.exec('RESET ROLE');
const manual = await seed(110, { status: 'designing', require_deposit: true });
await denied("update proposals set status='approved', billing_action_type='manual_billing' where id=$1", [manual]);
await as(creator);
await db.query(
  "update proposals set status='approved', approved_by=$2, accepted_via_method='verbal', billing_action_type='manual_billing' where id=$1",
  [manual, creator],
);
const manualResult = (await db.query(
  'select p.deposit_invoice_id, p.deposit_paid, p.require_deposit, p.billing_action_type, s.status, s.project_id from proposals p join sales_orders s on s.id=p.sales_order_id where p.id=$1',
  [manual],
)).rows[0];
assert.equal(manualResult.status, 'planning');
assert.ok(manualResult.project_id);
assert.equal(manualResult.billing_action_type, 'manual_billing');
assert.equal(manualResult.deposit_invoice_id, null);
assert.equal(manualResult.deposit_paid, false);
assert.equal(manualResult.require_deposit, true);
assert.equal(await scalar('select count(*)::int from invoices where proposal_id=$1', [manual]), 0);
assert.equal(await scalar('select count(*)::int from invoice_payments where proposal_id=$1', [manual]), 0);
assert.equal(await scalar("select count(*)::int from notifications where related_id=$1 and title='Deposit Payment Needed'", [manual]), 0);
await db.exec('RESET ROLE');

// Leave a clean sent proposal for separate PostgreSQL concurrency sessions.
await seed(107);await seed(111);await db.exec('RESET ROLE');
await db.exec(await read('supabase/tests/customer_assignment_invariants.sql'));
await db.close();console.log('Actual SQL: customer authorization, immutable evidence, one approval/order/invoice, unpaid deposit, PO restrictions, canonical declines, owner notifications, change requests, retries, stale/expired/inactive denial and strict existing/new customer assignment enforcement passed.');
