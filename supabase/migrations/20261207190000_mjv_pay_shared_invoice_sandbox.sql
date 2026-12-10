-- Enable Connect invoice checkout and verified reversals in the dealer's database.
-- CREATE OR REPLACE preserves the service-only and Finance RPC privileges.
-- Stripe sandbox receipts retain their immutable provider environment.

CREATE OR REPLACE FUNCTION public.record_sandbox_stripe_refund_evidence(p_org uuid,p_merchant text,p_intent text,p_refund text,p_cents bigint)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE p public.payments%ROWTYPE; prior bigint; total bigint;
BEGIN

 IF p_cents IS NULL OR p_cents<=0 OR p_refund IS NULL OR p_refund !~ '^re_[A-Za-z0-9]+$' THEN RAISE EXCEPTION 'Invalid refund'; END IF;
 SELECT * INTO STRICT p FROM public.payments WHERE organization_id=p_org AND payment_processor='stripe' AND provider_environment='sandbox' AND provider_merchant_account_id=p_merchant AND stripe_payment_intent_id=p_intent FOR UPDATE;
 SELECT amount_cents INTO prior FROM public.stripe_payment_refund_evidence WHERE payment_id=p.id AND refund_id=p_refund;
 IF FOUND THEN
 IF prior<>p_cents THEN RAISE EXCEPTION 'Refund evidence mismatch'; END IF;
 RETURN p.id;
 END IF;
 SELECT COALESCE(sum(amount_cents),0) INTO total FROM public.stripe_payment_refund_evidence WHERE payment_id=p.id;
 IF total+p_cents>round(p.amount*100) THEN RAISE EXCEPTION 'Refund exceeds payment'; END IF;
 INSERT INTO public.stripe_payment_refund_evidence(payment_id,refund_id,amount_cents) VALUES(p.id,p_refund,p_cents);
 RETURN p.id;
END $$;

CREATE OR REPLACE FUNCTION public.persist_sandbox_refund_posting(p_org uuid,p_payment uuid)
RETURNS numeric LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE p public.payments%ROWTYPE; cents bigint; result numeric;
BEGIN

 SELECT * INTO STRICT p FROM public.payments WHERE id=p_payment AND organization_id=p_org AND payment_processor='stripe' AND provider_environment='sandbox';
 PERFORM 1 FROM public.invoices WHERE id=p.invoice_id AND organization_id=p_org FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Invoice unavailable'; END IF;
 -- Post all verified evidence on this invoice together, matching the existing recomputation.
 IF EXISTS(SELECT 1 FROM public.payments x JOIN public.stripe_payment_refund_evidence e ON e.payment_id=x.id WHERE x.invoice_id=p.invoice_id AND (x.organization_id IS DISTINCT FROM p_org OR x.provider_environment IS DISTINCT FROM 'sandbox' OR x.payment_processor IS DISTINCT FROM 'stripe' OR x.convenience_fee_amount IS DISTINCT FROM 0)) THEN RAISE EXCEPTION 'Refund allocation requires review'; END IF;
 INSERT INTO public.sandbox_stripe_refund_postings(payment_id,principal_cents)
 SELECT x.id,sum(e.amount_cents)::bigint FROM public.payments x JOIN public.stripe_payment_refund_evidence e ON e.payment_id=x.id WHERE x.invoice_id=p.invoice_id GROUP BY x.id
 ON CONFLICT(payment_id) DO UPDATE SET principal_cents=excluded.principal_cents;
 SELECT public.apply_sandbox_stripe_refund_balance(p_org,p_payment) INTO result;
 RETURN result;
END $$;

