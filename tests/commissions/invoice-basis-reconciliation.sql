BEGIN;
CREATE SCHEMA private;
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE TABLE public.invoices(id uuid PRIMARY KEY,organization_id uuid,total numeric,subtotal numeric,amount_paid numeric,tax_snapshot_id uuid);
CREATE TABLE public.commission_records(invoice_id uuid,organization_id uuid,basis_amount numeric,total_potential_commission numeric,amount_collected numeric,amount_earned numeric,amount_paid numeric,status text,updated_at timestamptz,compensation_program_revision int,basis_type text,approval_status text,commission_rate numeric);
CREATE TABLE public.invoice_line_items(id uuid PRIMARY KEY,invoice_id uuid,amount numeric,item_type text);
CREATE FUNCTION public.commissionable_invoice_amount(public.invoices) RETURNS numeric LANGUAGE sql AS $ SELECT $1.subtotal-coalesce((SELECT sum(amount) FROM public.invoice_line_items WHERE invoice_id=$1.id AND item_type='credit_card_fee'),0) $;
\ir ../../supabase/migrations/20261204133000_reconcile_current_invoice_commission_basis.sql
\ir ../../supabase/migrations/20261204134500_reconcile_commission_on_invoice_revision.sql
INSERT INTO invoices VALUES ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002',2200,2000,550,NULL);
INSERT INTO commission_records SELECT id,organization_id,2000,120,0,0,0,'pending',now(),1,'gross','pending_approval',6 FROM invoices;
INSERT INTO commission_records SELECT id,organization_id,2000,120,2200,120,120,'paid',now(),1,'gross','approved',6 FROM invoices;
UPDATE invoices SET total=1100,subtotal=1000;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM commission_records WHERE status='accruing' AND basis_amount=1000 AND total_potential_commission=60 AND amount_earned=30) THEN RAISE EXCEPTION 'revised basis incorrect'; END IF;
 IF NOT EXISTS(SELECT 1 FROM commission_records WHERE status='paid' AND basis_amount=2000 AND amount_paid=120) THEN RAISE EXCEPTION 'paid award changed'; END IF;
END $$;
UPDATE invoices SET total=0,subtotal=0,amount_paid=0;
DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM commission_records WHERE status='pending' AND amount_earned=0 AND total_potential_commission=0) THEN RAISE EXCEPTION 'zero invoice not reconciled'; END IF; END $$;
\ir ../../supabase/migrations/20261204140000_reconcile_commission_on_invoice_lines.sql
UPDATE invoices SET total=1100,subtotal=1000,amount_paid=550;
INSERT INTO invoice_line_items VALUES ('00000000-0000-0000-0000-000000000003','00000000-0000-0000-0000-000000000001',100,'credit_card_fee');
SET CONSTRAINTS ALL IMMEDIATE;
DO $ BEGIN IF NOT EXISTS(SELECT 1 FROM commission_records WHERE status='accruing' AND basis_amount=900 AND amount_earned=27) THEN RAISE EXCEPTION 'fee insertion not reconciled'; END IF; END $;
UPDATE invoice_line_items SET amount=200;
DO $ BEGIN IF NOT EXISTS(SELECT 1 FROM commission_records WHERE status='accruing' AND basis_amount=800 AND amount_earned=24) THEN RAISE EXCEPTION 'fee update not reconciled'; END IF; END $;
DELETE FROM invoice_line_items;
DO $ BEGIN IF NOT EXISTS(SELECT 1 FROM commission_records WHERE status='accruing' AND basis_amount=1000 AND amount_earned=30) THEN RAISE EXCEPTION 'fee deletion not reconciled'; END IF; END $;
ROLLBACK;
