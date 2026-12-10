-- Explicit source allocation for accounting; never create a second cash receipt.
CREATE TABLE public.customer_credit_qbo_applications (
 application_id uuid PRIMARY KEY REFERENCES public.customer_credit_applications(entry_id),
 source_entry_id uuid NOT NULL REFERENCES public.customer_credit_qbo_exports(entry_id),
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 realm_id text NOT NULL,
 invoice_ref text NOT NULL,
 state text NOT NULL DEFAULT 'reserved' CHECK(state IN ('reserved','confirmed','review_required')),
 payment_ref text,
 UNIQUE(organization_id,realm_id,payment_ref)
);
ALTER TABLE public.customer_credit_qbo_applications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.customer_credit_qbo_applications FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.customer_credit_qbo_applications TO service_role;
CREATE FUNCTION public.reserve_credit_qbo_application(p_org uuid,p_application uuid,p_source uuid,p_realm text,p_invoice text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a public.customer_credit_entries%ROWTYPE; s public.customer_credit_entries%ROWTYPE; n integer;
BEGIN
 SELECT * INTO STRICT a FROM public.customer_credit_entries WHERE id=p_application AND organization_id=p_org AND entry_kind='application' FOR UPDATE;
 PERFORM 1 FROM public.contacts WHERE id=a.contact_id AND organization_id=p_org FOR UPDATE;
 SELECT * INTO STRICT s FROM public.customer_credit_entries WHERE id=p_source AND organization_id=p_org AND contact_id=a.contact_id AND entry_kind='adjustment';
 IF NOT EXISTS(SELECT 1 FROM public.customer_credit_qbo_exports WHERE entry_id=s.id AND organization_id=p_org AND realm_id=p_realm AND state='confirmed' AND object_type='credit_memo') OR NOT EXISTS(SELECT 1 FROM public.customer_credit_applications ca JOIN public.invoices i ON i.id=ca.invoice_id WHERE ca.entry_id=a.id AND i.organization_id=p_org AND i.contact_id=a.contact_id AND i.qbo_invoice_id::text=p_invoice) OR EXISTS(SELECT 1 FROM public.customer_credit_application_reversals WHERE application_id=a.id) THEN RAISE EXCEPTION 'Application mapping unavailable'; END IF;
 IF EXISTS(SELECT 1 FROM public.customer_credit_qbo_applications WHERE application_id=a.id) THEN RETURN false; END IF;
 IF -a.amount_cents+(SELECT coalesce(sum(-e.amount_cents),0) FROM public.customer_credit_qbo_applications x JOIN public.customer_credit_entries e ON e.id=x.application_id WHERE x.source_entry_id=s.id)>s.amount_cents THEN RAISE EXCEPTION 'Credit source exhausted'; END IF;
 INSERT INTO public.customer_credit_qbo_applications(application_id,source_entry_id,organization_id,realm_id,invoice_ref) VALUES(a.id,s.id,p_org,p_realm,p_invoice);
 RETURN true;
END $$;
CREATE FUNCTION public.finish_credit_qbo_application(p_org uuid,p_application uuid,p_realm text,p_payment text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE x public.customer_credit_qbo_applications%ROWTYPE;
BEGIN
 SELECT * INTO STRICT x FROM public.customer_credit_qbo_applications WHERE application_id=p_application AND organization_id=p_org AND realm_id=p_realm FOR UPDATE;
 IF x.state='confirmed' THEN RETURN x.payment_ref IS NOT DISTINCT FROM p_payment; END IF;
 IF p_payment IS NULL THEN UPDATE public.customer_credit_qbo_applications SET state='review_required' WHERE application_id=p_application; RETURN false; END IF;
 IF p_payment !~ '^[0-9]+$' THEN RAISE EXCEPTION 'Invalid payment reference'; END IF;
 INSERT INTO public.customer_credit_external_refs(entry_id,organization_id,system,environment,account_ref,object_type,object_ref) VALUES(p_application,p_org,'quickbooks_accounting','sandbox',p_realm,'application',p_payment);
 UPDATE public.customer_credit_qbo_applications SET state='confirmed',payment_ref=p_payment WHERE application_id=p_application;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.reserve_credit_qbo_application(uuid,uuid,uuid,text,text),public.finish_credit_qbo_application(uuid,uuid,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.reserve_credit_qbo_application(uuid,uuid,uuid,text,text),public.finish_credit_qbo_application(uuid,uuid,text,text) TO service_role;
