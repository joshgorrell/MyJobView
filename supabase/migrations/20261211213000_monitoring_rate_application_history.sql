-- Applied rate history and subsequent campaign baseline. No billing entry point is enabled.
CREATE FUNCTION private.monitoring_rate_baseline(p_org uuid,p_contract uuid)
RETURNS integer LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE c public.security_contracts%ROWTYPE; signed_rate integer; first_rate integer; latest_rate integer; latest_subscription uuid;
BEGIN
 SELECT * INTO c FROM public.security_contracts WHERE id=p_contract AND organization_id=p_org;
 IF NOT FOUND OR c.monthly_price IS NULL THEN RETURN NULL; END IF;
 signed_rate := round(c.monthly_price*100)::integer-round(coalesce(c.mail_invoice_fee,0)*100)::integer;
 SELECT q.original_monthly_cents INTO first_rate FROM private.monitoring_rate_applications h
 JOIN public.security_monitoring_rate_proposals q ON q.id=h.proposal_id AND q.organization_id=h.organization_id
 WHERE h.organization_id=p_org AND q.contract_id=p_contract ORDER BY h.period_start,h.applied_at,h.proposal_id LIMIT 1;
 IF NOT FOUND THEN RETURN signed_rate; END IF;
 SELECT q.proposed_monthly_cents,h.subscription_id INTO latest_rate,latest_subscription FROM private.monitoring_rate_applications h
 JOIN public.security_monitoring_rate_proposals q ON q.id=h.proposal_id AND q.organization_id=h.organization_id
 WHERE h.organization_id=p_org AND q.contract_id=p_contract ORDER BY h.period_start DESC,h.applied_at DESC,h.proposal_id DESC LIMIT 1;
 -- A replaced subscription or changed signed price requires reconciliation, not an inferred rate.
 IF c.subscription_id IS DISTINCT FROM latest_subscription OR signed_rate IS DISTINCT FROM first_rate THEN RETURN NULL; END IF;
 RETURN latest_rate;
