-- Internal allocation foundation. No cash receipt or invoice mutation.
CREATE TABLE public.customer_credit_applications (
 entry_id uuid PRIMARY KEY REFERENCES public.customer_credit_entries(id),
 invoice_id uuid NOT NULL REFERENCES public.invoices(id),
 amount_cents bigint NOT NULL CHECK(amount_cents BETWEEN 1 AND 9999999999),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX customer_credit_applications_invoice_idx ON public.customer_credit_applications(invoice_id);
ALTER TABLE public.customer_credit_applications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.customer_credit_applications FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.customer_credit_applications TO service_role;
CREATE FUNCTION public.guard_customer_credit_application() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Credit application is immutable'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.customer_credit_entries e JOIN public.invoices i ON i.id=NEW.invoice_id AND i.organization_id=e.organization_id AND i.contact_id=e.contact_id WHERE e.id=NEW.entry_id AND e.entry_kind='application' AND e.amount_cents=-NEW.amount_cents) THEN RAISE EXCEPTION 'Credit application scope mismatch'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_customer_credit_application() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER customer_credit_application_guard BEFORE INSERT OR UPDATE OR DELETE ON public.customer_credit_applications FOR EACH ROW EXECUTE FUNCTION public.guard_customer_credit_application();
CREATE FUNCTION public.allocate_customer_credit_internal(p_org uuid,p_invoice uuid,p_cents bigint,p_request uuid,p_actor uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE i public.invoices%ROWTYPE; e public.customer_credit_entries%ROWTYPE; allocated numeric; entry uuid;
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
 SELECT coalesce(sum(amount_cents),0) INTO allocated FROM public.customer_credit_applications WHERE invoice_id=i.id;
 -- Until the canonical invoice balance engine includes allocations, subtract
 -- staged allocations from the current cash-derived outstanding balance.
 IF p_cents+allocated>i.amount_due*100 THEN RAISE EXCEPTION 'Credit exceeds invoice balance'; END IF;
 INSERT INTO public.customer_credit_entries(organization_id,contact_id,entry_kind,amount_cents,source_key) VALUES(p_org,i.contact_id,'application',-p_cents,'credit-application:'||p_request::text) RETURNING id INTO entry;
 INSERT INTO public.customer_credit_applications(entry_id,invoice_id,amount_cents) VALUES(entry,i.id,p_cents);
 RETURN entry;
END $$;
REVOKE ALL ON FUNCTION public.allocate_customer_credit_internal(uuid,uuid,bigint,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
