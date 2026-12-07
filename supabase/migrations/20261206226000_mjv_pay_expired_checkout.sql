-- Keep prior sessions and their idempotency keys. Only verified unpaid
-- expirations leave the active reservation slot.
ALTER TABLE public.invoice_checkout_attempts
 DROP CONSTRAINT invoice_checkout_attempts_organization_id_invoice_id_key,
 DROP CONSTRAINT invoice_checkout_attempts_state_check,
 ADD CONSTRAINT invoice_checkout_attempts_state_check CHECK(state IN ('reserved','open','verified','review','expired')),
 ADD CONSTRAINT invoice_checkout_expiration_scope CHECK(state<>'expired' OR
   (connect_direct AND session_id IS NOT NULL AND payment_intent_id IS NULL));
CREATE UNIQUE INDEX invoice_checkout_one_active_attempt
 ON public.invoice_checkout_attempts(organization_id,invoice_id) WHERE state<>'expired';

CREATE OR REPLACE FUNCTION public.read_mjv_pay_checkout_quote(p_org uuid, p_invoice uuid, p_contact uuid)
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
  LEFT JOIN public.invoice_checkout_attempts a ON a.invoice_id = i.id AND a.organization_id = o.id AND a.state<>'expired'
  WHERE current_setting('mjv.isolated_payment_test_database', true) = 'on'
    AND i.id = p_invoice AND i.organization_id = p_org AND i.contact_id = p_contact
    AND i.portal_visible IS TRUE AND i.security_billing_cycle_id IS NULL
    AND NULLIF(btrim(i.qbo_payment_url), '') IS NULL AND o.payment_processor IS NULL
    AND (i.sandbox_payment_channel = 'mjv_pay'
      OR (i.sandbox_payment_channel IS NULL AND i.qbo_invoice_id IS NULL))
    AND NOT EXISTS (
      SELECT 1 FROM public.invoice_provider_routes r
      WHERE r.organization_id=o.id AND r.environment='sandbox' AND r.method IN ('card','ach')
    )
    AND i.status IN ('submitted','sent','partial','overdue')
    AND i.amount_due * 100 BETWEEN 1 AND 9999999999
    AND i.amount_due * 100 = trunc(i.amount_due * 100)
    AND c.environment = 'sandbox' AND c.activated_at IS NOT NULL
    AND (a.id IS NULL OR (a.connect_direct AND a.merchant_account_id = c.stripe_account_id
      AND a.state IN ('reserved','open') AND a.amount_cents = i.amount_due * 100));
$$;

CREATE OR REPLACE FUNCTION public.reserve_mjv_pay_invoice_checkout(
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
    SELECT 1 FROM public.invoice_checkout_attempts WHERE invoice_id = p_invoice AND organization_id = p_org AND state<>'expired'
  ) INTO retry;
  UPDATE public.invoices SET sandbox_payment_channel='mjv_pay'
    WHERE id=p_invoice AND organization_id=p_org AND sandbox_payment_channel IS NULL;
  attempt := public.reserve_mjv_pay_invoice_checkout_internal(p_org, p_invoice, p_contact, p_method);
  IF NOT retry THEN
    UPDATE public.invoice_checkout_attempts SET portal_checkout = true WHERE id = attempt.id
      RETURNING * INTO attempt;
  END IF;
  RETURN attempt;
END;
$$;


CREATE OR REPLACE FUNCTION public.reserve_mjv_pay_invoice_checkout_internal(p_org uuid, p_invoice uuid, p_contact uuid, p_method text)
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
    WHERE organization_id = p_org AND invoice_id = p_invoice AND state<>'expired';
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


