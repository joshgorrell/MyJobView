-- Persist the choice before contacting either provider. A subsequent sync
-- cannot turn on QuickBooks checkout for an invoice using MJVPay.
ALTER TABLE public.invoices ADD COLUMN sandbox_payment_channel text
  CHECK (sandbox_payment_channel IN ('mjv_pay','quickbooks'));
ALTER TABLE public.invoices ADD CONSTRAINT sandbox_mjv_pay_has_no_qbo_checkout
  CHECK (sandbox_payment_channel IS DISTINCT FROM 'mjv_pay' OR NULLIF(btrim(qbo_payment_url),'') IS NULL);

CREATE FUNCTION public.guard_sandbox_invoice_payment_channel()
RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF TG_OP='UPDATE' THEN
   IF OLD.sandbox_payment_channel IS NOT NULL AND NEW.sandbox_payment_channel IS DISTINCT FROM OLD.sandbox_payment_channel
   THEN RAISE EXCEPTION 'Invoice payment channel is already assigned'; END IF;
   IF NEW.sandbox_payment_channel IS NOT DISTINCT FROM OLD.sandbox_payment_channel THEN RETURN NEW; END IF;
 END IF;
 IF NEW.sandbox_payment_channel IS NOT NULL AND (current_user IN ('anon','authenticated','service_role')
   OR current_setting('mjv.isolated_payment_test_database',true) IS DISTINCT FROM 'on')
 THEN RAISE EXCEPTION 'Sandbox payment channel cannot be assigned directly'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER guard_sandbox_invoice_payment_channel BEFORE INSERT OR UPDATE OF sandbox_payment_channel
 ON public.invoices FOR EACH ROW EXECUTE FUNCTION public.guard_sandbox_invoice_payment_channel();

-- Read-only quote. The reservation entry point rechecks the same policy under locks.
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
  LEFT JOIN public.invoice_checkout_attempts a ON a.invoice_id = i.id AND a.organization_id = o.id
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
    SELECT 1 FROM public.invoice_checkout_attempts WHERE invoice_id = p_invoice AND organization_id = p_org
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


CREATE FUNCTION public.reserve_invoice_qbo_payment_channel(p_org uuid,p_invoice uuid,p_sandbox boolean,p_mjv_enabled boolean,p_existing_mapping boolean)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE inv public.invoices%ROWTYPE; channel text;
BEGIN
 SELECT * INTO STRICT inv FROM public.invoices WHERE id=p_invoice AND organization_id=p_org FOR UPDATE;
 IF current_setting('mjv.isolated_payment_test_database',true) IS DISTINCT FROM 'on' THEN
   IF inv.sandbox_payment_channel='mjv_pay' THEN RAISE EXCEPTION 'Sandbox invoice payment route unavailable'; END IF;
   RETURN 'quickbooks';
 END IF;
 IF p_sandbox IS NOT TRUE THEN
   RAISE EXCEPTION 'Use a sandbox accounting connection in the isolated payment project';
 END IF;
 IF inv.sandbox_payment_channel IS NOT NULL THEN RETURN inv.sandbox_payment_channel; END IF;
 PERFORM 1 FROM public.organizations WHERE id=p_org FOR SHARE;
 PERFORM 1 FROM public.company_settings WHERE organization_id=p_org FOR SHARE;
 channel:='quickbooks';
 IF p_existing_mapping IS FALSE AND inv.qbo_invoice_id IS NULL AND NULLIF(btrim(inv.qbo_payment_url),'') IS NULL THEN
   IF p_mjv_enabled IS TRUE AND EXISTS (
     SELECT 1 FROM public.read_mjv_pay_checkout_quote(p_org,p_invoice,inv.contact_id) q WHERE q.card_available OR q.ach_available
   ) THEN channel:='mjv_pay';
   ELSIF EXISTS(SELECT 1 FROM public.invoice_checkout_attempts a
          WHERE a.organization_id=p_org AND a.invoice_id=p_invoice)
     OR EXISTS(SELECT 1 FROM public.stripe_recurring_attempts a WHERE a.organization_id=p_org AND a.invoice_id=p_invoice)
   THEN RAISE EXCEPTION 'Existing Stripe checkout requires accounting review';
   END IF;
   IF channel='quickbooks' AND EXISTS (
     SELECT 1 FROM public.invoice_provider_routes WHERE organization_id=p_org AND environment='sandbox'
     AND method IN ('card','ach') AND provider='stripe'
   ) THEN RAISE EXCEPTION 'Configured Stripe checkout requires accounting review'; END IF;
 END IF;
 UPDATE public.invoices SET sandbox_payment_channel=channel WHERE id=p_invoice AND organization_id=p_org;
 RETURN channel;
END $$;
REVOKE ALL ON FUNCTION public.reserve_invoice_qbo_payment_channel(uuid,uuid,boolean,boolean,boolean)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.reserve_invoice_qbo_payment_channel(uuid,uuid,boolean,boolean,boolean) TO service_role;

CREATE FUNCTION public.guard_sandbox_checkout_payment_channel()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE inv public.invoices%ROWTYPE;
BEGIN
 SELECT * INTO STRICT inv FROM public.invoices WHERE id=NEW.invoice_id AND organization_id=NEW.organization_id FOR UPDATE;
 IF inv.sandbox_payment_channel='quickbooks' OR NULLIF(btrim(inv.qbo_payment_url),'') IS NOT NULL
   OR (inv.qbo_invoice_id IS NOT NULL AND inv.sandbox_payment_channel IS DISTINCT FROM 'mjv_pay')
   OR (inv.sandbox_payment_channel='mjv_pay' AND NEW.connect_direct IS NOT TRUE)
 THEN RAISE EXCEPTION 'Invoice has a different payment channel'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_sandbox_checkout_payment_channel() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER guard_sandbox_checkout_payment_channel BEFORE INSERT ON public.invoice_checkout_attempts
 FOR EACH ROW EXECUTE FUNCTION public.guard_sandbox_checkout_payment_channel();

CREATE FUNCTION public.pin_sandbox_recurring_payment_channel()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE inv public.invoices%ROWTYPE;
BEGIN
 IF NEW.connect_direct IS NOT TRUE THEN RETURN NEW; END IF;
 SELECT * INTO STRICT inv FROM public.invoices WHERE id=NEW.invoice_id AND organization_id=NEW.organization_id FOR UPDATE;
 IF inv.sandbox_payment_channel='quickbooks' OR NULLIF(btrim(inv.qbo_payment_url),'') IS NOT NULL
   OR (inv.qbo_invoice_id IS NOT NULL AND inv.sandbox_payment_channel IS DISTINCT FROM 'mjv_pay')
 THEN RAISE EXCEPTION 'Invoice has a different payment channel'; END IF;
 UPDATE public.invoices SET sandbox_payment_channel='mjv_pay'
 WHERE organization_id=NEW.organization_id AND id=NEW.invoice_id AND sandbox_payment_channel IS NULL;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.pin_sandbox_recurring_payment_channel() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER pin_sandbox_recurring_payment_channel BEFORE INSERT ON public.stripe_recurring_attempts
 FOR EACH ROW EXECUTE FUNCTION public.pin_sandbox_recurring_payment_channel();
