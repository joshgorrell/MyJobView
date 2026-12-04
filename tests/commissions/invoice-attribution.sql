BEGIN;
CREATE TABLE public.invoices(id uuid PRIMARY KEY,organization_id uuid,project_id uuid,sales_order_id uuid,status text);
CREATE TABLE public.profiles(id uuid PRIMARY KEY,organization_id uuid,is_active boolean,contact_id uuid);
CREATE TABLE public.invoice_line_items(id uuid,invoice_id uuid);
CREATE TABLE public.invoice_line_item_sources(invoice_line_item_id uuid,source_type text);
CREATE TABLE public.invoice_staff_assignments(invoice_id uuid,invoice_kind text,sales_rep_id uuid,service_manager_id uuid,updated_at timestamptz);
\ir ../../supabase/migrations/20261204161000_sales_compensation_invoice_attribution_integrity.sql
CREATE TRIGGER validate BEFORE INSERT OR UPDATE ON public.invoice_staff_assignments FOR EACH ROW EXECUTE FUNCTION public.validate_invoice_staff_assignments();
INSERT INTO invoices VALUES ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000010',NULL,NULL,'draft');
INSERT INTO profiles VALUES ('00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000010',true,NULL),('00000000-0000-0000-0000-000000000003','00000000-0000-0000-0000-000000000011',true,NULL);
INSERT INTO invoice_staff_assignments VALUES ('00000000-0000-0000-0000-000000000001','retail','00000000-0000-0000-0000-000000000002',NULL,NULL);
DO $test$ BEGIN
 BEGIN
 UPDATE invoice_staff_assignments SET sales_rep_id='00000000-0000-0000-0000-000000000003';
 RAISE EXCEPTION 'cross-tenant assignment accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 UPDATE profiles SET is_active=false WHERE id='00000000-0000-0000-0000-000000000002';
 BEGIN
 UPDATE invoice_staff_assignments SET invoice_kind='service';
 RAISE EXCEPTION 'inactive assignment accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
END $test$;
ROLLBACK;
