ALTER TABLE public.security_contract_cancellations
  ALTER COLUMN contract_end_date DROP NOT NULL,
  ADD COLUMN buyout_review_required boolean NOT NULL DEFAULT false;

CREATE FUNCTION private.security_cancellation_term_months(c public.security_contracts)
RETURNS integer LANGUAGE sql IMMUTABLE SET search_path='' AS $$
  SELECT coalesce((c.onboarding_agreement_snapshot->>'term_months')::integer, c.term_months)
$$;

CREATE FUNCTION private.security_cancellation_term_end(c public.security_contracts)
RETURNS date LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT CASE WHEN private.security_cancellation_term_months(c)>0 THEN
    private.security_period_date(
      coalesce(c.monitoring_start_date,c.security_billing_anchor,(c.activated_at AT TIME ZONE 'America/Chicago')::date),
      private.security_cancellation_term_months(c),1)
  END
$$;

CREATE FUNCTION private.security_cancellation_terms_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE c public.security_contracts%ROWTYPE; remaining interval;
BEGIN
  IF NOT private.security_staff_access(NEW.organization_id,true) THEN
    RAISE EXCEPTION 'Contract Management permission is required to record a cancellation form' USING ERRCODE='42501';
  END IF;
  IF TG_OP='UPDATE' THEN
    IF OLD.status='completed' AND NEW.status IS DISTINCT FROM OLD.status THEN
      RAISE EXCEPTION 'A completed cancellation form cannot be reopened';
    END IF;
    IF ROW(NEW.contract_id,NEW.contact_id,NEW.organization_id,NEW.requested_end_date,NEW.buyout_review_required)
      IS DISTINCT FROM ROW(OLD.contract_id,OLD.contact_id,OLD.organization_id,OLD.requested_end_date,OLD.buyout_review_required) THEN
      RAISE EXCEPTION 'The original cancellation request terms are retained';
    END IF;
    IF NEW.status='completed' AND OLD.status IS DISTINCT FROM 'completed'
       AND OLD.buyout_review_required AND OLD.buyout_override_amount IS NULL THEN
      RAISE EXCEPTION 'A dealer Admin must confirm or waive the buyout before completing this cancellation';
    END IF;
    RETURN NEW;
  END IF;

  SELECT * INTO c FROM public.security_contracts
  WHERE id=NEW.contract_id AND contact_id=NEW.contact_id AND organization_id=NEW.organization_id
    AND status='active' AND final_billing_date IS NULL
    AND coalesce(agreement_type,'monitoring')='monitoring'
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'An active monitoring contract is required'; END IF;
  IF NEW.requested_end_date < (now() AT TIME ZONE 'America/Chicago')::date THEN
    RAISE EXCEPTION 'Choose today or a future last day of service';
  END IF;
  IF EXISTS(SELECT 1 FROM public.security_contract_cancellations
    WHERE contract_id=c.id AND status IN ('pending','approved')) THEN
    RAISE EXCEPTION 'This monitoring contract already has an open cancellation request';
  END IF;

  NEW.status := 'pending';
  NEW.processed_at := NULL;
  NEW.processed_by := NULL;
  NEW.contract_end_date := private.security_cancellation_term_end(c);
  NEW.monthly_rate := coalesce(c.monthly_price,0);
  NEW.is_early_termination := coalesce(NEW.requested_end_date<NEW.contract_end_date,false);
  NEW.buyout_review_required := NEW.is_early_termination OR
    (NEW.contract_end_date IS NULL AND private.security_cancellation_term_months(c) IS DISTINCT FROM 0);
  remaining := age(NEW.contract_end_date,NEW.requested_end_date);
  NEW.months_remaining := greatest(0,extract(year FROM remaining)::integer*12+
    extract(month FROM remaining)::integer+CASE WHEN extract(day FROM remaining)>0 THEN 1 ELSE 0 END);
  NEW.buyout_amount := 0;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION private.security_cancellation_terms_guard() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER security_cancellation_terms_guard
  BEFORE INSERT OR UPDATE ON public.security_contract_cancellations
  FOR EACH ROW EXECUTE FUNCTION private.security_cancellation_terms_guard();