CREATE OR REPLACE FUNCTION public.restore_posted_sandbox_refund_balance()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE invoice_key uuid; reversed numeric; paid numeric;
BEGIN
 FOR invoice_key IN SELECT DISTINCT k FROM unnest(ARRAY[CASE WHEN TG_OP<>'INSERT' THEN OLD.invoice_id END,CASE WHEN TG_OP<>'DELETE' THEN NEW.invoice_id END]) AS u(k) WHERE k IS NOT NULL LOOP
 SELECT sum(r.principal_cents)/100 INTO reversed FROM public.sandbox_stripe_refund_postings r JOIN public.payments p ON p.id=r.payment_id WHERE p.invoice_id=invoice_key;
 IF reversed IS NULL THEN CONTINUE; END IF;

 PERFORM 1 FROM public.invoices WHERE id=invoice_key FOR UPDATE;
 SELECT COALESCE(sum(amount-convenience_fee_amount),0)-reversed INTO paid FROM public.payments WHERE invoice_id=invoice_key;
 IF paid<0 THEN RAISE EXCEPTION 'Refund exceeds principal'; END IF;
 UPDATE public.invoices SET amount_paid=paid,amount_due=total-paid,status=CASE WHEN paid=0 THEN 'submitted' WHEN paid>=total THEN 'paid' ELSE 'partial' END,updated_at=now() WHERE id=invoice_key;
 END LOOP;
 RETURN COALESCE(NEW,OLD);
END $$;

CREATE OR REPLACE FUNCTION public.reconcile_sandbox_stripe_refund(p_org uuid,p_merchant text,p_intent text,p_refund text,p_cents bigint)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE pid uuid; invoice_key uuid;
BEGIN

 SELECT invoice_id INTO STRICT invoice_key FROM public.payments WHERE organization_id=p_org AND payment_processor='stripe' AND provider_environment='sandbox' AND provider_merchant_account_id=p_merchant AND stripe_payment_intent_id=p_intent;
 -- Serialize all refund postings for the invoice before acquiring payment locks.
 PERFORM 1 FROM public.invoices WHERE id=invoice_key AND organization_id=p_org FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Invoice unavailable'; END IF;
 pid:=public.record_sandbox_stripe_refund_evidence(p_org,p_merchant,p_intent,p_refund,p_cents);
 PERFORM public.persist_sandbox_refund_posting(p_org,pid);
 RETURN pid;
END $$;

CREATE OR REPLACE FUNCTION public.record_sandbox_stripe_ach_return(p_org uuid,p_merchant text,p_intent text,p_dispute text,p_charge text,p_cents bigint)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE p public.payments%ROWTYPE; prior public.stripe_payment_ach_return_evidence%ROWTYPE; total numeric;
BEGIN

 IF p_cents IS NULL OR p_cents<=0 OR p_dispute IS NULL OR p_dispute !~ '^dp_[A-Za-z0-9]+$' OR p_charge IS NULL OR p_charge !~ '^ch_[A-Za-z0-9]+$' THEN RAISE EXCEPTION 'Invalid return'; END IF;
 SELECT * INTO STRICT p FROM public.payments WHERE organization_id=p_org AND payment_processor='stripe' AND provider_environment='sandbox' AND provider_merchant_account_id=p_merchant AND stripe_payment_intent_id=p_intent AND payment_method='ach' FOR UPDATE;
 SELECT * INTO prior FROM public.stripe_payment_ach_return_evidence WHERE payment_id=p.id AND dispute_id=p_dispute;
 IF FOUND THEN
 IF prior.amount_cents<>p_cents OR prior.charge_id<>p_charge THEN RAISE EXCEPTION 'Return evidence mismatch'; END IF;
 RETURN p.id;
 END IF;
 SELECT COALESCE(sum(amount_cents),0) INTO total FROM public.stripe_payment_ach_return_evidence WHERE payment_id=p.id;
 IF total+p_cents>round(p.amount*100) THEN RAISE EXCEPTION 'Return exceeds payment'; END IF;
 INSERT INTO public.stripe_payment_ach_return_evidence(payment_id,dispute_id,charge_id,amount_cents) VALUES(p.id,p_dispute,p_charge,p_cents);
 RETURN p.id;
END $$;

