-- Review evidence only: never authorizes a billing worker or customer delivery.
CREATE TABLE public.security_monitoring_rate_reviews (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 proposal_id uuid NOT NULL REFERENCES public.security_monitoring_rate_proposals(id) ON DELETE RESTRICT,
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 reviewer_id uuid NOT NULL REFERENCES public.profiles(id),
 decision text NOT NULL CHECK (decision IN ('needs_review','ineligible','reviewed')),
 evidence text NOT NULL CHECK (length(btrim(evidence)) BETWEEN 1 AND 4000),
 notice_required boolean,
 notice_delivered_on date,
 earliest_allowed_date date,
 prepaid_through date,
 created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.security_monitoring_rate_reviews ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.security_monitoring_rate_reviews FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.security_monitoring_rate_reviews TO authenticated;
CREATE POLICY monitoring_rate_review_read ON public.security_monitoring_rate_reviews FOR SELECT TO authenticated
 USING (private.security_staff_access(organization_id) AND EXISTS (
 SELECT 1 FROM public.security_monitoring_rate_proposals p WHERE p.id=proposal_id AND p.organization_id=security_monitoring_rate_reviews.organization_id));
CREATE INDEX monitoring_rate_review_proposal_idx ON public.security_monitoring_rate_reviews(proposal_id,created_at DESC);
CREATE FUNCTION public.record_monitoring_rate_review(p_organization_id uuid,p_proposal_id uuid,p_decision text,p_evidence text,p_notice_required boolean,p_notice_delivered_on date,p_earliest_allowed_date date,p_prepaid_through date)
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
 OR c.monthly_price IS NULL OR round(c.monthly_price*100)-round(coalesce(c.mail_invoice_fee,0)*100) IS DISTINCT FROM proposal.original_monthly_cents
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
REVOKE ALL ON FUNCTION public.record_monitoring_rate_review(uuid,uuid,text,text,boolean,date,date,date) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.record_monitoring_rate_review(uuid,uuid,text,text,boolean,date,date,date) TO authenticated;
