-- Read-only current-rate projection. Preserve the recorded agreement and pending authorization separately.
CREATE OR REPLACE FUNCTION public.contact_monitoring_summary(p_contact_id uuid)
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
   'current_monthly_cents',CASE WHEN private.monitoring_rate_baseline(v_org,c.id)>=0 THEN private.monitoring_rate_baseline(v_org,c.id) ELSE NULL END,
   'latest_applied_rate_change',(SELECT jsonb_build_object('period_start',h.period_start,'monthly_cents',p.proposed_monthly_cents) FROM private.monitoring_rate_applications h JOIN public.security_monitoring_rate_proposals p ON p.id=h.proposal_id AND p.organization_id=h.organization_id WHERE h.organization_id=v_org AND p.contract_id=c.id ORDER BY h.period_start DESC,h.applied_at DESC,h.proposal_id DESC LIMIT 1),
   'term_months',coalesce((c.onboarding_agreement_snapshot->>'term_months')::integer,c.term_months),
   'renewal_term_months',coalesce((c.onboarding_agreement_snapshot->>'renewal_term_months')::integer,c.renewal_term_months),
   'start_date',coalesce(c.security_billing_anchor,(c.activated_at AT TIME ZONE 'America/Chicago')::date),
   'initial_term_end',private.security_period_date(coalesce(c.security_billing_anchor,(c.activated_at AT TIME ZONE 'America/Chicago')::date),coalesce((c.onboarding_agreement_snapshot->>'term_months')::integer,c.term_months),1),
   'billing_frequency',CASE WHEN s.calendar_billing_months=1 THEN 'Monthly' WHEN s.calendar_billing_months=3 THEN 'Quarterly' WHEN s.calendar_billing_months=12 THEN 'Annual' ELSE coalesce(c.billing_frequency_override,c.onboarding_agreement_snapshot->>'billingPreference') END,
   'next_billing_date',CASE WHEN c.status='active' THEN s.next_billing_date END,
   'signed_at',c.customer_signature_date,
   'billing_mode',c.security_billing_mode,
   'autopay_paused',c.autopay_paused,
   'autopay_revoked',c.autopay_revoked_at IS NOT NULL,
   'property_address',coalesce(c.onboarding_agreement_snapshot->'propertyInfo'->>'address_line1',c.property_address),
   'property_city',coalesce(c.onboarding_agreement_snapshot->'propertyInfo'->>'city',c.property_city),
   'property_state',coalesce(c.onboarding_agreement_snapshot->'propertyInfo'->>'state',c.property_state),
   'property_zip',coalesce(c.onboarding_agreement_snapshot->'propertyInfo'->>'zip_code',c.property_zip),
   'approved_rate_change',(SELECT jsonb_build_object('effective_date',p.effective_date,'monthly_cents',p.proposed_monthly_cents) FROM public.security_monitoring_rate_proposals p JOIN public.security_monitoring_rate_approvals a ON a.proposal_id=p.id AND a.organization_id=v_org AND a.cancelled_at IS NULL WHERE p.organization_id=v_org AND p.contract_id=c.id AND c.status='active' AND NOT EXISTS (SELECT 1 FROM private.monitoring_rate_applications h WHERE h.proposal_id=p.id AND h.organization_id=v_org) ORDER BY p.effective_date,p.id LIMIT 1),
   'linked_invoices',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',i.id,'number',i.invoice_number,'date',i.invoice_date,'status',i.status,'amount_due',i.amount_due) ORDER BY i.invoice_date DESC,i.id),'[]'::jsonb) FROM (SELECT i.* FROM public.invoices i WHERE i.organization_id=v_org AND i.contact_id=p_contact_id AND (i.id=c.activation_invoice_id OR EXISTS (SELECT 1 FROM public.security_billing_cycles b WHERE b.organization_id=v_org AND b.contract_id=c.id AND b.invoice_id=i.id) OR EXISTS (SELECT 1 FROM public.recurring_invoices r WHERE r.company_id=v_org AND r.subscription_id=s.id AND r.invoice_id=i.id)) ORDER BY i.invoice_date DESC,i.id LIMIT 12) i),
   'latest_billing_status',(SELECT b.state FROM public.security_billing_cycles b WHERE b.contract_id=c.id AND b.organization_id=v_org ORDER BY b.period_index DESC LIMIT 1),
   'legacy_cycle_balance',(SELECT sum(greatest(i.amount_due,0)) FROM public.security_billing_cycles b JOIN public.invoices i ON i.id=b.invoice_id AND i.organization_id=v_org WHERE b.contract_id=c.id AND b.organization_id=v_org AND i.status IN ('submitted','partial','overdue','paid'))
 ) ORDER BY c.contract_number,c.id)
 FROM public.security_contracts c
 LEFT JOIN public.recurring_subscriptions s ON s.id=c.subscription_id AND s.organization_id=v_org
 WHERE c.organization_id=v_org AND c.contact_id=p_contact_id AND coalesce(c.agreement_type,'monitoring')='monitoring'),'[]'::jsonb);
END $$;
REVOKE ALL ON FUNCTION public.contact_monitoring_summary(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.contact_monitoring_summary(uuid) TO authenticated;

