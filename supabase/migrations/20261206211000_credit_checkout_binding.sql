-- Bind a checkout attempt to the exact advance draft before provider settlement.
CREATE TABLE public.customer_credit_checkout_attempts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 credit_memo_id uuid NOT NULL REFERENCES public.credit_memos(id),
 revision integer NOT NULL,
 actor_id uuid NOT NULL,
 processor text NOT NULL CHECK(processor IN ('stripe','quickbooks_payments')),
 account_ref text NOT NULL CHECK(length(btrim(account_ref)) BETWEEN 1 AND 200),
 principal_cents bigint NOT NULL CHECK(principal_cents BETWEEN 1 AND 9999999999),
 fee_cents bigint NOT NULL CHECK(fee_cents BETWEEN 0 AND 9999999999),
 payment_ref text,
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(credit_memo_id),
 UNIQUE(organization_id,processor,account_ref,payment_ref)
);
ALTER TABLE public.customer_credit_checkout_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.customer_credit_checkout_attempts FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.customer_credit_checkout_attempts TO service_role;
CREATE FUNCTION public.reserve_credit_checkout_internal(p_org uuid,p_memo uuid,p_revision integer,p_actor uuid,p_processor text,p_account text,p_fee bigint)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE m public.credit_memos%ROWTYPE; a public.customer_credit_checkout_attempts%ROWTYPE; result uuid;
BEGIN
 IF current_setting('mjv.isolated_payment_test_database',true) IS DISTINCT FROM 'on' THEN RAISE EXCEPTION 'Credit checkout disabled'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=p_actor AND organization_id=p_org AND is_active=true AND role IN ('admin','finance')) THEN RAISE EXCEPTION 'Finance access required'; END IF;
 SELECT * INTO STRICT m FROM public.credit_memos WHERE id=p_memo AND organization_id=p_org FOR UPDATE;
 IF m.status<>'draft' OR m.kind<>'advance' OR m.disposition<>'account' OR m.original_invoice_id IS NOT NULL OR m.revision IS DISTINCT FROM p_revision OR m.tax_review_required OR m.tax_amount IS DISTINCT FROM 0 THEN RAISE EXCEPTION 'Advance draft not eligible'; END IF;
 SELECT * INTO a FROM public.customer_credit_checkout_attempts WHERE credit_memo_id=m.id;
 IF FOUND THEN
 IF a.revision IS DISTINCT FROM p_revision OR a.actor_id IS DISTINCT FROM p_actor OR a.processor IS DISTINCT FROM p_processor OR a.account_ref IS DISTINCT FROM p_account OR a.fee_cents IS DISTINCT FROM p_fee THEN RAISE EXCEPTION 'Checkout reservation mismatch'; END IF;
 RETURN a.id;
 END IF;
 INSERT INTO public.customer_credit_checkout_attempts(organization_id,credit_memo_id,revision,actor_id,processor,account_ref,principal_cents,fee_cents) VALUES(p_org,m.id,p_revision,p_actor,p_processor,p_account,(m.subtotal*100)::bigint,p_fee) RETURNING id INTO result;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.reserve_credit_checkout_internal(uuid,uuid,integer,uuid,text,text,bigint) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.bind_credit_checkout_internal(p_org uuid,p_attempt uuid,p_payment text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a public.customer_credit_checkout_attempts%ROWTYPE;
BEGIN
 IF current_setting('mjv.isolated_payment_test_database',true) IS DISTINCT FROM 'on' OR p_payment IS NULL OR length(btrim(p_payment)) NOT BETWEEN 1 AND 200 THEN RAISE EXCEPTION 'Invalid checkout binding'; END IF;
 SELECT * INTO STRICT a FROM public.customer_credit_checkout_attempts WHERE id=p_attempt AND organization_id=p_org FOR UPDATE;
 IF a.payment_ref IS NOT NULL AND a.payment_ref IS DISTINCT FROM p_payment THEN RAISE EXCEPTION 'Checkout binding mismatch'; END IF;
 UPDATE public.customer_credit_checkout_attempts SET payment_ref=p_payment WHERE id=a.id;
END $$;
REVOKE ALL ON FUNCTION public.bind_credit_checkout_internal(uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.settle_bound_credit_checkout_internal(p_org uuid,p_attempt uuid,p_processor text,p_account text,p_payment text,p_gross bigint,p_settled timestamptz)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a public.customer_credit_checkout_attempts%ROWTYPE;
BEGIN
 IF current_setting('mjv.isolated_payment_test_database',true) IS DISTINCT FROM 'on' THEN RAISE EXCEPTION 'Credit checkout disabled'; END IF;
 SELECT * INTO STRICT a FROM public.customer_credit_checkout_attempts WHERE id=p_attempt AND organization_id=p_org;
 IF a.payment_ref IS NULL OR a.payment_ref IS DISTINCT FROM p_payment OR a.processor IS DISTINCT FROM p_processor OR a.account_ref IS DISTINCT FROM p_account OR a.principal_cents+a.fee_cents IS DISTINCT FROM p_gross THEN RAISE EXCEPTION 'Checkout settlement mismatch'; END IF;
 RETURN public.record_verified_credit_advance_internal(p_org,a.credit_memo_id,a.revision,a.actor_id,a.processor,a.account_ref,a.payment_ref,a.principal_cents,a.fee_cents,p_settled);
END $$;
REVOKE ALL ON FUNCTION public.settle_bound_credit_checkout_internal(uuid,uuid,text,text,text,bigint,timestamptz) FROM PUBLIC,anon,authenticated,service_role;
