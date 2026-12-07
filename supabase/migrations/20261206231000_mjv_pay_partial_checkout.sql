-- Keep one pending attempt per invoice while retaining verified receipts and provider identities.
ALTER TABLE public.invoice_checkout_attempts ADD COLUMN quoted_balance_cents bigint
  CHECK (quoted_balance_cents IS NULL OR
    (portal_checkout AND connect_direct AND quoted_balance_cents BETWEEN amount_cents AND 9999999999));

DROP INDEX public.invoice_checkout_one_active_attempt;
CREATE UNIQUE INDEX invoice_checkout_one_active_attempt
  ON public.invoice_checkout_attempts(organization_id,invoice_id)
  WHERE state <> 'expired' AND NOT (portal_checkout AND state = 'verified');

CREATE FUNCTION public.read_mjv_pay_portal_amounts(p_org uuid, p_invoice uuid, p_contact uuid)
RETURNS TABLE (amount_cents bigint, card_available boolean, ach_available boolean, stripe_account_id text, reserved_cents bigint)
LANGUAGE sql SECURITY DEFINER SET search_path = ''
AS $$
  SELECT (i.amount_due * 100)::bigint,
    settings.card_allowed AND (a.id IS NULL OR a.method = 'card'),
    c.ach_active AND (a.id IS NULL OR a.method = 'ach'),
    c.stripe_account_id, a.amount_cents
  FROM public.invoices i
  JOIN public.organizations o ON o.id = i.organization_id
  JOIN LATERAL (
    SELECT bool_and(cs.cc_convenience_fee_enabled IS FALSE) AS card_allowed
    FROM public.company_settings cs WHERE cs.organization_id = o.id
    HAVING count(*) > 0 AND bool_and(cs.portal_invoices_enabled IS TRUE)
  ) settings ON true
  JOIN public.mjv_pay_connect_accounts c ON c.organization_id = o.id
  LEFT JOIN public.invoice_checkout_attempts a ON a.invoice_id = i.id AND a.organization_id = o.id AND a.state<>'expired' AND NOT (a.portal_checkout AND a.state='verified')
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
    AND NOT EXISTS (
      SELECT 1 FROM public.stripe_recurring_attempts r WHERE r.organization_id=p_org AND r.invoice_id=p_invoice
    )
    AND i.status IN ('submitted','sent','partial','overdue')
    AND i.amount_due * 100 BETWEEN 50 AND 9999999999
    AND i.amount_due * 100 = trunc(i.amount_due * 100)
    AND c.environment = 'sandbox' AND c.activated_at IS NOT NULL
    AND (a.id IS NULL OR (a.connect_direct AND a.merchant_account_id = c.stripe_account_id
      AND a.state IN ('reserved','open') AND COALESCE(a.quoted_balance_cents, a.amount_cents) = i.amount_due * 100));
$$;

CREATE OR REPLACE FUNCTION public.read_mjv_pay_checkout_quote(p_org uuid,p_invoice uuid,p_contact uuid)
RETURNS TABLE(amount_cents bigint,card_available boolean,ach_available boolean,stripe_account_id text)
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT q.amount_cents,q.card_available,q.ach_available,q.stripe_account_id
 FROM public.read_mjv_pay_portal_amounts(p_org,p_invoice,p_contact) q;
$$;

CREATE FUNCTION public.reserve_mjv_pay_invoice_checkout(
  p_org uuid,p_invoice uuid,p_contact uuid,p_method text,p_confirmed_amount_cents bigint,p_balance_cents bigint
)
RETURNS public.invoice_checkout_attempts
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  quote record;
  attempt public.invoice_checkout_attempts%ROWTYPE;
BEGIN
  PERFORM 1 FROM public.invoices
    WHERE id=p_invoice AND organization_id=p_org AND contact_id=p_contact FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Invoice unavailable'; END IF;
  PERFORM 1 FROM public.organizations WHERE id=p_org FOR SHARE;
  PERFORM 1 FROM public.company_settings WHERE organization_id=p_org FOR SHARE;
  PERFORM 1 FROM public.mjv_pay_connect_accounts
    WHERE organization_id=p_org AND environment='sandbox' AND activated_at IS NOT NULL FOR SHARE;
  SELECT * INTO quote FROM public.read_mjv_pay_portal_amounts(p_org,p_invoice,p_contact);
  IF NOT FOUND OR quote.amount_cents IS DISTINCT FROM p_balance_cents
     OR p_confirmed_amount_cents IS NULL OR p_confirmed_amount_cents NOT BETWEEN 50 AND quote.amount_cents
     OR (quote.reserved_cents IS NULL AND quote.amount_cents-p_confirmed_amount_cents BETWEEN 1 AND 49)
     OR (quote.reserved_cents IS NOT NULL AND quote.reserved_cents <> p_confirmed_amount_cents)
     OR NOT COALESCE(CASE p_method WHEN 'card' THEN quote.card_available WHEN 'ach' THEN quote.ach_available END, false)
  THEN RAISE EXCEPTION 'Checkout quote changed'; END IF;

  SELECT * INTO attempt FROM public.invoice_checkout_attempts
    WHERE invoice_id=p_invoice AND organization_id=p_org AND state<>'expired'
      AND NOT (portal_checkout AND state='verified');
  IF FOUND THEN RETURN attempt; END IF;

  UPDATE public.invoices SET sandbox_payment_channel='mjv_pay'
    WHERE id=p_invoice AND organization_id=p_org AND sandbox_payment_channel IS NULL;
  INSERT INTO public.invoice_checkout_attempts (
    organization_id,invoice_id,merchant_account_id,amount_cents,method,connect_direct,portal_checkout,quoted_balance_cents
  ) VALUES (
    p_org,p_invoice,quote.stripe_account_id,p_confirmed_amount_cents,p_method,true,true,p_balance_cents
  ) RETURNING * INTO attempt;
  RETURN attempt;
