-- Read-only balance across all linked invoices, independent of history limits.
CREATE FUNCTION public.contact_monitoring_balance(p_contact_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_org uuid;
BEGIN
 SELECT p.organization_id INTO v_org FROM public.profiles p
 WHERE p.id=auth.uid() AND p.is_active AND p.role IS NOT NULL AND p.role NOT IN ('portal_user','customer');
 IF v_org IS NULL OR NOT EXISTS (SELECT 1 FROM public.contacts c WHERE c.id=p_contact_id AND c.organization_id=v_org) THEN
   RAISE EXCEPTION 'Contact unavailable' USING ERRCODE='42501';
 END IF;
 RETURN (SELECT jsonb_build_object('outstanding_balance',coalesce(sum(greatest(i.amount_due,0)),0),
   'invoice_count',count(*),'unknown_balance_count',count(*) FILTER (WHERE i.amount_due IS NULL))
 FROM public.invoices i
 WHERE i.organization_id=v_org AND i.contact_id=p_contact_id
 AND i.status IN ('submitted','sent','partial','overdue','paid')
 AND EXISTS (SELECT 1 FROM public.security_contracts c
   WHERE c.organization_id=v_org AND c.contact_id=p_contact_id AND coalesce(c.agreement_type,'monitoring')='monitoring'
   AND (c.activation_invoice_id=i.id
     OR EXISTS (SELECT 1 FROM public.security_billing_cycles b WHERE b.organization_id=v_org AND b.contract_id=c.id AND b.invoice_id=i.id)
     OR EXISTS (SELECT 1 FROM public.recurring_subscriptions s JOIN public.recurring_invoices r ON r.subscription_id=s.id AND r.company_id=v_org
       WHERE s.organization_id=v_org AND s.id=c.subscription_id AND r.invoice_id=i.id))));
END $$;
REVOKE ALL ON FUNCTION public.contact_monitoring_balance(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.contact_monitoring_balance(uuid) TO authenticated;