CREATE FUNCTION public.read_open_mjv_pay_invoice_session(p_org uuid,p_invoice uuid,p_contact uuid)
RETURNS SETOF public.invoice_checkout_attempts
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT a.* FROM public.invoice_checkout_attempts a
 JOIN public.invoices i ON i.id=a.invoice_id AND i.organization_id=a.organization_id
 JOIN public.mjv_pay_connect_accounts c ON c.organization_id=a.organization_id
   AND c.environment='sandbox' AND c.stripe_account_id=a.merchant_account_id
 WHERE current_setting('mjv.isolated_payment_test_database',true)='on'
   AND a.organization_id=p_org AND a.invoice_id=p_invoice AND i.contact_id=p_contact
   AND i.portal_visible AND i.security_billing_cycle_id IS NULL
   AND a.connect_direct AND a.state='open' AND a.session_id IS NOT NULL;
$$;

CREATE FUNCTION public.release_expired_mjv_pay_invoice_session(p_org uuid,p_invoice uuid,p_contact uuid,p_attempt uuid,p_account text,p_session text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF current_setting('mjv.isolated_payment_test_database',true) IS DISTINCT FROM 'on'
 THEN RAISE EXCEPTION 'Sandbox ledger disabled'; END IF;
 UPDATE public.invoice_checkout_attempts a SET state='expired'
 FROM public.invoices i
 WHERE a.id=p_attempt AND a.organization_id=p_org AND a.invoice_id=p_invoice
   AND i.id=p_invoice AND i.organization_id=p_org AND i.contact_id=p_contact AND i.portal_visible
   AND i.security_billing_cycle_id IS NULL
   AND a.connect_direct AND a.merchant_account_id=p_account AND a.session_id=p_session AND a.payment_intent_id IS NULL
   AND a.state IN ('open','expired');
 IF NOT FOUND THEN RAISE EXCEPTION 'Checkout attempt changed'; END IF;
END $$;
REVOKE ALL ON FUNCTION public.read_open_mjv_pay_invoice_session(uuid,uuid,uuid),
 public.release_expired_mjv_pay_invoice_session(uuid,uuid,uuid,uuid,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.read_open_mjv_pay_invoice_session(uuid,uuid,uuid),
 public.release_expired_mjv_pay_invoice_session(uuid,uuid,uuid,uuid,text,text) TO service_role;
CREATE OR REPLACE FUNCTION public.reserve_sandbox_invoice_checkout(p_org uuid,p_invoice uuid,p_contact uuid,p_method text)
RETURNS public.invoice_checkout_attempts LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE inv public.invoices%ROWTYPE; merchant public.invoice_provider_connections%ROWTYPE; attempt public.invoice_checkout_attempts%ROWTYPE;
BEGIN
 SELECT * INTO inv FROM public.invoices WHERE id=p_invoice AND organization_id=p_org AND contact_id=p_contact FOR UPDATE;
 IF NOT FOUND OR inv.status NOT IN ('submitted','sent','partial','overdue') OR inv.amount_due IS NULL OR inv.amount_due<=0 THEN RAISE EXCEPTION 'Invoice unavailable'; END IF;
 SELECT c.* INTO merchant FROM public.invoice_provider_connections c JOIN public.invoice_provider_routes r USING(organization_id,provider,environment)
 WHERE c.organization_id=p_org AND c.environment='sandbox' AND c.provider='stripe' AND r.method=p_method AND c.enabled AND c.verified_at IS NOT NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'Sandbox route unavailable'; END IF;
 SELECT * INTO attempt FROM public.invoice_checkout_attempts WHERE organization_id=p_org AND invoice_id=p_invoice AND state<>'expired';
 IF FOUND THEN
 IF attempt.amount_cents<>inv.amount_due*100 OR attempt.method<>p_method OR attempt.merchant_account_id<>merchant.merchant_account_id OR attempt.vault_secret_id<>merchant.vault_secret_id OR attempt.state NOT IN ('reserved','open') THEN RAISE EXCEPTION 'Attempt requires review'; END IF;
 RETURN attempt;
 END IF;
 INSERT INTO public.invoice_checkout_attempts(organization_id,invoice_id,merchant_account_id,vault_secret_id,amount_cents,method)
 VALUES(p_org,p_invoice,merchant.merchant_account_id,merchant.vault_secret_id,inv.amount_due*100,p_method) RETURNING * INTO attempt;
 RETURN attempt;
END $$;
