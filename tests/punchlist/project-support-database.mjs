import {PGlite} from '@electric-sql/pglite';
import {readFile,readdir} from 'node:fs/promises';
import assert from 'node:assert/strict';
let db;if(process.env.PROJECT_SUPPORT_DATABASE_URL){const {Client}=await import('pg');const client=new Client({connectionString:process.env.PROJECT_SUPPORT_DATABASE_URL});await client.connect();db={exec:q=>client.query(q),query:(q,p)=>client.query(q,p),close:()=>client.end()};}else db=new PGlite();const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
await db.exec(`CREATE ROLE anon;CREATE ROLE authenticated;CREATE SCHEMA auth;CREATE SCHEMA private;CREATE SCHEMA storage;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$SELECT nullif(current_setting('test.uid',true),'')::uuid$$;
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql AS $$SELECT coalesce(nullif(current_setting('test.jwt',true),''),'{}')::jsonb$$;
CREATE FUNCTION public.flow_has_module_access(text) RETURNS boolean LANGUAGE sql AS $$SELECT coalesce(current_setting('test.module',true),'true')='true'$$;
CREATE FUNCTION public.get_user_org_id() RETURNS uuid LANGUAGE sql AS $$SELECT nullif(current_setting('test.org',true),'')::uuid$$;
CREATE TABLE organizations(id uuid PRIMARY KEY);CREATE TABLE department_modules(module_key text,display_name text);
CREATE TABLE profiles(id uuid PRIMARY KEY,organization_id uuid,role text,full_name text,contact_id uuid,is_active boolean DEFAULT true);
CREATE TABLE contacts(id uuid PRIMARY KEY,organization_id uuid,full_name text,company_name text,phone text,email text,street_address text,city text,state text,zip_code text);
CREATE TABLE projects(id uuid PRIMARY KEY,organization_id uuid,contact_id uuid,name text,project_number text,substantial_completion_date date);
CREATE TABLE recurring_plans(id uuid PRIMARY KEY,organization_id uuid,plan_type text,is_active boolean DEFAULT true);
CREATE TABLE recurring_subscriptions(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),company_id uuid,organization_id uuid,contact_id uuid,plan_id uuid,status text,start_date date DEFAULT CURRENT_DATE,end_date date,next_billing_date date,custom_amount numeric,auto_invoice boolean,auto_send boolean,auto_renew boolean,created_by uuid,notes text);
CREATE TABLE punchlist_access_grants(id uuid PRIMARY KEY,organization_id uuid,contact_id uuid,project_id uuid,access_type text,status text);
CREATE TABLE punchlist_tasks(id uuid PRIMARY KEY,organization_id uuid,contact_id uuid,access_grant_id uuid,title text,details text,status text,completed_at timestamptz,priority_order int,service_request_id uuid,created_at timestamptz DEFAULT now());
CREATE TABLE punchlist_task_photos(id uuid PRIMARY KEY,task_id uuid,organization_id uuid,photo_url text);
CREATE TABLE project_tasks(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),project_id uuid NOT NULL,organization_id uuid NOT NULL DEFAULT get_user_org_id(),title text NOT NULL,description text,labor_phase_id uuid,estimated_hours numeric DEFAULT 0,status text DEFAULT 'open' CHECK(status IN('open','completed','cancelled')),progress_status text DEFAULT 'pending',source text DEFAULT 'proposal' CHECK(source IN('proposal','manual','customer')),visibility text DEFAULT 'internal' CHECK(visibility IN('internal','customer_visible')),created_by_contact_id uuid,created_by uuid,created_at timestamptz DEFAULT now(),completed_at timestamptz,sort_order int DEFAULT 0);
CREATE TABLE task_photos(id uuid,task_id uuid,organization_id uuid,photo_url text);
CREATE TABLE task_history(id uuid,organization_id uuid,notes text);
CREATE TABLE work_order_task_updates(id uuid,organization_id uuid,work_order_id uuid,work_order_task_id uuid,project_task_id uuid,technician_id uuid,disposition text,notes text,created_at timestamptz,completes_project_task boolean);
CREATE TABLE work_order_task_completions(id uuid,organization_id uuid,work_order_id uuid,work_order_task_id uuid,project_task_id uuid,technician_id uuid,notes text,completed_at timestamptz,created_at timestamptz,actual_hours numeric);
CREATE TABLE service_requests(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),organization_id uuid NOT NULL,contact_id uuid,customer_name text NOT NULL,customer_phone text,customer_email text,job_location_address text NOT NULL,job_location_city text,job_location_state text,job_location_zip text,job_description text NOT NULL,billable_type text NOT NULL CHECK(billable_type IN('billable','warranty')),billable_by text NOT NULL CHECK(billable_by IN('admin','dispatch')),priority text,status text,source_type text CHECK(source_type IN('customer_portal','punchlist','staff_form','other')),created_by uuid,request_type text DEFAULT 'service' CHECK(request_type IN('service','project')),project_id uuid,work_order_id uuid,notes text,created_at timestamptz DEFAULT now());
CREATE TABLE work_orders(id uuid PRIMARY KEY,organization_id uuid,contact_id uuid,project_id uuid,assigned_to uuid,creation_request_id uuid,status text);
CREATE TABLE work_order_tasks(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),work_order_id uuid,organization_id uuid,assigned_to uuid,project_task_id uuid,title text,description text,estimated_hours numeric,status text,sort_order int);
CREATE TABLE storage.buckets(id text PRIMARY KEY,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
CREATE TABLE storage.objects(id uuid DEFAULT gen_random_uuid(),bucket_id text,name text);
CREATE FUNCTION storage.foldername(text) RETURNS text[] LANGUAGE sql AS $$SELECT string_to_array($1,'/')$$;
GRANT USAGE ON SCHEMA public,auth,private,storage TO authenticated;
GRANT ALL ON ALL TABLES IN SCHEMA public TO authenticated;GRANT ALL ON storage.objects TO authenticated;
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
DO $$DECLARE t text;BEGIN FOREACH t IN ARRAY ARRAY['project_tasks','task_photos','task_history','work_order_task_updates','work_order_task_completions','service_requests','punchlist_tasks','punchlist_task_photos','projects','recurring_plans','recurring_subscriptions'] LOOP
 EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('CREATE POLICY old_same_org ON %I FOR ALL TO authenticated USING(organization_id=get_user_org_id()) WITH CHECK(organization_id=get_user_org_id())',t);
END LOOP;END$$;
INSERT INTO organizations VALUES('${id(1)}'),('${id(2)}');
INSERT INTO profiles(id,organization_id,role) VALUES('${id(10)}','${id(1)}','admin'),('${id(11)}','${id(2)}','admin');
INSERT INTO profiles(id,organization_id,role,contact_id) VALUES('${id(90)}','${id(1)}','portal_user','${id(30)}');
INSERT INTO contacts(id,organization_id,full_name,street_address) VALUES('${id(30)}','${id(1)}','Customer A','123 Main'),('${id(31)}','${id(1)}','Customer B','Other address'),('${id(32)}','${id(1)}','Customer C','Another address'),('${id(40)}','${id(2)}','Other org','Secret address');
INSERT INTO projects VALUES('${id(50)}','${id(1)}','${id(30)}','Current project','P-50',CURRENT_DATE-2),('${id(51)}','${id(1)}','${id(30)}','Ended project','P-51',CURRENT_DATE-91),('${id(52)}','${id(1)}','${id(31)}','Other customer project','P-52',CURRENT_DATE-2),('${id(53)}','${id(2)}','${id(40)}','Other dealer project','P-53',CURRENT_DATE-2),('${id(54)}','${id(1)}','${id(30)}','Not substantially complete','P-54',NULL),('${id(55)}','${id(1)}','${id(30)}','Last day','P-55',CURRENT_DATE-90);
INSERT INTO project_tasks(id,project_id,organization_id,title,description) VALUES('${id(100)}','${id(50)}','${id(1)}','SECRET INTERNAL TITLE','SECRET TECH NOTES');
INSERT INTO punchlist_tasks(id,organization_id,contact_id,access_grant_id,title,details,status,priority_order) VALUES('${id(110)}','${id(1)}','${id(30)}','${id(120)}','Customer legacy','Original customer issue','draft',1),('${id(111)}','${id(1)}','${id(31)}',NULL,'Unmatched issue','Preserve me','draft',1);
INSERT INTO punchlist_access_grants VALUES('${id(120)}','${id(1)}','${id(30)}','${id(50)}','test_and_tune','active');
INSERT INTO recurring_plans VALUES('${id(200)}','${id(1)}','vip_plan',true),('${id(201)}','${id(2)}','vip_plan',true),('${id(202)}','${id(1)}','security',true);
INSERT INTO recurring_subscriptions(id,organization_id,contact_id,plan_id,status,start_date,end_date,next_billing_date) VALUES('${id(210)}','${id(1)}','${id(30)}','${id(200)}','active',CURRENT_DATE-10,CURRENT_DATE+10,CURRENT_DATE+10);
`);
const activity=(await readFile('supabase/migrations/20261001134611_project_task_visit_handoff.sql','utf8')).match(/CREATE VIEW public.project_task_activity[\s\S]*?;\nGRANT SELECT ON public.project_task_activity TO authenticated;/)[0];await db.exec(activity);
// Use the production identity predicates rather than simplified test authorizers.
const corrective=await readFile('supabase/migrations/20261019134233_punchlist_corrective_access_triggers_policies.sql','utf8');
const moduleFix=await readFile('supabase/migrations/20261019135137_punchlist_fix_module_key_and_entitlement_alignment.sql','utf8');
for(const [name,source] of [['punchlist_staff_identity',corrective],['punchlist_portal_identity',corrective],['punchlist_staff_access',moduleFix]]){
 const functionSql=source.match(new RegExp(`CREATE OR REPLACE FUNCTION private\\.${name}\\([\\s\\S]*?\\$\\$;`))[0];await db.exec(functionSql);
}
await db.exec('REVOKE ALL ON FUNCTION private.punchlist_staff_identity(uuid) FROM PUBLIC,anon,authenticated');
const migration=(await readdir('supabase/migrations')).find(n=>n.endsWith('_project_punchlist_and_vip_service.sql'));
await db.exec(await readFile(`supabase/migrations/${migration}`,'utf8'));
await db.exec(await readFile('supabase/migrations/20261023105139_test_tune_atomic_workspace.sql','utf8'));
await db.exec(await readFile('supabase/migrations/20261023114348_test_tune_policy_helper_access.sql','utf8'));
await db.exec(await readFile('supabase/migrations/20261023115340_test_tune_request_origin.sql','utf8'));
assert.equal((await db.query("SELECT has_function_privilege('anon','private.punchlist_staff_identity(uuid)','execute') allowed")).rows[0].allowed,false);
async function as(n,contact=null,org=1){await db.exec(`RESET ROLE;SELECT set_config('test.uid','${id(n)}',false);SELECT set_config('test.org','${id(org)}',false);SELECT set_config('test.jwt','${JSON.stringify(contact?{app_metadata:{is_portal_user:true,contact_id:id(contact),organization_id:id(org)}}:{})}',false);SET ROLE authenticated;`);}
async function owner(sql){await db.exec('RESET ROLE');return (await db.query(sql)).rows;}
async function support(contact=30){return (await db.query(`SELECT get_customer_support('${id(contact)}') data`)).rows[0].data;}
async function reject(sql,pattern){await assert.rejects(db.query(sql),pattern);}
await as(10);assert.equal((await db.query('SELECT get_punchlist_unseen_count(NULL)::int n')).rows[0].n,2,'Mapped legacy records counted only once');
await as(90,30);await reject('SELECT get_punchlist_unseen_count(NULL)',/Not authorized/);let state=await support();assert.equal(state.projects.length,3,'Current, expired and final-day projects visible, pre-completion hidden');assert.equal(state.vip_service_access,true);assert.equal(state.projects.find(p=>p.id===id(50)).days_remaining,88);assert.equal(state.projects.find(p=>p.id===id(55)).days_remaining,0);assert.equal(state.projects.find(p=>p.id===id(51)).days_remaining,0);assert.equal(state.projects.find(p=>p.id===id(51)).can_submit,false);assert.equal(state.projects.find(p=>p.id===id(55)).can_submit,true);
assert.ok(!JSON.stringify(state).includes('SECRET'));assert.equal((await db.query('SELECT * FROM project_tasks')).rows.length,0,'Raw rows hidden even from portal profiles with same org');
for(const table of ['task_photos','task_history','project_task_activity','service_requests'])assert.equal((await db.query(`SELECT * FROM ${table}`)).rows.length,0);
await reject(`SELECT get_customer_support('${id(31)}')`,/Not authorized/);await reject(`SELECT get_customer_support('${id(40)}')`,/Not authorized/);
await reject(`INSERT INTO project_tasks(project_id,organization_id,title) VALUES('${id(50)}','${id(1)}','Bypass')`,/row-level security/);
await reject(`SELECT private.punchlist_customer_access('${id(30)}','${id(1)}')`,/Project Punchlist/);
const itemSql=`SELECT submit_project_punchlist_item('${id(50)}','Customer issue','${id(130)}') id`;
assert.equal((await db.query(itemSql)).rows[0].id,id(130));assert.equal((await db.query(itemSql)).rows[0].id,id(130),'Retry is idempotent');
await reject(`SELECT submit_project_punchlist_item('${id(51)}','Too late','${id(131)}')`,/view-only/);
await reject(`SELECT submit_project_punchlist_item('${id(54)}','Too early','${id(131)}')`,/view-only/);
await reject(`SELECT submit_project_punchlist_item('${id(52)}','Other customer','${id(131)}')`,/Not authorized/);
await reject(`SELECT request_project_punchlist_visit('${id(50)}',ARRAY['${id(100)}'::uuid],'${id(140)}')`,/Invalid item selection/);
const visitSql=`SELECT request_project_punchlist_visit('${id(50)}',ARRAY['${id(130)}'::uuid],'${id(140)}') id`;
const request=(await db.query(visitSql)).rows[0].id;assert.equal((await db.query(visitSql)).rows[0].id,request);
await reject(`SELECT request_project_punchlist_visit('${id(50)}',ARRAY['${id(130)}'::uuid],'${id(141)}')`,/already requested/);
await owner(`INSERT INTO work_orders VALUES('${id(150)}','${id(1)}','${id(30)}','${id(50)}','${id(10)}','${id(160)}','assigned'),('${id(151)}','${id(1)}','${id(30)}','${id(50)}','${id(10)}','${id(160)}','assigned');`);
await owner(`UPDATE service_requests SET work_order_id='${id(150)}',status='scheduled',notes='PRIVATE DISPATCH NOTES' WHERE id='${request}'`);
assert.equal((await owner(`SELECT count(*)::int n FROM work_order_tasks WHERE project_task_id='${id(130)}'`))[0].n,2,'Every sibling visit receives canonical task');
await as(10);await db.query(`UPDATE project_tasks SET status='completed',progress_status='completed' WHERE id='${id(130)}'`);
await as(90,30);assert.equal((await support()).projects.find(p=>p.id===id(50)).tasks.find(t=>t.id===id(130)).status,'completed');
// Hiding a migrated customer item closes both the new projection and legacy REST route.
const legacy=(await owner(`SELECT id FROM project_tasks WHERE legacy_punchlist_id='${id(110)}'`))[0].id;
await as(10);await db.query(`UPDATE project_tasks SET visibility='internal' WHERE id='${legacy}'`);
await as(90,30);assert.equal((await db.query(`SELECT * FROM punchlist_tasks WHERE id='${id(110)}'`)).rows.length,0);assert.ok(!JSON.stringify(await support()).includes('Original customer issue'));
await owner(`UPDATE projects SET substantial_completion_date=CURRENT_DATE-91 WHERE id='${id(50)}'`);
await as(90,30);await reject(`SELECT submit_project_punchlist_item('${id(50)}','VIP must not extend project','${id(131)}')`,/view-only/);
assert.equal((await db.query(`SELECT * FROM get_punchlist_access_info('${id(30)}')`)).rows[0].access_type,'test_and_tune');
// VIP service is a general request, not another project or punchlist record.
await db.query(`UPDATE projects SET substantial_completion_date=CURRENT_DATE WHERE id='${id(50)}'`);assert.equal((await support()).projects.find(p=>p.id===id(50)).can_submit,false,'Portal cannot extend project dates');
const serviceSql=`SELECT submit_vip_service_request('${id(30)}',E'Issue one\\nIssue two','123 Main','${id(170)}') id`;
const service=(await db.query(serviceSql)).rows[0].id;assert.equal((await db.query(serviceSql)).rows[0].id,service);
let rows=await owner(`SELECT project_id,request_type,source_type,billable_type FROM service_requests WHERE id='${service}'`);assert.equal(rows[0].project_id,null);assert.equal(rows[0].request_type,'service');assert.equal(rows[0].source_type,'customer_portal');assert.equal(rows[0].billable_type,'billable');
await owner(`UPDATE service_requests SET notes='PRIVATE NOTES' WHERE id='${service}'`);
await as(90,30);assert.ok(!JSON.stringify(await support()).includes('PRIVATE'));
await owner(`UPDATE recurring_subscriptions SET end_date=CURRENT_DATE-1 WHERE id='${id(210)}'`);
await as(90,30);state=await support();assert.equal(state.vip_service_access,false);assert.equal(state.requests.length,1,'History survives VIP expiry');await reject(`SELECT submit_vip_service_request('${id(30)}','New','123','${id(171)}')`,/active paid or complimentary/);
await as(10);const comp=(await db.query(`SELECT grant_comped_vip_membership('${id(31)}','${id(200)}',CURRENT_DATE+30,'Comped customer') id`)).rows[0].id;
rows=await owner(`SELECT is_complimentary,custom_amount,auto_invoice,auto_send,auto_renew FROM recurring_subscriptions WHERE id='${comp}'`);assert.deepEqual(rows[0],{is_complimentary:true,custom_amount:'0',auto_invoice:false,auto_send:false,auto_renew:false});
await as(91,31);assert.equal((await support(31)).vip_service_access,true);await db.query(`SELECT submit_vip_service_request('${id(31)}','Comped request','Service address','${id(172)}')`);
await owner(`UPDATE recurring_subscriptions SET status='cancelled' WHERE id='${comp}'`);await as(91,31);assert.equal((await support(31)).vip_service_access,false);await reject(`UPDATE recurring_subscriptions SET status='active',is_complimentary=true WHERE id='${comp}'`,/Membership/);
await owner(`UPDATE recurring_subscriptions SET status='trial',end_date=CURRENT_DATE+20 WHERE id='${comp}'`);await as(91,31);assert.equal((await support(31)).vip_service_access,false,'Trial does not pretend to be paid or comped active membership');
await as(11,null,2);await reject(`SELECT assign_legacy_punchlist_project('${id(111)}','${id(52)}')`,/Not authorized/);
await as(10);await reject(`SELECT assign_legacy_punchlist_project('${id(111)}','${id(50)}')`,/same customer/);await db.query(`SELECT assign_legacy_punchlist_project('${id(111)}','${id(52)}')`);
// Photos are private, owned, and bound to visible records. No URL may point to another customer.
await owner(`UPDATE recurring_subscriptions SET status='active' WHERE id='${comp}'`);
await as(91,31);const path=`${id(1)}/${id(31)}/draft/p.png`;
await db.query(`INSERT INTO storage.objects(bucket_id,name) VALUES('portal-support','${path}')`);
await db.query(`SELECT submit_vip_service_request('${id(31)}','With photo','Address','${id(173)}',ARRAY['${path}'])`);
assert.equal((await db.query(`SELECT private.support_photo_read('${path}') allowed`)).rows[0].allowed,true);
await as(90,30);assert.equal((await db.query(`SELECT private.support_photo_read('${path}') allowed`)).rows[0].allowed,false);assert.equal((await db.query(`SELECT * FROM storage.objects WHERE name='${path}'`)).rows.length,0);
await reject(`SELECT submit_project_punchlist_item('${id(55)}','Steal photo','${id(174)}',ARRAY['${path}'])`,/Invalid photo/);
await as(90,30);
await reject(`INSERT INTO recurring_subscriptions(organization_id,contact_id,plan_id,status,next_billing_date) VALUES('${id(1)}','${id(30)}','${id(200)}','active',CURRENT_DATE+30)`,/confirmed payment/);
const enrollment=(await db.query(`SELECT request_vip_membership('${id(30)}','${id(200)}') id`)).rows[0].id;
assert.equal((await owner(`SELECT status FROM recurring_subscriptions WHERE id='${enrollment}'`))[0].status,'pending_payment');
await as(90,30);assert.equal((await support()).vip_service_access,false);assert.equal((await db.query(`SELECT request_vip_membership('${id(30)}','${id(200)}') id`)).rows[0].id,enrollment);
await owner(`UPDATE work_orders SET status='completed' WHERE id='${id(150)}'`);assert.equal((await owner(`SELECT status FROM service_requests WHERE id='${request}'`))[0].status,'scheduled','Sibling still active');
await owner(`UPDATE work_orders SET status='completed' WHERE id='${id(151)}'`);assert.equal((await owner(`SELECT status FROM service_requests WHERE id='${request}'`))[0].status,'closed');
await as(10);assert.equal((await db.query('SELECT * FROM project_tasks')).rows.length>0,true);
await owner(`SELECT set_config('test.uid','',false)`);await db.exec('SET ROLE anon');await reject(`SELECT get_customer_support('${id(30)}')`,/permission denied/);
console.log('PASS: project access dates, private projections and REST guards, cross-customer/org isolation, legacy placement, canonical visit links, paid/comped VIP, expiry/history, idempotence, and private photos.');