CREATE OR REPLACE FUNCTION public.reconcile_sandbox_stripe_ach_return(p_org uuid,p_merchant text,p_intent text,p_dispute text,p_charge text,p_cents bigint)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE pid uuid; invoice_key uuid; paid numeric; reversed numeric; i public.invoices%ROWTYPE;
BEGIN

 SELECT invoice_id INTO STRICT invoice_key FROM public.payments WHERE organization_id=p_org AND payment_processor='stripe' AND provider_environment='sandbox' AND provider_merchant_account_id=p_merchant AND stripe_payment_intent_id=p_intent;
 SELECT * INTO STRICT i FROM public.invoices WHERE id=invoice_key AND organization_id=p_org FOR UPDATE;
 pid:=public.record_sandbox_stripe_ach_return(p_org,p_merchant,p_intent,p_dispute,p_charge,p_cents);
 IF EXISTS(SELECT 1 FROM public.payments WHERE id=pid AND convenience_fee_amount IS DISTINCT FROM 0) THEN RAISE EXCEPTION 'Return allocation requires review'; END IF;
 INSERT INTO public.sandbox_stripe_refund_postings(payment_id,principal_cents)
 SELECT pid,sum(amount_cents)::bigint FROM public.stripe_payment_ach_return_evidence WHERE payment_id=pid
 ON CONFLICT(payment_id) DO UPDATE SET principal_cents=excluded.principal_cents;
 SELECT COALESCE(sum(r.principal_cents),0)/100 INTO reversed FROM public.sandbox_stripe_refund_postings r JOIN public.payments p ON p.id=r.payment_id WHERE p.invoice_id=invoice_key;
 SELECT COALESCE(sum(amount-convenience_fee_amount),0)-reversed INTO paid FROM public.payments WHERE invoice_id=invoice_key;
 IF paid<0 OR i.status IS NULL OR i.status NOT IN ('paid','partial','submitted','sent','overdue') THEN RAISE EXCEPTION 'Invoice requires review'; END IF;
 UPDATE public.invoices SET amount_paid=paid,amount_due=total-paid,status=CASE WHEN paid=0 THEN 'submitted' WHEN paid>=total THEN 'paid' ELSE 'partial' END,updated_at=now() WHERE id=invoice_key AND (amount_paid IS DISTINCT FROM paid OR amount_due IS DISTINCT FROM total-paid);
 RETURN pid;
END $$;

CREATE OR REPLACE FUNCTION public.apply_sandbox_stripe_refund_balance(p_org uuid,p_payment uuid)
RETURNS numeric LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE p public.payments%ROWTYPE; i public.invoices%ROWTYPE; paid numeric; reversed numeric;
BEGIN

 SELECT * INTO STRICT p FROM public.payments WHERE id=p_payment AND organization_id=p_org AND payment_processor='stripe' AND provider_environment='sandbox';
 SELECT * INTO STRICT i FROM public.invoices WHERE id=p.invoice_id AND organization_id=p_org FOR UPDATE;
 -- Recompute from all payments and evidence, not a delta from the previous balance.
 IF EXISTS(SELECT 1 FROM public.payments x JOIN public.stripe_payment_refund_evidence e ON e.payment_id=x.id WHERE x.invoice_id=i.id AND (x.organization_id IS DISTINCT FROM p_org OR x.provider_environment IS DISTINCT FROM 'sandbox' OR x.payment_processor IS DISTINCT FROM 'stripe' OR x.convenience_fee_amount IS DISTINCT FROM 0)) THEN RAISE EXCEPTION 'Refund allocation requires review'; END IF;
 SELECT COALESCE(sum(amount-convenience_fee_amount),0) INTO paid FROM public.payments WHERE invoice_id=i.id;
 SELECT COALESCE(sum(e.amount_cents),0)/100 INTO reversed FROM public.stripe_payment_refund_evidence e JOIN public.payments x ON x.id=e.payment_id WHERE x.invoice_id=i.id;
 SELECT reversed+COALESCE(sum(r.principal_cents),0)/100 INTO reversed FROM public.sandbox_stripe_refund_postings r JOIN public.payments x ON x.id=r.payment_id WHERE x.invoice_id=i.id AND EXISTS(SELECT 1 FROM public.stripe_payment_ach_return_evidence a WHERE a.payment_id=x.id);
 paid:=paid-reversed;
 IF paid<0 OR i.status NOT IN ('paid','partial','submitted','sent','overdue') OR i.status IS NULL THEN RAISE EXCEPTION 'Invoice requires review'; END IF;
 UPDATE public.invoices SET amount_paid=paid,amount_due=total-paid,status=CASE WHEN paid=0 THEN 'submitted' WHEN paid>=total THEN 'paid' ELSE 'partial' END,updated_at=now() WHERE id=i.id AND (amount_paid IS DISTINCT FROM paid OR amount_due IS DISTINCT FROM total-paid);
 RETURN paid;
