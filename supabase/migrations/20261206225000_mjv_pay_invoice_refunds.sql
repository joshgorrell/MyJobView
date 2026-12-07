CREATE TABLE public.mjv_pay_invoice_refund_requests (
 request_id uuid PRIMARY KEY,
 payment_id uuid NOT NULL REFERENCES public.payments(id) ON DELETE RESTRICT,
 actor_id uuid NOT NULL,
 amount_cents bigint NOT NULL CHECK (amount_cents BETWEEN 1 AND 9999999999),
 refund_ref text UNIQUE CHECK (refund_ref ~ '^re_[A-Za-z0-9]+$'),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX mjv_pay_invoice_refund_pending ON public.mjv_pay_invoice_refund_requests(payment_id) WHERE refund_ref IS NULL;
ALTER TABLE public.mjv_pay_invoice_refund_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mjv_pay_invoice_refund_requests FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.read_mjv_pay_invoice_refund_capacity(p_org uuid,p_invoice uuid)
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
 WHERE current_setting('mjv.isolated_payment_test_database',true)='on'
   AND p.organization_id=p_org AND p.invoice_id=p_invoice AND i.security_billing_cycle_id IS NULL
   AND i.status IN ('submitted','sent','partial','overdue','paid')
   AND p.payment_method='credit_card' AND p.qbo_payment_id IS NULL AND capacity.requires_review IS FALSE
   AND NOT EXISTS(SELECT 1 FROM public.mjv_pay_qbo_exports e WHERE e.payment_id=p.id)
   AND NOT EXISTS(SELECT 1 FROM public.stripe_payment_ach_return_evidence e WHERE e.payment_id=p.id)
   AND (
     EXISTS(SELECT 1 FROM public.invoice_checkout_attempts a WHERE a.organization_id=p_org AND a.invoice_id=i.id
       AND a.connect_direct AND a.state='verified' AND a.merchant_account_id=c.stripe_account_id AND a.payment_intent_id=p.stripe_payment_intent_id)
     OR EXISTS(SELECT 1 FROM public.stripe_recurring_attempts a WHERE a.organization_id=p_org AND a.invoice_id=i.id
       AND a.connect_direct AND a.settled_payment_id=p.id AND a.merchant_account_id=c.stripe_account_id AND a.payment_intent_id=p.stripe_payment_intent_id)
   );
$$;
REVOKE ALL ON FUNCTION public.read_mjv_pay_invoice_refund_capacity(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.read_finance_mjv_pay_invoice_refunds(p_invoice uuid)
RETURNS TABLE(payment_id uuid,available_cents bigint,pending boolean)
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT capacity.* FROM public.profiles p
 CROSS JOIN LATERAL public.read_mjv_pay_invoice_refund_capacity(p.organization_id,p_invoice) capacity
 WHERE p.id=auth.uid() AND p.is_active AND p.role IN ('admin','finance');
$$;
REVOKE ALL ON FUNCTION public.read_finance_mjv_pay_invoice_refunds(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.read_finance_mjv_pay_invoice_refunds(uuid) TO authenticated;

CREATE FUNCTION public.reserve_mjv_pay_invoice_refund(p_org uuid,p_invoice uuid,p_payment uuid,p_actor uuid,p_request uuid,p_cents bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE pay public.payments%ROWTYPE; prior public.mjv_pay_invoice_refund_requests%ROWTYPE;
BEGIN
 IF current_setting('mjv.isolated_payment_test_database',true) IS DISTINCT FROM 'on'
  OR p_request IS NULL OR p_cents IS NULL OR p_cents NOT BETWEEN 1 AND 9999999999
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

CREATE FUNCTION public.reconcile_requested_mjv_pay_invoice_refund(p_org uuid,p_merchant text,p_intent text,p_refund text,p_cents bigint,p_request uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE p public.payments%ROWTYPE; r public.mjv_pay_invoice_refund_requests%ROWTYPE; posted uuid;
BEGIN
 SELECT * INTO STRICT p FROM public.payments WHERE organization_id=p_org AND payment_processor='stripe'
  AND provider_environment='sandbox' AND provider_merchant_account_id=p_merchant AND stripe_payment_intent_id=p_intent;
 PERFORM 1 FROM public.invoices WHERE id=p.invoice_id AND organization_id=p_org FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Invoice unavailable'; END IF;
 SELECT * INTO STRICT r FROM public.mjv_pay_invoice_refund_requests WHERE request_id=p_request AND payment_id=p.id FOR UPDATE;
 IF r.amount_cents IS DISTINCT FROM p_cents OR (r.refund_ref IS NOT NULL AND r.refund_ref IS DISTINCT FROM p_refund)
 THEN RAISE EXCEPTION 'Refund evidence does not match the request'; END IF;
 posted:=public.reconcile_sandbox_stripe_refund(p_org,p_merchant,p_intent,p_refund,p_cents);
 UPDATE public.mjv_pay_invoice_refund_requests SET refund_ref=p_refund WHERE request_id=p_request AND refund_ref IS NULL;
 RETURN posted;
END $$;
REVOKE ALL ON FUNCTION public.reserve_mjv_pay_invoice_refund(uuid,uuid,uuid,uuid,uuid,bigint),
 public.reconcile_requested_mjv_pay_invoice_refund(uuid,text,text,text,bigint,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.reserve_mjv_pay_invoice_refund(uuid,uuid,uuid,uuid,uuid,bigint),
 public.reconcile_requested_mjv_pay_invoice_refund(uuid,text,text,text,bigint,uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.reserve_sandbox_mjv_pay_qbo_export(p_org uuid,p_payment uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE p public.payments%ROWTYPE; v_invoice uuid; v_request text;
BEGIN
 IF current_setting('mjv.isolated_payment_test_database',true) IS DISTINCT FROM 'on' THEN RAISE EXCEPTION 'Sandbox ledger disabled'; END IF;
 SELECT invoice_id INTO STRICT v_invoice FROM public.payments WHERE id=p_payment AND organization_id=p_org;
 PERFORM 1 FROM public.invoices WHERE id=v_invoice AND organization_id=p_org FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Invoice unavailable'; END IF;
 SELECT * INTO STRICT p FROM public.payments WHERE id=p_payment AND organization_id=p_org AND invoice_id=v_invoice AND payment_processor='stripe' AND provider_environment='sandbox' FOR UPDATE;
 IF p.qbo_payment_id IS NOT NULL OR p.stripe_payment_intent_id IS NULL OR p.amount<=coalesce(p.convenience_fee_amount,0) OR
 EXISTS(SELECT 1 FROM public.mjv_pay_invoice_refund_requests WHERE payment_id=p_payment) OR
 EXISTS(SELECT 1 FROM public.stripe_payment_refund_evidence WHERE payment_id=p_payment) OR
 EXISTS(SELECT 1 FROM public.stripe_payment_ach_return_evidence WHERE payment_id=p_payment) THEN RAISE EXCEPTION 'Receipt requires accounting review'; END IF;
 INSERT INTO public.mjv_pay_qbo_exports(payment_id,organization_id,request_id) VALUES(p_payment,p_org,'mjv-'||p_payment::text)
 ON CONFLICT(payment_id) DO NOTHING RETURNING request_id INTO v_request;
 RETURN v_request;
END $$;

CREATE OR REPLACE FUNCTION public.bind_sandbox_mjv_pay_qbo_payment(p_org uuid,p_payment uuid,p_merchant text,p_intent text,p_qbo_id text,p_invoice uuid,p_cents bigint)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE p public.payments%ROWTYPE;
BEGIN
 IF current_setting('mjv.isolated_payment_test_database',true) IS DISTINCT FROM 'on' THEN RAISE EXCEPTION 'Sandbox ledger disabled'; END IF;
 IF p_qbo_id IS NULL OR p_qbo_id !~ '^[0-9]+$' OR p_cents IS NULL OR p_cents<=0 THEN RAISE EXCEPTION 'Invalid accounting identity'; END IF;
 PERFORM 1 FROM public.invoices WHERE id=p_invoice AND organization_id=p_org FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Invoice unavailable'; END IF;
 SELECT * INTO STRICT p FROM public.payments WHERE id=p_payment AND organization_id=p_org AND invoice_id=p_invoice AND payment_processor='stripe' AND provider_environment='sandbox' AND provider_merchant_account_id=p_merchant AND stripe_payment_intent_id=p_intent FOR UPDATE;
 IF EXISTS(SELECT 1 FROM public.mjv_pay_invoice_refund_requests WHERE payment_id=p_payment)
 THEN RAISE EXCEPTION 'Refunded or refund-pending receipt requires accounting review'; END IF;
 IF round((p.amount-coalesce(p.convenience_fee_amount,0))*100)<>p_cents THEN RAISE EXCEPTION 'Accounting principal mismatch'; END IF;
 IF p.qbo_payment_id IS NOT NULL AND p.qbo_payment_id::text<>p_qbo_id THEN RAISE EXCEPTION 'Accounting identity already bound'; END IF;
 IF EXISTS(SELECT 1 FROM public.payments WHERE organization_id=p_org AND invoice_id=p_invoice AND qbo_payment_id::text=p_qbo_id AND id<>p_payment) THEN RAISE EXCEPTION 'Accounting payment already recorded'; END IF;
 UPDATE public.payments SET qbo_payment_id=p_qbo_id WHERE id=p_payment;
 RETURN p_payment;
END $$;
