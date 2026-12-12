import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const db=new PGlite();
try {
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA auth; CREATE SCHEMA private; CREATE SCHEMA storage;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.actor',true),'')::uuid $$;
    CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT coalesce(nullif(current_setting('test.jwt',true),'')::jsonb,'{}'::jsonb) $$;
    CREATE TABLE profiles(id uuid,organization_id uuid,is_active boolean,role text);
    CREATE TABLE department_modules(id uuid,organization_id uuid,is_active boolean,module_key text);
    CREATE TABLE test_module_access(user_id uuid,module_id uuid);
    CREATE FUNCTION public.get_user_module_access(uuid,uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT EXISTS(SELECT 1 FROM public.test_module_access a WHERE a.user_id=$1 AND a.module_id=$2) $$;
    CREATE TABLE contacts(id uuid,organization_id uuid);
    CREATE TABLE security_contracts(id uuid,organization_id uuid,contact_id uuid,contract_number varchar,status text,agreement_type text,
      onboarding_agreement_snapshot jsonb,onboarding_original_snapshot jsonb,customer_signature text,customer_signature_date timestamptz,
      property_address text,property_city text,property_state text,property_zip text,term_months integer,renewal_term_months integer,activated_at timestamptz,
      financing_monthly_cost_cents integer,payment_token text);
    CREATE TABLE security_monitoring_providers(id uuid,organization_id uuid);
    CREATE TABLE security_monitoring_accounts(id uuid,organization_id uuid,contract_id uuid,provider_id uuid,account_number text);
    CREATE TABLE storage.objects(bucket_id text,name text);
  `);
  const staff=readFileSync(new URL('../../supabase/migrations/20261002142729_security_onboarding_staff_workflows.sql',import.meta.url),'utf8');
  await db.exec(staff.slice(staff.indexOf('CREATE FUNCTION private.security_staff_access'),staff.indexOf('CREATE FUNCTION public.security_staff_access')));
  await db.exec(readFileSync(new URL('../../supabase/migrations/20261212140500_monitoring_documentation_readiness.sql',import.meta.url),'utf8'));
  const id=n=>'00000000-0000-0000-0000-'+String(n).padStart(12,'0');
  const org=id(100),other=id(200);
  await db.query("INSERT INTO profiles VALUES ($1,$5,true,'admin'),($2,$5,true,'technician'),($3,$5,true,'technician'),($4,$5,false,'admin')",[id(1),id(2),id(3),id(4),org]);
  await db.query("INSERT INTO department_modules VALUES ($1,$3,true,'contract_management'),($2,$3,true,'security_onboarding')",[id(10),id(11),org]);
  await db.query("INSERT INTO test_module_access VALUES ($1,$2),($3,$4)",[id(2),id(10),id(3),id(11)]);
  await db.query("INSERT INTO contacts VALUES ($1,$2),($3,$4)",[id(12),org,id(13),other]);
  const doc={term_months:36,monthly_price:50,template:{contract_terms:'Synthetic terms'},propertyInfo:{address_line1:'private address',city:'private city',state:'XX',zip_code:'00000',password:'secret'}};
  const sign='data:image/png;base64,AA==';
  const path=org+'/'+id(22)+'/'+id(99)+'.pdf';
  const paper={...doc,paper_original_retained:true,paper_signature_date:'2026-01-01',signed_agreement_path:path};
  async function insert(n,opts={}) {
    const {tenant=org,contact=id(12),status='active',type='monitoring',snapshot=null,original=null,signature=null,signed=null,finance=0,term=36,renewal=1,activated='2026-01-01'}=opts;
    await db.query("INSERT INTO security_contracts(id,organization_id,contact_id,contract_number,status,agreement_type,onboarding_agreement_snapshot,onboarding_original_snapshot,customer_signature,customer_signature_date,financing_monthly_cost_cents,term_months,renewal_term_months,activated_at,payment_token) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'secret-token')",[id(n),tenant,contact,'SEC-'+n,status,type,snapshot===null?null:JSON.stringify(snapshot),original===null?null:JSON.stringify(original),signature,signed,finance,term,renewal,activated]);
  }
  await insert(21,{snapshot:doc,signature:sign,signed:'2026-01-01'});
  await insert(22,{snapshot:paper});
  await insert(23,{snapshot:{...paper,signed_agreement_path:org+'/'+id(23)+'/'+id(99)+'.pdf'}});
  await insert(24,{signature:sign,signed:'2026-01-01',contact:id(13),finance:null,term:null,activated:null});
  await insert(25,{snapshot:{},type:null});
  await insert(26,{snapshot:{},original:{document:doc,signature:sign,signed_at:'2026-01-01'}});
  await insert(27,{snapshot:doc,signature:sign,signed:'2099-01-01'});
  await insert(28,{snapshot:doc,status:'cancelled'});
  await insert(29,{snapshot:doc,type:'maintenance'});
  await insert(30,{tenant:other,snapshot:doc});
  await insert(31,{snapshot:{...paper,signed_agreement_path:path}});
  await db.query("INSERT INTO storage.objects VALUES ('security-signed-agreements',$1)",[path]);
  await db.query("INSERT INTO security_monitoring_providers VALUES ($1,$2),($3,$4)",[id(40),org,id(41),other]);
  await db.query("INSERT INTO security_monitoring_accounts VALUES ($1,$2,$3,$4,'private-provider-id'),($5,$6,$7,$8,'cross-org')",[id(50),org,id(21),id(40),id(51),other,id(24),id(41)]);
  const actor=async n=>db.query("SELECT set_config('test.actor',$1,false)",[id(n)]);
  await actor(1);
  await db.exec('SET ROLE authenticated');
  const get=async tenant=>(await db.query('SELECT * FROM public.monitoring_documentation_readiness($1)',[tenant])).rows;
  const rows=await get(org);
  assert.deepEqual(rows.map(r=>r.contract_id),[21,22,23,24,25,26,27,31].map(id));
  assert.deepEqual(rows.map(r=>r.signature_evidence),['electronic_document_recorded','paper_attachment_recorded','paper_original_recorded','signature_only','missing','electronic_document_recorded','signature_only','paper_original_recorded']);
  assert.deepEqual(rows[0],{contract_id:id(21),contract_number:'SEC-21',signature_evidence:'electronic_document_recorded',customer_linked:true,property_recorded:true,term_recorded:true,activation_recorded:true,provider_linked:true,financing_recorded:true});
  assert.deepEqual(rows[3],{contract_id:id(24),contract_number:'SEC-24',signature_evidence:'signature_only',customer_linked:false,property_recorded:false,term_recorded:false,activation_recorded:false,provider_linked:false,financing_recorded:false});
  assert.equal(rows[5].property_recorded,true);
  assert.ok(!JSON.stringify(rows).includes('private address')&&!JSON.stringify(rows).includes('secret')&&!JSON.stringify(rows).includes(sign)&&!JSON.stringify(rows).includes(path));
  await assert.rejects(get(other),/Contract Management permission/);
  await actor(2);assert.equal((await get(org)).length,8);
  await actor(3);await assert.rejects(get(org),/Contract Management permission/);
  await actor(4);await assert.rejects(get(org),/Contract Management permission/);
  await actor(1);await db.query("SELECT set_config('test.jwt',$1,false)",['{"app_metadata":{"is_portal_user":true}}']);await assert.rejects(get(org),/Contract Management permission/);
  await db.exec('RESET ROLE');
  assert.equal((await db.query("SELECT has_function_privilege('anon','public.monitoring_documentation_readiness(uuid)','execute') AS can")).rows[0].can,false);
  console.log('Monitoring documentation readiness database regression passed');
} finally {await db.close();}