CREATE OR REPLACE FUNCTION private.security_guard_buyout_override()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF TG_OP='INSERT' THEN
   IF NEW.buyout_override_amount IS NOT NULL OR NEW.buyout_override_reason IS NOT NULL
      OR NEW.buyout_override_by IS NOT NULL OR NEW.buyout_override_at IS NOT NULL THEN
     RAISE EXCEPTION 'Save the cancellation request before overriding its buyout';
   END IF;
   RETURN NEW;
 END IF;
 IF ROW(NEW.buyout_amount,NEW.monthly_rate,NEW.months_remaining,NEW.contract_end_date,NEW.is_early_termination)
    IS DISTINCT FROM ROW(OLD.buyout_amount,OLD.monthly_rate,OLD.months_remaining,OLD.contract_end_date,OLD.is_early_termination) THEN
   RAISE EXCEPTION 'The original buyout estimate is retained; use an authorized override';
 END IF;
 IF ROW(NEW.buyout_override_by,NEW.buyout_override_at) IS DISTINCT FROM ROW(OLD.buyout_override_by,OLD.buyout_override_at) THEN
   RAISE EXCEPTION 'Buyout override audit fields are set by MyJobView';
 END IF;
 IF OLD.buyout_override_amount IS NOT NULL AND
    ROW(NEW.contract_id,NEW.contact_id,NEW.organization_id,NEW.requested_end_date)
    IS DISTINCT FROM ROW(OLD.contract_id,OLD.contact_id,OLD.organization_id,OLD.requested_end_date) THEN
   RAISE EXCEPTION 'The cancellation terms used for the buyout override must stay the same';
 END IF;
 IF ROW(NEW.buyout_override_amount,NEW.buyout_override_reason) IS NOT DISTINCT FROM
    ROW(OLD.buyout_override_amount,OLD.buyout_override_reason) THEN RETURN NEW; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=auth.uid() AND organization_id=OLD.organization_id
     AND role='admin' AND is_active AND NOT coalesce((auth.jwt()->'app_metadata'->>'is_portal_user')::boolean,false)) THEN
   RAISE EXCEPTION 'Only a dealer Admin can override a security buyout' USING ERRCODE='42501';
 END IF;
 IF OLD.status NOT IN ('pending','approved') OR NEW.status IS DISTINCT FROM OLD.status
    OR (NOT OLD.buyout_review_required AND
      (coalesce(OLD.buyout_amount,0)<=0 OR OLD.requested_end_date>=OLD.contract_end_date))
    OR ROW(NEW.contract_id,NEW.contact_id,NEW.organization_id,NEW.requested_end_date)
       IS DISTINCT FROM ROW(OLD.contract_id,OLD.contact_id,OLD.organization_id,OLD.requested_end_date) THEN
   RAISE EXCEPTION 'Override an open cancellation with a buyout before completing it';
 END IF;
 IF NEW.buyout_override_amount IS NULL OR NEW.buyout_override_amount<0
    OR length(btrim(coalesce(NEW.buyout_override_reason,''))) NOT BETWEEN 1 AND 500 THEN
   RAISE EXCEPTION 'Enter a valid buyout amount and an override reason';
 END IF;
 NEW.buyout_override_reason := btrim(NEW.buyout_override_reason);
 NEW.buyout_override_by := auth.uid();
 NEW.buyout_override_at := now();
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.security_guard_buyout_override() FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION private.security_cancellation_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_today date := (now() AT TIME ZONE 'America/Chicago')::date;
BEGIN
 IF coalesce(OLD.agreement_type,'monitoring')<>'monitoring' THEN RETURN NEW; END IF;
 IF NEW.final_billing_date IS NOT DISTINCT FROM OLD.final_billing_date
    AND NEW.cancellation_requested_at IS NOT DISTINCT FROM OLD.cancellation_requested_at
    AND NEW.cancellation_reason IS NOT DISTINCT FROM OLD.cancellation_reason
    AND NEW.cancelled_by_user_id IS NOT DISTINCT FROM OLD.cancelled_by_user_id
    AND (NEW.status=OLD.status OR NEW.status<>'cancelled') THEN RETURN NEW; END IF;

 -- The billing worker closes only the already-approved schedule on its date.
 IF auth.uid() IS NULL AND OLD.status='active' AND NEW.status='cancelled'
    AND OLD.final_billing_date<=v_today
    AND ROW(NEW.final_billing_date,NEW.cancellation_requested_at,NEW.cancellation_reason,NEW.cancelled_by_user_id)
        IS NOT DISTINCT FROM ROW(OLD.final_billing_date,OLD.cancellation_requested_at,OLD.cancellation_reason,OLD.cancelled_by_user_id) THEN
   RETURN NEW;
 END IF;
 IF NOT private.security_staff_access(OLD.organization_id,true) THEN
   RAISE EXCEPTION 'Contract Management permission is required to cancel monitoring' USING ERRCODE='42501';
 END IF;
 IF NEW.status<>'cancelled' OR OLD.status NOT IN ('approved','active') THEN
   RAISE EXCEPTION 'Only approved or active monitoring agreements can be cancelled';
 END IF;
 IF nullif(btrim(NEW.cancellation_reason),'') IS NULL THEN RAISE EXCEPTION 'Enter a cancellation reason'; END IF;

 NEW.final_billing_date := coalesce(NEW.final_billing_date,v_today);
 IF OLD.status='active' AND NOT EXISTS (
   SELECT 1 FROM public.security_contract_cancellations r
   WHERE r.contract_id=OLD.id AND r.organization_id=OLD.organization_id AND r.contact_id=OLD.contact_id
     AND r.status='completed' AND r.requested_end_date=NEW.final_billing_date
     AND (NOT r.buyout_review_required OR r.buyout_override_amount IS NOT NULL)
 ) THEN RAISE EXCEPTION 'Complete the recorded cancellation form and resolve its buyout first'; END IF;
 NEW.cancellation_requested_at := now();
 NEW.cancelled_by_user_id := auth.uid();
 IF NEW.final_billing_date>v_today AND OLD.status='active' THEN NEW.status := 'active'; END IF;
 IF NEW.final_billing_date>v_today AND OLD.status='approved' THEN
   RAISE EXCEPTION 'An agreement awaiting activation can only be cancelled immediately';
 END IF;
 RETURN NEW;
