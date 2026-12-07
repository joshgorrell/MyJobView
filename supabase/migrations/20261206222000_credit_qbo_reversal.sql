ALTER TABLE public.customer_credit_qbo_applications
 ADD COLUMN reversal_state text CHECK (reversal_state IN ('reserved','review_required','confirmed')),
 ADD COLUMN reversal_reason text,
 ADD COLUMN reversal_actor uuid;

CREATE FUNCTION public.reserve_credit_qbo_reversal(p_org uuid,p_application uuid,p_realm text,p_actor uuid,p_reason text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE q public.customer_credit_qbo_applications%ROWTYPE; customer uuid;
BEGIN
 IF p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 1000 OR NOT EXISTS (
   SELECT 1 FROM public.profiles WHERE id=p_actor AND organization_id=p_org AND is_active AND role IN ('admin','finance')
 ) THEN RAISE EXCEPTION 'Finance access or reversal reason unavailable'; END IF;
 SELECT i.contact_id INTO STRICT customer FROM public.customer_credit_applications a JOIN public.invoices i ON i.id=a.invoice_id
 WHERE a.entry_id=p_application AND i.organization_id=p_org FOR UPDATE OF i;
 PERFORM 1 FROM public.contacts WHERE id=customer AND organization_id=p_org FOR UPDATE;
 SELECT * INTO STRICT q FROM public.customer_credit_qbo_applications
 WHERE application_id=p_application AND organization_id=p_org AND realm_id=p_realm FOR UPDATE;
 IF q.reversal_state IS NOT NULL THEN
   IF q.reversal_reason IS DISTINCT FROM btrim(p_reason) THEN RAISE EXCEPTION 'Credit reversal replay mismatch'; END IF;
   RETURN CASE WHEN q.reversal_state='confirmed' THEN 'confirmed' ELSE 'review_required' END;
 END IF;
 IF q.state<>'confirmed' OR EXISTS(SELECT 1 FROM public.customer_credit_application_reversals WHERE application_id=p_application)
 OR EXISTS (
   SELECT 1 FROM public.customer_credit_application_sources a
   JOIN public.customer_credit_application_sources b USING(source_entry_id)
   JOIN public.customer_credit_qbo_applications peer ON peer.application_id=b.application_id
   WHERE a.application_id=p_application AND peer.application_id<>p_application
     AND (peer.state IN ('reserved','review_required') OR peer.reversal_state IN ('reserved','review_required'))
 ) THEN RAISE EXCEPTION 'QuickBooks application requires review'; END IF;
 UPDATE public.customer_credit_qbo_applications SET reversal_state='reserved',reversal_reason=btrim(p_reason),reversal_actor=p_actor
 WHERE application_id=p_application;
 RETURN 'reserved';
END $$;

CREATE OR REPLACE FUNCTION public.guard_credit_qbo_application_reversal()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF EXISTS (SELECT 1 FROM public.customer_credit_qbo_applications
   WHERE application_id=NEW.application_id AND reversal_state IS DISTINCT FROM 'confirmed')
 THEN RAISE EXCEPTION 'QuickBooks application reversal requires accounting review'; END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION public.finish_credit_qbo_reversal(p_org uuid,p_application uuid,p_realm text,p_verified boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE q public.customer_credit_qbo_applications%ROWTYPE; customer uuid;
BEGIN
 SELECT i.contact_id INTO STRICT customer FROM public.customer_credit_applications a JOIN public.invoices i ON i.id=a.invoice_id
 WHERE a.entry_id=p_application AND i.organization_id=p_org FOR UPDATE OF i;
 PERFORM 1 FROM public.contacts WHERE id=customer AND organization_id=p_org FOR UPDATE;
 SELECT * INTO STRICT q FROM public.customer_credit_qbo_applications
 WHERE application_id=p_application AND organization_id=p_org AND realm_id=p_realm FOR UPDATE;
 IF q.reversal_state IS DISTINCT FROM 'reserved' THEN RETURN q.reversal_state IS NOT DISTINCT FROM 'confirmed'; END IF;
 UPDATE public.customer_credit_qbo_applications SET reversal_state=CASE WHEN p_verified IS TRUE THEN 'confirmed' ELSE 'review_required' END
 WHERE application_id=p_application;
 IF p_verified IS NOT TRUE THEN RETURN false; END IF;
 PERFORM set_config('mjv.isolated_payment_test_database','on',true);
 PERFORM public.reverse_customer_credit_application_internal(p_org,p_application,q.reversal_actor,q.reversal_reason);
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.reserve_credit_qbo_reversal(uuid,uuid,text,uuid,text),public.finish_credit_qbo_reversal(uuid,uuid,text,boolean)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.reserve_credit_qbo_reversal(uuid,uuid,text,uuid,text),public.finish_credit_qbo_reversal(uuid,uuid,text,boolean)
 TO service_role;

CREATE OR REPLACE FUNCTION public.reserve_credit_qbo_application(p_org uuid,p_application uuid,p_source uuid,p_realm text,p_invoice text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a public.customer_credit_entries%ROWTYPE; s public.customer_credit_entries%ROWTYPE;
BEGIN
 SELECT * INTO STRICT a FROM public.customer_credit_entries WHERE id=p_application AND organization_id=p_org AND entry_kind='application' FOR UPDATE;
 PERFORM 1 FROM public.contacts WHERE id=a.contact_id AND organization_id=p_org FOR UPDATE;
 SELECT * INTO STRICT s FROM public.customer_credit_entries WHERE id=p_source AND organization_id=p_org AND contact_id=a.contact_id AND entry_kind IN ('adjustment','advance');
 IF NOT EXISTS(SELECT 1 FROM public.customer_credit_qbo_exports WHERE entry_id=s.id AND organization_id=p_org AND realm_id=p_realm AND state='confirmed' AND object_type=CASE s.entry_kind WHEN 'advance' THEN 'payment' ELSE 'credit_memo' END) OR NOT EXISTS(SELECT 1 FROM public.customer_credit_applications ca JOIN public.invoices i ON i.id=ca.invoice_id WHERE ca.entry_id=a.id AND i.organization_id=p_org AND i.contact_id=a.contact_id AND i.qbo_invoice_id::text=p_invoice) OR EXISTS(SELECT 1 FROM public.customer_credit_application_reversals WHERE application_id=a.id) THEN RAISE EXCEPTION 'Application mapping unavailable'; END IF;
 IF EXISTS(SELECT 1 FROM public.customer_credit_qbo_applications WHERE application_id=a.id) THEN RETURN false; END IF;
 IF NOT EXISTS (
   SELECT 1 FROM public.customer_credit_application_sources
   WHERE application_id=a.id AND source_entry_id=s.id
 ) OR (SELECT sum(amount_cents) FROM public.customer_credit_application_sources WHERE application_id=a.id)
      IS DISTINCT FROM -a.amount_cents::numeric OR EXISTS (
   SELECT 1 FROM public.customer_credit_application_sources src
   JOIN public.customer_credit_entries funding ON funding.id=src.source_entry_id
   LEFT JOIN public.customer_credit_qbo_exports q ON q.entry_id=src.source_entry_id
     AND q.organization_id=p_org AND q.realm_id=p_realm AND q.state='confirmed' AND q.object_type=CASE funding.entry_kind WHEN 'advance' THEN 'payment' ELSE 'credit_memo' END
   WHERE src.application_id=a.id AND q.entry_id IS NULL
 ) THEN RAISE EXCEPTION 'QuickBooks application does not match allocated sources'; END IF;
 IF EXISTS (
   SELECT 1 FROM public.customer_credit_application_sources current_source
   JOIN public.customer_credit_application_sources previous_source USING (source_entry_id)
   JOIN public.customer_credit_qbo_applications previous ON previous.application_id=previous_source.application_id
   WHERE current_source.application_id=a.id AND (previous.state IN ('reserved','review_required') OR previous.reversal_state IN ('reserved','review_required'))
 ) THEN RAISE EXCEPTION 'Previous QuickBooks application requires review'; END IF;
 INSERT INTO public.customer_credit_qbo_applications(application_id,source_entry_id,organization_id,realm_id,invoice_ref) VALUES(a.id,s.id,p_org,p_realm,p_invoice);
 RETURN true;
END $$;


DROP FUNCTION public.read_customer_credit_applications(uuid);
CREATE FUNCTION public.read_customer_credit_applications(p_contact uuid)
RETURNS TABLE(application_id uuid,invoice_id uuid,amount_cents bigint,reversed boolean,invoice_number text,quickbooks_state text,reversal_state text)
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  SELECT a.entry_id,a.invoice_id,a.amount_cents,
    EXISTS(SELECT 1 FROM public.customer_credit_application_reversals r WHERE r.application_id=a.entry_id),
    i.invoice_number::text,q.state,q.reversal_state
  FROM public.customer_credit_applications a
  JOIN public.customer_credit_entries e ON e.id=a.entry_id
  JOIN public.invoices i ON i.id=a.invoice_id AND i.organization_id=e.organization_id AND i.contact_id=e.contact_id
  LEFT JOIN public.customer_credit_qbo_applications q ON q.application_id=a.entry_id AND q.organization_id=e.organization_id
  WHERE e.contact_id=p_contact AND e.organization_id IN (
    SELECT organization_id FROM public.profiles WHERE id=auth.uid() AND is_active=true AND role IN ('admin','finance')
  )
  ORDER BY a.created_at DESC;
$$;
REVOKE ALL ON FUNCTION public.read_customer_credit_applications(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.read_customer_credit_applications(uuid) TO authenticated;