END $$;
REVOKE ALL ON FUNCTION private.monitoring_rate_baseline(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.monitoring_rate_application_history(p_organization_id uuid)
RETURNS TABLE(proposal_id uuid,contract_id uuid,period_start date,applied_at timestamptz,previous_amount numeric,applied_amount numeric,current_monthly_cents integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT private.security_staff_access(p_organization_id) THEN RAISE EXCEPTION 'Security staff access required' USING ERRCODE='42501'; END IF;
 RETURN QUERY SELECT h.proposal_id,q.contract_id,h.period_start,h.applied_at,h.previous_amount,h.applied_amount,
 private.monitoring_rate_baseline(p_organization_id,q.contract_id)
 FROM private.monitoring_rate_applications h
 JOIN public.security_monitoring_rate_proposals q ON q.id=h.proposal_id AND q.organization_id=h.organization_id
 JOIN public.security_contracts c ON c.id=q.contract_id AND c.organization_id=h.organization_id
 WHERE h.organization_id=p_organization_id ORDER BY h.period_start,h.proposal_id;
END $$;
REVOKE ALL ON FUNCTION public.monitoring_rate_application_history(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.monitoring_rate_application_history(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.save_monitoring_rate_proposals(p_organization_id uuid,p_request_id uuid,p_effective_date date,p_rows jsonb)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE item jsonb; c public.security_contracts%ROWTYPE; old_rate integer; new_rate integer; existing public.security_monitoring_rate_proposals%ROWTYPE; saved integer := 0;
BEGIN
 IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id=auth.uid() AND p.organization_id=p_organization_id AND p.role='admin' AND p.is_active)
 OR NOT private.security_staff_access(p_organization_id) THEN RAISE EXCEPTION 'Dealer admin access required' USING ERRCODE='42501'; END IF;
 IF p_request_id IS NULL OR p_effective_date IS NULL OR p_effective_date <= CURRENT_DATE OR jsonb_typeof(p_rows) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Invalid proposal request'; END IF;
 IF jsonb_array_length(p_rows) NOT BETWEEN 1 AND 5000 THEN RAISE EXCEPTION 'Select 1 to 5000 agreements'; END IF;
 IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_rows) x GROUP BY x->>'id' HAVING count(*)>1) THEN RAISE EXCEPTION 'Duplicate agreement'; END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(p_rows) ORDER BY value->>'id' LOOP
   SELECT * INTO c FROM public.security_contracts WHERE id=(item->>'id')::uuid AND organization_id=p_organization_id FOR UPDATE;
   IF NOT FOUND OR c.status IS DISTINCT FROM 'active' OR coalesce(c.agreement_type,'monitoring') <> 'monitoring' OR c.monthly_price IS NULL THEN RAISE EXCEPTION 'Agreement unavailable'; END IF;
   old_rate := private.monitoring_rate_baseline(c.organization_id,c.id);
   new_rate := (item->>'proposedMonthlyCents')::integer;
   IF old_rate IS NULL OR old_rate < 0 OR old_rate IS DISTINCT FROM (item->>'originalMonthlyCents')::integer OR new_rate IS NULL OR new_rate <= old_rate THEN RAISE EXCEPTION 'Rate changed or invalid; refresh preview'; END IF;
   SELECT * INTO existing FROM public.security_monitoring_rate_proposals WHERE organization_id=p_organization_id AND request_id=p_request_id AND contract_id=c.id;
   IF FOUND THEN
     IF existing.original_monthly_cents IS DISTINCT FROM old_rate OR existing.proposed_monthly_cents IS DISTINCT FROM new_rate OR existing.effective_date IS DISTINCT FROM p_effective_date THEN RAISE EXCEPTION 'Request identifier already used for different proposal'; END IF;
   ELSE
     INSERT INTO public.security_monitoring_rate_proposals(organization_id,contract_id,request_id,effective_date,original_monthly_cents,proposed_monthly_cents,created_by)
     VALUES(p_organization_id,c.id,p_request_id,p_effective_date,old_rate,new_rate,auth.uid());
   END IF;
   saved := saved+1;
 END LOOP;
 RETURN saved;
END $$;
CREATE OR REPLACE FUNCTION public.record_monitoring_rate_review(p_organization_id uuid,p_proposal_id uuid,p_decision text,p_evidence text,p_notice_required boolean,p_notice_delivered_on date,p_earliest_allowed_date date,p_prepaid_through date)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result_id uuid; c public.security_contracts%ROWTYPE; proposal public.security_monitoring_rate_proposals%ROWTYPE;
BEGIN
 IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id=auth.uid() AND p.organization_id=p_organization_id AND p.role='admin' AND p.is_active)
 OR NOT private.security_staff_access(p_organization_id) THEN RAISE EXCEPTION 'Dealer admin access required' USING ERRCODE='42501'; END IF;
 SELECT * INTO proposal FROM public.security_monitoring_rate_proposals WHERE id=p_proposal_id AND organization_id=p_organization_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Proposal unavailable'; END IF;
 IF p_decision='reviewed' THEN
 SELECT * INTO c FROM public.security_contracts WHERE id=proposal.contract_id AND organization_id=p_organization_id FOR UPDATE;
 IF NOT FOUND OR c.status IS DISTINCT FROM 'active' OR coalesce(c.agreement_type,'monitoring') <> 'monitoring'
 OR private.monitoring_rate_baseline(c.organization_id,c.id) IS DISTINCT FROM proposal.original_monthly_cents
 OR proposal.effective_date <= CURRENT_DATE THEN RAISE EXCEPTION 'Proposal stale; refresh before review'; END IF;
 END IF;
 IF p_notice_delivered_on > CURRENT_DATE THEN RAISE EXCEPTION 'Notice delivery cannot be in the future'; END IF;
 IF p_decision='reviewed' AND (p_notice_required IS NULL OR (p_notice_required AND p_notice_delivered_on IS NULL)
 OR p_earliest_allowed_date IS NULL OR p_earliest_allowed_date > proposal.effective_date
 OR p_prepaid_through IS NULL OR p_prepaid_through >= proposal.effective_date
 OR (p_notice_delivered_on IS NOT NULL AND p_earliest_allowed_date < p_notice_delivered_on)) THEN
 RAISE EXCEPTION 'Notice timing and prepaid period evidence required'; END IF;
 INSERT INTO public.security_monitoring_rate_reviews(proposal_id,organization_id,reviewer_id,decision,evidence,notice_required,notice_delivered_on,earliest_allowed_date,prepaid_through)
 VALUES(p_proposal_id,p_organization_id,auth.uid(),p_decision,p_evidence,p_notice_required,p_notice_delivered_on,p_earliest_allowed_date,p_prepaid_through) RETURNING id INTO result_id;
 RETURN result_id;
