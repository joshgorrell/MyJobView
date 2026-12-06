CREATE TABLE public.mjv_pay_qbo_exports(
 payment_id uuid PRIMARY KEY REFERENCES public.payments(id),
 organization_id uuid NOT NULL,
 request_id text NOT NULL UNIQUE,
 state text NOT NULL DEFAULT 'reserved' CHECK(state IN ('reserved','review_required','confirmed')),
 created_at timestamptz NOT NULL DEFAULT now(),
 qbo_payment_id text
);
ALTER TABLE public.mjv_pay_qbo_exports ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mjv_pay_qbo_exports FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.mjv_pay_qbo_exports TO service_role;
CREATE FUNCTION public.reserve_sandbox_mjv_pay_qbo_export(p_org uuid,p_payment uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE p public.payments%ROWTYPE; v_invoice uuid; v_request text;
BEGIN
 IF current_setting('mjv.isolated_payment_test_database',true) IS DISTINCT FROM 'on' THEN RAISE EXCEPTION 'Sandbox ledger disabled'; END IF;
 SELECT invoice_id INTO STRICT v_invoice FROM public.payments WHERE id=p_payment AND organization_id=p_org;
 PERFORM 1 FROM public.invoices WHERE id=v_invoice AND organization_id=p_org FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Invoice unavailable'; END IF;
 SELECT * INTO STRICT p FROM public.payments WHERE id=p_payment AND organization_id=p_org AND invoice_id=v_invoice AND payment_processor='stripe' AND provider_environment='sandbox' FOR UPDATE;
 IF p.qbo_payment_id IS NOT NULL OR p.stripe_payment_intent_id IS NULL OR p.amount<=coalesce(p.convenience_fee_amount,0) OR
 EXISTS(SELECT 1 FROM public.stripe_payment_refund_evidence WHERE payment_id=p_payment) OR
 EXISTS(SELECT 1 FROM public.stripe_payment_ach_return_evidence WHERE payment_id=p_payment) THEN RAISE EXCEPTION 'Receipt requires accounting review'; END IF;
 INSERT INTO public.mjv_pay_qbo_exports(payment_id,organization_id,request_id) VALUES(p_payment,p_org,'mjv-'||p_payment::text)
 ON CONFLICT(payment_id) DO NOTHING RETURNING request_id INTO v_request;
 RETURN v_request;
END $$;
REVOKE ALL ON FUNCTION public.reserve_sandbox_mjv_pay_qbo_export(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_sandbox_mjv_pay_qbo_export(uuid,uuid) TO service_role;