END $$;

CREATE OR REPLACE FUNCTION public.read_mjv_pay_invoice_refund_capacity(p_org uuid,p_invoice uuid)
RETURNS TABLE(payment_id uuid,available_cents bigint,pending boolean)
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT p.id, CASE WHEN request.pending THEN 0 ELSE capacity.remaining_principal_cents END, request.pending
 FROM public.payments p
 JOIN public.invoices i ON i.id=p.invoice_id AND i.organization_id=p.organization_id
 JOIN public.mjv_pay_connect_accounts c ON c.organization_id=p.organization_id
   AND c.environment='sandbox' AND c.stripe_account_id=p.provider_merchant_account_id
 CROSS JOIN LATERAL public.preview_sandbox_stripe_refund_principal(p_org,p.id) capacity
 CROSS JOIN LATERAL (
   SELECT EXISTS(SELECT 1 FROM public.mjv_pay_invoice_refund_requests r WHERE r.payment_id=p.id AND r.refund_ref IS NULL) AS pending
 ) request
 WHERE p.organization_id=p_org AND p.invoice_id=p_invoice AND i.security_billing_cycle_id IS NULL
   AND i.status IN ('submitted','sent','partial','overdue','paid')
   AND p.payment_method IN ('credit_card','ach') AND p.qbo_payment_id IS NULL AND capacity.requires_review IS FALSE
   AND NOT EXISTS(SELECT 1 FROM public.mjv_pay_qbo_exports e WHERE e.payment_id=p.id)
   AND NOT EXISTS(SELECT 1 FROM public.stripe_payment_ach_return_evidence e WHERE e.payment_id=p.id)
   AND (
     EXISTS(SELECT 1 FROM public.invoice_checkout_attempts a WHERE a.organization_id=p_org AND a.invoice_id=i.id
       AND a.connect_direct AND a.state='verified' AND a.merchant_account_id=c.stripe_account_id AND a.payment_intent_id=p.stripe_payment_intent_id)
     OR EXISTS(SELECT 1 FROM public.stripe_recurring_attempts a WHERE a.organization_id=p_org AND a.invoice_id=i.id
       AND a.connect_direct AND a.settled_payment_id=p.id AND a.merchant_account_id=c.stripe_account_id AND a.payment_intent_id=p.stripe_payment_intent_id)
   );
$$;

