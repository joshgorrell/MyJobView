import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
const db=new PGlite();
try {
 await db.exec(`
 CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
 CREATE SCHEMA auth; CREATE SCHEMA private;
 CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT '00000000-0000-0000-0000-000000000002'::uuid $$;
 CREATE FUNCTION private.security_staff_access(uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT $1='00000000-0000-0000-0000-000000000001'::uuid $$;
 CREATE TABLE organizations(id uuid PRIMARY KEY);
 CREATE TABLE profiles(id uuid PRIMARY KEY,organization_id uuid,role text,is_active boolean);
 CREATE TABLE security_contracts(id uuid PRIMARY KEY,organization_id uuid,status text,agreement_type text,monthly_price numeric,mail_invoice_fee numeric);
 CREATE TABLE security_monitoring_rate_proposals(id uuid PRIMARY KEY,organization_id uuid,contract_id uuid,effective_date date,original_monthly_cents integer);
 CREATE TABLE security_monitoring_rate_reviews(id uuid PRIMARY KEY,proposal_id uuid,organization_id uuid,decision text,notice_required boolean,earliest_allowed_date date,prepaid_through date,notice_delivered_on date,created_at timestamptz);
 CREATE TABLE security_monitoring_rate_notice_drafts(proposal_id uuid,organization_id uuid,subject text,introduction text,closing text,individual_message text,updated_at timestamptz);
 `);
 await db.exec(readFileSync(new URL('../../supabase/migrations/20261211162000_monitoring_rate_approvals.sql',import.meta.url),'utf8'));
 await db.exec(`ALTER TABLE security_contracts ADD COLUMN subscription_id uuid;
 CREATE TABLE recurring_subscriptions(id uuid,organization_id uuid,next_billing_date date,calendar_billing_months smallint);`);
 await db.exec(readFileSync(new URL('../../supabase/migrations/20261211200000_monitoring_rate_schedule_readiness.sql',import.meta.url),'utf8'));
 await db.exec(`ALTER TABLE security_contracts ADD COLUMN contact_id uuid;
 CREATE TABLE invoices(id uuid,organization_id uuid,contact_id uuid,status text);
 CREATE TABLE recurring_invoices(company_id uuid,subscription_id uuid,invoice_id uuid,billing_period_end date);
 CREATE TABLE security_billing_cycles(organization_id uuid,contract_id uuid,invoice_id uuid,period_end date);`);
 await db.exec(readFileSync(new URL('../../supabase/migrations/20261211203000_monitoring_rate_readiness_revalidation.sql',import.meta.url),'utf8'));
 await db.exec(`ALTER TABLE recurring_subscriptions ADD PRIMARY KEY(id), ADD COLUMN contact_id uuid, ADD COLUMN status text, ADD COLUMN auto_invoice boolean, ADD COLUMN custom_amount numeric(10,2);
 ALTER TABLE security_monitoring_rate_proposals ADD COLUMN proposed_monthly_cents integer;
 CREATE TABLE subscription_line_items(subscription_id uuid);`);
 await db.exec(readFileSync(new URL('../../supabase/migrations/20261211210000_monitoring_rate_atomic_application.sql',import.meta.url),'utf8'));
 await db.exec(`ALTER TABLE security_monitoring_rate_proposals ADD COLUMN request_id uuid, ADD COLUMN created_by uuid, ALTER COLUMN id SET DEFAULT gen_random_uuid();
 ALTER TABLE security_monitoring_rate_reviews ADD COLUMN reviewer_id uuid, ADD COLUMN evidence text, ALTER COLUMN id SET DEFAULT gen_random_uuid(), ALTER COLUMN created_at SET DEFAULT now();`);
 await db.exec(readFileSync(new URL('../../supabase/migrations/20261211213000_monitoring_rate_application_history.sql',import.meta.url),'utf8'));
 const id=n=>'00000000-0000-0000-0000-'+String(n).padStart(12,'0');
 const org=id(1),admin=id(2),contract=id(3),first=id(4),second=id(5);
 await db.exec(`INSERT INTO organizations VALUES ('${org}'); INSERT INTO profiles VALUES ('${admin}','${org}','admin',true);
 INSERT INTO security_contracts(id,organization_id,status,agreement_type,monthly_price,mail_invoice_fee) VALUES ('${contract}','${org}','active','monitoring',30,0);`);
 for(const [p,r] of [[first,id(6)],[second,id(7)]]) {
 await db.query("INSERT INTO security_monitoring_rate_proposals(id,organization_id,contract_id,effective_date,original_monthly_cents) VALUES ($1,$2,$3,CURRENT_DATE+30,3000)",[p,org,contract]);
 await db.query("INSERT INTO security_monitoring_rate_reviews VALUES ($1,$2,$3,'reviewed',false,CURRENT_DATE+1,CURRENT_DATE,NULL,now())",[r,p,org]);
 }
 const approve=ids=>db.query('SELECT public.approve_monitoring_rate_proposals($1,$2::uuid[]) AS count',[org,ids]);
 await assert.rejects(approve([first,second]),/already has an authorized/);
 assert.equal((await db.query('SELECT count(*)::int AS n FROM security_monitoring_rate_approvals')).rows[0].n,0);
 assert.equal((await approve([first])).rows[0].count,1);
 await assert.rejects(approve([second]),/already has an authorized/);
 await assert.rejects(db.query('SELECT public.cancel_monitoring_rate_approval($1,$2,$3)',[org,first,'']),/reason required/);
 await db.query('SELECT public.cancel_monitoring_rate_approval($1,$2,$3)',[org,first,'Customer requested delay']);
 assert.equal((await approve([second])).rows[0].count,1);
 assert.equal((await db.query('SELECT count(*)::int AS n FROM security_monitoring_rate_approvals WHERE cancelled_at IS NOT NULL')).rows[0].n,1);
 const readiness=async()=>(await db.query('SELECT * FROM public.monitoring_rate_schedule_readiness($1)',[org])).rows;
 assert.equal((await readiness())[0].readiness,'schedule_unverified');
 await db.query("INSERT INTO recurring_subscriptions(id,organization_id,next_billing_date,calendar_billing_months) VALUES ($1,$2,CURRENT_DATE+10,3)",[id(8),org]);
 await db.query("UPDATE security_contracts SET subscription_id=$1 WHERE id=$2",[id(8),contract]);
 assert.equal((await readiness())[0].readiness,'awaiting_billing_boundary');
 await db.exec("UPDATE recurring_subscriptions SET next_billing_date=CURRENT_DATE+40");
 assert.equal((await readiness())[0].readiness,'awaiting_billing_date');
 await db.exec("UPDATE security_contracts SET monthly_price=31");
 assert.equal((await readiness())[0].readiness,'rate_changed');
 await db.exec("UPDATE security_contracts SET monthly_price=30");
 assert.equal((await readiness()).length,1);
 assert.equal((await readiness())[0].proposal_id,second);
 await db.query("UPDATE security_contracts SET contact_id=$1 WHERE id=$2",[id(9),contract]);
 await db.query("INSERT INTO invoices VALUES ($1,$2,$3,'submitted')",[id(10),org,id(9)]);
 await db.query("INSERT INTO recurring_invoices VALUES ($1,$2,$3,CURRENT_DATE+50)",[org,id(8),id(10)]);
 assert.equal((await readiness())[0].readiness,'issued_period_overlap');
 await db.exec("UPDATE invoices SET status='draft'");
 assert.equal((await readiness())[0].readiness,'awaiting_billing_date');
 await db.exec("UPDATE invoices SET status='paid'");
 await db.exec("UPDATE recurring_invoices SET billing_period_end=CURRENT_DATE+39");
 assert.equal((await readiness())[0].readiness,'awaiting_billing_date');
 await db.query("INSERT INTO security_billing_cycles VALUES ($1,$2,$3,CURRENT_DATE+40)",[org,contract,id(10)]);
 assert.equal((await readiness())[0].readiness,'issued_period_overlap');
 await db.exec("UPDATE invoices SET organization_id='00000000-0000-0000-0000-000000000099'");
 assert.equal((await readiness())[0].readiness,'awaiting_billing_date');
 for (const months of [1,3,12]) {
   await db.query("UPDATE recurring_subscriptions SET calendar_billing_months=$1",[months]);
   assert.equal((await readiness())[0].calendar_months,months);
 }
 await db.query("INSERT INTO security_monitoring_rate_reviews VALUES ($1,$2,$3,'ineligible',false,CURRENT_DATE+1,CURRENT_DATE,NULL,now()+interval '1 second')",[id(11),second,org]);
 assert.equal((await readiness())[0].readiness,'review_superseded');
 await db.query("UPDATE profiles SET role='employee' WHERE id=$1",[admin]);
 await assert.rejects(db.query('SELECT public.cancel_monitoring_rate_approval($1,$2,$3)',[org,second,'Unauthorized']),/admin access required/);
 assert.equal((await db.query('SELECT monthly_price::int AS price FROM security_contracts')).rows[0].price,30);
 // Separate approved contracts exercise actual subscription updates without touching signed prices.
 const apply=async (sub,period)=>(await db.query('SELECT private.apply_monitoring_rate_for_subscription($1,$2) AS amount',[sub,period])).rows[0].amount;
 const currentPeriod=(await db.query("SELECT date_trunc('month',now() AT TIME ZONE 'America/Chicago')::date::text AS date")).rows[0].date;
 for(const months of [1,3,12]) {
   const period=months===1?(await db.query("SELECT ($1::date-interval '1 month')::date::text AS date",[currentPeriod])).rows[0].date:currentPeriod;
   const sub=id(20+months), agreement=id(40+months), proposal=id(60+months), review=id(80+months);
   const original=30*months+5, revised=32*months+5;
   await db.query("INSERT INTO recurring_subscriptions(id,organization_id,next_billing_date,calendar_billing_months,contact_id,status,auto_invoice,custom_amount) VALUES ($1,$2,$3,$4,$5,'active',true,$6)",[sub,org,period,months,id(9),original]);
   await db.query("INSERT INTO security_contracts(id,organization_id,status,agreement_type,monthly_price,mail_invoice_fee,subscription_id,contact_id) VALUES ($1,$2,'active','monitoring',35,5,$3,$4)",[agreement,org,sub,id(9)]);
   await db.query("INSERT INTO security_monitoring_rate_proposals(id,organization_id,contract_id,effective_date,original_monthly_cents,proposed_monthly_cents) VALUES ($1,$2,$3,$4,3000,3200)",[proposal,org,agreement,period]);
   await db.query("INSERT INTO security_monitoring_rate_reviews VALUES ($1,$2,$3,'reviewed',false,$4::date-1,$4::date-1,NULL,now())",[review,proposal,org,period]);
   await db.query("INSERT INTO security_monitoring_rate_approvals(proposal_id,organization_id,review_id,approved_by) VALUES ($1,$2,$3,$4)",[proposal,org,review,admin]);
   // An already generated period (even draft) must block changes.
   await db.query("INSERT INTO recurring_invoices VALUES ($1,$2,$3,$4)",[org,sub,id(10),period]);
   assert.equal(Number(await apply(sub,period)),original);
   await db.query("DELETE FROM recurring_invoices WHERE subscription_id=$1",[sub]);
   await db.exec('BEGIN');
   assert.equal(Number(await apply(sub,period)),revised);
   await db.exec('ROLLBACK');
   assert.equal(Number((await db.query('SELECT custom_amount FROM recurring_subscriptions WHERE id=$1',[sub])).rows[0].custom_amount),original);
   assert.equal(Number(await apply(sub,period)),revised);
   assert.equal(Number(await apply(sub,period)),revised);
   assert.equal((await db.query('SELECT count(*)::int AS n FROM private.monitoring_rate_applications WHERE proposal_id=$1',[proposal])).rows[0].n,1);
   assert.equal(Number((await db.query('SELECT monthly_price FROM security_contracts WHERE id=$1',[agreement])).rows[0].monthly_price),35);
   const applied=async()=>(await db.query('SELECT * FROM public.monitoring_rate_application_history($1) WHERE contract_id=$2 ORDER BY period_start',[org,agreement])).rows;
   assert.equal((await applied())[0].current_monthly_cents,3200);
   assert.equal((await readiness()).find(row=>row.proposal_id===proposal).readiness,'applied');
   await db.query("UPDATE profiles SET role='admin' WHERE id=$1",[admin]);
   await assert.rejects(db.query('SELECT public.cancel_monitoring_rate_approval($1,$2,$3)',[org,proposal,'Attempt rollback']),/Applied rate changes cannot be cancelled/);
   if(months===1) {
     const future=(await db.query("SELECT (CURRENT_DATE+30)::text AS date")).rows[0].date;
     const request=id(150);
     const save=(original)=>db.query('SELECT public.save_monitoring_rate_proposals($1,$2,$3,$4::jsonb) AS n',[org,request,future,JSON.stringify([{id:agreement,originalMonthlyCents:original,proposedMonthlyCents:3400}])]);
     await assert.rejects(save(3000),/Rate changed or invalid/);
     assert.equal((await save(3200)).rows[0].n,1);
     const next=(await db.query('SELECT id FROM security_monitoring_rate_proposals WHERE request_id=$1',[request])).rows[0].id;
     await db.query("SELECT public.record_monitoring_rate_review($1,$2,'reviewed','Verified contract',false,NULL,CURRENT_DATE,CURRENT_DATE)",[org,next]);
     assert.equal((await approve([next])).rows[0].count,1);
     // Simulate crossing the approved effective date without waiting for a calendar month.
     await db.query("UPDATE security_monitoring_rate_proposals SET effective_date=$1 WHERE id=$2",[currentPeriod,next]);
     await db.query("UPDATE security_monitoring_rate_reviews SET earliest_allowed_date=$1::date-1,prepaid_through=$1::date-1 WHERE proposal_id=$2",[currentPeriod,next]);
     await db.query("UPDATE recurring_subscriptions SET next_billing_date=$1 WHERE id=$2",[currentPeriod,sub]);
     assert.equal(Number(await apply(sub,currentPeriod)),39);
     assert.equal((await applied()).length,2);
     assert.equal((await applied())[1].current_monthly_cents,3400);
     assert.equal(Number((await db.query('SELECT monthly_price FROM security_contracts WHERE id=$1',[agreement])).rows[0].monthly_price),35);
     await db.query("UPDATE security_contracts SET monthly_price=36 WHERE id=$1",[agreement]);
     assert.equal((await applied())[1].current_monthly_cents,null);
     await db.query("UPDATE security_contracts SET monthly_price=35 WHERE id=$1",[agreement]);
   }
  
 }
 assert.equal((await db.query("SELECT has_function_privilege('authenticated','private.apply_monitoring_rate_for_subscription(uuid,date)','EXECUTE') AS allowed")).rows[0].allowed,false);
 await assert.rejects(db.query('SELECT * FROM public.monitoring_rate_application_history($1)',[id(99)]),/Security staff access required/);
 assert.equal((await db.query("SELECT has_table_privilege('authenticated','private.monitoring_rate_applications','SELECT') AS allowed")).rows[0].allowed,false);
 console.log('Monitoring rate authorization database regression passed');
} finally { await db.close(); }
