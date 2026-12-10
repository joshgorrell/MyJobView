-- Platform pricing is informational until a separately approved fee-routing release.
CREATE TABLE public.mjv_pay_dealer_pricing (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 effective_at timestamptz NOT NULL,
 card_basis_points integer NOT NULL CHECK(card_basis_points BETWEEN 0 AND 10000),
 card_fixed_cents integer NOT NULL CHECK(card_fixed_cents BETWEEN 0 AND 10000),
 ach_basis_points integer NOT NULL CHECK(ach_basis_points BETWEEN 0 AND 10000),
 ach_fixed_cents integer NOT NULL CHECK(ach_fixed_cents BETWEEN 0 AND 10000),
 ach_cap_cents integer CHECK(ach_cap_cents BETWEEN 0 AND 1000000),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(organization_id,effective_at)
);
ALTER TABLE public.mjv_pay_dealer_pricing ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mjv_pay_dealer_pricing FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.mjv_pay_dealer_pricing TO service_role;
CREATE FUNCTION public.schedule_mjv_pay_dealer_pricing(p_org uuid,p_effective timestamptz,p_card_bps integer,p_card_fixed integer,p_ach_bps integer,p_ach_fixed integer,p_ach_cap integer)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result uuid;
BEGIN
 IF current_setting('mjv.isolated_payment_test_database',true) IS DISTINCT FROM 'on' THEN RAISE EXCEPTION 'Sandbox required'; END IF;
 IF p_effective IS NULL OR p_effective<now() THEN RAISE EXCEPTION 'Future effective date required'; END IF;
 INSERT INTO public.mjv_pay_dealer_pricing(organization_id,effective_at,card_basis_points,card_fixed_cents,ach_basis_points,ach_fixed_cents,ach_cap_cents)
 VALUES(p_org,p_effective,p_card_bps,p_card_fixed,p_ach_bps,p_ach_fixed,p_ach_cap) RETURNING id INTO result;
 RETURN result;
END $$;
CREATE FUNCTION public.read_mjv_pay_dealer_pricing(p_org uuid,p_at timestamptz DEFAULT now())
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT to_jsonb(p) FROM public.mjv_pay_dealer_pricing p WHERE current_setting('mjv.isolated_payment_test_database',true)='on' AND organization_id=p_org AND effective_at<=p_at ORDER BY effective_at DESC LIMIT 1
$$;
CREATE FUNCTION public.list_mjv_pay_platform_dealers(p_after uuid DEFAULT NULL,p_limit integer DEFAULT 50)
RETURNS TABLE(organization_id uuid,connected boolean,activated boolean,health jsonb,pricing jsonb)
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT o.id,a.organization_id IS NOT NULL,a.activated_at IS NOT NULL,public.read_mjv_pay_notification_health(o.id),public.read_mjv_pay_dealer_pricing(o.id,now())
 FROM public.organizations o LEFT JOIN public.mjv_pay_connect_accounts a ON a.organization_id=o.id
 WHERE current_setting('mjv.isolated_payment_test_database',true)='on' AND (p_after IS NULL OR o.id>p_after)
 ORDER BY o.id LIMIT greatest(0,least(coalesce(p_limit,50),100))
$$;
REVOKE ALL ON FUNCTION public.schedule_mjv_pay_dealer_pricing(uuid,timestamptz,integer,integer,integer,integer,integer) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.read_mjv_pay_dealer_pricing(uuid,timestamptz) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.list_mjv_pay_platform_dealers(uuid,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.schedule_mjv_pay_dealer_pricing(uuid,timestamptz,integer,integer,integer,integer,integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.read_mjv_pay_dealer_pricing(uuid,timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.list_mjv_pay_platform_dealers(uuid,integer) TO service_role;
