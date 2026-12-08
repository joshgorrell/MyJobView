import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
try {
  await db.exec(`
    CREATE TABLE public.contacts (
      id uuid PRIMARY KEY, organization_id uuid NOT NULL, company_name text, contact_type text
    );
    CREATE UNIQUE INDEX contacts_organization_id_id_uidx ON public.contacts (organization_id, id);
  `);
  await db.exec(await readFile('supabase/migrations/20261208223000_link_individuals_to_business_contacts.sql', 'utf8'));
  const business = '00000000-0000-4000-8000-000000000001';
  const dealer = '00000000-0000-4000-8000-000000000002';
  const otherDealer = '00000000-0000-4000-8000-000000000003';
  const individual = '00000000-0000-4000-8000-000000000004';
  const second = '00000000-0000-4000-8000-000000000005';
  await db.query("INSERT INTO contacts VALUES ($1, $2, 'Discovery Center', 'business')", [business, dealer]);
  const addIndividual = (id, org, businessId) => db.query(
    "INSERT INTO contacts VALUES ($1, $2, 'Discovery Center', 'person', $3)", [id, org, businessId],
  );
  await assert.rejects(addIndividual(individual, otherDealer, business), { code: '23503' });
  await assert.rejects(addIndividual(individual, dealer, individual), { code: '23514' });
  await addIndividual(individual, dealer, business);
  await addIndividual(second, dealer, business);
  assert.equal((await db.query('SELECT id FROM contacts WHERE business_contact_id = $1', [business])).rows.length, 2);
  await db.query('DELETE FROM contacts WHERE id = $1', [business]);
  const { rows } = await db.query('SELECT organization_id, company_name, business_contact_id FROM contacts');
  assert.deepEqual(rows, Array.from({ length: 2 }, () => ({
    organization_id: dealer, company_name: 'Discovery Center', business_contact_id: null,
  })));
  console.log('Business contact relation preserves both people and enforces dealer isolation');
} finally {
  await db.close();
}