CREATE OR REPLACE FUNCTION public.reserve_mjv_pay_invoice_refund(p_org uuid,p_invoice uuid,p_payment uuid,p_actor uuid,p_request uuid,p_cents bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE pay public.payments%ROWTYPE; prior public.mjv_pay_invoice_refund_requests%ROWTYPE;
BEGIN
 IF p_request IS NULL OR p_cents IS NULL OR p_cents NOT BETWEEN 1 AND 9999999999
  OR NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=p_actor AND organization_id=p_org AND is_active AND role IN ('admin','finance'))
 THEN RAISE EXCEPTION 'Invoice refund unavailable'; END IF;
 PERFORM 1 FROM public.invoices WHERE id=p_invoice AND organization_id=p_org FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Invoice unavailable'; END IF;
 SELECT * INTO STRICT pay FROM public.payments WHERE id=p_payment AND invoice_id=p_invoice AND organization_id=p_org FOR UPDATE;
 SELECT * INTO prior FROM public.mjv_pay_invoice_refund_requests WHERE request_id=p_request;
 IF FOUND THEN
  IF prior.payment_id<>p_payment OR prior.amount_cents<>p_cents THEN RAISE EXCEPTION 'Refund replay mismatch'; END IF;
  RETURN jsonb_build_object('status',CASE WHEN prior.refund_ref IS NULL THEN 'review_required' ELSE 'confirmed' END);
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.read_mjv_pay_invoice_refund_capacity(p_org,p_invoice) c
   WHERE c.payment_id=p_payment AND NOT c.pending AND c.available_cents>=p_cents)
 THEN RAISE EXCEPTION 'Invoice refund requires Finance review'; END IF;
 INSERT INTO public.mjv_pay_invoice_refund_requests(request_id,payment_id,actor_id,amount_cents)
 VALUES(p_request,p_payment,p_actor,p_cents);
 RETURN jsonb_build_object('status','reserved','payment',jsonb_build_object(
  'amount',pay.amount,'provider_environment',pay.provider_environment,'payment_processor',pay.payment_processor,
  'provider_merchant_account_id',pay.provider_merchant_account_id,'stripe_payment_intent_id',pay.stripe_payment_intent_id));
END $$;

CREATE OR REPLACE FUNCTION public.read_open_mjv_pay_invoice_session(p_org uuid,p_invoice uuid,p_contact uuid)
RETURNS SETOF public.invoice_checkout_attempts
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT a.* FROM public.invoice_checkout_attempts a
 JOIN public.invoices i ON i.id=a.invoice_id AND i.organization_id=a.organization_id
 JOIN public.mjv_pay_connect_accounts c ON c.organization_id=a.organization_id
   AND c.environment='sandbox' AND c.stripe_account_id=a.merchant_account_id
 WHERE a.organization_id=p_org AND a.invoice_id=p_invoice AND i.contact_id=p_contact
   AND i.portal_visible AND i.security_billing_cycle_id IS NULL
   AND a.connect_direct AND a.state='open' AND a.session_id IS NOT NULL;
$$;

CREATE OR REPLACE FUNCTION public.release_expired_mjv_pay_invoice_session(p_org uuid,p_invoice uuid,p_contact uuid,p_attempt uuid,p_account text,p_session text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 UPDATE public.invoice_checkout_attempts a SET state='expired'
 FROM public.invoices i
 WHERE a.id=p_attempt AND a.organization_id=p_org AND a.invoice_id=p_invoice
   AND i.id=p_invoice AND i.organization_id=p_org AND i.contact_id=p_contact AND i.portal_visible
   AND i.security_billing_cycle_id IS NULL
   AND a.connect_direct AND a.merchant_account_id=p_account AND a.session_id=p_session AND a.payment_intent_id IS NULL
   AND a.state IN ('open','expired');
 IF NOT FOUND THEN RAISE EXCEPTION 'Checkout attempt changed'; END IF;
END $$;

CREATE OR REPLACE FUNCTION public.read_confirmed_mjv_pay_invoice_session(p_org uuid,p_invoice uuid,p_contact uuid,p_attempt uuid)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS (
   SELECT 1 FROM public.invoice_checkout_attempts a
   JOIN public.invoices i ON i.id=a.invoice_id AND i.organization_id=a.organization_id
   WHERE a.organization_id=p_org AND a.invoice_id=p_invoice AND i.contact_id=p_contact
     AND i.portal_visible AND i.security_billing_cycle_id IS NULL
     AND a.id=p_attempt AND a.connect_direct AND a.state='verified' AND a.payment_intent_id IS NOT NULL
 );
$$;

CREATE OR REPLACE FUNCTION public.read_mjv_pay_portal_amounts(p_org uuid, p_invoice uuid, p_contact uuid)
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
    )
    AND i.status IN ('submitted','sent','partial','overdue')
    AND i.amount_due * 100 BETWEEN 50 AND 9999999999
    AND i.amount_due * 100 = trunc(i.amount_due * 100)
    AND c.environment = 'sandbox' AND c.activated_at IS NOT NULL
    AND (a.id IS NULL OR (a.connect_direct AND a.merchant_account_id = c.stripe_account_id
      AND a.state IN ('reserved','open') AND COALESCE(a.quoted_balance_cents, a.amount_cents) = i.amount_due * 100));
