-- Run after the mapping, provisioning and activation migrations against an isolated database.
INSERT INTO public.mjv_pay_connect_provisioning (organization_id, created_at, platform_account_id)
VALUES ('00000000-0000-0000-0000-000000000002', now() - interval '24 hours', 'acct_platform');

SET ROLE service_role;
DO $$
DECLARE
  dealer constant uuid := '00000000-0000-0000-0000-000000000003';
BEGIN
  IF NOT public.reserve_mjv_pay_connect_account(dealer, 'acct_platform')
     OR NOT public.reserve_mjv_pay_connect_account(dealer, 'acct_platform') THEN
    RAISE EXCEPTION 'Same-platform retry lost the reservation';
  END IF;
  IF public.reserve_mjv_pay_connect_account(dealer, 'acct_other')
     OR public.reserve_mjv_pay_connect_account('00000000-0000-0000-0000-000000000002', 'acct_platform')
     OR public.reserve_mjv_pay_connect_account('00000000-0000-0000-0000-000000000001', 'acct_platform') THEN
    RAISE EXCEPTION 'Accepted a different platform, expired reservation, or legacy reservation';
  END IF;

  INSERT INTO public.mjv_pay_connect_accounts (organization_id, stripe_account_id)
  VALUES (dealer, 'acct_dealer');
  IF public.reserve_mjv_pay_connect_account(dealer, 'acct_platform') THEN
    RAISE EXCEPTION 'Reserved an already provisioned dealer';
  END IF;
  BEGIN
    UPDATE public.mjv_pay_connect_accounts SET activated_at = now() WHERE organization_id = dealer;
    RAISE EXCEPTION 'Accepted unverified activation';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  UPDATE public.mjv_pay_connect_accounts
    SET activated_at = now(), charges_enabled = true, payouts_enabled = true, card_active = true,
        details_submitted = true, requirements_due = false, restricted = false
    WHERE organization_id = dealer;
  BEGIN
    UPDATE public.mjv_pay_connect_accounts SET payouts_enabled = false WHERE organization_id = dealer;
    RAISE EXCEPTION 'Allowed active state with payouts unavailable';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  UPDATE public.mjv_pay_connect_accounts
    SET activated_at = NULL, payouts_enabled = false WHERE organization_id = dealer;
END $$;

SET ROLE authenticated;
DO $$
BEGIN
  BEGIN
    PERFORM public.reserve_mjv_pay_connect_account('00000000-0000-0000-0000-000000000003', 'acct_other');
    RAISE EXCEPTION 'Authenticated role can reserve accounts';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    UPDATE public.mjv_pay_connect_accounts SET activated_at = now();
    RAISE EXCEPTION 'Authenticated role can activate accounts directly';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
RESET ROLE;
