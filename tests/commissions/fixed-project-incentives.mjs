import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
const id = n => '40000000-0000-4000-8000-' + String(n).padStart(12,'0');
const [org,other,admin,reviewer,otherAdmin,tech1,tech2,pm,order,project,legacyOrder,legacyProject] =
  Array.from({length:12}, (_,i) => id(i+1));
try {
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE SCHEMA auth; CREATE SCHEMA private;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
      $$SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    CREATE TABLE public.organizations(id uuid PRIMARY KEY);
    CREATE TABLE public.profiles(id uuid PRIMARY KEY, organization_id uuid, role text, is_active boolean, contact_id uuid, full_name text);
    CREATE TABLE public.sales_orders(id uuid PRIMARY KEY,organization_id uuid);
    CREATE TABLE public.projects(id uuid PRIMARY KEY,organization_id uuid,sales_order_id uuid,status text,actual_completion_date date,assigned_pm uuid);
    CREATE TABLE public.invoices(id uuid PRIMARY KEY,organization_id uuid,project_id uuid,status text,sales_order_id uuid);
    CREATE TABLE public.work_orders(id uuid PRIMARY KEY,organization_id uuid,project_id uuid);
    CREATE TABLE public.time_entries(id uuid PRIMARY KEY,organization_id uuid,work_order_id uuid,project_id uuid,
      technician_id uuid,status text,approved_by uuid,approved_at timestamptz,clock_out timestamptz,total_hours numeric);
    CREATE TABLE public.test_tune_bonus_calculations(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid,
      sales_order_id uuid, lead_technician_id uuid, project_manager_id uuid, status text, total_bonus_amount numeric,
      tech_bonus_amount numeric DEFAULT 0, pm_bonus_amount numeric DEFAULT 0, updated_at timestamptz DEFAULT now(),
      evaluation_date date DEFAULT CURRENT_DATE, created_at timestamptz DEFAULT now(),
      bonus_tier text CHECK(bonus_tier IN ('on_target','tier_1','tier_2','tier_3','over_target')));
    ALTER TABLE public.test_tune_bonus_calculations ENABLE ROW LEVEL SECURITY;
    GRANT SELECT,UPDATE,INSERT ON public.test_tune_bonus_calculations TO authenticated;
    CREATE POLICY test_legacy_api ON public.test_tune_bonus_calculations FOR ALL TO authenticated USING(true) WITH CHECK(true);
    CREATE TABLE public.commission_records(id uuid, employee_id uuid, organization_id uuid, role_type text, status text, approval_status text,
      created_at timestamptz, amount_earned numeric, amount_paid numeric);
    CREATE FUNCTION private.read_compensation_policy(uuid) RETURNS TABLE(sales boolean,incentives boolean,allowance_bps integer,revision bigint)
    LANGUAGE sql AS $$SELECT true,true,500,1::bigint$$;
  `);
  await db.query('INSERT INTO public.organizations VALUES($1),($2)',[org,other]);
  await db.query(`INSERT INTO public.profiles VALUES($1,$7,'admin',true,NULL,'Admin'),($2,$7,'production_manager',true,NULL,'Reviewer'),
    ($3,$8,'admin',true,NULL,'Other'),($4,$7,'tech',true,NULL,'Tech 1'),($5,$7,'tech',true,NULL,'Tech 2'),
    ($6,$7,'manager',true,NULL,'PM')`,[admin,reviewer,otherAdmin,tech1,tech2,pm,org,other]);
  await db.query('INSERT INTO public.sales_orders VALUES($1,$3),($2,$3)',[order,legacyOrder,org]);
  await db.query(`INSERT INTO public.projects VALUES($1,$3,$4,'complete',current_date-2,$6),($2,$3,$5,'complete',current_date-2,$6)`,
    [project,legacyProject,org,order,legacyOrder,pm]);
  await db.query(`INSERT INTO public.test_tune_bonus_calculations(organization_id,sales_order_id,status,total_bonus_amount,bonus_tier)
    VALUES($1,$2,'paid',100,'tier_1')`,[org,legacyOrder]);

  const migration = await readFile('supabase/migrations/20261203150000_compensation_program_fixed_incentives.sql','utf8');
  // Install the actual shared write guard over the minimal fixture schema.
  const core = await readFile('supabase/migrations/20261203130000_compensation_program_engine.sql','utf8');
  const guardStart=core.indexOf('CREATE FUNCTION private.guard_project_incentive');
  await db.exec('ALTER TABLE public.test_tune_bonus_calculations ADD COLUMN compensation_program_revision bigint');
  await db.exec(core.slice(guardStart,core.indexOf('CREATE OR REPLACE FUNCTION public.create_commission_records_for_invoice')));
  await db.exec(migration);
  await db.exec(await readFile('supabase/migrations/20261203154500_compensation_program_incentive_settlement.sql','utf8'));

  const call = (actor, sql, args = []) => db.transaction(async tx => {
    await tx.query("SELECT set_config('request.jwt.claim.sub',$1,true)",[actor]);
    await tx.exec('SET LOCAL ROLE authenticated');
    return (await tx.query(sql,args)).rows;
  });
  const rule = (actor,cents,delay,final,revision) => call(actor,
    'SELECT public.save_fixed_project_incentive_rule($1,$2,$3,$4)',[cents,delay,final,revision]);
  const shares = [
    {employee_id:tech1,assignment:'Technician',amount_cents:4000},
    {employee_id:tech2,assignment:'Technician',amount_cents:3500},
    {employee_id:pm,assignment:'Project manager',amount_cents:2500},
  ];
  const submit = (actor, pid, rows=shares, quality=true, revision=1) => call(actor,
    'SELECT public.submit_fixed_project_incentive($1,$2,$3,$4::jsonb) AS id',[pid,revision,quality,JSON.stringify(rows)]);
  await assert.rejects(rule(reviewer,10000,1,true,0),/administrator/);
  await rule(admin,10000,1,true,0);
  await assert.rejects(submit(otherAdmin,project),/authorization/);
  await assert.rejects(submit(admin,legacyProject),/already exists/);
  await assert.rejects(submit(admin,project,shares,false),/quality/);
  await assert.rejects(submit(admin,project),/Final payment/);
  await db.query("INSERT INTO public.invoices VALUES($1,$2,$3,'paid',NULL)",[id(15),org,project]);
  await assert.rejects(submit(admin,project),/native project hours/);
  await db.query(`INSERT INTO public.time_entries VALUES
    ($1,$4,NULL,$5,$6,'approved',$8,now(),now(),7),($2,$4,NULL,$5,$7,'approved',$8,now(),now(),5),
    ($3,$4,NULL,$5,$7,'pending',NULL,NULL,now(),9)`,[id(16),id(17),id(18),org,project,tech1,tech2,reviewer]);
  await db.query("INSERT INTO public.invoices VALUES($1,$2,NULL,'partial',$3)",[id(22),org,order]);
  await assert.rejects(submit(admin,project),/Final payment/);
  await db.query("UPDATE public.invoices SET status='paid' WHERE id=$1",[id(22)]);
  await assert.rejects(submit(admin,project,[shares[0],shares[0],shares[2]]),/full pool/);
  await assert.rejects(submit(admin,project,[shares[0],{...shares[1],employee_id:otherAdmin},shares[2]]),/recipient/);
  const [{id:award}] = await submit(admin,project);
  await assert.rejects(submit(admin,project),/already exists/);
  await rule(admin,11000,1,true,1);
  const before=await call(tech2,'SELECT public.get_compensation_earnings() AS data');
  assert.deepEqual(before[0].data.map(row=>[row.amount,row.status]),[[35,'provisional']]);
  await assert.rejects(call(admin,'SELECT public.approve_fixed_project_incentive($1)',[award]),/separate/);
  await assert.rejects(call(otherAdmin,'SELECT public.approve_fixed_project_incentive($1)',[award]),/separate/);
  await db.query("UPDATE public.projects SET status='active' WHERE id=$1",[project]);
  await assert.rejects(call(reviewer,'SELECT public.approve_fixed_project_incentive($1)',[award]),/completion changed/);
  await db.query("UPDATE public.projects SET status='complete' WHERE id=$1",[project]);
  await db.query("UPDATE public.invoices SET status='partial' WHERE project_id=$1",[project]);
  await assert.rejects(call(reviewer,'SELECT public.approve_fixed_project_incentive($1)',[award]),/Final payment/);
  await db.query("UPDATE public.invoices SET status='paid' WHERE project_id=$1",[project]);
  await call(reviewer,'SELECT public.approve_fixed_project_incentive($1)',[award]);
  assert.equal((await call(tech2,'SELECT public.get_compensation_earnings() AS data'))[0].data[0].status,'approved');
  assert.equal((await call(otherAdmin,'SELECT public.get_compensation_earnings() AS data'))[0].data.length,0);
  assert.equal(Number((await db.query('SELECT sum(amount_cents) AS cents FROM private.fixed_incentive_allocations')).rows[0].cents),10000);
  await assert.rejects(db.query("UPDATE public.test_tune_bonus_calculations SET total_bonus_amount=200 WHERE id=$1",[award]),/immutable|adjustment/);
  await db.query(`INSERT INTO public.commission_records VALUES
    ($1,$3,$4,'sales_projects','ready_to_pay','approved',now(),100,20),
    ($2,$3,$4,'sales_projects','paid','approved',now(),100,100)`,[id(24),id(25),tech2,org]);
  const payroll=await call(admin,'SELECT public.get_compensation_payroll_review() AS data');
  assert.deepEqual(payroll[0].data.find(row=>row.id===tech2),
    {id:tech2,full_name:'Tech 2',sales_due:80,incentives:35});
  await db.query("UPDATE public.commission_records SET amount_paid=100,status='paid' WHERE id=$1",[id(24)]);
  const refreshed=await call(admin,'SELECT public.get_compensation_payroll_review() AS data');
  assert.deepEqual(refreshed[0].data.find(row=>row.id===tech2),{id:tech2,full_name:'Tech 2',sales_due:0,incentives:35});
  assert.deepEqual((await call(otherAdmin,'SELECT public.get_compensation_payroll_review() AS data'))[0].data,[]);
  await assert.rejects(call(tech2,'SELECT public.get_compensation_payroll_review()'),/reviewer required/);
  await db.exec(await readFile('supabase/migrations/20261203160000_compensation_program_payroll_awards.sql','utf8'));
  const listed=await call(admin,'SELECT public.get_fixed_incentive_payroll_awards() AS data');
  assert.equal(listed[0].data[0].amount_cents,10000);
  assert.equal(listed[0].data[0].recipients.length,3);
  assert.deepEqual((await call(otherAdmin,'SELECT public.get_fixed_incentive_payroll_awards() AS data'))[0].data,[]);
  await assert.rejects(call(tech2,'SELECT public.get_fixed_incentive_payroll_awards()'),/reviewer required/);
  const settle=(actor,ref='PAY-123',cents=10000)=>call(actor,'SELECT public.record_fixed_incentive_payroll($1,$2,$3)',[award,ref,cents]);
  await assert.rejects(settle(tech2),/reviewer required/);
  await assert.rejects(settle(otherAdmin),/not found/);
  await assert.rejects(settle(admin,'',10000),/reference required/);
  await assert.rejects(settle(admin,'PAY-123',9999),/amount mismatch/);
  await assert.rejects(db.query("UPDATE public.test_tune_bonus_calculations SET status='paid' WHERE id=$1",[award]),/payroll record required/);
  await settle(admin);
  assert.deepEqual((await call(admin,'SELECT public.get_fixed_incentive_payroll_awards() AS data'))[0].data,[]);
  await assert.rejects(settle(admin),/not awaiting payroll/);
  assert.equal((await call(tech2,'SELECT public.get_compensation_earnings() AS data'))[0].data.find(row=>row.id===award).paid,35);
  assert.deepEqual((await call(admin,'SELECT public.get_compensation_payroll_review() AS data'))[0].data,[]);
  assert.equal((await db.query('SELECT payroll_reference FROM private.fixed_incentive_settlements')).rows[0].payroll_reference,'PAY-123');
  console.log('PASS: approved labor, payment and quality gates, full multi-employee allocation, separate review and legacy deduplication');
} finally {
  await db.close();
}
