ALTER TABLE public.security_monitoring_providers ADD COLUMN monthly_default_cost_cents integer CHECK (monthly_default_cost_cents >= 0);
ALTER TABLE public.security_monitoring_accounts ADD COLUMN monthly_override_cost_cents integer CHECK (monthly_override_cost_cents >= 0);
ALTER TABLE public.security_contracts ADD COLUMN other_monthly_cost_cents integer CHECK (other_monthly_cost_cents >= 0), ADD COLUMN financing_monthly_cost_cents integer CHECK (financing_monthly_cost_cents >= 0);

CREATE FUNCTION public.update_monitoring_cost(p_organization_id uuid, p_kind text, p_id uuid, p_cost integer, p_financing integer DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id=auth.uid() AND p.organization_id=p_organization_id AND p.role='admin' AND p.is_active)
    OR NOT private.security_staff_access(p_organization_id) THEN
    RAISE EXCEPTION 'Dealer admin access required' USING ERRCODE='42501';
  END IF;
  IF p_cost < 0 OR p_financing < 0 THEN RAISE EXCEPTION 'Costs cannot be negative'; END IF;
  CASE p_kind
    WHEN 'provider' THEN
      UPDATE public.security_monitoring_providers SET monthly_default_cost_cents=p_cost WHERE id=p_id AND organization_id=p_organization_id;
    WHEN 'account' THEN
      UPDATE public.security_monitoring_accounts a SET monthly_override_cost_cents=p_cost WHERE a.id=p_id AND a.organization_id=p_organization_id
        AND EXISTS (SELECT 1 FROM public.security_contracts c WHERE c.id=a.contract_id AND c.organization_id=p_organization_id);
    WHEN 'contract' THEN
      UPDATE public.security_contracts SET other_monthly_cost_cents=p_cost, financing_monthly_cost_cents=p_financing WHERE id=p_id AND organization_id=p_organization_id;
    ELSE RAISE EXCEPTION 'Invalid cost record type';
  END CASE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Cost record not found'; END IF;
END $$;
REVOKE ALL ON FUNCTION public.update_monitoring_cost(uuid,text,uuid,integer,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.update_monitoring_cost(uuid,text,uuid,integer,integer) TO authenticated;