END $$;
CREATE OR REPLACE FUNCTION public.approve_monitoring_rate_proposals(p_organization_id uuid,p_proposal_ids uuid[])
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE proposal public.security_monitoring_rate_proposals%ROWTYPE; review public.security_monitoring_rate_reviews%ROWTYPE; c public.security_contracts%ROWTYPE; snapshot jsonb; pid uuid; approved integer:=0;
BEGIN
 IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id=auth.uid() AND p.organization_id=p_organization_id AND p.role='admin' AND p.is_active)
 OR NOT private.security_staff_access(p_organization_id) THEN RAISE EXCEPTION 'Dealer admin access required' USING ERRCODE='42501'; END IF;
 IF coalesce(cardinality(p_proposal_ids),0) NOT BETWEEN 1 AND 5000 OR (SELECT count(DISTINCT id) FROM unnest(p_proposal_ids) ids(id)) <> cardinality(p_proposal_ids) THEN RAISE EXCEPTION 'Invalid proposal selection'; END IF;
 FOR pid IN SELECT id FROM unnest(p_proposal_ids) ids(id) ORDER BY id LOOP
 SELECT * INTO proposal FROM public.security_monitoring_rate_proposals WHERE id=pid AND organization_id=p_organization_id;
 IF NOT FOUND OR proposal.effective_date<=CURRENT_DATE THEN RAISE EXCEPTION 'Proposal unavailable or expired'; END IF;
 SELECT * INTO c FROM public.security_contracts WHERE id=proposal.contract_id AND organization_id=p_organization_id FOR UPDATE;
 IF NOT FOUND OR c.status IS DISTINCT FROM 'active' OR coalesce(c.agreement_type,'monitoring')<>'monitoring' OR private.monitoring_rate_baseline(c.organization_id,c.id) IS DISTINCT FROM proposal.original_monthly_cents THEN RAISE EXCEPTION 'Agreement changed; review again'; END IF;
 IF EXISTS (SELECT 1 FROM public.security_monitoring_rate_approvals a JOIN public.security_monitoring_rate_proposals p ON p.id=a.proposal_id WHERE p.contract_id=proposal.contract_id AND a.organization_id=p_organization_id AND a.cancelled_at IS NULL AND NOT EXISTS (SELECT 1 FROM private.monitoring_rate_applications h WHERE h.proposal_id=a.proposal_id AND h.organization_id=a.organization_id)) THEN RAISE EXCEPTION 'Agreement already has an authorized rate change; cancel it before replacement'; END IF;
 SELECT * INTO review FROM public.security_monitoring_rate_reviews WHERE proposal_id=pid AND organization_id=p_organization_id ORDER BY created_at DESC,id DESC LIMIT 1;
 IF NOT FOUND OR review.decision<>'reviewed' OR review.notice_required IS NULL OR review.earliest_allowed_date IS NULL OR review.earliest_allowed_date>proposal.effective_date OR review.prepaid_through IS NULL OR review.prepaid_through>=proposal.effective_date OR (review.notice_required AND review.notice_delivered_on IS NULL) THEN RAISE EXCEPTION 'Completed review evidence required'; END IF;
 SELECT jsonb_build_object('subject',d.subject,'introduction',d.introduction,'closing',d.closing,'individual_message',d.individual_message,'updated_at',d.updated_at) INTO snapshot FROM public.security_monitoring_rate_notice_drafts d WHERE d.proposal_id=pid AND d.organization_id=p_organization_id;
 IF review.notice_required AND (snapshot IS NULL OR (snapshot->>'updated_at')::timestamptz > review.created_at) THEN RAISE EXCEPTION 'Notice draft missing or changed since review; verify delivered version again'; END IF;
 INSERT INTO public.security_monitoring_rate_approvals(proposal_id,organization_id,review_id,approved_by,notice_snapshot)
 VALUES(pid,p_organization_id,review.id,auth.uid(),snapshot) ON CONFLICT(proposal_id) DO NOTHING;
 IF NOT FOUND THEN RAISE EXCEPTION 'Proposal already approved'; END IF;
 approved:=approved+1;
 END LOOP;
 RETURN approved;
