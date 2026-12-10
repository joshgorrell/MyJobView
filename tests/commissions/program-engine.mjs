import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
const id = n => '20000000-0000-4000-8000-' + String(n).padStart(12, '0');
const [dealer, foreign, newDealer, admin, otherAdmin, employee, pm, foreignRep, existingOrder, oldProject,
  oldInvoice, order, project, invoice, projectBonus, paidBonus] = Array.from({length:16}, (_,i) => id(i+1));
const migrations = new URL('../../supabase/migrations/', import.meta.url);
const apply = async name => db.exec(await readFile(new URL(name,migrations),'utf8'));

try {
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA auth; CREATE SCHEMA private;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
      $$SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    GRANT USAGE ON SCHEMA auth TO authenticated;
    CREATE TABLE public.organizations(id uuid PRIMARY KEY,timezone text DEFAULT 'UTC');
    CREATE TABLE public.profiles(id uuid PRIMARY KEY, organization_id uuid, role text, is_active boolean, contact_id uuid, full_name text);
    CREATE TABLE public.sales_orders(id uuid PRIMARY KEY, organization_id uuid, sales_rep_id uuid, created_by uuid,
      pm_allocation_percentage numeric, total_estimated_labor_hours numeric, pm_labor_allocation_hours numeric,
      field_labor_target_hours numeric, booked_at timestamptz, contract_total numeric, status text DEFAULT 'active');
    CREATE TABLE public.projects(id uuid PRIMARY KEY, organization_id uuid, sales_order_id uuid, assigned_pm uuid, salesperson_id uuid);
    CREATE TABLE public.invoices(id uuid PRIMARY KEY, organization_id uuid, project_id uuid, total numeric,
      amount_paid numeric, subtotal numeric, fee numeric, status text NOT NULL DEFAULT 'submitted', sales_order_id uuid);
    CREATE TABLE public.payments(id uuid PRIMARY KEY, organization_id uuid, invoice_id uuid);
    CREATE TABLE public.commission_records(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid, employee_id uuid,
      project_id uuid, invoice_id uuid, role_type text, basis_type text, basis_amount numeric, commission_rate numeric,
      total_potential_commission numeric, amount_collected numeric, amount_earned numeric, amount_paid numeric,
      status text, approval_status text DEFAULT 'pending_approval', created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now());
    CREATE TABLE public.company_commission_settings(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid,
      commission_basis text, default_sales_projects_rate numeric, default_pm_rate numeric, default_service_sales_rate numeric DEFAULT 3, updated_at timestamptz DEFAULT now());
    CREATE TABLE public.employee_commission_config(employee_id uuid PRIMARY KEY, organization_id uuid,
      eligible_for_commissions boolean, custom_sales_projects_rate numeric, custom_pm_rate numeric, custom_service_sales_rate numeric);
    CREATE TABLE public.invoice_staff_assignments(invoice_id uuid PRIMARY KEY, invoice_kind text, sales_rep_id uuid);
    CREATE TABLE public.compensation_program_drafts(organization_id uuid);
    GRANT INSERT,UPDATE ON public.compensation_program_drafts TO authenticated;
    CREATE TABLE public.test_tune_bonus_calculations(id uuid PRIMARY KEY, organization_id uuid, sales_order_id uuid,
      lead_technician_id uuid, project_manager_id uuid, status text, total_bonus_amount numeric, tech_bonus_amount numeric,
      pm_bonus_amount numeric, evaluation_date timestamptz DEFAULT now());
    CREATE FUNCTION public.publish_compensation_program_preview(timestamptz) RETURNS void LANGUAGE sql AS $$SELECT$$;
    CREATE FUNCTION public.set_company_pm_allocation(numeric,date,text) RETURNS numeric LANGUAGE sql AS $$SELECT 5::numeric$$;
    CREATE FUNCTION private.company_pm_percentage(uuid,date) RETURNS numeric LANGUAGE sql AS $$SELECT 5::numeric$$;
    CREATE FUNCTION public.commissionable_invoice_amount(public.invoices) RETURNS numeric LANGUAGE sql AS
      $$SELECT $1.subtotal - $1.fee$$;
  `);
  await db.query('INSERT INTO public.organizations VALUES ($1),($2)',[dealer,foreign]);
  await db.query(`INSERT INTO public.profiles VALUES ($1,$6,'admin',true,NULL,'Admin'),
    ($2,$7,'admin',true,NULL,'Other admin'),($3,$6,'sales',true,NULL,'Salesperson'),
    ($4,$6,'tech',true,NULL,'Project manager'),($5,$7,'sales',true,NULL,'Foreign rep')`,
    [admin,otherAdmin,employee,pm,foreignRep,dealer,foreign]);
  await db.query('INSERT INTO public.sales_orders(id,organization_id,sales_rep_id,created_by,pm_allocation_percentage,total_estimated_labor_hours,pm_labor_allocation_hours,field_labor_target_hours) VALUES ($1,$2,$3,$3,5,100,5,95)',[existingOrder,dealer,employee]);
  await db.query('INSERT INTO public.projects VALUES ($1,$2,$3,$4,$5)',[oldProject,dealer,existingOrder,pm,employee]);
  await db.query('INSERT INTO public.invoices(id,organization_id,project_id,total,amount_paid,subtotal,fee) VALUES ($1,$2,$3,1100,1100,1025,25)',[oldInvoice,dealer,oldProject]);
  await db.query(`INSERT INTO public.commission_records(organization_id,employee_id,project_id,invoice_id,role_type,basis_type,
    basis_amount,commission_rate,total_potential_commission,amount_collected,amount_earned,amount_paid,status,approval_status)
    VALUES($1,$2,$3,$4,'sales_projects','gross',1000,6,60,1100,60,60,'paid','approved')`,[dealer,employee,oldProject,oldInvoice]);
  await db.query("INSERT INTO public.test_tune_bonus_calculations VALUES($1,$2,$3,$4,$5,'paid',100,75,25,now())",
    [paidBonus,dealer,existingOrder,employee,pm]);

  await apply('20261202122500_compensation_current_program_settings.sql');
  await apply('20261202130000_protect_paid_commission_reconciliation.sql');
  await apply('20261203130000_compensation_program_engine.sql');
  await db.exec(`
    CREATE TRIGGER invoice_create AFTER INSERT ON public.invoices FOR EACH ROW EXECUTE FUNCTION public.create_commission_records_for_invoice();
    CREATE TRIGGER invoice_reconcile AFTER UPDATE OF amount_paid,total ON public.invoices FOR EACH ROW
      EXECUTE FUNCTION private.security_invoice_commission_update();
    CREATE TRIGGER order_pm BEFORE INSERT OR UPDATE OF pm_allocation_percentage ON public.sales_orders FOR EACH ROW
      EXECUTE FUNCTION public.snapshot_order_pm_allocation();
  `);
  const as = async (actor, query, args = []) => db.transaction(async tx => {
    await tx.query("SELECT set_config('request.jwt.claim.sub',$1,true)",[actor]);
    await tx.exec('SET LOCAL ROLE authenticated');
    return (await tx.query(query,args)).rows;
  });
  const settings = async actor => (await as(actor,'SELECT public.get_compensation_program_settings() AS data'))[0].data;
  const save = (actor,sales,incentives,bps,revision) => as(actor,
    'SELECT public.save_compensation_program_settings($1,$2,$3,$4)',[sales,incentives,bps,revision]);

  assert.deepEqual(await settings(admin), {sales:true,incentives:true,allowance_bps:500,revision:0});
  await db.query('INSERT INTO public.organizations VALUES($1)',[newDealer]);
  assert.equal((await db.query('SELECT incentives FROM private.read_compensation_policy($1)',[newDealer])).rows[0].incentives,false);
  await assert.rejects(settings(employee),/administrator/);
  await save(admin,false,false,1000,0);
  await assert.rejects(save(admin,true,true,1000,0),/reload/);
  await assert.rejects(save(employee,true,true,1000,1),/administrator/);
  assert.equal((await settings(otherAdmin)).revision,0);
  await db.query('INSERT INTO public.sales_orders(id,organization_id,sales_rep_id,created_by,total_estimated_labor_hours) VALUES($1,$2,$3,$3,100)',[order,dealer,employee]);
  assert.equal(Number((await db.query('SELECT pm_allocation_percentage FROM public.sales_orders WHERE id=$1',[order])).rows[0].pm_allocation_percentage),10);
  assert.equal(Number((await db.query('SELECT pm_allocation_percentage FROM public.sales_orders WHERE id=$1',[existingOrder])).rows[0].pm_allocation_percentage),5);
  await db.query('INSERT INTO public.projects VALUES ($1,$2,$3,$4,$5)',[project,dealer,order,pm,employee]);
  await db.query("INSERT INTO public.company_commission_settings(organization_id,commission_basis,default_sales_projects_rate,default_pm_rate) VALUES($1,'gross',6,2),($2,'gross',45,45)",[dealer,foreign]);
  const postInvoice = (invoiceId,projectId=project) => db.query('INSERT INTO public.invoices(id,organization_id,project_id,total,amount_paid,subtotal,fee) VALUES($1,$2,$3,1100,550,1025,25)',[invoiceId,dealer,projectId]);
  await postInvoice(id(21));
  assert.equal((await db.query('SELECT count(*)::int AS n FROM public.commission_records')).rows[0].n,1);
  const addBonus = bonusId => db.query(`INSERT INTO public.test_tune_bonus_calculations
    VALUES($1,$2,$3,$4,$5,'provisional',100,75,25,now(),NULL) RETURNING id`,[bonusId,dealer,order,employee,pm]);
  assert.equal((await addBonus(projectBonus)).rows.length,0);
  await as(admin,'SELECT public.set_project_pm_allowance($1,0,$2,10)',[order,'Approved scope']);
  const [allowance]= (await db.query('SELECT pm_allocation_percentage,field_labor_target_hours FROM public.sales_orders WHERE id=$1',[order])).rows;
  assert.equal(Number(allowance.pm_allocation_percentage),0);
  assert.equal(Number(allowance.field_labor_target_hours),100);
  await assert.rejects(as(otherAdmin,'SELECT public.set_project_pm_allowance($1,0,$2,10)',[order,'Other tenant']),/administrator/);
  await assert.rejects(as(admin,'SELECT public.set_project_pm_allowance($1,0,$2,5)',[existingOrder,'Paid project']),/locked/);
  await save(admin,true,true,1200,1);

  await db.query("INSERT INTO public.invoices(id,organization_id,project_id,total,amount_paid,subtotal,fee,status) VALUES($1,$2,$3,1100,550,1025,25,'draft')",[invoice,dealer,project]);
  assert.equal((await db.query('SELECT id FROM public.commission_records WHERE invoice_id=$1',[invoice])).rows.length,0);
  await db.query("UPDATE public.invoices SET status='submitted' WHERE id=$1",[invoice]);
  await db.query("UPDATE public.invoices SET status='sent' WHERE id=$1",[invoice]);
  let awards=(await db.query('SELECT * FROM public.commission_records WHERE invoice_id=$1',[invoice])).rows;
  assert.equal(awards.length,1,'configured sales do not issue a second PM commission');
  assert.equal(awards[0].employee_id,employee);
  assert.equal(Number(awards[0].basis_amount),1000);
  assert.equal(Number(awards[0].commission_rate),6);
  assert.equal(Number(awards[0].amount_earned),30);
  assert.equal(Number(awards[0].compensation_program_revision),2);
  await save(admin,false,false,1200,2);
  await db.query('UPDATE public.invoices SET amount_paid=275 WHERE id=$1',[invoice]);
  awards=(await db.query('SELECT * FROM public.commission_records WHERE invoice_id=$1',[invoice])).rows;
  assert.equal(Number(awards[0].amount_earned),15,'existing accrual reconciles after switch-off');
  await db.query('UPDATE public.invoices SET amount_paid=0 WHERE id=$1',[oldInvoice]);
  assert.equal(Number((await db.query('SELECT amount_earned FROM public.commission_records WHERE invoice_id=$1',[oldInvoice])).rows[0].amount_earned),60);
  await assert.rejects(db.query("UPDATE public.test_tune_bonus_calculations SET status='provisional' WHERE id=$1",[paidBonus]),/adjustment/);

  await save(admin,true,true,1200,3);
  assert.equal((await addBonus(projectBonus)).rows.length,1);
  assert.equal((await addBonus(id(22))).rows.length,0,'retry cannot create a duplicate');
  assert.equal(Number((await db.query('SELECT compensation_program_revision FROM public.test_tune_bonus_calculations WHERE id=$1',[projectBonus])).rows[0].compensation_program_revision),4);
  const earns = actor => as(actor,'SELECT public.get_compensation_earnings() AS data').then(rows => rows[0].data);
  assert.equal((await earns(otherAdmin)).length,0);
  assert.ok((await earns(employee)).every(row => row.employee_id===employee));
  assert.ok((await earns(admin)).some(row => row.program==='project_incentive' && row.status==='paid'));
  await assert.rejects(as(employee,'SELECT public.get_compensation_earnings($1)',[pm]),/Employee access/);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM public.compensation_program_audit')).rows[0].n,4);
  await apply('20261203140000_compensation_program_sales_qualification.sql');
  const [boundaries]=(await db.query(`SELECT
    private.compensation_month_end($1,'2026-07-01 00:00Z') AS june,
    private.compensation_fiscal_start('2026-06-30') AS prior_fiscal,
    private.compensation_fiscal_start('2026-07-31') AS current_fiscal`,[dealer])).rows;
  assert.equal(new Date(boundaries.june).toISOString().slice(0,10),'2026-06-30');
  assert.equal(new Date(boundaries.prior_fiscal).toISOString().slice(0,10),'2025-07-01');
  assert.equal(new Date(boundaries.current_fiscal).toISOString().slice(0,10),'2026-07-01');

  const getGoal = async (actor,target) => (await as(actor,'SELECT public.get_sales_qualification($1) AS data',[target]))[0].data;
  const pre = await getGoal(admin,employee);
  assert.equal(pre.goal,null);
  await db.query("UPDATE public.sales_orders SET booked_at=$1::date,contract_total=15000 WHERE id=$2",[pre.fiscalStart,order]);
  await db.query("UPDATE public.sales_orders SET booked_at=($1::date+1),contract_total=90000 WHERE id=$2",[pre.period,existingOrder]);
  const makeStandalone = async (invoiceId,kind,rep=employee) => {
    await db.query(`INSERT INTO public.invoices(id,organization_id,total,amount_paid,subtotal,fee,status)
      VALUES($1,$2,1100,550,1025,25,'draft')`,[invoiceId,dealer]);
    await db.query('INSERT INTO public.invoice_staff_assignments VALUES($1,$2,$3)',[invoiceId,kind,rep]);
    await db.query("UPDATE public.invoices SET status='submitted' WHERE id=$1",[invoiceId]);
    return (await db.query('SELECT * FROM public.commission_records WHERE invoice_id=$1',[invoiceId])).rows;
  };
  assert.deepEqual(await makeStandalone(id(31),'service'),[]);
  assert.deepEqual(await makeStandalone(id(32),'retail'),[]);
  assert.deepEqual(await makeStandalone(id(33),'retail',foreignRep),[]);
  await assert.rejects(as(otherAdmin,'SELECT public.save_service_sales_goal($1,$2,20000)',[employee,pre.period]),/employee access/);
  await assert.rejects(as(admin,'SELECT public.save_service_sales_goal($1,$2,0)',[employee,pre.period]),/positive goal/);
  await as(admin,'SELECT public.save_service_sales_goal($1,$2,20000)',[employee,pre.period]);
  await assert.rejects(as(admin,'SELECT public.save_service_sales_goal($1,$2,25000)',[employee,pre.period]),/duplicate key/);
  const qualification = await getGoal(employee,employee);
  assert.equal(qualification.booked,15000);
  assert.equal(qualification.goal,20000);
  await db.query('UPDATE public.sales_orders SET contract_total=5 WHERE id=$1',[order]);
  assert.equal((await getGoal(admin,employee)).booked,15000,'approved bookings are snapshotted');
  await db.exec(`ALTER TABLE public.test_tune_bonus_calculations ADD COLUMN bonus_tier text DEFAULT 'tier_1';
    CREATE TABLE private.fixed_incentive_allocations(calculation_id uuid,employee_id uuid,assignment text,amount_cents integer);
    CREATE TABLE private.fixed_incentive_evidence(calculation_id uuid,organization_id uuid);`);
  await apply('20261203161500_compensation_program_missed_earnings.sql');
  const [service] = await makeStandalone(id(34),'service');
  assert.equal(service.role_type,'service_sales');
  assert.equal(Number(service.commission_rate),2.25);
  assert.equal(Number(service.basis_amount),1000);
  assert.equal(Number(service.amount_earned),11.25);
  assert.equal(Number(service.service_unqualified_rate),3);
  const missed=(await earns(employee)).find(row=>row.id===service.id);
  assert.equal(Number(missed.missed_potential),7.5);
  assert.equal(Number(missed.amount),11.25);
  assert.equal((await earns(otherAdmin)).length,0);
  assert.equal((await earns(employee)).find(row=>row.program==='sale' && row.status==='paid').missed_potential,null);
  assert.equal(Number(service.service_qualification_booked),15000);
  await as(admin,'SELECT public.save_compensation_retail_rate(6,NULL)');
  const [retail] = await makeStandalone(id(35),'retail');
  assert.equal(retail.standalone_invoice_kind,'retail');
  assert.equal(Number(retail.amount_earned),30);
  await as(admin,'SELECT public.save_compensation_retail_rate(7,6)');
  assert.equal(Number((await db.query('SELECT commission_rate FROM public.commission_records WHERE invoice_id=$1',[id(35)])).rows[0].commission_rate),6);
  // Employee setup must affect future awards without rewriting earned history.
  await db.query("INSERT INTO public.employee_commission_config(employee_id,organization_id,eligible_for_commissions,custom_sales_projects_rate,custom_service_sales_rate) VALUES($1,$2,false,8,3)",[employee,dealer]);
  assert.deepEqual(await makeStandalone(id(37),'retail'),[]);
  assert.deepEqual(await makeStandalone(id(38),'service'),[]);
  await postInvoice(id(39));
  assert.deepEqual((await db.query('SELECT id FROM public.commission_records WHERE invoice_id=$1',[id(39)])).rows,[]);
  await db.query("UPDATE public.employee_commission_config SET eligible_for_commissions=true WHERE employee_id=$1",[employee]);
  await postInvoice(id(40));
  const [custom]=(await db.query('SELECT * FROM public.commission_records WHERE invoice_id=$1',[id(40)])).rows;
  assert.equal(Number(custom.commission_rate),8);
  assert.equal(Number(custom.amount_earned),40);
  const [enabledRetail]=await makeStandalone(id(41),'retail');
  assert.equal(Number(enabledRetail.commission_rate),7);
  assert.equal(Number((await db.query('SELECT commission_rate FROM public.commission_records WHERE invoice_id=$1',[invoice])).rows[0].commission_rate),6);
  await db.exec(`ALTER TABLE public.company_commission_settings ADD COLUMN default_design_rate numeric DEFAULT 1;
    ALTER TABLE public.employee_commission_config ADD COLUMN custom_design_rate numeric, ADD COLUMN design_credit_mode text DEFAULT 'auto';
    CREATE TABLE public.proposals(id uuid PRIMARY KEY, organization_id uuid, parent_proposal_id uuid, status text, sales_order_id uuid, total numeric, tax_amount numeric, credit_card_fee_amount numeric);`);
  await apply('20261203200000_proposal_designer_assignment.sql');
  await apply('20261203210000_proposal_design_commission.sql');
  const proposal = id(60), revision = id(61);
  await db.query("INSERT INTO public.proposals(id,organization_id,status,sales_order_id,total,tax_amount,credit_card_fee_amount,designer_id) VALUES($1,$2,'designing',$3,1125,100,25,$4)",[proposal,dealer,order,employee]);
  await db.query("UPDATE public.proposals SET status='approved' WHERE id=$1",[proposal]);
  const designRows=async()=> (await db.query("SELECT * FROM public.commission_records WHERE role_type='design'")).rows;
  let design=await designRows();
  assert.equal(design.length,1);
  assert.equal(design[0].employee_id,employee);
  assert.equal(Number(design[0].amount_earned),10);
  assert.equal(design[0].status,'ready_to_pay');
  await db.query("UPDATE public.proposals SET status='approved' WHERE id=$1",[proposal]);
  await db.query("INSERT INTO public.proposals(id,organization_id,parent_proposal_id,status,sales_order_id,total,tax_amount,credit_card_fee_amount,designer_id) VALUES($1,$2,$3,'designing',$4,1125,100,25,$5)",[revision,dealer,proposal,order,employee]);
  await db.query("UPDATE public.proposals SET status='approved' WHERE id=$1",[revision]);
  assert.equal((await designRows()).length,1);
  await assert.rejects(db.query("INSERT INTO public.proposals(id,organization_id,status,designer_id) VALUES($1,$2,'designing',$3)",[id(62),dealer,foreignRep]),/active employee/);
  await save(admin,false,true,1200,4);
  assert.deepEqual(await makeStandalone(id(36),'retail'),[]);
  console.log('PASS: fiscal boundary, approved service qualification, net retail and service accrual, and historical rate integrity');
  await apply('20261204170000_sales_compensation_order_linked_invoices.sql');
  await db.query("UPDATE public.compensation_current_program_settings SET sales_commissions_enabled=true WHERE organization_id=$1",[dealer]);
  const postOrderInvoice = async (invoiceId, orderId, projectId=null) => {
    await db.query(`INSERT INTO public.invoices(id,organization_id,project_id,sales_order_id,total,amount_paid,subtotal,fee,status)
      VALUES($1,$2,$3,$4,660,330,625,25,'draft')`,[invoiceId,dealer,projectId,orderId]);
    assert.equal((await db.query('SELECT count(*)::int n FROM public.commission_records WHERE invoice_id=$1',[invoiceId])).rows[0].n,0);
    await db.query("UPDATE public.invoices SET status='submitted' WHERE id=$1",[invoiceId]);
    return (await db.query('SELECT * FROM public.commission_records WHERE invoice_id=$1',[invoiceId])).rows;
  };
  const [changeOrderAward]=await postOrderInvoice(id(51),order);
  assert.equal(changeOrderAward.project_id,project);
  assert.equal(changeOrderAward.employee_id,employee);
  assert.equal(Number(changeOrderAward.commission_rate),8);
  assert.equal(Number(changeOrderAward.amount_earned),24);
  await db.query("UPDATE public.invoices SET status='sent' WHERE id=$1",[id(51)]);
  assert.equal((await db.query('SELECT count(*)::int n FROM public.commission_records WHERE invoice_id=$1',[id(51)])).rows[0].n,1);
  assert.deepEqual(await postOrderInvoice(id(52),order,oldProject),[]);
  await db.query('INSERT INTO public.projects VALUES($1,$2,$3,$4,$5)',[id(53),dealer,order,pm,employee]);
  assert.deepEqual(await postOrderInvoice(id(54),order),[]);
  await db.query('INSERT INTO public.sales_orders(id,organization_id,sales_rep_id) VALUES($1,$2,$3)',[id(55),foreign,foreignRep]);
  await db.query('INSERT INTO public.projects VALUES($1,$2,$3,$4,$5)',[id(56),foreign,id(55),null,foreignRep]);
  assert.deepEqual(await postOrderInvoice(id(57),id(55)),[]);
  console.log('PASS: order-linked progress invoice posting, retry, conflicting attribution, ambiguity and tenant isolation');
  console.log('PASS: current settings, tenant-specific rates, payment and history integrity, PM overrides, bonus deduplication, and employee earnings');
} finally {
  await db.close();
}
