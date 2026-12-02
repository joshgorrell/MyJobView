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
await db.exec(await readFile('supabase/migrations/20261202115500_compensation_program_drafts.sql', 'utf8'));
async function as(actor, sql) {
  await db.exec(`RESET ROLE; SELECT set_config('test.uid','${actor}',false); SET ROLE authenticated;`);
  return db.query(sql);
}
const table = 'compensation_program_drafts';
await as(id(1), `INSERT INTO ${table}(organization_id,sales_commissions_enabled,pm_allowance_bps) VALUES ('${id(10)}',true,1000)`);
assert.equal((await as(id(1), `SELECT project_incentives_enabled FROM ${table}`)).rows[0].project_incentives_enabled,false);
for (const actor of [id(2),id(3),id(4)]) {
  assert.equal((await as(actor,`SELECT * FROM ${table}`)).rows.length,0);
  await assert.rejects(() => as(actor,`INSERT INTO ${table} VALUES ('${id(30)}',true,true,500)`));
}
await assert.rejects(() => as(id(1),`UPDATE ${table} SET organization_id='${id(20)}'`));
await assert.rejects(() => as(id(1),`UPDATE ${table} SET pm_allowance_bps=10001`));
await assert.rejects(() => as(id(1),`DELETE FROM ${table}`));
await as(id(1),`UPDATE ${table} SET sales_commissions_enabled=false,project_incentives_enabled=true`);
assert.deepEqual((await as(id(1),`SELECT sales_commissions_enabled,project_incentives_enabled,pm_allowance_bps FROM ${table}`)).rows[0],{sales_commissions_enabled:false,project_incentives_enabled:true,pm_allowance_bps:1000});
await db.close();
console.log('Compensation draft tenant isolation and independent toggles passed');
