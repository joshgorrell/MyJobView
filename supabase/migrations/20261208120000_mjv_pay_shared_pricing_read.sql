-- Informational pricing only. Preserve service-only access in the shared database.
CREATE OR REPLACE FUNCTION public.read_mjv_pay_dealer_pricing(p_org uuid,p_at timestamptz DEFAULT now())
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT jsonb_build_object('card_basis_points',p.card_basis_points,'card_fixed_cents',p.card_fixed_cents,
 'ach_basis_points',p.ach_basis_points,'ach_fixed_cents',p.ach_fixed_cents,'ach_cap_cents',p.ach_cap_cents,'effective_at',p.effective_at)
 FROM public.mjv_pay_dealer_pricing p
 WHERE p.organization_id=p_org AND p.effective_at<=p_at
 AND EXISTS(SELECT 1 FROM public.mjv_pay_connect_accounts a WHERE a.organization_id=p_org AND a.environment='sandbox')
 ORDER BY p.effective_at DESC LIMIT 1
$$;
REVOKE ALL ON FUNCTION public.read_mjv_pay_dealer_pricing(uuid,timestamptz) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.read_mjv_pay_dealer_pricing(uuid,timestamptz) TO service_role;
