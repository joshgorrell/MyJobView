BEGIN;
CREATE SCHEMA private;
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE TABLE public.invoices(id uuid PRIMARY KEY,organization_id uuid,total numeric,subtotal numeric,amount_paid numeric);
CREATE TABLE public.commission_records(invoice_id uuid,organization_id uuid,basis_amount numeric,total_potential_commission numeric,amount_collected numeric,amount_earned numeric,amount_paid numeric,status text,updated_at timestamptz,compensation_program_revision int,basis_type text,approval_status text,commission_rate numeric);
CREATE FUNCTION public.commissionable_invoice_amount(public.invoices) RETURNS numeric LANGUAGE sql AS $$ SELECT $1.subtotal $$;
\ir ../../supabase/migrations/20261204133000_reconcile_current_invoice_commission_basis.sql
INSERT INTO invoices VALUES ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002',1100,1000,550);
INSERT INTO commission_records SELECT id,organization_id,2000,120,0,0,0,'pending',now(),1,'gross','pending_approval',6 FROM invoices;
INSERT INTO commission_records SELECT id,organization_id,2000,120,2200,120,120,'paid',now(),1,'gross','approved',6 FROM invoices;
SELECT private.reconcile_unlocked_invoice_commissions(id,organization_id) FROM invoices;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM commission_records WHERE status='accruing' AND basis_amount=1000 AND total_potential_commission=60 AND amount_earned=30) THEN RAISE EXCEPTION 'revised basis incorrect'; END IF;
 IF NOT EXISTS(SELECT 1 FROM commission_records WHERE status='paid' AND basis_amount=2000 AND amount_paid=120) THEN RAISE EXCEPTION 'paid award changed'; END IF;
END $$;
UPDATE invoices SET total=0,subtotal=0,amount_paid=0;
SELECT private.reconcile_unlocked_invoice_commissions(id,organization_id) FROM invoices;
DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM commission_records WHERE status='pending' AND amount_earned=0 AND total_potential_commission=0) THEN RAISE EXCEPTION 'zero invoice not reconciled'; END IF; END $$;
ROLLBACK;
