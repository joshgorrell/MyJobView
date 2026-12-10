ALTER TABLE public.stripe_recurring_authorizations ADD COLUMN connect_direct boolean NOT NULL DEFAULT false;
ALTER TABLE public.stripe_recurring_attempts
  ALTER COLUMN vault_secret_id DROP NOT NULL,
  ADD COLUMN connect_direct boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT recurring_attempt_credential_scope CHECK (connect_direct = (vault_secret_id IS NULL));

-- A separate authorization scope prevents an existing merchant route from consuming Connect consent.
CREATE FUNCTION public.read_mjv_pay_recurring_account(p_org uuid, p_contact uuid)
RETURNS text LANGUAGE sql SECURITY DEFINER SET search_path = ''
AS $$
  SELECT c.stripe_account_id
  FROM public.mjv_pay_connect_accounts c
  JOIN public.organizations o ON o.id = c.organization_id
  JOIN public.contacts ct ON ct.organization_id = o.id AND ct.id = p_contact
  WHERE c.organization_id = p_org AND c.environment = 'sandbox' AND c.activated_at IS NOT NULL
    AND o.payment_processor IS NULL
    AND EXISTS (SELECT 1 FROM public.company_settings s WHERE s.organization_id = o.id)
    AND NOT EXISTS (
      SELECT 1 FROM public.company_settings s WHERE s.organization_id = o.id
        AND (s.cc_convenience_fee_enabled IS NOT FALSE OR s.portal_invoices_enabled IS NOT TRUE)
    )
    AND current_setting('mjv.isolated_payment_test_database', true) = 'on'
$$;

CREATE FUNCTION public.record_mjv_pay_recurring_authorization(
  p_org uuid, p_contact uuid, p_merchant text, p_customer text, p_setup text,
  p_method text, p_consent text, p_max bigint
)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE a public.stripe_recurring_authorizations%ROWTYPE;
BEGIN
  PERFORM 1 FROM public.mjv_pay_connect_accounts WHERE organization_id = p_org FOR UPDATE;
  IF public.read_mjv_pay_recurring_account(p_org, p_contact) IS DISTINCT FROM p_merchant
     OR p_merchant IS NULL OR p_max IS NULL OR p_max NOT BETWEEN 1 AND 9999999999 THEN
    RAISE EXCEPTION 'MJV Pay authorization unavailable';
  END IF;
  SELECT * INTO a FROM public.stripe_recurring_authorizations
    WHERE organization_id = p_org AND merchant_account_id = p_merchant AND setup_intent_id = p_setup;
  IF FOUND THEN
    IF NOT a.connect_direct OR a.contact_id IS DISTINCT FROM p_contact OR a.stripe_customer_id IS DISTINCT FROM p_customer
       OR a.payment_method_id IS DISTINCT FROM p_method OR a.consent_reference IS DISTINCT FROM p_consent
       OR a.max_amount_cents IS DISTINCT FROM p_max OR a.revoked_at IS NOT NULL THEN
      RAISE EXCEPTION 'Authorization replay mismatch';
    END IF;
    RETURN a.id;
  END IF;
  INSERT INTO public.stripe_recurring_authorizations
    (organization_id, contact_id, merchant_account_id, stripe_customer_id, setup_intent_id,
     payment_method_id, consent_reference, max_amount_cents, connect_direct)
  VALUES (p_org, p_contact, p_merchant, p_customer, p_setup, p_method, p_consent, p_max, true)
  RETURNING * INTO a;
  RETURN a.id;
END;
$$;

