import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const migration = await readFile(new URL('../../supabase/migrations/20261208170000_tv_display_pairing.sql', import.meta.url), 'utf8');
const productionMigration = await readFile(new URL('../../supabase/migrations/20261208171000_tv_production_snapshot.sql', import.meta.url), 'utf8');
const salesScopeMigration = await readFile(new URL('../../supabase/migrations/20261208171500_tv_sales_snapshot_scope.sql', import.meta.url), 'utf8');
const officeMigration = await readFile(new URL('../../supabase/migrations/20261208190000_tv_display_offices.sql', import.meta.url), 'utf8');
const db = new PGlite();
const officeA = '00000000-0000-0000-0000-000000000010';
const otherOffice = '00000000-0000-0000-0000-000000000011';
const officeB = '00000000-0000-0000-0000-000000000012';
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
    create role service_role;
    create schema auth;
    create schema extensions;
    create function auth.uid() returns uuid language sql as
      $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    -- PGlite omits pgcrypto. Substitute a test-only source of random bytes.
    create function extensions.gen_random_bytes(integer) returns bytea language sql volatile as
      $$ select substr(uuid_send(gen_random_uuid()), 1, $1) $$;
    create table organizations(id uuid primary key, name text, logo_url text);
    create table profiles(id uuid primary key, organization_id uuid, is_active boolean, contact_id uuid, role text, first_name text, last_name text);
    insert into organizations values ('${dealerA}', 'Dealer A', null), ('${dealerB}', 'Dealer B', null);
    insert into profiles values
      ('${adminA}', '${dealerA}', true, null, 'admin', null, null),
      ('${adminB}', '${dealerB}', true, null, 'admin', null, null),
      ('${employee}', '${dealerA}', true, null, 'manager', 'Some', 'Employee');
    create table work_orders(id uuid default gen_random_uuid(), organization_id uuid, work_order_number text,
      status text, assigned_to_name text, needs_info boolean, start_date date, scheduled_date date, assigned_to uuid, updated_at timestamptz default now());
    create table daily_clock_entries(id uuid default gen_random_uuid(), organization_id uuid, technician_id uuid, clock_in timestamptz, clock_out timestamptz);
    create table service_requests(id uuid default gen_random_uuid(), organization_id uuid,
      created_at timestamptz default now(), updated_at timestamptz default now(), status text, work_order_id uuid,
      customer_name text, job_description text, request_type text, first_scheduled_at timestamptz);
    create table punchlist_tasks(id uuid default gen_random_uuid(), organization_id uuid, status text, created_at timestamptz);
    create table contacts(id uuid, organization_id uuid);
    create table projects(id uuid, organization_id uuid, contact_id uuid, project_number text, substantial_completion_date date);
    create table project_tasks(id uuid default gen_random_uuid(), organization_id uuid, project_id uuid,
      is_test_and_tune boolean, customer_draft_removed_at timestamptz, source text, status text, created_at timestamptz);
    create table project_punchlist_requests(organization_id uuid, task_id uuid, request_id uuid);
    insert into daily_clock_entries(organization_id, technician_id, clock_in) values ('${dealerA}', '${employee}', now());
    insert into work_orders(organization_id, work_order_number, status, start_date, assigned_to) values
      ('${dealerA}', 'WO-1', 'traveling', current_date, '${employee}'),
      ('${dealerB}', 'Dealer B work', 'in_progress', current_date, '${employee}'),
      ('${dealerA}', 'WO-2', 'completed', current_date - 1, null),
      ('${dealerA}', 'WO-3', 'pending', current_date - 1, null);
    update work_orders set start_date = current_date - 4, scheduled_date = current_date where work_order_number = 'WO-1';
    insert into service_requests(organization_id, status, customer_name, job_description, created_at, first_scheduled_at) values
      ('${dealerA}', 'open', 'Customer A', 'TV keeps losing signal', now() - interval '2 hours', now() - interval '1 hour'),
      ('${dealerB}', 'open', 'Customer B', 'Dealer B request', now() - interval '9 hours', now() - interval '2 hours');
  `);
  await db.exec(migration);
  await db.exec(productionMigration);
  await db.exec(salesScopeMigration);
  await db.exec(`
    create table company_offices(id uuid primary key, organization_id uuid, office_name text);
    alter table work_orders add column office_id uuid, add column project_id uuid;
    alter table daily_clock_entries add column office_id uuid;
    alter table projects add column office_id uuid;
    alter table service_requests add column project_id uuid;
    alter table punchlist_tasks add column work_order_id uuid;
    alter table profiles add column full_name text;
    create table proposals(id uuid primary key default gen_random_uuid(), organization_id uuid, office_id uuid, status text, total numeric,
      created_at timestamptz default now(), sent_at timestamptz, expires_at timestamptz, valid_until date,
      last_renewed_at timestamptz, approved_at timestamptz, approval_completed_at timestamptz);
    create table sales_orders(id uuid primary key default gen_random_uuid(), organization_id uuid, project_id uuid, proposal_id uuid,
      sales_rep_id uuid, created_by uuid, created_by_name text, status text, contract_total numeric, booked_at timestamptz default now());
    insert into company_offices values ('${officeA}', '${dealerA}', 'Topeka'),
      ('${otherOffice}', '${dealerA}', 'Manhattan'), ('${officeB}', '${dealerB}', 'Other dealer office');
    update work_orders set office_id = '${officeA}' where work_order_number = 'WO-1';
    update work_orders set office_id = '${otherOffice}' where work_order_number = 'WO-2';
    update daily_clock_entries set office_id = '${officeA}';
    update service_requests set work_order_id = (select id from work_orders where work_order_number = 'WO-1')
      where customer_name = 'Customer A';
    insert into proposals(organization_id, office_id, status, total, sent_at) values
      ('${dealerA}', '${officeA}', 'sent', 6500, now()), ('${dealerA}', '${otherOffice}', 'sent', 4000, now());
    insert into sales_orders(organization_id, proposal_id, sales_rep_id, status, contract_total)
      select '${dealerA}', id, '${employee}', 'active', total from proposals;
  `);
  await db.exec(officeMigration);
  await db.exec(`
    insert into proposals(organization_id, office_id, status, total, created_at, sent_at, expires_at, approved_at) values
      ('${dealerA}', '${officeA}', 'designing', 200000, now() - interval '2 days', null, null, null),
      ('${dealerA}', '${officeA}', 'sent', 100000, now() - interval '30 days', now() - interval '20 days', now() - interval '1 day', null),
      ('${dealerA}', '${officeA}', 'viewed', 3500, now() - interval '20 days', now() - interval '15 days', now() + interval '10 days', null),
      ('${dealerA}', '${officeA}', 'approved', 60000, now() - interval '150 days', now() - interval '140 days', null, now() - interval '1 day');
    update proposals set sent_at = now(), last_renewed_at = now() where status = 'viewed';
    update proposals set approval_completed_at = approved_at, approved_at = null where status = 'approved';
  `);

  const token = 'a'.repeat(64);
  const status = (credential = token) => value('select tv_display_status($1) as value', [credential]);
  const snapshot = (credential = token, day = 'current_date') =>
    value(`select tv_production_snapshot($1, ${day}) as value`, [credential]);
  const salesScope = () => value('select tv_sales_snapshot_scope($1) as value', [token]);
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
  await assert.rejects(snapshot(), /Display unavailable/);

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
  const production = await snapshot();
  assert.equal(production.dealerName, 'Dealer A');
  assert.equal(production.currentCount, 1);
  assert.equal(production.today[0].work_order_number, 'WO-1');
  assert.equal(production.techs[0].status, 'traveling');
  assert.equal(production.previousCount, 2);
  assert.equal(production.yesterday[0].work_order_number, 'WO-3');
  assert.equal(production.incompleteYesterday, 1);
  assert.equal(production.serviceCount, 1);
  assert.equal(production.service[0].customer_name, 'Customer A');
  assert.equal(production.service[0].job_description, 'TV keeps losing signal');
  assert.equal(Number(production.averageWait), 60);
  await assert.rejects(salesScope(), /permission denied/);
  assert.ok(!JSON.stringify(production).includes('Dealer B'));
  assert.ok(!Object.hasOwn(production, 'organization_id'));
  await assert.rejects(snapshot(token, 'current_date - 9'), /outside the supported range/);
  await assert.rejects(snapshot('b'.repeat(64)), /Display unavailable/);
  assert.equal((await status('b'.repeat(64))).state, 'pairing');
  await role('service_role');
  assert.equal(await salesScope(), null);
  await role('authenticated', adminB);
  assert.deepEqual(await list(), []);
  await assert.rejects(manage(display.id, 'remove'), /Display unavailable/);
  await role('authenticated', adminA);
  assert.equal((await list())[0].online, true);
  await manage(display.id, 'configure', false);
  await role('anon');
  assert.deepEqual(await status(), { state: 'disabled' });
  await assert.rejects(snapshot(), /Display unavailable/);
  await role('authenticated', adminA);
  await manage(display.id, 'configure');
  await role('anon');
  assert.deepEqual(await status(), { state: 'paired', channel: 'sales', name: 'Lobby' });
  await assert.rejects(snapshot(), /Display unavailable/);
  await role('service_role');
  assert.equal(await salesScope(), dealerA);
  const scopeDisplay = (channel, office) => db.query(
    "select tv_manage_display($1, 'configure', 'Lobby', $2, true, $3)", [display.id, channel, office],
  );
  const officeSales = () => value("select tv_office_sales_snapshot($1, 'UTC') as value", [token]);
  await role('anon');
  await assert.rejects(officeSales(), /Display unavailable/);
  await role('authenticated', adminA);
  await assert.rejects(scopeDisplay('production', officeB), /Office unavailable/);
  await scopeDisplay('production', officeA);
  const settings = await value('select tv_display_offices() as value');
  assert.deepEqual(settings.offices.map(office => office.name), ['Manhattan', 'Topeka']);
  assert.equal(settings.assignments[display.id], officeA);
  await role('anon');
  assert.equal((await status()).officeId, officeA);
  const officeProduction = await snapshot();
  assert.equal(officeProduction.officeName, 'Topeka');
  assert.equal(officeProduction.currentCount, 1);
  assert.equal(officeProduction.previousCount, 0);
  assert.equal(officeProduction.serviceCount, 1);
  await role('authenticated', adminA);
  await scopeDisplay('sales', officeA);
  await role('anon');
  const scopedSales = await officeSales();
  assert.equal(scopedSales.officeName, 'Topeka');
  assert.equal(scopedSales.data.ytdTotal, 6500);
  assert.equal(scopedSales.data.pipelineValue, 10000);
  assert.equal(scopedSales.data.proposalsOut, 2);
  assert.ok(Math.abs(scopedSales.aging.activeDays - 15) < 0.001);
  assert.ok(Math.abs(scopedSales.aging.toSubmissionDays - 7.5) < 0.001);
  assert.ok(Math.abs(scopedSales.aging.toApprovalDays - 149) < 0.001);
  assert.equal(scopedSales.reps[0].annualQuota, 0);
  assert.equal(scopedSales.recentSales.length, 1);
  await role('service_role');
  assert.equal(await salesScope(), null);
  await role('authenticated', adminA);
  await scopeDisplay('sales', null);
  await role('service_role');
  assert.equal(await salesScope(), dealerA);

  await role('authenticated', adminA);
  await manage(display.id, 'revoke');
  await role('service_role');
  assert.equal(await salesScope(), null);
  await role('authenticated', adminA);
  await assert.rejects(manage(display.id, 'configure'), /Display unavailable/);
  await manage(display.id, 'remove');
  assert.deepEqual(await list(), []);
  await role('anon');
  assert.deepEqual(await status(), { state: 'invalid' });
  await assert.rejects(snapshot(), /Display unavailable/);

  const inactiveToken = 'b'.repeat(64);
  const inactive = await status(inactiveToken);
  await role('authenticated', adminB);
  assert.equal(await pair(inactive.code), 'paired');
  await db.exec('reset role');
  await db.query("update tv_displays set paired_at = now() - interval '366 days' where token_hash = sha256(convert_to($1, 'UTF8'))", [inactiveToken]);
  await role('anon');
  assert.deepEqual(await status(inactiveToken), { state: 'invalid' });
  await assert.rejects(snapshot(inactiveToken), /Display unavailable/);

  await role('authenticated', adminA);
  for (let attempt = 0; attempt < 6; attempt++) assert.equal(await pair(pending.code), 'unavailable');
  assert.equal(await pair(pending.code), 'rate_limited');
  await role('authenticated', adminB);
  assert.equal(await pair(pending.code), 'unavailable');
  console.log('TV pairing, tenant isolation, management, rate limit, Production snapshot, and Sales scope passed');
} finally {
  await db.close();
}