END $$;
CREATE OR REPLACE FUNCTION public.cancel_monitoring_rate_approval(p_organization_id uuid,p_proposal_id uuid,p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id=auth.uid() AND p.organization_id=p_organization_id AND p.role='admin' AND p.is_active)
 OR NOT private.security_staff_access(p_organization_id) THEN RAISE EXCEPTION 'Dealer admin access required' USING ERRCODE='42501'; END IF;
 IF p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 4000 THEN RAISE EXCEPTION 'Cancellation reason required'; END IF;
 PERFORM 1 FROM public.security_monitoring_rate_approvals WHERE proposal_id=p_proposal_id AND organization_id=p_organization_id AND cancelled_at IS NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Active authorization unavailable'; END IF;
 IF EXISTS (SELECT 1 FROM private.monitoring_rate_applications h WHERE h.proposal_id=p_proposal_id AND h.organization_id=p_organization_id) THEN RAISE EXCEPTION 'Applied rate changes cannot be cancelled'; END IF;
 UPDATE public.security_monitoring_rate_approvals SET cancelled_at=now(),cancelled_by=auth.uid(),cancellation_reason=btrim(p_reason)
 WHERE proposal_id=p_proposal_id AND organization_id=p_organization_id AND cancelled_at IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'Active authorization unavailable'; END IF;
END $$;
CREATE OR REPLACE FUNCTION private.apply_monitoring_rate_for_subscription(p_subscription_id uuid,p_period_start date)
RETURNS numeric LANGUAGE plpgsql SET search_path='' AS $$
DECLARE s public.recurring_subscriptions%ROWTYPE; c public.security_contracts%ROWTYPE;
 p public.security_monitoring_rate_proposals%ROWTYPE; a public.security_monitoring_rate_approvals%ROWTYPE;
 r public.security_monitoring_rate_reviews%ROWTYPE; expected numeric; replacement numeric;
 today date := (now() AT TIME ZONE 'America/Chicago')::date;
