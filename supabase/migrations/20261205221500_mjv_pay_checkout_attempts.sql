-- Use the existing invoice lock, attempt exclusion trigger, and payment ledger.
ALTER TABLE public.invoice_checkout_attempts
  ALTER COLUMN vault_secret_id DROP NOT NULL,
  ADD COLUMN connect_direct boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT invoice_checkout_credential_scope CHECK (connect_direct = (vault_secret_id IS NULL));

CREATE FUNCTION public.reserve_mjv_pay_invoice_checkout(p_org uuid, p_invoice uuid, p_contact uuid, p_method text)
RETURNS public.invoice_checkout_attempts
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  inv public.invoices%ROWTYPE;
  account public.mjv_pay_connect_accounts%ROWTYPE;
  attempt public.invoice_checkout_attempts%ROWTYPE;
BEGIN
  IF current_setting('mjv.isolated_payment_test_database', true) IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'Sandbox ledger disabled';
  END IF;
  SELECT * INTO inv FROM public.invoices
    WHERE id = p_invoice AND organization_id = p_org AND contact_id = p_contact FOR UPDATE;
  IF NOT FOUND OR inv.status NOT IN ('submitted','sent','partial','overdue')
     OR inv.amount_due IS NULL OR inv.amount_due <= 0
     OR inv.amount_due * 100 <> trunc(inv.amount_due * 100) THEN
    RAISE EXCEPTION 'Invoice unavailable';
  END IF;

  SELECT * INTO account FROM public.mjv_pay_connect_accounts
    WHERE organization_id = p_org AND environment = 'sandbox' AND activated_at IS NOT NULL FOR SHARE;
  IF NOT FOUND OR p_method IS NULL OR p_method NOT IN ('card', 'ach')
     OR (p_method = 'ach' AND NOT account.ach_active) THEN
    RAISE EXCEPTION 'MJV Pay unavailable';
  END IF;

  SELECT * INTO attempt FROM public.invoice_checkout_attempts
    WHERE organization_id = p_org AND invoice_id = p_invoice;
  IF FOUND THEN
    IF NOT attempt.connect_direct OR attempt.merchant_account_id <> account.stripe_account_id
       OR attempt.amount_cents <> inv.amount_due * 100 OR attempt.method <> p_method
       OR attempt.state NOT IN ('reserved', 'open') THEN
      RAISE EXCEPTION 'Attempt requires review';
    END IF;
    RETURN attempt;
  END IF;

  INSERT INTO public.invoice_checkout_attempts
    (organization_id, invoice_id, merchant_account_id, amount_cents, method, connect_direct)
  VALUES (p_org, p_invoice, account.stripe_account_id, inv.amount_due * 100, p_method, true)
  RETURNING * INTO attempt;
  RETURN attempt;
END;
$$;

REVOKE ALL ON FUNCTION public.reserve_mjv_pay_invoice_checkout(uuid, uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_mjv_pay_invoice_checkout(uuid, uuid, uuid, text) TO service_role;
