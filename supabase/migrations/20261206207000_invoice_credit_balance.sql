-- Keep cash received separate from credit applied. Existing payment and refund
-- writers continue to supply cash principal; normalize due for allocated invoices.
ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS credit_applied_amount numeric(10,2) NOT NULL DEFAULT 0;
CREATE FUNCTION public.normalize_invoice_credit_balance() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE applied numeric;
BEGIN
 SELECT coalesce(sum(amount_cents),0)/100 INTO applied FROM public.customer_credit_applications WHERE invoice_id=NEW.id;
 IF applied=0 THEN NEW.credit_applied_amount:=0; RETURN NEW; END IF;
 IF current_setting('mjv.isolated_payment_test_database',true) IS DISTINCT FROM 'on' THEN RAISE EXCEPTION 'Credit balance disabled'; END IF;
 IF NEW.amount_paid IS NULL OR NEW.total IS NULL OR NEW.amount_paid<0 OR NEW.total<0 OR NEW.amount_paid+applied>NEW.total THEN RAISE EXCEPTION 'Invoice credit balance requires review'; END IF;
 IF TG_OP='UPDATE' AND (NEW.organization_id IS DISTINCT FROM OLD.organization_id OR NEW.contact_id IS DISTINCT FROM OLD.contact_id) THEN RAISE EXCEPTION 'Allocated invoice scope is immutable'; END IF;
 IF NEW.status NOT IN ('sent','submitted','partial','paid','overdue') THEN RAISE EXCEPTION 'Allocated invoice status requires review'; END IF;
 NEW.credit_applied_amount:=applied;
 NEW.amount_due:=NEW.total-NEW.amount_paid-applied;
 NEW.status:=CASE WHEN NEW.amount_due=0 THEN 'paid' ELSE 'partial' END;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.normalize_invoice_credit_balance() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER zz_normalize_invoice_credit_balance BEFORE INSERT OR UPDATE ON public.invoices FOR EACH ROW EXECUTE FUNCTION public.normalize_invoice_credit_balance();
CREATE FUNCTION public.refresh_invoice_credit_balance() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 UPDATE public.invoices SET credit_applied_amount=credit_applied_amount WHERE id=NEW.invoice_id;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.refresh_invoice_credit_balance() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER refresh_invoice_credit_balance AFTER INSERT ON public.customer_credit_applications FOR EACH ROW EXECUTE FUNCTION public.refresh_invoice_credit_balance();
CREATE OR REPLACE FUNCTION public.allocate_customer_credit_internal(p_org uuid,p_invoice uuid,p_cents bigint,p_request uuid,p_actor uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE i public.invoices%ROWTYPE; e public.customer_credit_entries%ROWTYPE; entry uuid;
BEGIN
 IF current_setting('mjv.isolated_payment_test_database',true) IS DISTINCT FROM 'on' THEN RAISE EXCEPTION 'Credit allocation disabled'; END IF;
 IF p_request IS NULL OR p_cents IS NULL OR p_cents NOT BETWEEN 1 AND 9999999999 OR NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=p_actor AND organization_id=p_org AND is_active=true AND role IN ('admin','finance')) THEN RAISE EXCEPTION 'Invalid credit allocation'; END IF;
 SELECT * INTO STRICT i FROM public.invoices WHERE id=p_invoice AND organization_id=p_org FOR UPDATE;
 PERFORM 1 FROM public.contacts WHERE id=i.contact_id AND organization_id=p_org FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Customer unavailable'; END IF;
 SELECT * INTO e FROM public.customer_credit_entries WHERE organization_id=p_org AND source_key='credit-application:'||p_request::text;
 IF FOUND THEN
 IF e.contact_id<>i.contact_id OR e.amount_cents<>-p_cents OR NOT EXISTS(SELECT 1 FROM public.customer_credit_applications WHERE entry_id=e.id AND invoice_id=i.id AND amount_cents=p_cents) THEN RAISE EXCEPTION 'Credit allocation replay mismatch'; END IF;
 RETURN e.id;
 END IF;
 IF i.status NOT IN ('sent','submitted','partial','overdue') OR i.amount_due IS NULL OR i.amount_due<=0 THEN RAISE EXCEPTION 'Invoice not eligible'; END IF;
 IF p_cents>i.amount_due*100 THEN RAISE EXCEPTION 'Credit exceeds invoice balance'; END IF;
 INSERT INTO public.customer_credit_entries(organization_id,contact_id,entry_kind,amount_cents,source_key) VALUES(p_org,i.contact_id,'application',-p_cents,'credit-application:'||p_request::text) RETURNING id INTO entry;
 INSERT INTO public.customer_credit_applications(entry_id,invoice_id,amount_cents) VALUES(entry,i.id,p_cents);
 RETURN entry;
END $$;
