-- Readiness is advisory, never a billing instruction. No writes to agreements or invoices.
CREATE FUNCTION public.monitoring_rate_schedule_readiness(p_organization_id uuid)
RETURNS TABLE(proposal_id uuid, contract_id uuid, effective_date date, next_billing_date date, calendar_months smallint, readiness text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT private.security_staff_access(p_organization_id) THEN
   RAISE EXCEPTION 'Security staff access required' USING ERRCODE='42501';
 END IF;
 RETURN QUERY
 SELECT p.id,p.contract_id,p.effective_date,s.next_billing_date,s.calendar_billing_months,
 CASE
 WHEN c.status IS DISTINCT FROM 'active' OR coalesce(c.agreement_type,'monitoring')<>'monitoring' THEN 'inactive_agreement'
 WHEN c.monthly_price IS NULL OR round(c.monthly_price*100)-round(coalesce(c.mail_invoice_fee,0)*100) IS DISTINCT FROM p.original_monthly_cents THEN 'rate_changed'
 WHEN r.decision IS DISTINCT FROM 'reviewed' OR r.notice_required IS NULL OR (r.notice_required AND r.notice_delivered_on IS NULL) OR r.earliest_allowed_date IS NULL OR r.earliest_allowed_date>p.effective_date OR r.prepaid_through IS NULL OR r.prepaid_through>=p.effective_date THEN 'review_required'
 WHEN s.id IS NULL OR s.calendar_billing_months IS NULL OR s.next_billing_date IS NULL THEN 'schedule_unverified'
 WHEN s.next_billing_date<p.effective_date THEN 'awaiting_billing_boundary'
 WHEN s.next_billing_date<=r.prepaid_through THEN 'prepaid_period'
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