BEGIN
 SELECT * INTO s FROM public.recurring_subscriptions WHERE id=p_subscription_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Subscription unavailable'; END IF;
 -- Unrelated subscriptions and unsupported schedules are unchanged.
 IF s.status IS DISTINCT FROM 'active' OR s.auto_invoice IS DISTINCT FROM true
    OR s.calendar_billing_months IS NULL OR s.calendar_billing_months NOT IN (1,3,12)
    OR p_period_start IS NULL OR s.next_billing_date IS DISTINCT FROM p_period_start
    OR extract(day FROM p_period_start)<>1 OR p_period_start>today THEN RETURN s.custom_amount; END IF;
 IF (SELECT count(*) FROM public.security_contracts x WHERE x.subscription_id=s.id AND x.organization_id=s.organization_id)<>1 THEN RETURN s.custom_amount; END IF;
 SELECT * INTO c FROM public.security_contracts WHERE subscription_id=s.id AND organization_id=s.organization_id FOR UPDATE;
 IF c.status IS DISTINCT FROM 'active' OR c.contact_id IS NULL OR c.contact_id IS DISTINCT FROM s.contact_id
    OR coalesce(c.agreement_type,'monitoring')<>'monitoring' THEN RETURN s.custom_amount; END IF;
 -- Only one approved, unapplied change may be considered, and never an earlier period.
 SELECT q.* INTO p FROM public.security_monitoring_rate_proposals q
 JOIN public.security_monitoring_rate_approvals approval ON approval.proposal_id=q.id AND approval.organization_id=q.organization_id
 WHERE q.organization_id=c.organization_id AND q.contract_id=c.id AND approval.cancelled_at IS NULL
 AND q.effective_date<=p_period_start
 AND NOT EXISTS (SELECT 1 FROM private.monitoring_rate_applications h WHERE h.proposal_id=q.id)
 ORDER BY q.effective_date,q.id LIMIT 1 FOR UPDATE OF q;
 IF NOT FOUND THEN RETURN s.custom_amount; END IF;
 SELECT * INTO a FROM public.security_monitoring_rate_approvals WHERE proposal_id=p.id AND organization_id=c.organization_id FOR UPDATE;
 IF NOT FOUND OR a.cancelled_at IS NOT NULL THEN RETURN s.custom_amount; END IF;
 SELECT * INTO r FROM public.security_monitoring_rate_reviews WHERE id=a.review_id AND proposal_id=p.id AND organization_id=c.organization_id;
 IF NOT FOUND OR r.decision IS DISTINCT FROM 'reviewed' OR r.notice_required IS NULL
    OR r.earliest_allowed_date IS NULL OR r.earliest_allowed_date>p.effective_date
    OR r.prepaid_through IS NULL OR r.prepaid_through>=p.effective_date
    OR (r.notice_required AND (r.notice_delivered_on IS NULL OR r.notice_delivered_on>today OR r.notice_delivered_on>r.earliest_allowed_date OR a.notice_snapshot IS NULL))
    OR EXISTS (SELECT 1 FROM public.security_monitoring_rate_reviews newer WHERE newer.organization_id=c.organization_id AND newer.proposal_id=p.id AND (newer.created_at,newer.id)>(r.created_at,r.id))
    OR (r.notice_required AND EXISTS (SELECT 1 FROM public.security_monitoring_rate_notice_drafts d WHERE d.organization_id=c.organization_id AND d.proposal_id=p.id AND d.updated_at>r.created_at))
 THEN RETURN s.custom_amount; END IF;
 IF private.monitoring_rate_baseline(c.organization_id,c.id) IS DISTINCT FROM p.original_monthly_cents
    OR p.proposed_monthly_cents<=p.original_monthly_cents OR coalesce(c.mail_invoice_fee,0) NOT IN (0,5) THEN RETURN s.custom_amount; END IF;
 IF EXISTS (SELECT 1 FROM private.monitoring_rate_applications h WHERE h.organization_id=c.organization_id AND h.subscription_id=s.id AND h.period_start>=p_period_start) THEN RETURN s.custom_amount; END IF;
 -- Only exact known cycle pricing, with a single statement fee, is supported.
 -- Discounts, nonstandard custom amounts and itemized subscription overrides need review.
 expected := p.original_monthly_cents::numeric*s.calendar_billing_months/100 + coalesce(c.mail_invoice_fee,0);
 replacement := p.proposed_monthly_cents::numeric*s.calendar_billing_months/100 + coalesce(c.mail_invoice_fee,0);
 IF s.custom_amount IS DISTINCT FROM expected OR replacement>99999999.99 OR
 EXISTS (SELECT 1 FROM public.subscription_line_items li WHERE li.subscription_id=s.id) THEN RETURN s.custom_amount; END IF;
 -- Any existing period, even a draft, blocks application; do not rewrite history.
 IF EXISTS (SELECT 1 FROM public.recurring_invoices ri WHERE ri.company_id=s.organization_id AND ri.subscription_id=s.id AND ri.billing_period_end>=p_period_start)
 OR EXISTS (SELECT 1 FROM public.security_billing_cycles b WHERE b.organization_id=c.organization_id AND b.contract_id=c.id AND b.period_end>=p_period_start)
 THEN RETURN s.custom_amount; END IF;
 INSERT INTO private.monitoring_rate_applications(proposal_id,organization_id,subscription_id,period_start,previous_amount,applied_amount)
 VALUES(p.id,c.organization_id,s.id,p_period_start,expected,replacement);
 UPDATE public.recurring_subscriptions SET custom_amount=replacement WHERE id=s.id AND organization_id=s.organization_id;
 RETURN replacement;