// Workspace contract: no ordinary project scope, exactly selected tasks persist.
await as(10);
const adjustmentIds=[];
for(let n=0;n<5;n++)adjustmentIds.push((await db.query(`SELECT add_test_tune_adjustment('${id(52)}','Internal ${n}','Safe adjustment ${n}') id`)).rows[0].id);
let workspace=(await db.query('SELECT get_test_tune_workspace() data')).rows[0].data;
assert.equal(workspace.find(p=>p.id===id(52)).tasks.filter(t=>adjustmentIds.includes(t.id)).length,5);
assert.ok(!JSON.stringify(workspace).includes('SECRET INTERNAL TITLE'),'Ordinary project task stays in project');
const selected=adjustmentIds.slice(0,3),selection=`ARRAY[${selected.map(x=>`'${x}'::uuid`).join(',')}]`;
const batchSql=`SELECT request_project_punchlist_visit('${id(52)}',${selection},'${id(300)}') id`;
const batch=(await db.query(batchSql)).rows[0].id;
assert.equal((await db.query(batchSql)).rows[0].id,batch);
assert.equal((await db.query(`SELECT count(*)::int n FROM project_punchlist_requests WHERE request_id='${batch}'`)).rows[0].n,3);
assert.deepEqual((await db.query(`SELECT task_ids,actor_id,actor_type,project_id,contact_id FROM test_tune_submissions WHERE request_id='${batch}'`)).rows[0],{task_ids:[...selected].sort(),actor_id:id(10),actor_type:'staff',project_id:id(52),contact_id:id(31)});
workspace=(await db.query('SELECT get_test_tune_workspace() data')).rows[0].data;
assert.equal(workspace.find(p=>p.id===id(52)).tasks.filter(t=>adjustmentIds.includes(t.id)&&!t.request_id).length,2);
await reject(`SELECT request_project_punchlist_visit('${id(52)}',ARRAY['${adjustmentIds[3]}'::uuid],'${id(300)}')`,/different selection/);
await reject(`SELECT request_project_punchlist_visit('${id(52)}',${selection},'${id(301)}')`,/already requested/);
await reject(`SELECT request_project_punchlist_visit('${id(50)}',ARRAY['${adjustmentIds[3]}'::uuid],'${id(302)}')`,/Invalid item/);
await reject(`SELECT add_test_tune_adjustment('${id(51)}','Expired','Safe')`,/exception review/);
await db.exec("SELECT set_config('test.module','false',false)");
await reject('SELECT get_test_tune_workspace()',/Not authorized/);
await reject(batchSql,/Not authorized/);
await db.exec("SELECT set_config('test.module','true',false)");
await as(11,null,2);await reject(`SELECT request_project_punchlist_visit('${id(52)}',${selection},'${id(300)}')`,/Not authorized/);
await as(91,31);await reject('SELECT get_test_tune_workspace()',/Not authorized/);
await reject(`SELECT add_test_tune_adjustment('${id(52)}','Bypass','Safe')`,/Not authorized/);
await owner(`UPDATE service_requests SET status='closed' WHERE id='${batch}'`);
await as(10);workspace=(await db.query('SELECT get_test_tune_workspace() data')).rows[0].data;
assert.equal(workspace.find(p=>p.id===id(52)).tasks.filter(t=>adjustmentIds.includes(t.id)&&!t.request_id).length,2,'Closed requests do not reappear as unsubmitted');
await reject(`INSERT INTO test_tune_submissions(request_id) VALUES(gen_random_uuid())`,/permission denied/);
await as(91,31);let customerState=await support(31);assert.equal(customerState.submission_updates.length,1);assert.equal(customerState.submission_updates[0].item_count,3);assert.ok(!JSON.stringify(customerState.submission_updates).includes('Internal'));
await db.query(`SELECT set_test_tune_submission_updates('${id(31)}',false)`);assert.equal((await support(31)).submission_updates.length,0);
await reject(`SELECT set_test_tune_submission_updates('${id(30)}',false)`,/Not authorized/);
await as(10);await db.query(`UPDATE project_tasks SET is_test_and_tune=false WHERE id='${adjustmentIds[4]}'`);
assert.equal((await db.query(`SELECT is_test_and_tune FROM project_tasks WHERE id='${adjustmentIds[4]}'`)).rows[0].is_test_and_tune,true,'Existing adjustments cannot bypass expiry by clearing their T&T marker');
assert.equal((await owner(`SELECT is_test_and_tune FROM service_requests WHERE id='${batch}'`))[0].is_test_and_tune,true);
await as(10);const ordinary=(await db.query(`INSERT INTO project_tasks(project_id,organization_id,title,visibility,customer_description) VALUES('${id(52)}','${id(1)}','Ordinary project task','customer_visible','Ordinary shared task') RETURNING id`)).rows[0].id;
await reject(`SELECT request_project_punchlist_visit('${id(52)}',ARRAY['${ordinary}'::uuid,'${adjustmentIds[4]}'::uuid],'${id(310)}')`,/separately from ordinary/);
const ordinaryRequest=(await db.query(`SELECT request_project_punchlist_visit('${id(52)}',ARRAY['${ordinary}'::uuid],'${id(311)}') id`)).rows[0].id;
assert.equal((await owner(`SELECT is_test_and_tune FROM service_requests WHERE id='${ordinaryRequest}'`))[0].is_test_and_tune,false);
assert.equal((await owner(`SELECT source FROM test_tune_submissions WHERE request_id='${ordinaryRequest}'`))[0].source,'project_punchlist');
await as(91,31);await db.query(`SELECT set_test_tune_submission_updates('${id(31)}',true)`);assert.equal((await support(31)).submission_updates.length,1,'Ordinary scope visits do not create T&T customer updates');
console.log('PASS: ordinary project visits retain their own origin and mixed scope cannot be mislabeled.');
console.log('PASS: 3-of-5 atomic handoff, immutable audit, request-history exclusion, retry mismatch, mixed-project and module/org/portal guards.');


