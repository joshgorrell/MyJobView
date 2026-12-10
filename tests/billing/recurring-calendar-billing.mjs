import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const readMigration = name => readFile(new URL('../../supabase/migrations/' + name, import.meta.url), 'utf8');
const baseline = await readMigration('20260923134130_invoice_cutover_submit_void_rls_locking.sql');
const installedGenerator = baseline.match(/CREATE OR REPLACE FUNCTION generate_recurring_invoices\(\)[\s\S]*?\n\$\$;/)[0];
// Hosted copies may have different indentation from the source migration.
const generator = installedGenerator.split('\n').map(line => line.trim()).join('\n');
const db = new PGlite();
try {
  await db.exec(`
    CREATE TABLE company_settings (annual_billing_enabled boolean, annual_discount_type text,
      annual_discount_percentage numeric, annual_discount_flat_amount numeric, grace_period_days integer);
    INSERT INTO company_settings VALUES (true, 'percentage', 10, 0, 0);
    CREATE TABLE contacts (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), full_name text, email text,
      tax_rate numeric, is_tax_exempt boolean, tax_environment text, tax_jurisdiction_id uuid, organization_id uuid, office_id uuid);
    INSERT INTO contacts(full_name, tax_rate, is_tax_exempt) VALUES ('Fixture', 0, false);
    CREATE TABLE recurring_subscriptions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), contact_id uuid,
      status text, auto_invoice boolean, next_billing_date date, updated_at timestamptz, billing_amount numeric,
      tax_rate numeric, billing_interval_days integer, description text);
    CREATE TABLE invoices (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid, contact_id uuid,
      invoice_number text, invoice_type text, invoice_date date, due_date date, subtotal numeric, tax_amount numeric,
      total numeric, amount_paid numeric, amount_due numeric, status text, tax_rate numeric, tax_environment text,
      tax_jurisdiction_id uuid, tax_project_type text, source_type text, office_id uuid, organization_id uuid,
      notes text, created_by uuid, created_at timestamptz, updated_at timestamptz);
    CREATE TABLE invoice_line_items (invoice_id uuid, description text, quantity numeric, unit_price numeric,
      amount numeric, sort_order integer, taxable boolean, organization_id uuid);
    CREATE FUNCTION get_customer_billing_preference(uuid) RETURNS text LANGUAGE sql AS $$ SELECT 'annual'::text $$;
    CREATE FUNCTION generate_invoice_number() RETURNS text LANGUAGE sql AS $$ SELECT gen_random_uuid()::text $$;
  `);
  await db.exec(generator);
  await db.exec(await readMigration('20261209224000_recurring_calendar_billing.sql'));
  await db.exec(`
    INSERT INTO recurring_subscriptions(contact_id,status,auto_invoice,next_billing_date,billing_amount,tax_rate,billing_interval_days,description,calendar_billing_months)
    SELECT id,'active',true,date_trunc('month',CURRENT_DATE)::date,100,0,30,label,months
    FROM contacts CROSS JOIN (VALUES ('Monthly',1),('Quarterly',3),('Yearly',12),('Legacy',NULL)) v(label,months);
  `);
  const result = (await db.query('SELECT generate_recurring_invoices() AS value')).rows[0].value;
  assert.deepEqual(result,{generated:4,failed:0,errors:[]});
  const schedule = (await db.query(`
    SELECT description,next_billing_date=CASE WHEN calendar_billing_months IS NULL
      THEN date_trunc('month',CURRENT_DATE)::date+30
      ELSE (date_trunc('month',CURRENT_DATE)+make_interval(months=>calendar_billing_months))::date END AS date_matches
    FROM recurring_subscriptions
  `)).rows;
  assert.ok(schedule.every(row=>row.date_matches));
  assert.equal((await db.query("SELECT count(*)::int AS count FROM invoices WHERE due_date=invoice_date AND total=100")).rows[0].count,3);
  assert.equal((await db.query("SELECT count(*)::int AS count FROM invoices WHERE due_date=invoice_date+10 AND total=90")).rows[0].count,1);
  await assert.rejects(db.query("UPDATE recurring_subscriptions SET next_billing_date=next_billing_date+1 WHERE calendar_billing_months=1"), /recurring_calendar_billing_anchor/);
} finally {
  await db.close();
}
