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
   WHERE current_source.application_id=a.id AND previous.state IN ('reserved','review_required')
 ) THEN RAISE EXCEPTION 'Previous QuickBooks application requires review'; END IF;
 INSERT INTO public.customer_credit_qbo_applications(application_id,source_entry_id,organization_id,realm_id,invoice_ref) VALUES(a.id,s.id,p_org,p_realm,p_invoice);
 RETURN true;
END $$;

-- Advance-only applications update existing QuickBooks Payments, so there is
-- no new payment ID to record against the application.
CREATE FUNCTION public.confirm_credit_qbo_advance_application(p_org uuid,p_application uuid,p_realm text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 UPDATE public.customer_credit_qbo_applications q SET state='confirmed'
 WHERE q.application_id=p_application AND q.organization_id=p_org AND q.realm_id=p_realm
   AND q.state='reserved' AND EXISTS (
     SELECT 1 FROM public.customer_credit_application_sources s WHERE s.application_id=q.application_id
   ) AND NOT EXISTS (
     SELECT 1 FROM public.customer_credit_application_sources s
     JOIN public.customer_credit_entries e ON e.id=s.source_entry_id
     WHERE s.application_id=q.application_id AND e.entry_kind<>'advance'
   );
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.confirm_credit_qbo_advance_application(uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.confirm_credit_qbo_advance_application(uuid,uuid,text) TO service_role;
