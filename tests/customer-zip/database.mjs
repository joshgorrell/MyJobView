import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
await db.exec(`create schema private; create table contacts(id uuid primary key,organization_id uuid,zip_code text); create table customer_locations(id uuid primary key,customer_contact_id uuid,zip_code text); create table proposals(id serial,organization_id uuid,contact_id uuid,customer_location_id uuid,jobsite_zip text,title text); create table invoices(like proposals including defaults);`);
await db.exec(readFileSync('supabase/migrations/20261111152223_require_customer_zip_for_documents.sql','utf8'));
const org='00000000-0000-0000-0000-000000000001', other='00000000-0000-0000-0000-000000000002', contact='00000000-0000-0000-0000-000000000003', location='00000000-0000-0000-0000-000000000004';
await db.query('insert into contacts values($1,$2,null)',[contact,org]);
await db.exec(readFileSync('supabase/migrations/20261207200000_validate_document_customer_ownership.sql','utf8'));
const otherContact = '00000000-0000-0000-0000-000000000005';
await db.query('insert into contacts values($1,$2,null)', [otherContact, other]);
await db.query('insert into customer_locations values($1,$2,null)', [location, otherContact]);
for (const table of ['proposals', 'invoices']) {
  await db.query(`insert into ${table}(organization_id,contact_id,title) values($1,$2,'Name only')`, [org,contact]);
  await db.query(`insert into ${table}(organization_id,contact_id,jobsite_zip) values($1,$2,'66502')`, [org,contact]);
  await assert.rejects(db.query(`insert into ${table}(organization_id,contact_id) values($1,$2)`,[other,contact]), /document organization/);
  await assert.rejects(db.query(`insert into ${table}(organization_id,contact_id,customer_location_id) values($1,$2,$3)`,[org,contact,location]), /document customer/);
  await assert.rejects(db.query(`update ${table} set organization_id=$1`,[other]), /document organization/);
  await db.query(`update ${table} set title='Existing draft preserved'`);
}
console.log('Name-only documents, dealer tax destinations, and document customer and location ownership passed.');
await db.close();
