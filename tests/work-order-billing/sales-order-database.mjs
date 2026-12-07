import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
try {
  await db.exec(`
    CREATE ROLE authenticated;
    CREATE TABLE sales_orders (id uuid PRIMARY KEY, company_id uuid);
    CREATE TABLE invoices (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid, organization_id uuid,
      contact_id uuid, project_id uuid, sales_order_id uuid REFERENCES sales_orders,
      invoice_date date, due_date date, status text, subtotal numeric, tax_amount numeric,
      tax_rate numeric DEFAULT 0, total numeric, jobsite_address text, jobsite_city text,
      jobsite_state text, jobsite_zip text, amount_paid numeric, amount_due numeric, notes text,
      invoice_title text, source_type text, includes_change_orders boolean, tax_environment text,
      tax_project_type text, payment_terms text, invoice_type text, billing_phase_id uuid,
      created_by uuid, created_by_name text
    );
    CREATE TABLE invoice_line_items (
      invoice_id uuid REFERENCES invoices, description text, quantity numeric, unit_price numeric,
      amount numeric, item_type text, is_taxable boolean, tax_amount numeric,
      tax_classification_id uuid, sort_order integer
    );
    CREATE TABLE sales_order_billing_row_allocations (
      billing_row_id uuid, invoice_id uuid, amount numeric, description_snapshot text
    );
    CREATE TABLE change_orders (
      id uuid, sales_order_id uuid, change_amount numeric, tax_amount numeric,
      amount_billed numeric, status text, is_billable boolean
    );
    INSERT INTO sales_orders VALUES ('00000000-0000-0000-0000-000000000001', gen_random_uuid());
  `);

  for (const file of ['20261113190000_atomic_so_invoice.sql', '20261207193000_preserve_sales_order_invoice_tax_context.sql']) {
    await db.exec(await readFile(new URL(`../../supabase/migrations/${file}`, import.meta.url), 'utf8'));
  }
  for (const [rate, tax] of [[0.0935, 9.35], [0, 0]]) {
    const header = JSON.stringify({
      sales_order_id: '00000000-0000-0000-0000-000000000001', status: 'draft',
      tax_rate: rate, tax_amount: tax, subtotal: 100, total: 100 + tax,
      jobsite_address: '1 Main Street', jobsite_city: 'St. Louis', jobsite_state: 'MO',
      jobsite_zip: '63101', tax_environment: 'commercial',
    });
    const lines = JSON.stringify([{ quantity: 1, amount: 100, tax_amount: tax, is_taxable: true }]);
    const { rows: [created] } = await db.query(
      'SELECT create_sales_order_invoice_atomic($1::jsonb, $2::jsonb) AS id', [header, lines],
    );
    const { rows: [saved] } = await db.query(`
      SELECT i.tax_rate, i.tax_amount, i.jobsite_address, i.jobsite_city, i.jobsite_state,
             i.jobsite_zip, i.tax_environment, line.tax_amount AS line_tax
      FROM invoices i JOIN invoice_line_items line ON line.invoice_id = i.id WHERE i.id = $1`,
    [created.id]);
    assert.deepEqual(saved, {
      tax_rate: String(rate), tax_amount: String(tax), line_tax: String(tax),
      jobsite_address: '1 Main Street', jobsite_city: 'St. Louis', jobsite_state: 'MO',
      jobsite_zip: '63101', tax_environment: 'commercial',
    });
  }
  console.log('Atomic Sales Order invoice creation preserves the approved rate, zero rate and saved tax destination.');
} finally {
  await db.close();
}
