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
CREATE TABLE proposal_settings(proposal_id uuid,organization_id uuid);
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
await db.close();
console.log('Publication history: atomic version capture, no duplicate captures, staff entitlement, tenant isolation, immutable archive, legacy RPC authorization and accepted-state restore guard passed.');
