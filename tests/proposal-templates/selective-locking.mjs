import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
const db=new PGlite();
const p='00000000-0000-0000-0000-000000000001', line='00000000-0000-0000-0000-000000000002', room='00000000-0000-0000-0000-000000000003';
await db.exec(`
CREATE ROLE authenticated;CREATE ROLE anon;CREATE SCHEMA private;
CREATE TABLE proposals(id uuid PRIMARY KEY,status text,is_portal_visible boolean,is_locked boolean,title text,total numeric,tax_amount numeric);
CREATE TABLE proposal_line_items(id uuid PRIMARY KEY,proposal_id uuid,description text,quantity numeric,unit_price numeric,line_total numeric,
labor_hours numeric,labor_rate numeric,labor_total numeric,is_customer_supplied boolean,item_type text,product_id uuid,cost numeric,notes text,install_notes text,tech_notes text,updated_at timestamptz,task_notes text,show_task_notes boolean default false,programming_notes text,show_programming_notes boolean default false,task_completed boolean default false);
CREATE TABLE proposal_rooms(id uuid PRIMARY KEY,proposal_id uuid,name text,updated_at timestamptz);
CREATE TABLE proposal_billing_phases(proposal_id uuid,amount numeric);
CREATE TABLE proposal_recordings(proposal_id uuid,video_url text);
INSERT INTO proposal_billing_phases VALUES('${p}',50);
INSERT INTO proposal_recordings VALUES('${p}','https://example.test/old');
CREATE TABLE proposal_settings(proposal_id uuid,scope_of_work text,proposal_items_hash text);
CREATE FUNCTION calculate_proposal_totals(p uuid) RETURNS void LANGUAGE SQL AS $$ UPDATE proposals SET total=12345 WHERE id=p $$;
INSERT INTO proposals VALUES('${p}','sent',true,true,'Original',200,10);
INSERT INTO proposal_line_items VALUES('${line}','${p}','Speaker',2,100,0,1,50,0,false,'part','00000000-0000-0000-0000-000000000004',70,NULL,NULL,NULL,now(),NULL,false,NULL,true,false);
INSERT INTO proposal_rooms VALUES('${room}','${p}','Media room',now());
INSERT INTO proposal_settings VALUES('${p}','Original scope','original');
`);
await db.exec(await readFile('supabase/migrations/20261211093000_guard_published_proposal_offer.sql','utf8'));
await db.exec(`
CREATE TRIGGER trg_auto_compute_line_item_totals BEFORE INSERT OR UPDATE ON proposal_line_items FOR EACH ROW EXECUTE FUNCTION auto_compute_line_item_totals();
CREATE TRIGGER trigger_calculate_labor_total BEFORE INSERT OR UPDATE ON proposal_line_items FOR EACH ROW EXECUTE FUNCTION calculate_proposal_line_item_labor();
CREATE TRIGGER recalculate_proposal_totals_trigger AFTER INSERT OR UPDATE OR DELETE ON proposal_line_items FOR EACH ROW EXECUTE FUNCTION trigger_recalculate_proposal_totals();
`);
const scalar=async(q,p=[])=>Object.values((await db.query(q,p)).rows[0])[0];
// Seed before migration using the old writer, then verify draft-only repair.
const draft='00000000-0000-0000-0000-000000000010', accepted='00000000-0000-0000-0000-000000000020';
await db.exec(`
INSERT INTO proposals VALUES('${draft}','designing',false,false,'Draft',849.9,0),('${accepted}','approved',false,true,'Accepted',849.9,0);
INSERT INTO proposal_line_items(id,proposal_id,description,quantity,unit_price,line_total,labor_hours,labor_rate,labor_total,item_type,product_id)
VALUES('00000000-0000-0000-0000-000000000011','${draft}','Draft speaker',2,299.95,849.9,1,125,250,'material','00000000-0000-0000-0000-000000000004'),
('00000000-0000-0000-0000-000000000021','${accepted}','Accepted speaker',2,299.95,849.9,1,125,250,'material','00000000-0000-0000-0000-000000000004');
`);
await db.exec(await readFile('supabase/migrations/20261211110000_prevent_duplicate_proposal_labor.sql','utf8'));
assert.equal(Number(await scalar('select line_total from proposal_line_items where proposal_id=$1',[draft])),599.9);
assert.equal(Number(await scalar('select line_total from proposal_line_items where proposal_id=$1',[accepted])),849.9,'Accepted pricing unchanged');
await db.exec(`DELETE FROM proposal_line_items WHERE proposal_id IN ('${draft}','${accepted}'); DELETE FROM proposals WHERE id IN ('${draft}','${accepted}');`);

const denied=q=>assert.rejects(()=>db.exec(q),/Return the proposal to Designing/);
await db.exec("UPDATE proposal_line_items SET cost=80,install_notes='Internal note'");
assert.equal(await scalar('select cost from proposal_line_items'),'80');
assert.equal(await scalar('select line_total from proposal_line_items'),'0','Do not auto-repair legacy published pricing from a cost edit');
assert.equal(await scalar('select labor_total from proposal_line_items'),'0');
assert.equal(await scalar('select total from proposals'),'200','Do not recalculate customer totals from internal edits');
await db.exec("UPDATE proposal_line_items SET task_notes='Internal technician note',task_completed=true");
await denied("UPDATE proposal_line_items SET programming_notes='Customer-visible changed'");
await denied("UPDATE proposal_line_items SET show_task_notes=true");
await denied("UPDATE proposal_line_items SET description='Different'");
await denied('UPDATE proposal_line_items SET quantity=3');
await denied('UPDATE proposal_line_items SET unit_price=200,cost=40');
await denied('DELETE FROM proposal_line_items');
await denied("UPDATE proposal_rooms SET name='Different'");
await denied('DELETE FROM proposal_rooms');
await denied('UPDATE proposal_billing_phases SET amount=100');
await denied("UPDATE proposal_recordings SET video_url='https://example.test/new'");
await denied("UPDATE proposal_settings SET scope_of_work='Different'");
await db.exec("UPDATE proposal_settings SET proposal_items_hash='updated'");
await denied("UPDATE proposals SET title='Different'");
await denied('UPDATE proposals SET total=300');
await db.exec("UPDATE proposals SET status='viewed'");
await db.exec("UPDATE proposals SET status='designing',is_portal_visible=false,is_locked=false");
await db.exec("UPDATE proposal_line_items SET quantity=3,description='Revised equipment'");
assert.equal(await scalar('select description from proposal_line_items'),'Revised equipment');
assert.equal(await scalar('select total from proposals'),'12345','Designing recalculation remains available');
await db.exec("UPDATE proposal_line_items SET unit_price=299.95, quantity=2, labor_hours=1, labor_rate=125, line_total=849.90, labor_total=250");
assert.equal(Number(await scalar('select line_total from proposal_line_items')),599.9,'Old builder installed-as-parts write must be corrected');
assert.equal(Number(await scalar('select labor_total from proposal_line_items')),250);
assert.equal(Number(await scalar('select line_total+labor_total from proposal_line_items')),849.9);
await db.exec("UPDATE proposal_line_items SET line_total=500");
assert.equal(Number(await scalar('select line_total from proposal_line_items')),500,'Nonmatching explicit parts amount is preserved');
await db.exec("UPDATE proposal_line_items SET item_type='labor',line_total=849.90");
assert.equal(Number(await scalar('select line_total from proposal_line_items')),849.9,'Labor-only legacy representation is not normalized');
await db.close();console.log('Selective locking: direct line/room/customer total mutations denied on open offers; internal cost and installation notes preserve legacy prices; Designing remains editable.');