$$;

CREATE OR REPLACE FUNCTION public.record_sandbox_invoice_settlement(p_org uuid,p_attempt uuid,p_intent text,p_details jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a public.invoice_checkout_attempts%ROWTYPE; i public.invoices%ROWTYPE; pid uuid;
BEGIN

 IF p_intent IS NULL OR p_intent !~ '^pi_[A-Za-z0-9]+$' OR p_details IS NULL OR jsonb_typeof(p_details)<>'object' THEN RAISE EXCEPTION 'Invalid evidence'; END IF;
 -- Match reservation lock order and preserve replay after a subsequent payment.
 SELECT invoice_id INTO pid FROM public.invoice_checkout_attempts WHERE id=p_attempt AND organization_id=p_org;
 IF NOT FOUND THEN RAISE EXCEPTION 'Attempt unavailable'; END IF;
 SELECT * INTO STRICT i FROM public.invoices WHERE id=pid AND organization_id=p_org FOR UPDATE;
 SELECT * INTO a FROM public.invoice_checkout_attempts WHERE id=p_attempt AND organization_id=p_org FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Attempt unavailable'; END IF;
 IF a.connect_direct IS NOT TRUE
    AND current_setting('mjv.isolated_payment_test_database',true) IS DISTINCT FROM 'on'
 THEN RAISE EXCEPTION 'Legacy Stripe sandbox ledger disabled'; END IF;
 IF a.state='verified' THEN
  IF a.payment_intent_id IS DISTINCT FROM p_intent THEN RAISE EXCEPTION 'Settlement conflict'; END IF;
  SELECT id INTO STRICT pid FROM public.payments WHERE organization_id=p_org AND invoice_id=a.invoice_id AND stripe_payment_intent_id=p_intent AND provider_environment='sandbox' AND amount=a.amount_cents::numeric/100;
  RETURN pid;
 END IF;
 IF a.state<>'open' OR a.session_id IS NULL THEN RAISE EXCEPTION 'Attempt unavailable'; END IF;
 IF NOT FOUND OR i.status NOT IN ('submitted','sent','partial','overdue') OR i.amount_due*100 IS DISTINCT FROM COALESCE(a.quoted_balance_cents, a.amount_cents)::numeric THEN RAISE EXCEPTION 'Invoice balance changed'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('stripe-sandbox-settlement:' || p_intent,0));
 IF EXISTS(SELECT 1 FROM public.payments WHERE stripe_payment_intent_id=p_intent OR (payment_processor='stripe' AND processor_transaction_id=p_intent)) THEN RAISE EXCEPTION 'Duplicate provider transaction'; END IF;
 UPDATE public.invoice_checkout_attempts SET state='verified',payment_intent_id=p_intent WHERE id=a.id;
 INSERT INTO public.payments(organization_id,company_id,invoice_id,amount,convenience_fee_amount,payment_method,payment_date,payment_processor,processor_transaction_id,stripe_payment_intent_id,provider_environment,provider_merchant_account_id,provider_details)
 VALUES(p_org,p_org,a.invoice_id,a.amount_cents::numeric/100,0,CASE WHEN a.method='card' THEN 'credit_card' ELSE 'ach' END,current_date,'stripe',p_intent,p_intent,'sandbox',a.merchant_account_id,p_details) RETURNING id INTO pid;
 RETURN pid;
END $$;

