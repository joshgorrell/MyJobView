import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
const db=new PGlite();
try {
 await db.exec(`
 CREATE ROLE anon; CREATE ROLE authenticated;
 CREATE SCHEMA auth; CREATE SCHEMA private;
 CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT '00000000-0000-0000-0000-000000000001'::uuid $$;
 CREATE FUNCTION private.security_period_date(date,integer,integer) RETURNS date LANGUAGE sql AS $$ SELECT ($1+make_interval(months=>$2*$3))::date $$;
 CREATE TABLE profiles(id uuid,organization_id uuid,is_active boolean,role text);
 CREATE TABLE contacts(id uuid,organization_id uuid);
 CREATE TABLE recurring_subscriptions(id uuid,organization_id uuid,calendar_billing_months smallint,next_billing_date date);
 CREATE TABLE security_contracts(id uuid,organization_id uuid,contact_id uuid,contract_number text,status text,monthly_price numeric,mail_invoice_fee numeric,onboarding_agreement_snapshot jsonb,term_months integer,renewal_term_months integer,security_billing_anchor date,activated_at timestamptz,billing_frequency_override text,subscription_id uuid,agreement_type text,internal_cost numeric);
 `);
 await db.exec(readFileSync(new URL('../../supabase/migrations/20261211174000_contact_monitoring_summary.sql',import.meta.url),'utf8'));
 const id=n=>'00000000-0000-0000-0000-'+String(n).padStart(12,'0');
 await db.query("INSERT INTO profiles VALUES ($1,$2,true,'technician')",[id(1),id(2)]);
 await db.query("INSERT INTO contacts VALUES ($1,$2),($3,$4)",[id(3),id(2),id(4),id(5)]);
 await db.query("INSERT INTO recurring_subscriptions VALUES ($1,$2,3,'2027-01-01')",[id(6),id(2)]);
 await db.query("INSERT INTO security_contracts VALUES ($1,$2,$3,'SEC-1','active',45,5,'{}',36,1,'2024-01-01',NULL,NULL,$4,'monitoring',10)",[id(7),id(2),id(3),id(6)]);
 const get=async contact=>(await db.query('SELECT public.contact_monitoring_summary($1) AS summary',[contact])).rows[0].summary;
 const rows=await get(id(3));
 assert.equal(rows.length,1);
 assert.equal(rows[0].monthly_price,45);
 assert.equal(rows[0].initial_term_end,'2027-01-01');
 assert.equal(rows[0].billing_frequency,'Quarterly');
 assert.equal(rows[0].next_billing_date,'2027-01-01');
 assert.equal('internal_cost' in rows[0],false);
 await assert.rejects(get(id(4)),/Contact unavailable/);
 await db.exec("UPDATE profiles SET role='portal_user'");
 await assert.rejects(get(id(3)),/Contact unavailable/);
 await db.exec("UPDATE profiles SET role='technician',is_active=false");
 await assert.rejects(get(id(3)),/Contact unavailable/);
 console.log('Contact monitoring summary database regression passed');
} finally {await db.close();}
