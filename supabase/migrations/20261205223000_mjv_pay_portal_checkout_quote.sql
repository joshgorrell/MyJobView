ALTER TABLE public.invoice_checkout_attempts ADD COLUMN portal_checkout boolean NOT NULL DEFAULT false;

-- Read-only quote. The reservation entry point rechecks the same policy under locks.
CREATE FUNCTION public.read_mjv_pay_checkout_quote(p_org uuid, p_invoice uuid, p_contact uuid)
RETURNS TABLE (amount_cents bigint, card_available boolean, ach_available boolean, stripe_account_id text)
LANGUAGE sql SECURITY DEFINER SET search_path = ''
AS $$
  SELECT (i.amount_due * 100)::bigint,
    settings.card_allowed AND (a.id IS NULL OR a.method = 'card'),
    c.ach_active AND (a.id IS NULL OR a.method = 'ach'),
    c.stripe_account_id
  FROM public.invoices i
  JOIN public.organizations o ON o.id = i.organization_id
  JOIN LATERAL (
    SELECT bool_and(cs.cc_convenience_fee_enabled IS FALSE) AS card_allowed
    FROM public.company_settings cs WHERE cs.organization_id = o.id
    HAVING count(*) > 0 AND bool_and(cs.portal_invoices_enabled IS TRUE)
  ) settings ON true
  JOIN public.mjv_pay_connect_accounts c ON c.organization_id = o.id
  LEFT JOIN public.invoice_checkout_attempts a ON a.invoice_id = i.id AND a.organization_id = o.id
  WHERE current_setting('mjv.isolated_payment_test_database', true) = 'on'
    AND i.id = p_invoice AND i.organization_id = p_org AND i.contact_id = p_contact
    AND i.portal_visible IS TRUE AND i.security_billing_cycle_id IS NULL
    AND NULLIF(btrim(i.qbo_payment_url), '') IS NULL AND o.payment_processor IS NULL
    AND i.status IN ('submitted','sent','partial','overdue')
    AND i.amount_due * 100 BETWEEN 1 AND 9999999999
    AND i.amount_due * 100 = trunc(i.amount_due * 100)
    AND c.environment = 'sandbox' AND c.activated_at IS NOT NULL
    AND (a.id IS NULL OR (a.connect_direct AND a.merchant_account_id = c.stripe_account_id
      AND a.state IN ('reserved','open') AND a.amount_cents = i.amount_due * 100));
$$;

-- Keep the existing invoice lock, unique attempt and recurring exclusion behavior.
ALTER FUNCTION public.reserve_mjv_pay_invoice_checkout(uuid, uuid, uuid, text)
  RENAME TO reserve_mjv_pay_invoice_checkout_internal;
REVOKE ALL ON FUNCTION public.reserve_mjv_pay_invoice_checkout_internal(uuid, uuid, uuid, text) FROM service_role;

CREATE FUNCTION public.reserve_mjv_pay_invoice_checkout(
  p_org uuid, p_invoice uuid, p_contact uuid, p_method text, p_confirmed_amount_cents bigint
)
RETURNS public.invoice_checkout_attempts
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  quote record;
  attempt public.invoice_checkout_attempts%ROWTYPE;
  retry boolean;
BEGIN
  PERFORM 1 FROM public.invoices
    WHERE id = p_invoice AND organization_id = p_org AND contact_id = p_contact FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Invoice unavailable'; END IF;
  PERFORM 1 FROM public.organizations WHERE id = p_org FOR SHARE;
  PERFORM 1 FROM public.company_settings WHERE organization_id = p_org FOR SHARE;
  SELECT * INTO quote FROM public.read_mjv_pay_checkout_quote(p_org, p_invoice, p_contact);
  IF NOT FOUND OR quote.amount_cents IS DISTINCT FROM p_confirmed_amount_cents
     OR NOT COALESCE(CASE p_method WHEN 'card' THEN quote.card_available WHEN 'ach' THEN quote.ach_available END, false) THEN
    RAISE EXCEPTION 'Checkout quote changed';
  END IF;
  SELECT EXISTS (
    SELECT 1 FROM public.invoice_checkout_attempts WHERE invoice_id = p_invoice AND organization_id = p_org
  ) INTO retry;
  attempt := public.reserve_mjv_pay_invoice_checkout_internal(p_org, p_invoice, p_contact, p_method);
  IF NOT retry THEN
    UPDATE public.invoice_checkout_attempts SET portal_checkout = true WHERE id = attempt.id
      RETURNING * INTO attempt;
  END IF;
  RETURN attempt;
END;
$$;

REVOKE ALL ON FUNCTION public.read_mjv_pay_checkout_quote(uuid, uuid, uuid),
  public.reserve_mjv_pay_invoice_checkout(uuid, uuid, uuid, text, bigint)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.read_mjv_pay_checkout_quote(uuid, uuid, uuid),
  public.reserve_mjv_pay_invoice_checkout(uuid, uuid, uuid, text, bigint)
  TO service_role;
