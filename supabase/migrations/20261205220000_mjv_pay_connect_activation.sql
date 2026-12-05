ALTER TABLE public.mjv_pay_connect_accounts
  ADD COLUMN requirements_due boolean NOT NULL DEFAULT true,
  ADD COLUMN verification_pending boolean NOT NULL DEFAULT false,
  ADD COLUMN restricted boolean NOT NULL DEFAULT true,
  ADD COLUMN activated_at timestamptz,
  ADD COLUMN revision integer NOT NULL DEFAULT 0,
  ADD CONSTRAINT mjv_pay_activation_requires_verification CHECK (
    activated_at IS NULL OR (
      details_submitted AND charges_enabled AND payouts_enabled AND card_active
      AND NOT requirements_due AND NOT verification_pending AND NOT restricted
    )
  );

ALTER TABLE public.mjv_pay_connect_provisioning
  ADD COLUMN platform_account_id text CHECK (platform_account_id ~ '^acct_[A-Za-z0-9]+$');

-- Keep reservations indefinitely. Stripe can prune v1 idempotency keys after 24 hours.
-- Older reservations without a recorded platform must be reconciled before retrying.
CREATE FUNCTION public.reserve_mjv_pay_connect_account(p_organization_id uuid, p_platform_account_id text)
RETURNS boolean
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.mjv_pay_connect_provisioning (organization_id, platform_account_id)
  VALUES (p_organization_id, p_platform_account_id)
  ON CONFLICT (organization_id) DO NOTHING;

  RETURN EXISTS (
    SELECT 1 FROM public.mjv_pay_connect_provisioning
    WHERE organization_id = p_organization_id
      AND platform_account_id = p_platform_account_id
      AND created_at > now() - interval '23 hours'
      AND NOT EXISTS (
        SELECT 1 FROM public.mjv_pay_connect_accounts WHERE organization_id = p_organization_id
      )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.reserve_mjv_pay_connect_account(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_mjv_pay_connect_account(uuid, text) TO service_role;
