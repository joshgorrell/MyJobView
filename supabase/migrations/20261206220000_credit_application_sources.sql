-- Keep one invoice application while retaining the source of each cent.
CREATE TABLE public.customer_credit_application_sources (
  application_id uuid NOT NULL REFERENCES public.customer_credit_applications(entry_id),
  source_entry_id uuid NOT NULL REFERENCES public.customer_credit_entries(id),
  amount_cents bigint NOT NULL CHECK (amount_cents > 0),
  PRIMARY KEY (application_id, source_entry_id)
);
CREATE INDEX customer_credit_application_sources_entry_idx
  ON public.customer_credit_application_sources(source_entry_id);
ALTER TABLE public.customer_credit_application_sources ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.customer_credit_application_sources FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.customer_credit_application_sources TO service_role;

CREATE FUNCTION public.customer_credit_source_available(p_source uuid)
RETURNS bigint LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT greatest(0, s.amount_cents
    - coalesce((
      SELECT sum(x.amount_cents)
      FROM public.customer_credit_application_sources x
      WHERE x.source_entry_id=s.id AND NOT EXISTS (
        SELECT 1 FROM public.customer_credit_application_reversals r
        WHERE r.application_id=x.application_id
      )
    ),0)
    - coalesce((
      SELECT sum(r.principal_cents)
      FROM public.customer_credit_provider_reversals r
      WHERE r.receipt_entry_id=s.id
    ),0))::bigint
  FROM public.customer_credit_entries s
  WHERE s.id=p_source AND s.entry_kind IN ('adjustment','advance');
$$;
REVOKE ALL ON FUNCTION public.customer_credit_source_available(uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.assign_customer_credit_sources()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  application public.customer_credit_entries%ROWTYPE;
  source record;
  remaining bigint := NEW.amount_cents;
  allocated bigint;
BEGIN
  SELECT * INTO STRICT application FROM public.customer_credit_entries WHERE id=NEW.entry_id;
  -- The ledger writer already holds this lock. Keep the source reservation
  -- serialized with other applications and provider refunds for this customer.
  PERFORM 1 FROM public.contacts
    WHERE id=application.contact_id AND organization_id=application.organization_id FOR UPDATE;
  FOR source IN
    SELECT s.id, public.customer_credit_source_available(s.id) AS available
    FROM public.customer_credit_entries s
    WHERE s.organization_id=application.organization_id AND s.contact_id=application.contact_id
      AND s.entry_kind IN ('adjustment','advance')
    ORDER BY s.created_at,s.id
  LOOP
    allocated := least(remaining,source.available);
    IF allocated > 0 THEN
      INSERT INTO public.customer_credit_application_sources VALUES (NEW.entry_id,source.id,allocated);
      remaining := remaining-allocated;
    END IF;
    EXIT WHEN remaining=0;
  END LOOP;
  IF remaining<>0 THEN RAISE EXCEPTION 'Insufficient available credit sources'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.assign_customer_credit_sources() FROM PUBLIC, anon, authenticated, service_role;

-- Historical applications have no reliable source history. Preserve confirmed
-- accounting mappings and require review before spending ambiguous balances.
INSERT INTO public.customer_credit_application_sources(application_id,source_entry_id,amount_cents)
SELECT q.application_id,q.source_entry_id,a.amount_cents
FROM public.customer_credit_qbo_applications q
JOIN public.customer_credit_applications a ON a.entry_id=q.application_id;

CREATE FUNCTION public.require_known_credit_sources()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.customer_credit_entries e
    JOIN public.customer_credit_applications a ON a.entry_id=e.id
    WHERE e.organization_id=NEW.organization_id AND e.contact_id=NEW.contact_id
      AND NOT EXISTS (SELECT 1 FROM public.customer_credit_application_reversals r WHERE r.application_id=a.entry_id)
      AND NOT EXISTS (SELECT 1 FROM public.customer_credit_application_sources s WHERE s.application_id=a.entry_id)
  ) THEN RAISE EXCEPTION 'Existing credit application requires source review'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.require_known_credit_sources() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER assign_customer_credit_sources AFTER INSERT ON public.customer_credit_applications
  FOR EACH ROW EXECUTE FUNCTION public.assign_customer_credit_sources();
CREATE TRIGGER zz_require_known_credit_sources BEFORE INSERT ON public.customer_credit_entries
  FOR EACH ROW WHEN (NEW.entry_kind='application') EXECUTE FUNCTION public.require_known_credit_sources();