END $$;


CREATE OR REPLACE FUNCTION private.security_complete_cancellation_request()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 IF NEW.status IS DISTINCT FROM 'completed' OR OLD.status IS NOT DISTINCT FROM 'completed' THEN RETURN NEW; END IF;
 IF OLD.status IS DISTINCT FROM 'approved' THEN RAISE EXCEPTION 'Approve the cancellation form before completing it'; END IF;
 IF NOT private.security_staff_access(OLD.organization_id,true) THEN
   RAISE EXCEPTION 'Contract Management permission is required to complete cancellation requests' USING ERRCODE='42501';
 END IF;
 IF ROW(NEW.contract_id,NEW.contact_id,NEW.organization_id,NEW.requested_end_date,NEW.cancellation_reason,NEW.custom_reason)
    IS DISTINCT FROM ROW(OLD.contract_id,OLD.contact_id,OLD.organization_id,OLD.requested_end_date,OLD.cancellation_reason,OLD.custom_reason) THEN
   RAISE EXCEPTION 'Complete the recorded cancellation request without changing the agreement or requested date';
 END IF;

 NEW.processed_by := auth.uid();
 NEW.processed_at := now();
 RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION private.security_complete_cancellation_request() FROM PUBLIC,anon,authenticated;

CREATE FUNCTION private.security_apply_completed_cancellation()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_status text;
BEGIN
  IF NEW.status IS DISTINCT FROM 'completed' OR OLD.status IS NOT DISTINCT FROM 'completed' THEN RETURN NULL; END IF;
 SELECT status INTO v_status FROM public.security_contracts
  WHERE id=OLD.contract_id AND organization_id=OLD.organization_id AND contact_id=OLD.contact_id FOR UPDATE;
 IF v_status IS NULL OR v_status NOT IN ('active','approved','cancelled') THEN
   RAISE EXCEPTION 'This cancellation request has no matching approved or active agreement';
 END IF;
 IF v_status<>'cancelled' THEN
   UPDATE public.security_contracts SET status='cancelled',final_billing_date=OLD.requested_end_date,
     cancellation_reason=coalesce(nullif(btrim(OLD.custom_reason),''),OLD.cancellation_reason),
     cancellation_requested_at=now(),cancelled_by_user_id=auth.uid()
   WHERE id=OLD.contract_id AND organization_id=OLD.organization_id AND contact_id=OLD.contact_id;
 END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION private.security_apply_completed_cancellation() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER security_apply_completed_cancellation
  AFTER UPDATE ON public.security_contract_cancellations
  FOR EACH ROW EXECUTE FUNCTION private.security_apply_completed_cancellation();
CREATE POLICY security_cancellation_staff_scope ON public.security_contract_cancellations
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (private.security_staff_access(organization_id,true))
  WITH CHECK (private.security_staff_access(organization_id,true));
REVOKE DELETE ON public.security_contract_cancellations FROM authenticated;

CREATE FUNCTION public.record_security_cancellation_form(p_contract_id uuid,p_effective_date date,p_reason text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE c public.security_contracts%ROWTYPE; request_id uuid;
BEGIN
  SELECT * INTO c FROM public.security_contracts WHERE id=p_contract_id;
  IF NOT FOUND OR NOT private.security_staff_access(c.organization_id,true) THEN
    RAISE EXCEPTION 'Contract Management permission is required to record a cancellation form' USING ERRCODE='42501';
  END IF;
  IF p_effective_date IS NULL OR nullif(btrim(p_reason),'') IS NULL THEN
    RAISE EXCEPTION 'Enter the effective cancellation date and reason from the form';
  END IF;
  INSERT INTO public.security_contract_cancellations
    (contract_id,contact_id,organization_id,cancellation_reason,custom_reason,requested_end_date)
  VALUES (c.id,c.contact_id,c.organization_id,'other',btrim(p_reason),p_effective_date)
  RETURNING id INTO request_id;
  RETURN request_id;
END $$;
REVOKE ALL ON FUNCTION public.record_security_cancellation_form(uuid,date,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.record_security_cancellation_form(uuid,date,text) TO authenticated;

CREATE FUNCTION public.security_monitoring_cancellation_contact(p_contact_id uuid)
RETURNS TABLE(email text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT nullif(btrim(s.company_email),'')
  FROM public.security_contracts c
  LEFT JOIN public.company_settings s ON s.organization_id=c.organization_id
  WHERE c.contact_id=p_contact_id AND private.security_customer_owns(c.contact_id)
    AND c.status='active' AND coalesce(c.agreement_type,'monitoring')='monitoring'
  ORDER BY c.created_at DESC
  LIMIT 1
$$;
REVOKE ALL ON FUNCTION public.security_monitoring_cancellation_contact(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.security_monitoring_cancellation_contact(uuid) TO authenticated;
