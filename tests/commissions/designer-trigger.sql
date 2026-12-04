-- Run only in a disposable CI database; rollback all fixture objects.
BEGIN;
CREATE SCHEMA private;
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE TABLE public.proposals(id uuid PRIMARY KEY,parent_proposal_id uuid,organization_id uuid,status text,designer_id uuid,sales_order_id uuid,total numeric,tax_amount numeric,credit_card_fee_amount numeric);
CREATE TABLE public.profiles(id uuid,organization_id uuid,is_active boolean,contact_id uuid);
CREATE TABLE public.company_commission_settings(id uuid,organization_id uuid,updated_at timestamptz,commission_basis text,default_design_rate numeric);
CREATE TABLE public.employee_commission_config(employee_id uuid,organization_id uuid,eligible_for_commissions boolean,design_credit_mode text,custom_design_rate numeric);
CREATE TABLE public.commission_records(organization_id uuid,employee_id uuid,role_type text,basis_type text,basis_amount numeric,commission_rate numeric,total_potential_commission numeric,amount_collected numeric,amount_earned numeric,amount_paid numeric,status text,approval_status text,compensation_program_revision int);
CREATE FUNCTION private.read_compensation_policy(uuid) RETURNS TABLE(sales boolean,revision int) LANGUAGE sql AS $$ SELECT true,1 $$;
\ir ../../supabase/migrations/20261203210000_proposal_design_commission.sql
\ir ../../supabase/migrations/20261204123000_proposal_design_revision_ancestry.sql
INSERT INTO profiles VALUES ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000010',true,NULL);
INSERT INTO company_commission_settings VALUES ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000010',now(),'gross',1);
INSERT INTO proposals SELECT ('00000000-0000-0000-0000-'||lpad(i::text,12,'0'))::uuid, CASE WHEN i=100 THEN NULL ELSE ('00000000-0000-0000-0000-'||lpad((i-1)::text,12,'0'))::uuid END,'00000000-0000-0000-0000-000000000010','draft','00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000020',1100,90,10 FROM generate_series(100,102) i;
UPDATE proposals SET status='approved' WHERE id='00000000-0000-0000-0000-000000000102';
UPDATE proposals SET status='approved';
UPDATE proposals SET status='draft';
UPDATE proposals SET status='approved';
DO $test$ BEGIN
 IF (SELECT count(*) FROM commission_records)<>1 OR NOT EXISTS(SELECT 1 FROM commission_records WHERE amount_earned=10 AND basis_amount=1000 AND design_proposal_root_id='00000000-0000-0000-0000-000000000100' AND amount_paid=0 AND approval_status='pending_approval') THEN RAISE EXCEPTION 'incorrect or duplicate design accrual'; END IF;
END $test$;
INSERT INTO proposals SELECT '00000000-0000-0000-0000-000000000200',NULL,'00000000-0000-0000-0000-000000000011','draft',designer_id,sales_order_id,total,tax_amount,credit_card_fee_amount FROM proposals LIMIT 1;
UPDATE proposals SET status='approved' WHERE id='00000000-0000-0000-0000-000000000200';
DO $test$ BEGIN IF (SELECT count(*) FROM commission_records)<>1 THEN RAISE EXCEPTION 'cross-tenant designer accrued'; END IF; END $test$;
-- Simulate an award created by the original one-hop trigger.
UPDATE commission_records SET design_proposal_root_id='00000000-0000-0000-0000-000000000101',amount_paid=10,status='paid';
\ir ../../supabase/migrations/20261204130000_guard_historical_design_revision_awards.sql
UPDATE proposals SET status='draft' WHERE id='00000000-0000-0000-0000-000000000102';
UPDATE proposals SET status='approved' WHERE id='00000000-0000-0000-0000-000000000102';
DO $test$ BEGIN
 IF (SELECT count(*) FROM commission_records)<>1 OR NOT EXISTS(SELECT 1 FROM commission_records WHERE amount_paid=10 AND status='paid' AND design_proposal_root_id='00000000-0000-0000-0000-000000000101') THEN RAISE EXCEPTION 'historical award duplicated or modified'; END IF;
END $test$;
CREATE TABLE public.projects(id uuid PRIMARY KEY,organization_id uuid,sales_order_id uuid);
ALTER TABLE public.commission_records ADD COLUMN project_id uuid;
INSERT INTO projects VALUES ('00000000-0000-0000-0000-000000000030','00000000-0000-0000-0000-000000000010','00000000-0000-0000-0000-000000000040');
INSERT INTO proposals SELECT '00000000-0000-0000-0000-000000000300',NULL,organization_id,'draft',designer_id,'00000000-0000-0000-0000-000000000040',total,tax_amount,credit_card_fee_amount FROM proposals WHERE id='00000000-0000-0000-0000-000000000100';
INSERT INTO commission_records(organization_id,employee_id,role_type,amount_earned,amount_paid,status,approval_status,project_id) VALUES ('00000000-0000-0000-0000-000000000010','00000000-0000-0000-0000-000000000001','design',10,10,'paid','approved','00000000-0000-0000-0000-000000000030');
\ir ../../supabase/migrations/20261204131500_guard_manual_project_design_credit.sql
UPDATE proposals SET status='approved' WHERE id='00000000-0000-0000-0000-000000000300';
DO $test$ BEGIN IF (SELECT count(*) FROM commission_records)<>2 THEN RAISE EXCEPTION 'manual project credit duplicated'; END IF; END $test$;
UPDATE proposals SET status='draft' WHERE id='00000000-0000-0000-0000-000000000300';
UPDATE commission_records SET approval_status='rejected',amount_paid=0 WHERE project_id IS NOT NULL;
UPDATE proposals SET status='approved' WHERE id='00000000-0000-0000-0000-000000000300';
DO $test$ BEGIN IF (SELECT count(*) FROM commission_records)<>3 THEN RAISE EXCEPTION 'rejected manual credit blocked valid award'; END IF; END $test$;
ROLLBACK;
