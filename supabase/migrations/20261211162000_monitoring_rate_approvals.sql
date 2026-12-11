-- Administrative approval only. No billing execution or customer delivery.
CREATE TABLE public.security_monitoring_rate_approvals (
 proposal_id uuid PRIMARY KEY REFERENCES public.security_monitoring_rate_proposals(id) ON DELETE RESTRICT,
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 review_id uuid NOT NULL REFERENCES public.security_monitoring_rate_reviews(id) ON DELETE RESTRICT,
 approved_by uuid NOT NULL REFERENCES public.profiles(id),
 approved_at timestamptz NOT NULL DEFAULT now(),
 notice_snapshot jsonb,
 cancelled_at timestamptz,
 cancelled_by uuid REFERENCES public.profiles(id),
 cancellation_reason text,
 CHECK ((cancelled_at IS NULL AND cancelled_by IS NULL AND cancellation_reason IS NULL) OR (cancelled_at IS NOT NULL AND cancelled_by IS NOT NULL AND length(btrim(cancellation_reason)) BETWEEN 1 AND 4000 AND cancellation_reason IS NOT NULL))
);
ALTER TABLE public.security_monitoring_rate_approvals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.security_monitoring_rate_approvals FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.security_monitoring_rate_approvals TO authenticated;
CREATE POLICY monitoring_rate_approvals_read ON public.security_monitoring_rate_approvals FOR SELECT TO authenticated USING (
 private.security_staff_access(organization_id) AND EXISTS (
 SELECT 1 FROM public.security_monitoring_rate_proposals p WHERE p.id=proposal_id AND p.organization_id=security_monitoring_rate_approvals.organization_id));
CREATE FUNCTION public.approve_monitoring_rate_proposals(p_organization_id uuid,p_proposal_ids uuid[])
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE proposal public.security_monitoring_rate_proposals%ROWTYPE; review public.security_monitoring_rate_reviews%ROWTYPE; c public.security_contracts%ROWTYPE; snapshot jsonb; pid uuid; approved integer:=0;
BEGIN
 IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id=auth.uid() AND p.organization_id=p_organization_id AND p.role='admin' AND p.is_active)
 OR NOT private.security_staff_access(p_organization_id) THEN RAISE EXCEPTION 'Dealer admin access required' USING ERRCODE='42501'; END IF;
 IF coalesce(cardinality(p_proposal_ids),0) NOT BETWEEN 1 AND 5000 OR (SELECT count(DISTINCT id) FROM unnest(p_proposal_ids) ids(id)) <> cardinality(p_proposal_ids) THEN RAISE EXCEPTION 'Invalid proposal selection'; END IF;
 FOR pid IN SELECT id FROM unnest(p_proposal_ids) ids(id) ORDER BY id LOOP
 SELECT * INTO proposal FROM public.security_monitoring_rate_proposals WHERE id=pid AND organization_id=p_organization_id FOR UPDATE;
 IF NOT FOUND OR proposal.effective_date<=CURRENT_DATE THEN RAISE EXCEPTION 'Proposal unavailable or expired'; END IF;
 SELECT * INTO c FROM public.security_contracts WHERE id=proposal.contract_id AND organization_id=p_organization_id FOR UPDATE;
 IF NOT FOUND OR c.status IS DISTINCT FROM 'active' OR coalesce(c.agreement_type,'monitoring')<>'monitoring' OR c.monthly_price IS NULL
 OR round(c.monthly_price*100)-round(coalesce(c.mail_invoice_fee,0)*100) IS DISTINCT FROM proposal.original_monthly_cents THEN RAISE EXCEPTION 'Agreement changed; review again'; END IF;
 IF EXISTS (SELECT 1 FROM public.security_monitoring_rate_approvals a JOIN public.security_monitoring_rate_proposals p ON p.id=a.proposal_id WHERE p.contract_id=proposal.contract_id AND a.organization_id=p_organization_id AND a.cancelled_at IS NULL) THEN RAISE EXCEPTION 'Agreement already has an authorized rate change; cancel it before replacement'; END IF;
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
REVOKE ALL ON FUNCTION public.approve_monitoring_rate_proposals(uuid,uuid[]) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.approve_monitoring_rate_proposals(uuid,uuid[]) TO authenticated;

-- Cancellation preserves the original authorization and does not modify billing.
CREATE FUNCTION public.cancel_monitoring_rate_approval(p_organization_id uuid,p_proposal_id uuid,p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id=auth.uid() AND p.organization_id=p_organization_id AND p.role='admin' AND p.is_active)
 OR NOT private.security_staff_access(p_organization_id) THEN RAISE EXCEPTION 'Dealer admin access required' USING ERRCODE='42501'; END IF;
 IF p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 4000 THEN RAISE EXCEPTION 'Cancellation reason required'; END IF;
 UPDATE public.security_monitoring_rate_approvals SET cancelled_at=now(),cancelled_by=auth.uid(),cancellation_reason=btrim(p_reason)
 WHERE proposal_id=p_proposal_id AND organization_id=p_organization_id AND cancelled_at IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'Active authorization unavailable'; END IF;
END $$;
REVOKE ALL ON FUNCTION public.cancel_monitoring_rate_approval(uuid,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_monitoring_rate_approval(uuid,uuid,text) TO authenticated;