CREATE OR REPLACE FUNCTION public.reconcile_sandbox_credit_reversal(p_org uuid,p_account text,p_payment text,p_ref text,p_kind text,p_cents bigint)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r public.customer_credit_electronic_receipts%ROWTYPE; e public.customer_credit_entries%ROWTYPE; v public.customer_credit_provider_reversals%ROWTYPE; available bigint; source_available bigint; posted uuid;
BEGIN
 IF p_kind IS NULL OR p_kind NOT IN ('refund','ach_return') OR p_cents IS NULL OR p_cents<=0 OR p_ref IS NULL OR length(p_ref) NOT BETWEEN 1 AND 200 THEN RAISE EXCEPTION 'Invalid reversal'; END IF;
 SELECT * INTO STRICT r FROM public.customer_credit_electronic_receipts WHERE organization_id=p_org AND processor='stripe' AND environment='sandbox' AND account_ref=p_account AND payment_ref=p_payment FOR UPDATE;
 IF NOT EXISTS(SELECT 1 FROM public.mjv_pay_connect_accounts WHERE organization_id=p_org AND stripe_account_id=p_account AND environment='sandbox') THEN RAISE EXCEPTION 'Sandbox merchant unavailable'; END IF;
 SELECT * INTO STRICT e FROM public.customer_credit_entries WHERE id=r.entry_id;
 PERFORM 1 FROM public.contacts WHERE id=e.contact_id AND organization_id=p_org FOR UPDATE;
 SELECT * INTO v FROM public.customer_credit_provider_reversals WHERE receipt_entry_id=r.entry_id AND provider_ref=p_ref;
 IF FOUND THEN
 IF v.kind<>p_kind OR v.principal_cents<>p_cents THEN RAISE EXCEPTION 'Reversal replay mismatch'; END IF;
 IF v.ledger_entry_id IS NOT NULL THEN RETURN v.id; END IF;
 ELSE
 IF EXISTS(SELECT 1 FROM public.customer_credit_provider_reversals WHERE receipt_entry_id=r.entry_id AND kind<>p_kind) OR (SELECT coalesce(sum(principal_cents),0) FROM public.customer_credit_provider_reversals WHERE receipt_entry_id=r.entry_id)+p_cents>r.principal_cents THEN RAISE EXCEPTION 'Reversal exceeds receipt or conflicts'; END IF;
 INSERT INTO public.customer_credit_provider_reversals(receipt_entry_id,organization_id,provider_ref,kind,principal_cents) VALUES(r.entry_id,p_org,p_ref,p_kind,p_cents) RETURNING * INTO v;
 END IF;
 SELECT coalesce(sum(amount_cents),0) INTO available FROM public.customer_credit_entries WHERE organization_id=p_org AND contact_id=e.contact_id;
 -- The pending reversal itself is already deducted from the general source
 -- balance. Other pending reversals retain their reservation.
 SELECT e.amount_cents
   - coalesce((SELECT sum(s.amount_cents) FROM public.customer_credit_application_sources s
       WHERE s.source_entry_id=e.id AND NOT EXISTS (
         SELECT 1 FROM public.customer_credit_application_reversals ar WHERE ar.application_id=s.application_id)),0)
   - coalesce((SELECT sum(pr.principal_cents) FROM public.customer_credit_provider_reversals pr
       WHERE pr.receipt_entry_id=e.id AND pr.id<>v.id),0)
 INTO source_available;
 IF available>=p_cents AND source_available>=p_cents AND NOT EXISTS (
   SELECT 1 FROM public.customer_credit_entries x JOIN public.customer_credit_applications a ON a.entry_id=x.id
   WHERE x.organization_id=p_org AND x.contact_id=e.contact_id
     AND NOT EXISTS (SELECT 1 FROM public.customer_credit_application_reversals ar WHERE ar.application_id=a.entry_id)
     AND NOT EXISTS (SELECT 1 FROM public.customer_credit_application_sources s WHERE s.application_id=a.entry_id)
 ) THEN
 INSERT INTO public.customer_credit_entries(organization_id,contact_id,credit_memo_id,entry_kind,amount_cents,source_key) VALUES(p_org,e.contact_id,r.credit_memo_id,'reversal',-p_cents,'credit-provider-reversal:'||v.id::text) RETURNING id INTO posted;
 UPDATE public.customer_credit_provider_reversals SET ledger_entry_id=posted WHERE id=v.id;
 END IF;
 RETURN v.id;