/* Earlier expiration assertions intentionally move project 50 outside its service window.
   Restore an active window for the separate draft-edit regression scenario. */
await owner(`UPDATE projects SET substantial_completion_date=CURRENT_DATE-2 WHERE id='${id(50)}'`);

/* Exercise the Test & Tune migrations against an isolated Postgres-compatible fixture,
   rather than only checking SQL source text. The production schema has updated_at already. */
await owner('ALTER TABLE public.project_tasks ADD COLUMN IF NOT EXISTS updated_at timestamptz DEFAULT now()');
for (const name of [
  '20261026183000_test_tune_project_task_handoff.sql',
  '20261026190000_test_tune_feed_workspace_fields.sql',
  '20261026193000_customer_punchlist_draft_edit.sql',
  '20261026200000_customer_punchlist_draft_removal.sql',
  '20261026201000_customer_support_hide_removed_drafts.sql',
  '20261026202000_punchlist_request_exclude_removed_drafts.sql',
  '20261026203000_customer_drafts_staff_feed.sql',
  '20261026204000_customer_punchlist_draft_photos.sql',
]) await db.exec(await readFile('supabase/migrations/' + name, 'utf8'));
await as(90,30);
await db.query(`SELECT submit_project_punchlist_item('${id(50)}','Original customer draft','${id(320)}')`);
await db.query(`SELECT update_customer_punchlist_draft('${id(50)}','${id(320)}','Edited customer draft')`);
let newState=await support();
assert.equal(newState.projects.find(p=>p.id===id(50)).tasks.find(t=>t.id===id(320)).description,'Edited customer draft');
await owner(`INSERT INTO storage.objects(bucket_id,name) VALUES('portal-support','${id(1)}/${id(30)}/draft-batch/0.jpg')`);
await as(90,30);
await db.query(`SELECT add_customer_punchlist_draft_photos('${id(50)}','${id(320)}',ARRAY['${id(1)}/${id(30)}/draft-batch/0.jpg'])`);
await reject(`SELECT add_customer_punchlist_draft_photos('${id(52)}','${id(320)}',ARRAY['${id(1)}/${id(30)}/draft-batch/0.jpg'])`,/Not authorized/);
await as(10);
let feed=(await db.query('SELECT get_test_tune_workspace() AS data')).rows[0].data;
let fedTask=feed.flatMap(p=>p.tasks).find(t=>t.id===id(320));
assert.equal(fedTask.customer_description,'Edited customer draft','Staff sees customer edits before service request');
assert.equal(fedTask.photos.length,1,'Staff sees draft photo attachments');
await as(90,30);
await db.query(`SELECT request_project_punchlist_visit('${id(50)}',ARRAY['${id(320)}'::uuid],'${id(321)}')`);
await reject(`SELECT update_customer_punchlist_draft('${id(50)}','${id(320)}','Too late')`,/no longer editable/);
await reject(`SELECT add_customer_punchlist_draft_photos('${id(50)}','${id(320)}',ARRAY['${id(1)}/${id(30)}/draft-batch/0.jpg'])`,/no longer editable/);
await db.query(`SELECT submit_project_punchlist_item('${id(50)}','Draft to remove','${id(322)}')`);
await db.query(`SELECT remove_customer_punchlist_draft('${id(50)}','${id(322)}')`);
assert.equal((await support()).projects.find(p=>p.id===id(50)).tasks.some(t=>t.id===id(322)),false,'Removed draft hidden from portal');
await reject(`SELECT request_project_punchlist_visit('${id(50)}',ARRAY['${id(322)}'::uuid],'${id(323)}')`,/Invalid item selection/);
await as(10);
feed=(await db.query('SELECT get_test_tune_workspace() AS data')).rows[0].data;
assert.equal(feed.flatMap(p=>p.tasks).some(t=>t.id===id(322)),false,'Removed draft hidden from staff feed');
// Verify the workspace status follows completed linked work orders, but not mixed completion.
await owner(`INSERT INTO work_orders(id,organization_id,project_id,status) VALUES ('${id(330)}','${id(1)}','${id(50)}','completed'),('${id(331)}','${id(1)}','${id(50)}','pending')`);
await owner(`INSERT INTO work_order_tasks(work_order_id,organization_id,project_task_id,title,status) VALUES ('${id(330)}','${id(1)}','${id(320)}','First visit','completed'),('${id(331)}','${id(1)}','${id(320)}','Second visit','pending')`);
feed=(await db.query('SELECT get_test_tune_workspace() AS data')).rows[0].data;
assert.notEqual(feed.flatMap(p=>p.tasks).find(t=>t.id===id(320)).service_status,'completed','Incomplete linked work order prevents completion');
await owner(`UPDATE work_orders SET status='completed' WHERE id='${id(331)}'`);
feed=(await db.query('SELECT get_test_tune_workspace() AS data')).rows[0].data;
assert.equal(feed.flatMap(p=>p.tasks).find(t=>t.id===id(320)).service_status,'completed','All linked work orders completed');
console.log('PASS: eight Test & Tune migrations executed in isolated fixture; edits, photos, visibility, removal, and submitted-item guards.');

