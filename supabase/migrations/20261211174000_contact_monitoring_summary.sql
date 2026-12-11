CREATE FUNCTION public.contact_monitoring_summary(p_contact_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_org uuid;
BEGIN
 SELECT p.organization_id INTO v_org FROM public.profiles p
 WHERE p.id=auth.uid() AND p.is_active AND p.role IS NOT NULL AND p.role NOT IN ('portal_user','customer');
 IF v_org IS NULL OR NOT EXISTS (SELECT 1 FROM public.contacts c WHERE c.id=p_contact_id AND c.organization_id=v_org) THEN
   RAISE EXCEPTION 'Contact unavailable' USING ERRCODE='42501';
 END IF;
 RETURN coalesce((SELECT jsonb_agg(jsonb_build_object(
   'id',c.id,'contract_number',c.contract_number,'status',c.status,
   'monthly_price',c.monthly_price,'mail_invoice_fee',c.mail_invoice_fee,
   'term_months',coalesce((c.onboarding_agreement_snapshot->>'term_months')::integer,c.term_months),
   'renewal_term_months',coalesce((c.onboarding_agreement_snapshot->>'renewal_term_months')::integer,c.renewal_term_months),
   'start_date',coalesce(c.security_billing_anchor,(c.activated_at AT TIME ZONE 'America/Chicago')::date),
   'initial_term_end',private.security_period_date(coalesce(c.security_billing_anchor,(c.activated_at AT TIME ZONE 'America/Chicago')::date),coalesce((c.onboarding_agreement_snapshot->>'term_months')::integer,c.term_months),1),
   'billing_frequency',CASE WHEN s.calendar_billing_months=1 THEN 'Monthly' WHEN s.calendar_billing_months=3 THEN 'Quarterly' WHEN s.calendar_billing_months=12 THEN 'Annual' ELSE coalesce(c.billing_frequency_override,c.onboarding_agreement_snapshot->>'billingPreference') END,
   'next_billing_date',CASE WHEN c.status='active' THEN s.next_billing_date END
 ) ORDER BY c.contract_number,c.id)
 FROM public.security_contracts c
 LEFT JOIN public.recurring_subscriptions s ON s.id=c.subscription_id AND s.organization_id=v_org
 WHERE c.organization_id=v_org AND c.contact_id=p_contact_id AND coalesce(c.agreement_type,'monitoring')='monitoring'),'[]'::jsonb);
END $$;
REVOKE ALL ON FUNCTION public.contact_monitoring_summary(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.contact_monitoring_summary(uuid) TO authenticated;
