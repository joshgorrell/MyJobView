CREATE TABLE public.stripe_payment_ach_return_evidence(
 payment_id uuid NOT NULL REFERENCES public.payments(id) ON DELETE RESTRICT,
 dispute_id text NOT NULL CHECK(dispute_id ~ '^dp_[A-Za-z0-9]+$'),
 charge_id text NOT NULL CHECK(charge_id ~ '^ch_[A-Za-z0-9]+$'),
 amount_cents bigint NOT NULL CHECK(amount_cents>0),
 recorded_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(payment_id,dispute_id)
);
ALTER TABLE public.stripe_payment_ach_return_evidence ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.stripe_payment_ach_return_evidence FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.stripe_payment_ach_return_evidence TO service_role;
-- Both evidence writers serialize on the same original payment. Mixed refund/return
-- cases require review rather than assuming that the two reversals are independent.
CREATE FUNCTION public.guard_stripe_mixed_reversal() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM 1 FROM public.payments WHERE id=NEW.payment_id FOR UPDATE;
 IF TG_TABLE_NAME='stripe_payment_refund_evidence' THEN
  IF EXISTS(SELECT 1 FROM public.stripe_payment_ach_return_evidence WHERE payment_id=NEW.payment_id) THEN RAISE EXCEPTION 'Mixed reversal requires review'; END IF;
 ELSE
  IF EXISTS(SELECT 1 FROM public.stripe_payment_refund_evidence WHERE payment_id=NEW.payment_id) THEN RAISE EXCEPTION 'Mixed reversal requires review'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER guard_stripe_mixed_refund BEFORE INSERT ON public.stripe_payment_refund_evidence FOR EACH ROW EXECUTE FUNCTION public.guard_stripe_mixed_reversal();
CREATE TRIGGER guard_stripe_mixed_return BEFORE INSERT ON public.stripe_payment_ach_return_evidence FOR EACH ROW EXECUTE FUNCTION public.guard_stripe_mixed_reversal();
CREATE FUNCTION public.record_sandbox_stripe_ach_return(p_org uuid,p_merchant text,p_intent text,p_dispute text,p_charge text,p_cents bigint)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE p public.payments%ROWTYPE; prior public.stripe_payment_ach_return_evidence%ROWTYPE; total numeric;
BEGIN
 IF current_setting('mjv.isolated_payment_test_database',true) IS DISTINCT FROM 'on' THEN RAISE EXCEPTION 'Sandbox ledger disabled'; END IF;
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
REVOKE ALL ON FUNCTION public.record_sandbox_stripe_ach_return(uuid,text,text,text,text,bigint) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.record_sandbox_stripe_ach_return(uuid,text,text,text,text,bigint) TO service_role;