END;
$$;

-- Retain full-balance callers during a rolling migration.
CREATE OR REPLACE FUNCTION public.reserve_mjv_pay_invoice_checkout(
  p_org uuid,p_invoice uuid,p_contact uuid,p_method text,p_confirmed_amount_cents bigint
)
RETURNS public.invoice_checkout_attempts
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT * FROM public.reserve_mjv_pay_invoice_checkout(
   p_org,p_invoice,p_contact,p_method,p_confirmed_amount_cents,p_confirmed_amount_cents
 );
$$;
DROP FUNCTION public.reserve_mjv_pay_invoice_checkout_internal(uuid,uuid,uuid,text);

REVOKE ALL ON FUNCTION public.read_mjv_pay_portal_amounts(uuid,uuid,uuid),
  public.reserve_mjv_pay_invoice_checkout(uuid,uuid,uuid,text,bigint,bigint)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.read_mjv_pay_portal_amounts(uuid,uuid,uuid),
  public.reserve_mjv_pay_invoice_checkout(uuid,uuid,uuid,text,bigint,bigint) TO service_role;

CREATE OR REPLACE FUNCTION public.record_sandbox_invoice_settlement(p_org uuid,p_attempt uuid,p_intent text,p_details jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a public.invoice_checkout_attempts%ROWTYPE; i public.invoices%ROWTYPE; pid uuid;
BEGIN
 IF current_setting('mjv.isolated_payment_test_database',true) IS DISTINCT FROM 'on' THEN RAISE EXCEPTION 'Sandbox ledger disabled'; END IF;
 IF p_intent IS NULL OR p_intent !~ '^pi_[A-Za-z0-9]+$' OR p_details IS NULL OR jsonb_typeof(p_details)<>'object' THEN RAISE EXCEPTION 'Invalid evidence'; END IF;
 -- Match reservation lock order and preserve replay after a subsequent payment.
 SELECT invoice_id INTO pid FROM public.invoice_checkout_attempts WHERE id=p_attempt AND organization_id=p_org;
 IF NOT FOUND THEN RAISE EXCEPTION 'Attempt unavailable'; END IF;
 SELECT * INTO STRICT i FROM public.invoices WHERE id=pid AND organization_id=p_org FOR UPDATE;
 SELECT * INTO a FROM public.invoice_checkout_attempts WHERE id=p_attempt AND organization_id=p_org FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Attempt unavailable'; END IF;
 IF a.state='verified' THEN
  IF a.payment_intent_id IS DISTINCT FROM p_intent THEN RAISE EXCEPTION 'Settlement conflict'; END IF;
  SELECT id INTO STRICT pid FROM public.payments WHERE organization_id=p_org AND invoice_id=a.invoice_id AND stripe_payment_intent_id=p_intent AND provider_environment='sandbox' AND amount=a.amount_cents::numeric/100;
  RETURN pid;
 END IF;
 IF a.state<>'open' OR a.session_id IS NULL THEN RAISE EXCEPTION 'Attempt unavailable'; END IF;
 IF NOT FOUND OR i.status NOT IN ('submitted','sent','partial','overdue') OR i.amount_due*100 IS DISTINCT FROM COALESCE(a.quoted_balance_cents, a.amount_cents)::numeric THEN RAISE EXCEPTION 'Invoice balance changed'; END IF;
 IF EXISTS(SELECT 1 FROM public.payments WHERE stripe_payment_intent_id=p_intent OR (payment_processor='stripe' AND processor_transaction_id=p_intent)) THEN RAISE EXCEPTION 'Duplicate provider transaction'; END IF;
 UPDATE public.invoice_checkout_attempts SET state='verified',payment_intent_id=p_intent WHERE id=a.id;
 INSERT INTO public.payments(organization_id,company_id,invoice_id,amount,convenience_fee_amount,payment_method,payment_date,payment_processor,processor_transaction_id,stripe_payment_intent_id,provider_environment,provider_merchant_account_id,provider_details)
 VALUES(p_org,p_org,a.invoice_id,a.amount_cents::numeric/100,0,CASE WHEN a.method='card' THEN 'credit_card' ELSE 'ach' END,current_date,'stripe',p_intent,p_intent,'sandbox',a.merchant_account_id,p_details) RETURNING id INTO pid;
 RETURN pid;
END $$;
