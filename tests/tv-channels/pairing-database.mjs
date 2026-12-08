import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const migration = await readFile(new URL('../../supabase/migrations/20261208170000_tv_display_pairing.sql', import.meta.url), 'utf8');
const db = new PGlite();
const dealerA = '00000000-0000-0000-0000-000000000001';
const dealerB = '00000000-0000-0000-0000-000000000002';
const adminA = '00000000-0000-0000-0000-000000000003';
const adminB = '00000000-0000-0000-0000-000000000004';
const employee = '00000000-0000-0000-0000-000000000005';

async function value(sql, params = []) {
  const { rows } = await db.query(sql, params);
  return rows[0]?.value;
}
async function role(name, uid = '') {
  await db.exec(`reset role; set role ${name}`);
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [uid]);
}

try {
  await db.exec(`
    create role anon;
    create role authenticated;
    create schema auth;
    create schema extensions;
    create function auth.uid() returns uuid language sql as
      $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    -- PGlite omits pgcrypto. Substitute a test-only source of random bytes.
    create function extensions.gen_random_bytes(integer) returns bytea language sql volatile as
      $$ select substr(uuid_send(gen_random_uuid()), 1, $1) $$;
    create table organizations(id uuid primary key);
    create table profiles(id uuid primary key, organization_id uuid, is_active boolean, contact_id uuid, role text);
    insert into organizations values ('${dealerA}'), ('${dealerB}');
    insert into profiles values
      ('${adminA}', '${dealerA}', true, null, 'admin'),
      ('${adminB}', '${dealerB}', true, null, 'admin'),
      ('${employee}', '${dealerA}', true, null, 'manager');
  `);
  await db.exec(migration);

  const token = 'a'.repeat(64);
  const status = (credential = token) => value('select tv_display_status($1) as value', [credential]);
  const pair = code => value("select tv_pair_display($1, 'Warehouse', 'production') as value", [code]);
  const list = () => value("select coalesce(json_agg(d), '[]') as value from tv_list_displays() d");
  const manage = (id, action, enabled = true) => db.query(
    "select tv_manage_display($1, $2, 'Lobby', 'sales', $3)", [id, action, enabled],
  );

  await role('anon');
  await assert.rejects(db.exec('select * from tv_displays'), /permission denied/);
  await assert.rejects(pair('000000'), /permission denied/);
  assert.deepEqual(await status('bad-token'), { state: 'invalid' });
  const pending = await status();
  assert.equal(pending.state, 'pairing');
  assert.match(pending.code, /^[0-9]{6}$/);
  assert.deepEqual(await status(), pending);

  const expired = await status('b'.repeat(64));
  await db.exec('reset role');
  await db.query("update tv_displays set pairing_expires_at = now() - interval '1 second' where pairing_code = $1", [expired.code]);
  await role('authenticated', employee);
  await assert.rejects(pair(pending.code), /administration required/);
  assert.deepEqual(await list(), []);
  await role('authenticated', adminA);
  assert.equal(await pair(expired.code), 'unavailable');
  assert.equal(await pair(pending.code), 'paired');
  assert.equal(await pair(pending.code), 'unavailable');

  const [display] = await list();
  assert.equal(display.display_name, 'Warehouse');
  assert.equal(display.online, false);
  assert.ok(!Object.hasOwn(display, 'token_hash'));

  await role('anon');
  assert.deepEqual(await status(), { state: 'paired', channel: 'production', name: 'Warehouse' });
  assert.equal((await status('b'.repeat(64))).state, 'pairing');
  await role('authenticated', adminB);
  assert.deepEqual(await list(), []);
  await assert.rejects(manage(display.id, 'remove'), /Display unavailable/);
  await role('authenticated', adminA);
  assert.equal((await list())[0].online, true);
  await manage(display.id, 'configure', false);
  await role('anon');
  assert.deepEqual(await status(), { state: 'disabled' });
  await role('authenticated', adminA);
  await manage(display.id, 'configure');
  await role('anon');
  assert.deepEqual(await status(), { state: 'paired', channel: 'sales', name: 'Lobby' });
  await role('authenticated', adminA);
  await manage(display.id, 'revoke');
  await assert.rejects(manage(display.id, 'configure'), /Display unavailable/);
  await manage(display.id, 'remove');
  assert.deepEqual(await list(), []);
  await role('anon');
  assert.deepEqual(await status(), { state: 'invalid' });

  await role('authenticated', adminA);
  for (let attempt = 0; attempt < 6; attempt++) assert.equal(await pair(pending.code), 'unavailable');
  assert.equal(await pair(pending.code), 'rate_limited');
  await role('authenticated', adminB);
  assert.equal(await pair(pending.code), 'unavailable');
  console.log('TV pairing, expiration, tenant isolation, heartbeat, management, and rate limit passed');
} finally {
  await db.close();
}
