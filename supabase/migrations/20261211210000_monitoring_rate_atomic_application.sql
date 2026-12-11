-- Internal transactional application primitive. The invoice generator must call this
-- inside its per-subscription transaction before reading the amount; no cron or API
-- entry point is installed here. Signed contract fields remain unchanged.
CREATE TABLE private.monitoring_rate_applications (
  proposal_id uuid PRIMARY KEY REFERENCES public.security_monitoring_rate_proposals(id) ON DELETE RESTRICT,
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  subscription_id uuid NOT NULL REFERENCES public.recurring_subscriptions(id) ON DELETE RESTRICT,
  period_start date NOT NULL,
  previous_amount numeric(10,2) NOT NULL,
  applied_amount numeric(10,2) NOT NULL CHECK (applied_amount > previous_amount),
  applied_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (subscription_id,period_start)
);
ALTER TABLE private.monitoring_rate_applications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.monitoring_rate_applications FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION private.apply_monitoring_rate_for_subscription(p_subscription_id uuid,p_period_start date)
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
 IF c.monthly_price IS NULL OR round(c.monthly_price*100)-round(coalesce(c.mail_invoice_fee,0)*100) IS DISTINCT FROM p.original_monthly_cents
    OR p.proposed_monthly_cents<=p.original_monthly_cents OR coalesce(c.mail_invoice_fee,0) NOT IN (0,5) THEN RETURN s.custom_amount; END IF;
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
REVOKE ALL ON FUNCTION private.apply_monitoring_rate_for_subscription(uuid,date) FROM PUBLIC,anon,authenticated,service_role;