END $$;

CREATE OR REPLACE FUNCTION public.reserve_credit_qbo_application(p_org uuid,p_application uuid,p_source uuid,p_realm text,p_invoice text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a public.customer_credit_entries%ROWTYPE; s public.customer_credit_entries%ROWTYPE;
BEGIN
 SELECT * INTO STRICT a FROM public.customer_credit_entries WHERE id=p_application AND organization_id=p_org AND entry_kind='application' FOR UPDATE;
 PERFORM 1 FROM public.contacts WHERE id=a.contact_id AND organization_id=p_org FOR UPDATE;
 SELECT * INTO STRICT s FROM public.customer_credit_entries WHERE id=p_source AND organization_id=p_org AND contact_id=a.contact_id AND entry_kind='adjustment';
 IF NOT EXISTS(SELECT 1 FROM public.customer_credit_qbo_exports WHERE entry_id=s.id AND organization_id=p_org AND realm_id=p_realm AND state='confirmed' AND object_type='credit_memo') OR NOT EXISTS(SELECT 1 FROM public.customer_credit_applications ca JOIN public.invoices i ON i.id=ca.invoice_id WHERE ca.entry_id=a.id AND i.organization_id=p_org AND i.contact_id=a.contact_id AND i.qbo_invoice_id::text=p_invoice) OR EXISTS(SELECT 1 FROM public.customer_credit_application_reversals WHERE application_id=a.id) THEN RAISE EXCEPTION 'Application mapping unavailable'; END IF;
 IF EXISTS(SELECT 1 FROM public.customer_credit_qbo_applications WHERE application_id=a.id) THEN RETURN false; END IF;
 IF NOT EXISTS (
   SELECT 1 FROM public.customer_credit_application_sources
   WHERE application_id=a.id AND source_entry_id=s.id
 ) OR (SELECT sum(amount_cents) FROM public.customer_credit_application_sources WHERE application_id=a.id)
      IS DISTINCT FROM -a.amount_cents::numeric OR EXISTS (
   SELECT 1 FROM public.customer_credit_application_sources src
   LEFT JOIN public.customer_credit_qbo_exports q ON q.entry_id=src.source_entry_id
     AND q.organization_id=p_org AND q.realm_id=p_realm AND q.state='confirmed' AND q.object_type='credit_memo'
   WHERE src.application_id=a.id AND q.entry_id IS NULL
 ) THEN RAISE EXCEPTION 'QuickBooks application does not match allocated sources'; END IF;
 INSERT INTO public.customer_credit_qbo_applications(application_id,source_entry_id,organization_id,realm_id,invoice_ref) VALUES(a.id,s.id,p_org,p_realm,p_invoice);
 RETURN true;
END $$;

CREATE FUNCTION public.guard_credit_qbo_application_reversal()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.customer_credit_qbo_applications WHERE application_id=NEW.application_id)
  THEN RAISE EXCEPTION 'QuickBooks application reversal requires accounting review'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_credit_qbo_application_reversal() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER guard_credit_qbo_application_reversal BEFORE INSERT ON public.customer_credit_application_reversals
  FOR EACH ROW EXECUTE FUNCTION public.guard_credit_qbo_application_reversal();

DROP FUNCTION public.read_customer_credit_applications(uuid);
CREATE FUNCTION public.read_customer_credit_applications(p_contact uuid)
RETURNS TABLE(application_id uuid,invoice_id uuid,amount_cents bigint,reversed boolean,invoice_number text)
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  SELECT a.entry_id,a.invoice_id,a.amount_cents,
    EXISTS(SELECT 1 FROM public.customer_credit_application_reversals r WHERE r.application_id=a.entry_id),
    i.invoice_number::text
  FROM public.customer_credit_applications a
  JOIN public.customer_credit_entries e ON e.id=a.entry_id
  JOIN public.invoices i ON i.id=a.invoice_id AND i.organization_id=e.organization_id AND i.contact_id=e.contact_id
  WHERE e.contact_id=p_contact AND e.organization_id IN (
    SELECT organization_id FROM public.profiles WHERE id=auth.uid() AND is_active=true AND role IN ('admin','finance')
  )
  ORDER BY a.created_at DESC;
$$;
REVOKE ALL ON FUNCTION public.read_customer_credit_applications(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.read_customer_credit_applications(uuid) TO authenticated;