END $$;
-- Readiness is advisory, never a billing instruction. No writes to agreements or invoices.
CREATE OR REPLACE FUNCTION public.monitoring_rate_schedule_readiness(p_organization_id uuid)
RETURNS TABLE(proposal_id uuid, contract_id uuid, effective_date date, next_billing_date date, calendar_months smallint, readiness text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT private.security_staff_access(p_organization_id) THEN
   RAISE EXCEPTION 'Security staff access required' USING ERRCODE='42501';
 END IF;
 RETURN QUERY
 SELECT p.id,p.contract_id,p.effective_date,s.next_billing_date,s.calendar_billing_months,
 CASE
 WHEN EXISTS (SELECT 1 FROM private.monitoring_rate_applications h WHERE h.proposal_id=p.id AND h.organization_id=a.organization_id) THEN 'applied'
 WHEN c.status IS DISTINCT FROM 'active' OR coalesce(c.agreement_type,'monitoring')<>'monitoring' THEN 'inactive_agreement'
 WHEN private.monitoring_rate_baseline(c.organization_id,c.id) IS DISTINCT FROM p.original_monthly_cents THEN 'rate_changed'
 WHEN EXISTS (SELECT 1 FROM public.security_monitoring_rate_reviews newer WHERE newer.organization_id=a.organization_id AND newer.proposal_id=p.id AND (newer.created_at,newer.id)>(r.created_at,r.id)) THEN 'review_superseded'
 WHEN r.notice_required AND EXISTS (SELECT 1 FROM public.security_monitoring_rate_notice_drafts d WHERE d.organization_id=a.organization_id AND d.proposal_id=p.id AND d.updated_at>r.created_at) THEN 'notice_changed'
 WHEN r.decision IS DISTINCT FROM 'reviewed' OR r.notice_required IS NULL OR (r.notice_required AND r.notice_delivered_on IS NULL) OR r.earliest_allowed_date IS NULL OR r.earliest_allowed_date>p.effective_date OR r.prepaid_through IS NULL THEN 'review_required'
 WHEN r.prepaid_through>=p.effective_date THEN 'prepaid_period'
 WHEN s.id IS NULL OR s.calendar_billing_months IS NULL OR s.next_billing_date IS NULL THEN 'schedule_unverified'
 WHEN EXISTS (SELECT 1 FROM public.recurring_invoices ri JOIN public.invoices i ON i.id=ri.invoice_id AND i.organization_id=a.organization_id AND i.contact_id=c.contact_id WHERE ri.company_id=a.organization_id AND ri.subscription_id=s.id AND ri.billing_period_end>=s.next_billing_date AND i.status IN ('submitted','sent','partial','overdue','paid')) THEN 'issued_period_overlap'
 WHEN EXISTS (SELECT 1 FROM public.security_billing_cycles b JOIN public.invoices i ON i.id=b.invoice_id AND i.organization_id=a.organization_id AND i.contact_id=c.contact_id WHERE b.organization_id=a.organization_id AND b.contract_id=c.id AND b.period_end>=s.next_billing_date AND i.status IN ('submitted','sent','partial','overdue','paid')) THEN 'issued_period_overlap'
 WHEN s.next_billing_date<p.effective_date THEN 'awaiting_billing_boundary'
 WHEN s.next_billing_date>(now() AT TIME ZONE 'America/Chicago')::date THEN 'awaiting_billing_date'
 ELSE 'boundary_due_review_required'
 END
 FROM public.security_monitoring_rate_approvals a
 JOIN public.security_monitoring_rate_proposals p ON p.id=a.proposal_id AND p.organization_id=a.organization_id
 JOIN public.security_monitoring_rate_reviews r ON r.id=a.review_id AND r.organization_id=a.organization_id AND r.proposal_id=p.id
 JOIN public.security_contracts c ON c.id=p.contract_id AND c.organization_id=a.organization_id
 LEFT JOIN public.recurring_subscriptions s ON s.id=c.subscription_id AND s.organization_id=a.organization_id
 WHERE a.organization_id=p_organization_id AND a.cancelled_at IS NULL
 ORDER BY p.effective_date,p.id;
END $$;
REVOKE ALL ON FUNCTION public.monitoring_rate_schedule_readiness(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.monitoring_rate_schedule_readiness(uuid) TO authenticated;