// Apply the actual completion migrations and exercise the canonical guard.
await owner("ALTER TABLE punchlist_tasks ADD COLUMN IF NOT EXISTS completed_by_customer boolean DEFAULT false");
await owner("ALTER TABLE punchlist_tasks ADD COLUMN IF NOT EXISTS completed_by uuid");
await owner("ALTER TABLE punchlist_tasks ADD COLUMN IF NOT EXISTS updated_at timestamptz DEFAULT now()");
await owner("CREATE TABLE IF NOT EXISTS work_order_punchlist_items(work_order_id uuid,punchlist_task_id uuid,organization_id uuid,visit_result text)");
for(const name of ['20261211173500_test_tune_request_completion.sql','20261211174000_test_tune_canonical_visit_completion.sql','20261211195500_test_tune_final_completion_guard.sql']) await db.exec(await readFile('supabase/migrations/'+name,'utf8'));
await owner("DROP TRIGGER IF EXISTS require_visit_task_outcomes ON work_orders");
await owner("CREATE TRIGGER require_visit_task_outcomes BEFORE UPDATE OF status ON work_orders FOR EACH ROW EXECUTE FUNCTION public.require_visit_task_outcomes()");
await owner(`INSERT INTO work_orders(id,organization_id,contact_id,project_id,status) VALUES ('${id(340)}','${id(1)}','${id(31)}','${id(52)}','pending')`);
await owner(`INSERT INTO work_order_tasks(work_order_id,organization_id,project_task_id,title,status) VALUES ('${id(340)}','${id(1)}','${adjustmentIds[3]}','Auto resolve','pending'),('${id(340)}','${id(1)}','${adjustmentIds[4]}','Follow-up','partial'),('${id(340)}','${id(1)}','${ordinary}','Ordinary','pending');`);
await assert.rejects(owner(`UPDATE work_orders SET status='completed' WHERE id='${id(340)}'`),/Record an outcome/);
await owner(`UPDATE work_order_tasks SET status='completed' WHERE work_order_id='${id(340)}' AND project_task_id='${ordinary}'`);
await owner(`UPDATE work_orders SET status='completed' WHERE id='${id(340)}'`);
assert.equal((await owner(`SELECT status FROM project_tasks WHERE id='${adjustmentIds[3]}'`))[0].status,'completed');
assert.equal((await owner(`SELECT status FROM project_tasks WHERE id='${adjustmentIds[4]}'`))[0].status,'open');
await db.close();