CREATE FUNCTION public.revoke_mjv_pay_recurring_authorization(p_org uuid, p_contact uuid, p_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF current_setting('mjv.isolated_payment_test_database', true) IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'Sandbox ledger disabled';
  END IF;
  UPDATE public.stripe_recurring_authorizations SET revoked_at = COALESCE(revoked_at, now())
    WHERE id = p_id AND organization_id = p_org AND contact_id = p_contact AND connect_direct;
  RETURN FOUND;
END;
$$;

CREATE FUNCTION public.claim_mjv_pay_recurring_invoice(p_org uuid, p_invoice uuid, p_authorization uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  i public.invoices%ROWTYPE;
  a public.stripe_recurring_authorizations%ROWTYPE;
  attempt_id uuid;
BEGIN
  SELECT * INTO STRICT i FROM public.invoices WHERE id = p_invoice AND organization_id = p_org FOR UPDATE;
  SELECT * INTO STRICT a FROM public.stripe_recurring_authorizations
    WHERE id = p_authorization AND organization_id = p_org AND contact_id = i.contact_id
      AND connect_direct AND revoked_at IS NULL FOR UPDATE;
  IF i.source_type IS DISTINCT FROM 'recurring' OR i.invoice_type IS DISTINCT FROM 'recurring'
     OR NOT EXISTS (
       SELECT 1 FROM public.read_mjv_pay_checkout_quote(p_org, p_invoice, i.contact_id) q
       WHERE q.card_available AND q.amount_cents <= a.max_amount_cents
         AND q.stripe_account_id = a.merchant_account_id
     )
     OR public.read_mjv_pay_recurring_account(p_org, i.contact_id) IS DISTINCT FROM a.merchant_account_id THEN
    RAISE EXCEPTION 'Invoice outside authorization';
  END IF;
  INSERT INTO public.stripe_recurring_attempts
    (organization_id, invoice_id, authorization_id, merchant_account_id, amount_cents,
     connect_direct, execution_state, claimed_at)
  VALUES (p_org, p_invoice, a.id, a.merchant_account_id, i.amount_due * 100, true, 'claimed', now())
  ON CONFLICT (organization_id, invoice_id) DO NOTHING
  RETURNING id INTO attempt_id;
  RETURN attempt_id;
END;
$$;

CREATE FUNCTION public.read_mjv_pay_recurring_context(p_org uuid, p_attempt uuid)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = ''
AS $$
  SELECT jsonb_build_object('attempt', to_jsonb(r), 'authorization', to_jsonb(a))
    FROM public.stripe_recurring_attempts r
    JOIN public.stripe_recurring_authorizations a ON a.id = r.authorization_id
      AND a.organization_id = r.organization_id AND a.merchant_account_id = r.merchant_account_id
    WHERE r.id = p_attempt AND r.organization_id = p_org AND r.connect_direct AND a.connect_direct
      AND current_setting('mjv.isolated_payment_test_database', true) = 'on'
      AND (r.execution_state = 'submitted' OR (r.execution_state = 'claimed' AND a.revoked_at IS NULL
        AND public.read_mjv_pay_recurring_account(r.organization_id, a.contact_id) = r.merchant_account_id
        AND EXISTS (SELECT 1 FROM public.read_mjv_pay_checkout_quote(r.organization_id, r.invoice_id, a.contact_id) q
          WHERE q.card_available AND q.amount_cents = r.amount_cents AND q.stripe_account_id = r.merchant_account_id)))
$$;

REVOKE ALL ON FUNCTION public.read_mjv_pay_recurring_account(uuid, uuid),
  public.record_mjv_pay_recurring_authorization(uuid, uuid, text, text, text, text, text, bigint),
  public.revoke_mjv_pay_recurring_authorization(uuid, uuid, uuid),
  public.claim_mjv_pay_recurring_invoice(uuid, uuid, uuid),
  public.read_mjv_pay_recurring_context(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.read_mjv_pay_recurring_account(uuid, uuid),
  public.record_mjv_pay_recurring_authorization(uuid, uuid, text, text, text, text, text, bigint),
  public.revoke_mjv_pay_recurring_authorization(uuid, uuid, uuid),
  public.claim_mjv_pay_recurring_invoice(uuid, uuid, uuid),
  public.read_mjv_pay_recurring_context(uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.reserve_sandbox_stripe_recurring(p_org uuid,p_invoice uuid,p_authorization uuid)
RETURNS public.stripe_recurring_attempts LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE i public.invoices%ROWTYPE; a public.stripe_recurring_authorizations%ROWTYPE; c public.invoice_provider_connections%ROWTYPE; r public.stripe_recurring_attempts%ROWTYPE;
BEGIN
 IF current_setting('mjv.isolated_payment_test_database',true) IS DISTINCT FROM 'on' THEN RAISE EXCEPTION 'Sandbox ledger disabled'; END IF;
 SELECT * INTO STRICT i FROM public.invoices WHERE id=p_invoice AND organization_id=p_org FOR UPDATE;
 SELECT * INTO STRICT a FROM public.stripe_recurring_authorizations WHERE id=p_authorization AND organization_id=p_org AND contact_id=i.contact_id AND revoked_at IS NULL AND NOT connect_direct FOR UPDATE;
 IF i.status IS NULL OR i.status NOT IN ('submitted','sent','partial','overdue') OR i.amount_due IS NULL OR i.amount_due<=0 OR i.amount_due*100>a.max_amount_cents THEN RAISE EXCEPTION 'Invoice outside authorization'; END IF;
 SELECT c0.* INTO STRICT c FROM public.invoice_provider_connections c0 JOIN public.invoice_provider_routes r0 USING(organization_id,provider,environment) WHERE c0.organization_id=p_org AND c0.provider='stripe' AND c0.environment='sandbox' AND c0.enabled AND c0.verified_at IS NOT NULL AND r0.method='recurring' AND c0.merchant_account_id=a.merchant_account_id;
 SELECT * INTO r FROM public.stripe_recurring_attempts WHERE organization_id=p_org AND invoice_id=p_invoice;
 IF FOUND THEN
 IF r.connect_direct OR r.authorization_id<>a.id OR r.amount_cents<>i.amount_due*100 OR r.vault_secret_id<>c.vault_secret_id THEN RAISE EXCEPTION 'Recurring attempt requires review'; END IF;
 RETURN r;
 END IF;
 INSERT INTO public.stripe_recurring_attempts(organization_id,invoice_id,authorization_id,merchant_account_id,vault_secret_id,amount_cents) VALUES(p_org,p_invoice,a.id,c.merchant_account_id,c.vault_secret_id,i.amount_due*100) RETURNING * INTO r;
 RETURN r;
END $$;

CREATE OR REPLACE FUNCTION public.record_sandbox_stripe_recurring_authorization(p_org uuid,p_contact uuid,p_merchant text,p_customer text,p_setup text,p_method text,p_consent text,p_max bigint)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a public.stripe_recurring_authorizations%ROWTYPE;
BEGIN
 IF current_setting('mjv.isolated_payment_test_database',true) IS DISTINCT FROM 'on' THEN RAISE EXCEPTION 'Sandbox ledger disabled'; END IF;
 PERFORM 1 FROM public.invoice_provider_connections WHERE organization_id=p_org AND provider='stripe' AND environment='sandbox' AND merchant_account_id=p_merchant AND verified_at IS NOT NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Merchant unavailable'; END IF;
 PERFORM 1 FROM public.contacts WHERE id=p_contact AND organization_id=p_org;
 IF NOT FOUND THEN RAISE EXCEPTION 'Contact unavailable'; END IF;
 SELECT * INTO a FROM public.stripe_recurring_authorizations WHERE organization_id=p_org AND merchant_account_id=p_merchant AND setup_intent_id=p_setup;
 IF FOUND THEN
 IF a.connect_direct OR a.contact_id IS DISTINCT FROM p_contact OR a.stripe_customer_id IS DISTINCT FROM p_customer OR a.payment_method_id IS DISTINCT FROM p_method OR a.consent_reference IS DISTINCT FROM p_consent OR a.max_amount_cents IS DISTINCT FROM p_max OR a.revoked_at IS NOT NULL THEN RAISE EXCEPTION 'Authorization replay mismatch'; END IF;
 RETURN a.id;
 END IF;
 INSERT INTO public.stripe_recurring_authorizations(organization_id,contact_id,merchant_account_id,stripe_customer_id,setup_intent_id,payment_method_id,consent_reference,max_amount_cents) VALUES(p_org,p_contact,p_merchant,p_customer,p_setup,p_method,p_consent,p_max) RETURNING * INTO a;
 RETURN a.id;
END $$;

CREATE OR REPLACE FUNCTION public.revoke_sandbox_stripe_recurring_authorization(p_org uuid,p_contact uuid,p_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 UPDATE public.stripe_recurring_authorizations SET revoked_at=COALESCE(revoked_at,now()) WHERE id=p_id AND organization_id=p_org AND contact_id=p_contact AND NOT connect_direct;
 RETURN FOUND;
END $$;
