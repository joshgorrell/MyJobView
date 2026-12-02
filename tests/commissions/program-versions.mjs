import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
const db = new PGlite();
const id = n => '00000000-0000-0000-0000-' + String(n).padStart(12, '0');
await db.exec(`CREATE ROLE authenticated; CREATE ROLE anon; CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$SELECT nullif(current_setting('test.uid',true),'')::uuid$$;
CREATE TABLE profiles(id uuid PRIMARY KEY, organization_id uuid, role text, is_active boolean);
INSERT INTO profiles VALUES ('${id(1)}','${id(10)}','admin',true), ('${id(2)}','${id(20)}','admin',true), ('${id(3)}','${id(10)}','tech',true), ('${id(4)}','${id(10)}','admin',false);
GRANT SELECT ON profiles TO authenticated;`);
for (const path of ['supabase/migrations/20261202115500_compensation_program_drafts.sql','supabase/migrations/20261202120000_compensation_program_versions.sql']) await db.exec(await readFile(path,'utf8'));
async function as(actor, sql) {
  await db.exec(`RESET ROLE; SELECT set_config('test.uid','${actor}',false); SET ROLE authenticated;`);
  return db.query(sql);
}
const publish = date => `SELECT public.publish_compensation_program_preview('${date}'::timestamptz)`;
const future = new Date(Date.now()+86400000).toISOString();
const later = new Date(Date.now()+172800000).toISOString();
await assert.rejects(() => as(id(1),publish(future)));
await as(id(1),`INSERT INTO compensation_program_drafts VALUES ('${id(10)}',true,false,1000)`);
await assert.rejects(() => as(id(1),publish('2000-01-01')));
await as(id(1),publish(future));
await assert.rejects(() => as(id(1),publish(future)));
await as(id(1),'UPDATE compensation_program_drafts SET project_incentives_enabled=true,pm_allowance_bps=500');
await as(id(1),publish(later));
const rows = (await as(id(1),'SELECT project_incentives_enabled,pm_allowance_bps FROM compensation_program_versions ORDER BY effective_at')).rows;
assert.deepEqual(rows,[{project_incentives_enabled:false,pm_allowance_bps:1000},{project_incentives_enabled:true,pm_allowance_bps:500}]);
for (const actor of [id(2),id(3),id(4)]) {
  assert.equal((await as(actor,'SELECT * FROM compensation_program_versions')).rows.length,0);
  await assert.rejects(() => as(actor,publish(later)));
}
await assert.rejects(() => as(id(1),'UPDATE compensation_program_versions SET pm_allowance_bps=0'));
await assert.rejects(() => as(id(1),'DELETE FROM compensation_program_versions'));
await db.close();
console.log('Prospective compensation snapshots and tenant isolation passed');
