CREATE TABLE public.stripe_recurring_setup_requests (
  organization_id uuid NOT NULL,
  contact_id uuid NOT NULL,
  request_id uuid NOT NULL,
  merchant_account_id text NOT NULL,
  max_amount_cents bigint NOT NULL CHECK (max_amount_cents BETWEEN 1 AND 9999999999),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (organization_id, contact_id, request_id)
);
ALTER TABLE public.stripe_recurring_setup_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.stripe_recurring_setup_requests FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.reserve_sandbox_stripe_setup_retry(
  p_org uuid, p_contact uuid, p_request uuid, p_merchant text, p_max bigint
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF current_setting('mjv.isolated_payment_test_database', true) IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'Sandbox ledger disabled';
  END IF;

  INSERT INTO public.stripe_recurring_setup_requests
    (organization_id, contact_id, request_id, merchant_account_id, max_amount_cents)
  VALUES (p_org, p_contact, p_request, p_merchant, p_max)
  ON CONFLICT DO NOTHING;

  RETURN EXISTS (
    SELECT 1 FROM public.stripe_recurring_setup_requests
    WHERE organization_id = p_org AND contact_id = p_contact AND request_id = p_request
      AND merchant_account_id = p_merchant AND max_amount_cents = p_max
      AND created_at > clock_timestamp() - interval '23 hours'
  );
END;
$$;
REVOKE ALL ON FUNCTION public.reserve_sandbox_stripe_setup_retry(uuid,uuid,uuid,text,bigint)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_sandbox_stripe_setup_retry(uuid,uuid,uuid,text,bigint)
  TO service_role;
