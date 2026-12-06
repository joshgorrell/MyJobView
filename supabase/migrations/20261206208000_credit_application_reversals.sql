CREATE TABLE public.customer_credit_application_reversals (
 entry_id uuid PRIMARY KEY REFERENCES public.customer_credit_entries(id),
 application_id uuid NOT NULL UNIQUE REFERENCES public.customer_credit_applications(entry_id),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 1000),
 reversed_by uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.customer_credit_application_reversals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.customer_credit_application_reversals FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.customer_credit_application_reversals TO service_role;
CREATE FUNCTION public.guard_credit_application_reversal() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Credit reversal is immutable'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.customer_credit_applications a JOIN public.customer_credit_entries original ON original.id=a.entry_id JOIN public.customer_credit_entries e ON e.id=NEW.entry_id AND e.organization_id=original.organization_id AND e.contact_id=original.contact_id AND e.entry_kind='reversal' AND e.amount_cents=a.amount_cents WHERE a.entry_id=NEW.application_id) THEN RAISE EXCEPTION 'Credit reversal scope mismatch'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_credit_application_reversal() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER guard_credit_application_reversal BEFORE INSERT OR UPDATE OR DELETE ON public.customer_credit_application_reversals FOR EACH ROW EXECUTE FUNCTION public.guard_credit_application_reversal();
CREATE FUNCTION public.reverse_customer_credit_application_internal(p_org uuid,p_application uuid,p_actor uuid,p_reason text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a public.customer_credit_applications%ROWTYPE; e public.customer_credit_entries%ROWTYPE; prior public.customer_credit_application_reversals%ROWTYPE; result uuid;
BEGIN
 IF current_setting('mjv.isolated_payment_test_database',true) IS DISTINCT FROM 'on' THEN RAISE EXCEPTION 'Credit reversal disabled'; END IF;
 IF p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 1000 OR NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=p_actor AND organization_id=p_org AND is_active=true AND role IN ('admin','finance')) THEN RAISE EXCEPTION 'Invalid credit reversal'; END IF;
 SELECT * INTO STRICT e FROM public.customer_credit_entries WHERE id=p_application AND organization_id=p_org AND entry_kind='application';
 SELECT * INTO STRICT a FROM public.customer_credit_applications WHERE entry_id=e.id;
 PERFORM 1 FROM public.invoices WHERE id=a.invoice_id AND organization_id=p_org AND contact_id=e.contact_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Invoice unavailable'; END IF;
 SELECT * INTO prior FROM public.customer_credit_application_reversals WHERE application_id=a.entry_id;
 IF FOUND THEN
 IF prior.reason IS DISTINCT FROM btrim(p_reason) THEN RAISE EXCEPTION 'Credit reversal replay mismatch'; END IF;
 RETURN prior.entry_id;
 END IF;
 INSERT INTO public.customer_credit_entries(organization_id,contact_id,entry_kind,amount_cents,source_key) VALUES(p_org,e.contact_id,'reversal',a.amount_cents,'credit-application-reversal:'||a.entry_id::text) RETURNING id INTO result;
 INSERT INTO public.customer_credit_application_reversals(entry_id,application_id,reason,reversed_by) VALUES(result,a.entry_id,btrim(p_reason),p_actor);
 UPDATE public.invoices SET credit_applied_amount=credit_applied_amount WHERE id=a.invoice_id;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.reverse_customer_credit_application_internal(uuid,uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION public.normalize_invoice_credit_balance() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE applied numeric;
BEGIN
 SELECT coalesce(sum(amount_cents),0)/100 INTO applied FROM public.customer_credit_applications WHERE invoice_id=NEW.id AND NOT EXISTS(SELECT 1 FROM public.customer_credit_application_reversals r WHERE r.application_id=customer_credit_applications.entry_id);
 IF applied=0 AND NOT EXISTS(SELECT 1 FROM public.customer_credit_applications WHERE invoice_id=NEW.id) THEN NEW.credit_applied_amount:=0; RETURN NEW; END IF;
 IF current_setting('mjv.isolated_payment_test_database',true) IS DISTINCT FROM 'on' THEN RAISE EXCEPTION 'Credit balance disabled'; END IF;
 IF NEW.amount_paid IS NULL OR NEW.total IS NULL OR NEW.amount_paid<0 OR NEW.total<0 OR NEW.amount_paid+applied>NEW.total THEN RAISE EXCEPTION 'Invoice credit balance requires review'; END IF;
 IF TG_OP='UPDATE' AND (NEW.organization_id IS DISTINCT FROM OLD.organization_id OR NEW.contact_id IS DISTINCT FROM OLD.contact_id) THEN RAISE EXCEPTION 'Allocated invoice scope is immutable'; END IF;
 IF NEW.status NOT IN ('sent','submitted','partial','paid','overdue') THEN RAISE EXCEPTION 'Allocated invoice status requires review'; END IF;
 NEW.credit_applied_amount:=applied;
 NEW.amount_due:=NEW.total-NEW.amount_paid-applied;
 NEW.status:=CASE WHEN NEW.amount_due=0 THEN 'paid' WHEN NEW.amount_paid=0 AND applied=0 THEN 'submitted' ELSE 'partial' END;
 RETURN NEW;
END $$;
