-- Evidence attached to the existing payment; no automatic balance mutation until
-- downstream accounting and commission reversal semantics are certified.
CREATE TABLE public.stripe_payment_refund_evidence(
 payment_id uuid NOT NULL REFERENCES public.payments(id) ON DELETE RESTRICT,
 refund_id text NOT NULL CHECK(refund_id ~ '^re_[A-Za-z0-9]+$'),
 amount_cents bigint NOT NULL CHECK(amount_cents>0),
 recorded_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(payment_id,refund_id)
);
ALTER TABLE public.stripe_payment_refund_evidence ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.stripe_payment_refund_evidence FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.stripe_payment_refund_evidence TO service_role;
CREATE FUNCTION public.record_sandbox_stripe_refund_evidence(p_org uuid,p_merchant text,p_intent text,p_refund text,p_cents bigint)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE p public.payments%ROWTYPE; prior bigint; total bigint;
BEGIN
 IF current_setting('mjv.isolated_payment_test_database',true) IS DISTINCT FROM 'on' THEN RAISE EXCEPTION 'Sandbox ledger disabled'; END IF;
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
REVOKE ALL ON FUNCTION public.record_sandbox_stripe_refund_evidence(uuid,text,text,text,bigint) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.record_sandbox_stripe_refund_evidence(uuid,text,text,text,bigint) TO service_role;