CREATE OR REPLACE FUNCTION public.guard_sandbox_invoice_payment_channel()
RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF TG_OP='UPDATE' THEN
   IF OLD.sandbox_payment_channel IS NOT NULL AND NEW.sandbox_payment_channel IS DISTINCT FROM OLD.sandbox_payment_channel
   THEN RAISE EXCEPTION 'Invoice payment channel is already assigned'; END IF;
   IF NEW.sandbox_payment_channel IS NOT DISTINCT FROM OLD.sandbox_payment_channel THEN RETURN NEW; END IF;
 END IF;
 IF NEW.sandbox_payment_channel IS NOT NULL AND current_user IN ('anon','authenticated','service_role')
 THEN RAISE EXCEPTION 'Sandbox payment channel cannot be assigned directly'; END IF;
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.reserve_invoice_qbo_payment_channel(p_org uuid,p_invoice uuid,p_sandbox boolean,p_mjv_enabled boolean,p_existing_mapping boolean)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE inv public.invoices%ROWTYPE; channel text;
BEGIN
 SELECT * INTO STRICT inv FROM public.invoices WHERE id=p_invoice AND organization_id=p_org FOR UPDATE;
 IF p_sandbox IS NOT TRUE OR current_setting('mjv.isolated_payment_test_database',true) IS DISTINCT FROM 'on' THEN
   IF inv.sandbox_payment_channel='mjv_pay' THEN
     RAISE EXCEPTION 'Sandbox invoice payment route unavailable for accounting sync';
   END IF;
   -- Serialize QuickBooks invoice creation with a possible Stripe reservation.
   -- Once reserved, a QuickBooks invoice can never accept a sandbox checkout.
   IF p_sandbox IS NOT TRUE AND inv.sandbox_payment_channel IS NULL AND p_mjv_enabled IS TRUE
      AND EXISTS (SELECT 1 FROM public.mjv_pay_connect_accounts c
        WHERE c.organization_id=p_org AND c.environment='sandbox' AND c.activated_at IS NOT NULL)
   THEN
     UPDATE public.invoices SET sandbox_payment_channel='quickbooks'
     WHERE id=p_invoice AND organization_id=p_org;
   END IF;
   RETURN 'quickbooks';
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

-- Service-side accounting may attach its own reference, but it cannot turn a
-- Stripe test receipt into cash or attach that receipt to another invoice.
CREATE OR REPLACE FUNCTION public.guard_invoice_provider_details() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF TG_OP='UPDATE' AND OLD.provider_environment='sandbox' AND
   (NEW.provider_environment,NEW.payment_processor,NEW.provider_merchant_account_id,
    NEW.stripe_payment_intent_id,NEW.organization_id,NEW.invoice_id,NEW.amount,NEW.convenience_fee_amount)
   IS DISTINCT FROM
   (OLD.provider_environment,OLD.payment_processor,OLD.provider_merchant_account_id,
    OLD.stripe_payment_intent_id,OLD.organization_id,OLD.invoice_id,OLD.amount,OLD.convenience_fee_amount)
 THEN RAISE EXCEPTION 'Sandbox receipt identity and principal are immutable' USING ERRCODE='42501'; END IF;
 IF current_user NOT IN ('service_role','postgres','supabase_admin') THEN
  IF TG_OP='INSERT' THEN
   IF NEW.provider_environment IS NOT NULL OR NEW.provider_merchant_account_id IS NOT NULL OR NEW.provider_details IS NOT NULL THEN
    RAISE EXCEPTION 'Provider evidence is server managed' USING ERRCODE='42501';
   END IF;
  ELSIF (NEW.provider_environment,NEW.provider_merchant_account_id,NEW.provider_details) IS DISTINCT FROM
        (OLD.provider_environment,OLD.provider_merchant_account_id,OLD.provider_details) THEN
   RAISE EXCEPTION 'Provider evidence is server managed' USING ERRCODE='42501';
  END IF;
 END IF;
 RETURN NEW;
END $$;
