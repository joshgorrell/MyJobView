import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
const id = number => '10000000-0000-4000-8000-' + String(number).padStart(12, '0');
const [user, dealer, otherDealer, office, firstLead, otherLead, linkedLead, customer, otherCustomer] =
  Array.from({ length: 9 }, (_, index) => id(index + 1));

try {
  await db.exec(`
    CREATE ROLE anon;
    CREATE ROLE authenticated;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS 'SELECT ''${user}''::uuid';
    CREATE FUNCTION public.flow_has_module_access(text) RETURNS boolean LANGUAGE sql AS 'SELECT true';
    CREATE FUNCTION public.award_points(uuid, integer, text) RETURNS void LANGUAGE sql AS 'SELECT';
    CREATE TABLE profiles (id uuid, organization_id uuid, office_id uuid, can_view_prospects boolean, is_active boolean, role text);
    CREATE TABLE company_offices (id uuid, organization_id uuid, display_order int);
    CREATE TABLE leads (id uuid PRIMARY KEY, organization_id uuid, status text, is_fishbowl boolean,
      contact_id uuid, converted_from_contact_id uuid, contact_name text, company_name text, email text,
      phone text, opportunity_description text, assigned_to uuid, office_id uuid);
    CREATE TABLE contacts (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid, contact_name text,
      company_name text, email text, phone text, notes text, contact_type text, is_prospect boolean,
      temperature text, assigned_to uuid, office_id uuid NOT NULL, created_by uuid,
      username text UNIQUE NOT NULL, updated_at timestamptz);
    CREATE TABLE competitors (id uuid, organization_id uuid);
    CREATE TABLE prospect_competitor_relationships (prospect_id uuid, competitor_id uuid,
      relationship_type text, relationship_strength text, notes text, created_by uuid, updated_at timestamptz,
      UNIQUE (prospect_id, competitor_id));
    CREATE TABLE tasks (lead_id uuid, organization_id uuid, contact_id uuid);
    CREATE TABLE connections (organization_id uuid, user_id uuid, contact_id uuid, connection_type text,
      connection_date timestamptz, notes text, follow_up_needed boolean, reminder_date timestamptz,
      follow_up_description text, lead_created boolean, lead_id uuid);
    CREATE TABLE feed_events (event_type text, user_id uuid, lead_id uuid, title text, description text);
  `);
  await db.exec(await readFile('supabase/migrations/20261208223100_convert_leads_using_explicit_contact_links.sql', 'utf8'));
  await db.query("INSERT INTO profiles VALUES ($1, $2, NULL, true, true, 'staff')", [user, dealer]);
  await db.query('INSERT INTO company_offices VALUES ($1, $2, 1)', [office, dealer]);
  for (const [contact, org] of [[customer, dealer], [otherCustomer, otherDealer]]) {
    await db.query(`INSERT INTO contacts (id, organization_id, contact_name, email, phone, notes, contact_type, office_id, username)
      VALUES ($1, $2, 'Existing customer', 'shared@example.test', '555-555-1212', 'Keep existing notes', 'person', $3, $1::uuid::text)`,
    [contact, org, office]);
  }
  for (const [lead, org, contact] of [[firstLead, dealer, null], [otherLead, otherDealer, otherCustomer], [linkedLead, dealer, customer]]) {
    await db.query(`INSERT INTO leads (id, organization_id, status, is_fishbowl, contact_name, email, phone, contact_id)
      VALUES ($1, $2, 'claimed', false, 'Incoming lead', 'shared@example.test', '555-555-1212', $3)`, [lead, org, contact]);
  }
  const convert = async lead => (await db.query(
    "SELECT public.convert_lead_to_prospect($1, p_follow_up_date := '2026-12-15T18:00Z') AS result", [lead],
  )).rows[0].result;

  const foreign = await convert(otherLead);
  assert.equal(foreign.success, false);

  const created = await convert(firstLead);
  assert.equal(created.success, true);
  assert.equal(created.was_merged, false);
  assert.notEqual(created.contact_id, customer);
  assert.notEqual(created.contact_id, otherCustomer);
  assert.equal((await db.query('SELECT contact_type FROM contacts WHERE id = $1', [customer])).rows[0].contact_type, 'person');
  assert.equal((await db.query('SELECT office_id FROM contacts WHERE id = $1', [created.contact_id])).rows[0].office_id, office);
  assert.equal((await db.query('SELECT follow_up_needed FROM connections WHERE contact_id = $1', [created.contact_id])).rows[0].follow_up_needed, true);

  const reused = await convert(linkedLead);
  assert.equal(reused.success, true);
  assert.equal(reused.contact_id, customer);
  const fields = 'SELECT contact_name, email, notes, contact_type FROM contacts WHERE id = $1';
  assert.deepEqual((await db.query(fields, [customer])).rows[0], {
    contact_name: 'Existing customer', email: 'shared@example.test', notes: 'Keep existing notes', contact_type: 'prospect',
  });
  assert.equal((await db.query(fields, [otherCustomer])).rows[0].contact_type, 'person');
  assert.equal((await convert(linkedLead)).success, false);
  console.log('Lead downgrade uses the explicit contact ID, preserves contact data, and rejects other dealers');
} finally {
  await db.close();
}
