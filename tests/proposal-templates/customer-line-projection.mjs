import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
const db=new PGlite();
const id=n=>`00000000-0000-0000-0000-${String(n).padStart(12,'0')}`;
const [org,other,customer,foreign,staff,inactive,profileless,proposal,contact,product,line,hidden,order]=Array.from({length:13},(_,i)=>id(i+1));
await db.exec(`
CREATE ROLE authenticated;CREATE ROLE anon;CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE SQL STABLE AS $$SELECT nullif(current_setting('test.uid',true),'')::uuid$$;
CREATE TABLE profiles(id uuid,organization_id uuid,role text,is_active boolean);
CREATE TABLE contacts(id uuid,organization_id uuid,portal_user_id uuid);
CREATE TABLE proposals(id uuid,organization_id uuid,contact_id uuid,status text,is_portal_visible boolean,is_active_revision boolean,current_portal_version int DEFAULT 1);
CREATE TABLE proposal_portal_versions(proposal_id uuid,organization_id uuid,portal_version_number int,capture_format text,snapshot_data jsonb);
CREATE TABLE sales_orders(id uuid,proposal_id uuid,organization_id uuid,contact_id uuid);
CREATE TABLE products(id uuid,organization_id uuid,image_url text,item_color text,sku text,manufacturer_model_number text,manufacturer text,cost numeric);
CREATE TABLE proposal_line_items(id uuid,organization_id uuid,proposal_id uuid,room_id uuid,class_id uuid,description text,
 quantity numeric,unit_price numeric,line_total numeric,labor_hours numeric,labor_rate numeric,labor_total numeric,is_hidden boolean,
 parent_item_id uuid,item_type text,is_customer_supplied boolean,product_id uuid,sort_order integer,cost numeric,margin numeric,install_notes text);
INSERT INTO profiles VALUES ('${customer}','${org}','portal_user',true),('${foreign}','${other}','portal_user',true),('${staff}','${org}','sales',true),('${inactive}','${org}','customer',false);
INSERT INTO contacts VALUES ('${contact}','${org}','${customer}');
INSERT INTO proposals VALUES ('${proposal}','${org}','${contact}','sent',true,true);
INSERT INTO products VALUES ('${product}','${org}','https://test.example/p.png','Black','SKU','Model','Brand',40);
INSERT INTO proposal_line_items VALUES ('${line}','${org}','${proposal}',NULL,NULL,'Speaker',2,100,200,1,50,100,false,NULL,'part',false,'${product}',1,50,150,'SECRET'),
 ('${hidden}','${org}','${proposal}',NULL,NULL,'Hidden',2,100,200,1,50,100,true,NULL,'part',false,'${product}',2,50,150,'SECRET');
ALTER TABLE proposal_line_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE products ENABLE ROW LEVEL SECURITY;
CREATE POLICY permissive_catalog ON products FOR ALL TO authenticated,anon USING(true) WITH CHECK(true);
CREATE POLICY permissive ON proposal_line_items FOR ALL TO authenticated,anon USING(true) WITH CHECK(true);
GRANT USAGE ON SCHEMA auth,public TO authenticated,anon;GRANT ALL ON proposal_line_items,products TO authenticated,anon;
`);
await db.exec(await readFile('supabase/migrations/20261211091000_customer_proposal_line_projection.sql','utf8'));
const as=async who=>db.exec(`RESET ROLE;SELECT set_config('test.uid','${who||''}',false);SET ROLE authenticated`);
const scalar=async(q,p=[])=>Object.values((await db.query(q,p)).rows[0])[0];
const read=()=>scalar('select get_customer_proposal_lines($1)',[proposal]);
await as(customer);
assert.equal(await scalar('select count(*)::int from proposal_line_items'),0);
assert.equal(await scalar('select count(*)::int from products'),0);
assert.equal((await db.query('update proposal_line_items set cost=0 returning id')).rows.length,0);
const rows=await read();assert.equal(rows.length,1);assert.equal(rows[0].description,'Speaker');assert.equal(rows[0].products.sku,'SKU');
assert.ok(!/cost|margin|SECRET|install_notes/.test(JSON.stringify(rows)));
for (const who of [foreign,inactive,staff,null]) {await as(who);await assert.rejects(read,/access denied/);}
await db.exec(`RESET ROLE;INSERT INTO proposal_portal_versions VALUES('${proposal}','${org}',1,'publication_presentation_v1','{"presentation":{"product_details":{"${product}":{"sku":"Frozen SKU","image_url":"https://test.example/old.png"}}}}');UPDATE products SET sku='New SKU'`);
await as(customer);assert.equal((await read())[0].products.sku,'Frozen SKU');
await as(staff);assert.equal(await scalar('select count(*)::int from proposal_line_items'),2);assert.equal(await scalar('select count(*)::int from products'),1);
await db.exec("RESET ROLE;UPDATE proposals SET is_portal_visible=false,status='designing'");await as(customer);await assert.rejects(read,/not currently available/);
await db.exec("RESET ROLE;UPDATE proposals SET status='approved'");await as(customer);await assert.rejects(read,/not currently available/);
await db.exec(`RESET ROLE;INSERT INTO sales_orders VALUES('${order}','${proposal}','${org}','${contact}')`);await as(customer);assert.equal((await read()).length,1);
await db.exec(`RESET ROLE;UPDATE contacts SET portal_user_id='${profileless}'`);await as(profileless);assert.equal((await read()).length,1);
await db.exec('RESET ROLE;SET ROLE anon');assert.equal(await scalar('select count(*)::int from proposal_line_items'),0);await assert.rejects(read,/permission denied/);
await db.close();console.log('Customer proposal line projection denies raw reads and writes, hides dealer costs and hidden products, validates tenant, contact, active publication and order scope.');
