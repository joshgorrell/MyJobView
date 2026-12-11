import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
const id = n => `00000000-0000-0000-0000-${String(n).padStart(12,'0')}`;
const [org, other, staff, customer, foreign, inactive, unentitled, proposal, foreignProposal, item] = Array.from({length:10},(_,i)=>id(i+1));
await db.exec(`
CREATE ROLE authenticated; CREATE ROLE anon; CREATE SCHEMA auth; CREATE SCHEMA private;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid',true),'')::uuid $$;
CREATE TABLE auth.users(id uuid PRIMARY KEY);
CREATE TABLE organizations(id uuid PRIMARY KEY);
CREATE TABLE profiles(id uuid PRIMARY KEY,organization_id uuid,role text,is_active boolean, entitled boolean);
CREATE FUNCTION private.can_access_page(p_user uuid,p_key text) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT entitled FROM public.profiles WHERE id=p_user AND p_key='proposals' $$;
CREATE TABLE proposals(id uuid PRIMARY KEY,organization_id uuid,status text,is_portal_visible boolean,is_active_revision boolean,title text,total numeric,grand_total numeric,updated_at timestamptz);
CREATE TABLE proposal_rooms(id uuid PRIMARY KEY,proposal_id uuid,organization_id uuid,name text,sort_order integer);
CREATE TABLE proposal_line_items(id uuid PRIMARY KEY,proposal_id uuid,organization_id uuid,room_id uuid,sort_order integer,cost numeric,description text);
CREATE TABLE proposal_settings(proposal_id uuid,organization_id uuid,id uuid DEFAULT gen_random_uuid());
INSERT INTO organizations VALUES('${org}'),('${other}');
INSERT INTO profiles VALUES
('${staff}','${org}','sales',true,true),('${customer}','${org}','customer',true,true),
('${foreign}','${other}','admin',true,true),('${inactive}','${org}','sales',false,true),
('${unentitled}','${org}','sales',true,false);
INSERT INTO auth.users SELECT id FROM profiles;
INSERT INTO proposals VALUES ('${proposal}','${org}','designing',false,true,'Original offer',200,200,now()),
('${foreignProposal}','${other}','designing',false,true,'Foreign offer',300,300,now());
INSERT INTO proposal_line_items VALUES('${item}','${proposal}','${org}',NULL,1,70,'Original equipment');
GRANT USAGE ON SCHEMA auth,public,private TO authenticated,anon;
GRANT SELECT,UPDATE ON proposals TO authenticated;
`);
await db.exec(await readFile('supabase/migrations/20260402181939_add_portal_version_snapshot_system.sql','utf8'));
await db.exec('GRANT ALL ON proposal_portal_versions TO authenticated,anon');
await db.exec(await readFile('supabase/migrations/20261211090000_secure_proposal_portal_publication.sql','utf8'));
const as = async who => db.exec(`RESET ROLE; SELECT set_config('test.uid','${who||''}',false); SET ROLE authenticated`);
const scalar = async (sql, params=[]) => Object.values((await db.query(sql,params)).rows[0])[0];
const denied = (sql,params=[]) => assert.rejects(()=>db.query(sql,params), /permission|denied|staff access|managed by the server|cannot be restored/i);
await as(staff);
await db.query("UPDATE proposals SET status='sent',is_portal_visible=true WHERE id=$1",[proposal]);
assert.equal(await scalar('SELECT current_portal_version FROM proposals WHERE id=$1',[proposal]),1);
const first = await scalar('SELECT id FROM proposal_portal_versions WHERE proposal_id=$1',[proposal]);
const captured = await scalar('SELECT snapshot_data FROM proposal_portal_versions WHERE id=$1',[first]);
assert.equal(captured.proposal.status,'sent');
assert.equal(captured.items[0].cost,70,'Internal archive captures unassigned lines');
assert.equal(await scalar('SELECT capture_format FROM proposal_portal_versions WHERE id=$1',[first]),'publication_rows_v1');
assert.equal((await scalar('SELECT save_portal_version_snapshot($1)',[proposal])).version_id,first);
await denied('UPDATE proposals SET current_portal_version=999 WHERE id=$1',[proposal]);
await denied('INSERT INTO proposal_portal_versions(proposal_id,organization_id,portal_version_number,snapshot_data) VALUES($1,$2,999,\'{}\')',[proposal,org]);
await denied('UPDATE proposal_portal_versions SET title=\'altered\' WHERE id=$1',[first]);
await denied('DELETE FROM proposal_portal_versions WHERE id=$1',[first]);
for (const who of [customer,foreign,inactive,unentitled,null]) {
  await as(who);
  assert.equal(await scalar('SELECT count(*)::int FROM proposal_portal_versions'),0);
  await denied('SELECT save_portal_version_snapshot($1)',[proposal]);
  await denied('SELECT restore_portal_version($1)',[first]);
  await denied('SELECT private.restore_portal_version($1)',[first]);
}
await as(staff);
await denied('SELECT save_portal_version_snapshot($1)',[foreignProposal]);
await db.query("UPDATE proposals SET status='viewed' WHERE id=$1",[proposal]);
assert.equal(await scalar('SELECT count(*)::int FROM proposal_portal_versions'),1);
await db.query("UPDATE proposals SET status='designing',is_portal_visible=false WHERE id=$1",[proposal]);
assert.equal((await scalar('SELECT save_portal_version_snapshot($1)',[proposal])).success,false);
await db.query("UPDATE proposals SET title='Revised offer' WHERE id=$1",[proposal]);
await db.query("UPDATE proposals SET status='sent',is_portal_visible=true WHERE id=$1",[proposal]);
assert.equal(await scalar('SELECT current_portal_version FROM proposals WHERE id=$1',[proposal]),2);
assert.equal(await scalar('SELECT title FROM proposal_portal_versions WHERE id=$1',[first]),'Original offer');
await db.query("UPDATE proposals SET status='approved' WHERE id=$1",[proposal]);
await denied('SELECT restore_portal_version($1)',[first]);
await db.exec('RESET ROLE; SET ROLE anon');
await denied('SELECT * FROM proposal_portal_versions');
await denied('SELECT save_portal_version_snapshot($1)',[proposal]);
// Exercise the new presentation capture using the current authorized display
// API shape. Existing template authorization is exercised by database.mjs.
await db.exec(`
RESET ROLE;
ALTER TABLE proposals ADD COLUMN locked_at timestamptz, ADD COLUMN locked_by uuid, ADD COLUMN sent_at timestamptz, ADD COLUMN contact_id uuid, ADD COLUMN report_template_id uuid, ADD COLUMN report_display_overrides jsonb DEFAULT '{}'::jsonb, ADD COLUMN is_locked boolean DEFAULT false;
ALTER TABLE proposal_settings ADD COLUMN contract_id uuid;
ALTER TABLE proposal_line_items ADD COLUMN product_id uuid, ADD COLUMN class_id uuid, ADD COLUMN is_hidden boolean DEFAULT false;
ALTER TABLE organizations ADD COLUMN name text, ADD COLUMN primary_contact_email text, ADD COLUMN phone text, ADD COLUMN address text, ADD COLUMN header_logo_url text, ADD COLUMN logo_url text;
UPDATE organizations SET name='Original dealer' WHERE id='${org}';
CREATE TABLE proposal_billing_phases(id uuid,proposal_id uuid,phase_order int,title text,amount_type text,amount numeric,notes text);
CREATE TABLE proposal_classes(id uuid,organization_id uuid,name text,color text,sort_order int);
INSERT INTO proposal_classes VALUES('${id(25)}','${org}','Original class','blue',0);
INSERT INTO proposal_billing_phases VALUES('${id(26)}','${id(22)}',1,'Original payment','fixed',25,NULL);

CREATE TABLE products(id uuid,organization_id uuid,image_url text,item_color text,sku text,manufacturer_model_number text,manufacturer text,cost numeric);
INSERT INTO products VALUES('${id(23)}','${org}','https://example.test/original.png','White','Original SKU','Original Model','Brand',19);

CREATE TABLE proposal_report_templates(id uuid PRIMARY KEY, organization_id uuid, name text, is_default boolean, is_personal boolean, show_sku boolean, show_quantity boolean);
CREATE TABLE contracts(id uuid PRIMARY KEY,organization_id uuid,name text,content text);
CREATE TABLE sales_orders(proposal_id uuid,organization_id uuid,contact_id uuid);
CREATE FUNCTION public.calculate_proposal_totals(p_id uuid) RETURNS void LANGUAGE sql AS $$ UPDATE public.proposals SET total=99 WHERE id=p_id $$;
CREATE FUNCTION public.get_proposal_display_template(p_proposal_id uuid,p_template_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE result jsonb; p proposals;
BEGIN
 SELECT * INTO p FROM proposals WHERE id=p_proposal_id;
 IF NOT EXISTS(SELECT 1 FROM profiles WHERE id=auth.uid() AND organization_id=p.organization_id AND is_active)
 THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 SELECT jsonb_build_object('template',to_jsonb(t),'can_customize',EXISTS(SELECT 1 FROM profiles WHERE id=auth.uid() AND role NOT IN ('customer','portal_user')),'contract',(SELECT jsonb_build_object('name',c.name,'content',c.content) FROM contracts c JOIN proposal_settings s ON s.contract_id=c.id WHERE s.proposal_id=p.id)) INTO result
 FROM proposal_report_templates t WHERE t.id=coalesce(p_template_id,p.report_template_id);
 RETURN result;
END $$;
INSERT INTO proposal_report_templates VALUES('${id(20)}','${org}','Residential',true,false,true,true);
INSERT INTO contracts VALUES('${id(21)}','${org}','Contract','Original terms');
INSERT INTO proposals(id,organization_id,status,is_portal_visible,is_active_revision,title,total,grand_total,report_template_id,report_display_overrides)
 VALUES('${id(22)}','${org}','designing',false,true,'Presentation',99,99,'${id(20)}','{"show_quantity":false}');
INSERT INTO proposal_settings(proposal_id,organization_id,contract_id) VALUES('${id(22)}','${org}','${id(21)}');
INSERT INTO proposal_line_items(id,proposal_id,organization_id,sort_order,cost,description,product_id,class_id) VALUES('${id(24)}','${id(22)}','${org}',0,19,'Equipment','${id(23)}','${id(25)}');
`);
await db.exec(await readFile('supabase/migrations/20261211092000_freeze_proposal_publication_presentation.sql','utf8'));
await as(staff);
await db.query("UPDATE proposals SET status='sent',is_portal_visible=true,is_locked=true WHERE id=$1",[id(22)]);
await db.exec("RESET ROLE; UPDATE proposal_report_templates SET show_sku=false; UPDATE contracts SET content='Changed master terms'; UPDATE products SET sku='New SKU',image_url='https://example.test/new.png'; UPDATE proposal_classes SET name='Changed class'; UPDATE proposal_billing_phases SET amount=50; UPDATE organizations SET name='Changed dealer'");
await as(customer);
const frozen=await scalar('select get_proposal_display_template($1)',[id(22)]);
assert.equal(frozen.template.show_sku,true);assert.equal(frozen.template.show_quantity,false);assert.equal(frozen.contract.content,'Original terms');
assert.equal(frozen.published_product_details[id(23)].sku,'Original SKU');assert.equal(frozen.published_product_details[id(23)].image_url,'https://example.test/original.png');
assert.ok(!Object.hasOwn(frozen.published_product_details[id(23)],'cost'));
assert.equal(frozen.published_classes[0].name,'Original class');
assert.equal(frozen.published_billing_phases[0].amount,25);
assert.equal(frozen.published_brand.name,'Original dealer');
await as(foreign);await denied('select get_proposal_display_template($1)',[id(22)]);
await as(staff);
assert.equal(await scalar('select capture_format from proposal_portal_versions where proposal_id=$1',[id(22)]),'publication_presentation_v1');
assert.equal(await scalar('select capture_format from proposal_portal_versions where id=$1',[first]),'publication_rows_v1','No historical reconstruction');
await db.query("UPDATE proposals SET status='designing',is_portal_visible=false,is_locked=false WHERE id=$1",[id(22)]);
assert.equal((await scalar('select get_proposal_display_template($1)',[id(22)])).contract.content,'Changed master terms');
await as(customer);await assert.rejects(()=>scalar('select get_proposal_display_template($1)',[id(22)]),/not currently available/);await as(staff);
await db.query("UPDATE proposals SET status='sent',is_portal_visible=true,is_locked=true WHERE id=$1",[id(22)]);
assert.equal((await scalar('select get_proposal_display_template($1)',[id(22)])).contract.content,'Changed master terms');
// Modern restore updates existing rows but never deletes or rekeys them.
await db.exec('RESET ROLE');
await db.exec(await readFile('supabase/migrations/20261211101000_restore_proposal_publication_safely.sql','utf8'));
await as(staff);
const original=await scalar("SELECT id FROM proposal_portal_versions WHERE proposal_id=$1 AND portal_version_number=1",[id(22)]);
await assert.rejects(()=>scalar('SELECT restore_portal_version($1)',[first]),/cannot be restored|incomplete/);
await db.query("UPDATE proposals SET status='designing',is_portal_visible=false,is_locked=false,title='Changed' WHERE id=$1",[id(22)]);
await db.exec("RESET ROLE; UPDATE proposal_line_items SET cost=55,description='New description' WHERE proposal_id='"+id(22)+"'; UPDATE proposal_billing_phases SET amount=25 WHERE proposal_id='"+id(22)+"'");
await as(staff);
assert.equal((await scalar('SELECT restore_portal_version($1)',[original])).success,true);
assert.equal(await scalar('SELECT title FROM proposals WHERE id=$1',[id(22)]),'Presentation');
assert.equal(await scalar('SELECT status FROM proposals WHERE id=$1',[id(22)]),'designing');
assert.equal(await scalar('SELECT is_portal_visible FROM proposals WHERE id=$1',[id(22)]),false);
assert.equal(await scalar('SELECT current_portal_version FROM proposals WHERE id=$1',[id(22)]),2);
await db.exec('RESET ROLE');
assert.equal(await scalar('SELECT description FROM proposal_line_items WHERE id=$1',[id(24)]),'Equipment');
assert.equal(await scalar('SELECT cost::int FROM proposal_line_items WHERE id=$1',[id(24)]),55);
await db.query("UPDATE proposals SET title='Before rollback' WHERE id=$1",[id(22)]);
await db.exec("CREATE OR REPLACE FUNCTION public.calculate_proposal_totals(p_id uuid) RETURNS void LANGUAGE sql AS $$ UPDATE public.proposals SET total=100 WHERE id=p_id $$;");
await as(staff);
await assert.rejects(()=>scalar('SELECT restore_portal_version($1)',[original]),/no changes saved/);
assert.equal(await scalar('SELECT title FROM proposals WHERE id=$1',[id(22)]),'Before rollback');
await db.exec('RESET ROLE');
await db.query("UPDATE proposal_portal_versions SET capture_format='legacy_partial' WHERE id=$1",[original]);
await as(staff);
await assert.rejects(()=>scalar('SELECT restore_portal_version($1)',[original]),/Historical snapshot is incomplete/);
await db.exec('RESET ROLE');
await db.query("UPDATE proposal_portal_versions SET capture_format='publication_presentation_v1' WHERE id=$1",[original]);
await db.query("INSERT INTO proposal_line_items(id,proposal_id,organization_id) VALUES($1,$2,$3)",[id(28),id(22),org]);
await as(staff);
await assert.rejects(()=>scalar('SELECT restore_portal_version($1)',[original]),/Items have changed/);
await db.exec('RESET ROLE');
assert.equal(await scalar('SELECT count(*)::int FROM proposal_line_items WHERE proposal_id=$1',[id(22)]),2);
await as(customer);await denied('SELECT restore_portal_version($1)',[original]);
await as(foreign);await denied('SELECT restore_portal_version($1)',[original]);
console.log('Safe restoration: stable IDs, internal costs preserved, legacy refused, structural changes refused and tenant authorization pass.');
console.log('Published display flags and terms are frozen; draft and resubmission use current master values.');
await db.close();
console.log('Publication history: atomic version capture, no duplicate captures, staff entitlement, tenant isolation, immutable archive, legacy RPC authorization and accepted-state restore guard passed.');
