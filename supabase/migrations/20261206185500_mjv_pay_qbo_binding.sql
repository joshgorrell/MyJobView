-- Explicit verified accounting identity, not a new payment or a processor switch.
CREATE FUNCTION public.bind_sandbox_mjv_pay_qbo_payment(p_org uuid,p_payment uuid,p_merchant text,p_intent text,p_qbo_id text,p_invoice uuid,p_cents bigint)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE p public.payments%ROWTYPE;
BEGIN
 IF current_setting('mjv.isolated_payment_test_database',true) IS DISTINCT FROM 'on' THEN RAISE EXCEPTION 'Sandbox ledger disabled'; END IF;
 IF p_qbo_id IS NULL OR p_qbo_id !~ '^[0-9]+$' OR p_cents IS NULL OR p_cents<=0 THEN RAISE EXCEPTION 'Invalid accounting identity'; END IF;
 PERFORM 1 FROM public.invoices WHERE id=p_invoice AND organization_id=p_org FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Invoice unavailable'; END IF;
 SELECT * INTO STRICT p FROM public.payments WHERE id=p_payment AND organization_id=p_org AND invoice_id=p_invoice AND payment_processor='stripe' AND provider_environment='sandbox' AND provider_merchant_account_id=p_merchant AND stripe_payment_intent_id=p_intent FOR UPDATE;
 IF round((p.amount-coalesce(p.convenience_fee_amount,0))*100)<>p_cents THEN RAISE EXCEPTION 'Accounting principal mismatch'; END IF;
 IF p.qbo_payment_id IS NOT NULL AND p.qbo_payment_id::text<>p_qbo_id THEN RAISE EXCEPTION 'Accounting identity already bound'; END IF;
 IF EXISTS(SELECT 1 FROM public.payments WHERE organization_id=p_org AND invoice_id=p_invoice AND qbo_payment_id::text=p_qbo_id AND id<>p_payment) THEN RAISE EXCEPTION 'Accounting payment already recorded'; END IF;
 UPDATE public.payments SET qbo_payment_id=p_qbo_id WHERE id=p_payment;
 RETURN p_payment;
END $$;
REVOKE ALL ON FUNCTION public.bind_sandbox_mjv_pay_qbo_payment(uuid,uuid,text,text,text,uuid,bigint) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.bind_sandbox_mjv_pay_qbo_payment(uuid,uuid,text,text,text,uuid,bigint) TO service_role;
