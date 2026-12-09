-- Extend the shared Connect sandbox authorizations. Existing card consent is unchanged.
ALTER TABLE public.stripe_recurring_authorizations
 ADD COLUMN payment_type text NOT NULL DEFAULT 'card',
 ADD COLUMN stripe_mandate_id text,
 ADD CONSTRAINT stripe_recurring_payment_type CHECK (
   (payment_type='card' AND stripe_mandate_id IS NULL) OR
   (payment_type='ach' AND connect_direct AND stripe_mandate_id IS NOT NULL
      AND stripe_mandate_id ~ '^mandate_[A-Za-z0-9]+$')
 );

CREATE OR REPLACE FUNCTION public.record_mjv_pay_recurring_authorization(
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
    IF NOT a.connect_direct OR a.payment_type<>'card' OR a.contact_id IS DISTINCT FROM p_contact OR a.stripe_customer_id IS DISTINCT FROM p_customer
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

CREATE FUNCTION public.record_mjv_pay_recurring_ach_authorization(
  p_org uuid, p_contact uuid, p_merchant text, p_customer text, p_setup text,
  p_method text, p_consent text, p_max bigint, p_mandate text
)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE a public.stripe_recurring_authorizations%ROWTYPE;
BEGIN
  PERFORM 1 FROM public.mjv_pay_connect_accounts WHERE organization_id = p_org FOR UPDATE;
  IF public.read_mjv_pay_recurring_account(p_org, p_contact) IS DISTINCT FROM p_merchant
     OR p_merchant IS NULL OR p_max IS NULL OR p_max NOT BETWEEN 1 AND 9999999999
     OR p_mandate IS NULL OR p_mandate !~ '^mandate_[A-Za-z0-9]+$'
     OR NOT EXISTS (
       SELECT 1 FROM public.mjv_pay_connect_accounts
       WHERE organization_id=p_org AND stripe_account_id=p_merchant AND environment='sandbox' AND ach_active
     ) THEN
    RAISE EXCEPTION 'MJV Pay authorization unavailable';
  END IF;
  SELECT * INTO a FROM public.stripe_recurring_authorizations
    WHERE organization_id = p_org AND merchant_account_id = p_merchant AND setup_intent_id = p_setup;
  IF FOUND THEN
    IF NOT a.connect_direct OR a.payment_type<>'ach' OR a.stripe_mandate_id IS DISTINCT FROM p_mandate OR a.contact_id IS DISTINCT FROM p_contact OR a.stripe_customer_id IS DISTINCT FROM p_customer
       OR a.payment_method_id IS DISTINCT FROM p_method OR a.consent_reference IS DISTINCT FROM p_consent
       OR a.max_amount_cents IS DISTINCT FROM p_max OR a.revoked_at IS NOT NULL THEN
      RAISE EXCEPTION 'Authorization replay mismatch';
    END IF;
    RETURN a.id;
  END IF;
  INSERT INTO public.stripe_recurring_authorizations
    (organization_id, contact_id, merchant_account_id, stripe_customer_id, setup_intent_id,
     payment_method_id, consent_reference, max_amount_cents, connect_direct,payment_type,stripe_mandate_id)
  VALUES (p_org, p_contact, p_merchant, p_customer, p_setup, p_method, p_consent, p_max, true,'ach',p_mandate)
  RETURNING * INTO a;
  RETURN a.id;
END;
$$;

REVOKE ALL ON FUNCTION public.record_mjv_pay_recurring_ach_authorization(uuid,uuid,text,text,text,text,text,bigint,text)
 FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.record_mjv_pay_recurring_ach_authorization(uuid,uuid,text,text,text,text,text,bigint,text)
 TO service_role;

-- Recheck due date and competing checkout under the invoice lock.
-- The public quote excludes reserved invoices. Only execution of its own
-- claimed recurring attempt can reuse the same quote with that claim present.
CREATE SCHEMA IF NOT EXISTS private;
CREATE FUNCTION private.read_mjv_pay_amounts(p_org uuid, p_invoice uuid, p_contact uuid, p_claimed_attempt uuid)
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
  WHERE i.id = p_invoice AND i.organization_id = p_org AND i.contact_id = p_contact
    AND i.portal_visible IS TRUE AND i.security_billing_cycle_id IS NULL
    AND NULLIF(btrim(i.qbo_payment_url), '') IS NULL
    AND i.invoice_type IS DISTINCT FROM 'deposit'
    AND (i.sandbox_payment_channel = 'mjv_pay'
      OR (i.sandbox_payment_channel IS NULL AND i.qbo_invoice_id IS NULL))
    AND NOT EXISTS (
      SELECT 1 FROM public.invoice_provider_routes r
      WHERE r.organization_id=o.id AND r.environment='sandbox' AND r.method IN ('card','ach')
    )
    AND NOT EXISTS (
      SELECT 1 FROM public.stripe_recurring_attempts r WHERE r.organization_id=p_org AND r.invoice_id=p_invoice
        AND (r.id IS DISTINCT FROM p_claimed_attempt OR r.execution_state<>'claimed')
    )
    AND i.status IN ('submitted','sent','partial','overdue')
    AND i.amount_due * 100 BETWEEN 50 AND 9999999999
    AND i.amount_due * 100 = trunc(i.amount_due * 100)
    AND c.environment = 'sandbox' AND c.activated_at IS NOT NULL
    AND (a.id IS NULL OR (a.connect_direct AND a.merchant_account_id = c.stripe_account_id
      AND a.state IN ('reserved','open') AND COALESCE(a.quoted_balance_cents, a.amount_cents) = i.amount_due * 100));
$$;
REVOKE ALL ON FUNCTION private.read_mjv_pay_amounts(uuid,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.read_mjv_pay_portal_amounts(p_org uuid,p_invoice uuid,p_contact uuid)
RETURNS TABLE (amount_cents bigint, card_available boolean, ach_available boolean, stripe_account_id text, reserved_cents bigint)
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT * FROM private.read_mjv_pay_amounts(p_org,p_invoice,p_contact,NULL);
$$;

CREATE OR REPLACE FUNCTION public.claim_mjv_pay_recurring_invoice(p_org uuid, p_invoice uuid, p_authorization uuid)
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
  IF EXISTS (SELECT 1 FROM public.stripe_recurring_attempts r WHERE r.organization_id=p_org AND r.invoice_id=p_invoice) THEN
    RETURN NULL;
  END IF;
  IF i.due_date IS NULL OR i.due_date > (now() AT TIME ZONE 'UTC')::date
     OR EXISTS (SELECT 1 FROM public.invoice_checkout_attempts c WHERE c.organization_id=p_org AND c.invoice_id=p_invoice)
     OR i.source_type IS DISTINCT FROM 'recurring' OR i.invoice_type IS DISTINCT FROM 'recurring'
     OR NOT EXISTS (
       SELECT 1 FROM public.read_mjv_pay_checkout_quote(p_org, p_invoice, i.contact_id) q
       WHERE CASE a.payment_type WHEN 'ach' THEN q.ach_available ELSE q.card_available END AND q.amount_cents <= a.max_amount_cents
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


CREATE OR REPLACE FUNCTION public.read_mjv_pay_recurring_context(p_org uuid, p_attempt uuid)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = ''
AS $$
  SELECT jsonb_build_object('attempt', to_jsonb(r), 'authorization', to_jsonb(a))
    FROM public.stripe_recurring_attempts r
    JOIN public.stripe_recurring_authorizations a ON a.id = r.authorization_id
      AND a.organization_id = r.organization_id AND a.merchant_account_id = r.merchant_account_id
    WHERE r.id = p_attempt AND r.organization_id = p_org AND r.connect_direct AND a.connect_direct
      AND EXISTS (SELECT 1 FROM public.mjv_pay_connect_accounts c WHERE c.organization_id=r.organization_id AND c.environment='sandbox' AND c.stripe_account_id=r.merchant_account_id)
      AND (r.execution_state = 'submitted' OR (r.execution_state = 'claimed' AND a.revoked_at IS NULL
        AND public.read_mjv_pay_recurring_account(r.organization_id, a.contact_id) = r.merchant_account_id
        AND EXISTS (SELECT 1 FROM private.read_mjv_pay_amounts(r.organization_id,r.invoice_id,a.contact_id,r.id) q
          WHERE CASE a.payment_type WHEN 'ach' THEN q.ach_available ELSE q.card_available END AND q.amount_cents = r.amount_cents AND q.stripe_account_id = r.merchant_account_id)))
$$;

-- Discovery only: execution still uses the existing atomic invoice claim.
CREATE OR REPLACE FUNCTION public.list_mjv_pay_due_recurring(p_limit integer DEFAULT 20)
RETURNS TABLE (organization_id uuid, invoice_id uuid, authorization_id uuid)
LANGUAGE sql SECURITY DEFINER SET search_path = ''
AS $$
 SELECT i.organization_id, i.id, a.id
 FROM public.invoices i
 JOIN LATERAL public.read_mjv_pay_checkout_quote(i.organization_id,i.id,i.contact_id) q ON (q.card_available OR q.ach_available)
 JOIN LATERAL (
   SELECT x.id FROM public.stripe_recurring_authorizations x
   WHERE x.organization_id=i.organization_id AND x.contact_id=i.contact_id
     AND x.connect_direct AND x.revoked_at IS NULL
     AND CASE x.payment_type WHEN 'ach' THEN q.ach_available ELSE q.card_available END
     AND x.merchant_account_id=q.stripe_account_id AND x.max_amount_cents>=q.amount_cents
   ORDER BY x.authorized_at DESC,x.id LIMIT 1
 ) a ON true
 WHERE i.source_type='recurring' AND i.invoice_type='recurring'
   AND i.due_date <= (now() AT TIME ZONE 'UTC')::date
   AND public.read_mjv_pay_recurring_account(i.organization_id,i.contact_id)=q.stripe_account_id
   AND NOT EXISTS (SELECT 1 FROM public.stripe_recurring_attempts r WHERE r.organization_id=i.organization_id AND r.invoice_id=i.id)
   AND NOT EXISTS (SELECT 1 FROM public.invoice_checkout_attempts c WHERE c.organization_id=i.organization_id AND c.invoice_id=i.id)
 ORDER BY i.due_date,i.id
 LIMIT greatest(0,least(coalesce(p_limit,20),50))
$$;
REVOKE ALL ON FUNCTION public.list_mjv_pay_due_recurring(integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.list_mjv_pay_due_recurring(integer) TO service_role;

-- Preserve legacy isolated routes; permit verified Connect sandbox receipts in shared database.
CREATE OR REPLACE FUNCTION public.record_sandbox_recurring_settlement(p_org uuid,p_attempt uuid,p_intent text,p_method text,p_details jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a public.stripe_recurring_attempts%ROWTYPE; i public.invoices%ROWTYPE; pid uuid;
BEGIN
 IF p_intent IS NULL OR p_intent !~ '^pi_[A-Za-z0-9]+$' OR p_method IS NULL OR p_method NOT IN ('credit_card','ach') OR p_details IS NULL OR jsonb_typeof(p_details)<>'object' THEN RAISE EXCEPTION 'Invalid evidence'; END IF;
 SELECT * INTO STRICT a FROM public.stripe_recurring_attempts WHERE id=p_attempt AND organization_id=p_org;
 SELECT * INTO STRICT i FROM public.invoices WHERE id=a.invoice_id AND organization_id=p_org FOR UPDATE;
 SELECT * INTO STRICT a FROM public.stripe_recurring_attempts WHERE id=p_attempt AND organization_id=p_org FOR UPDATE;
 IF current_setting('mjv.isolated_payment_test_database',true) IS DISTINCT FROM 'on' AND NOT (a.connect_direct AND EXISTS(SELECT 1 FROM public.mjv_pay_connect_accounts c WHERE c.organization_id=p_org AND c.environment='sandbox' AND c.stripe_account_id=a.merchant_account_id)) THEN RAISE EXCEPTION 'Sandbox ledger disabled'; END IF;
 IF a.execution_state<>'submitted' OR a.payment_intent_id IS DISTINCT FROM p_intent THEN RAISE EXCEPTION 'Settlement conflict'; END IF;
 IF a.connect_direct AND NOT EXISTS (
  SELECT 1 FROM public.stripe_recurring_authorizations x WHERE x.id=a.authorization_id
    AND x.organization_id=a.organization_id AND x.merchant_account_id=a.merchant_account_id
    AND p_method=CASE x.payment_type WHEN 'ach' THEN 'ach' ELSE 'credit_card' END
 ) THEN RAISE EXCEPTION 'Settlement payment method does not match consent'; END IF;
 IF a.settled_payment_id IS NOT NULL THEN
 SELECT id INTO STRICT pid FROM public.payments WHERE id=a.settled_payment_id AND organization_id=p_org AND invoice_id=a.invoice_id AND stripe_payment_intent_id=p_intent AND payment_method=p_method AND provider_environment='sandbox' AND provider_merchant_account_id=a.merchant_account_id AND amount=a.amount_cents::numeric/100;
 RETURN pid;
 END IF;
 IF i.status IS NULL OR i.status NOT IN ('submitted','sent','partial','overdue') OR i.amount_due*100 IS DISTINCT FROM a.amount_cents::numeric THEN RAISE EXCEPTION 'Invoice balance changed'; END IF;
 IF EXISTS(SELECT 1 FROM public.payments WHERE stripe_payment_intent_id=p_intent OR (payment_processor='stripe' AND processor_transaction_id=p_intent)) THEN RAISE EXCEPTION 'Duplicate provider transaction'; END IF;
 INSERT INTO public.payments(organization_id,company_id,invoice_id,amount,convenience_fee_amount,payment_method,payment_date,payment_processor,processor_transaction_id,stripe_payment_intent_id,provider_environment,provider_merchant_account_id,provider_details)
 VALUES(p_org,p_org,a.invoice_id,a.amount_cents::numeric/100,0,p_method,current_date,'stripe',p_intent,p_intent,'sandbox',a.merchant_account_id,p_details) RETURNING id INTO pid;
 UPDATE public.stripe_recurring_attempts SET settled_payment_id=pid,provider_status='succeeded' WHERE id=a.id;
 RETURN pid;
END $$;
REVOKE ALL ON FUNCTION public.record_sandbox_recurring_settlement(uuid,uuid,text,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.record_sandbox_recurring_settlement(uuid,uuid,text,text,jsonb) TO service_role;


-- A Stripe-verified terminal result closes the pending attempt for review.
-- Keep the original reservation so another collection cannot start automatically.
CREATE FUNCTION public.record_mjv_pay_recurring_ach_failure(p_org uuid,p_attempt uuid,p_intent text,p_status text)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 WITH changed AS (
  UPDATE public.stripe_recurring_attempts r SET execution_state='review',provider_status=p_status
  FROM public.stripe_recurring_authorizations a
  WHERE r.id=p_attempt AND r.organization_id=p_org AND r.payment_intent_id=p_intent
    AND r.execution_state='submitted' AND r.settled_payment_id IS NULL AND r.connect_direct
    AND a.id=r.authorization_id AND a.organization_id=r.organization_id
    AND a.merchant_account_id=r.merchant_account_id AND a.payment_type='ach'
    AND p_status IN ('requires_payment_method','canceled')
  RETURNING r.id
 )
 SELECT EXISTS(SELECT 1 FROM changed)
$$;
REVOKE ALL ON FUNCTION public.record_mjv_pay_recurring_ach_failure(uuid,uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.record_mjv_pay_recurring_ach_failure(uuid,uuid,text,text) TO service_role;
