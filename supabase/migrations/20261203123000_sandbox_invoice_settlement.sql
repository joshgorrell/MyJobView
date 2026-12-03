-- Fail closed: only a disposable database explicitly marked by its operator can post sandbox payments.
CREATE FUNCTION public.record_sandbox_invoice_settlement(p_org uuid,p_attempt uuid,p_intent text,p_details jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a public.invoice_checkout_attempts%ROWTYPE; i public.invoices%ROWTYPE; pid uuid;
BEGIN
 IF current_setting('mjv.isolated_payment_test_database',true) IS DISTINCT FROM 'on' THEN RAISE EXCEPTION 'Sandbox ledger disabled'; END IF;
 IF p_intent IS NULL OR p_intent !~ '^pi_[A-Za-z0-9]+$' OR p_details IS NULL OR jsonb_typeof(p_details)<>'object' THEN RAISE EXCEPTION 'Invalid evidence'; END IF;
 SELECT * INTO a FROM public.invoice_checkout_attempts WHERE id=p_attempt AND organization_id=p_org FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Attempt unavailable'; END IF;
 IF a.state='verified' THEN
  IF a.payment_intent_id IS DISTINCT FROM p_intent THEN RAISE EXCEPTION 'Settlement conflict'; END IF;
  SELECT id INTO STRICT pid FROM public.payments WHERE organization_id=p_org AND invoice_id=a.invoice_id AND stripe_payment_intent_id=p_intent AND provider_environment='sandbox' AND amount=a.amount_cents::numeric/100;
  RETURN pid;
 END IF;
 IF a.state<>'open' OR a.session_id IS NULL THEN RAISE EXCEPTION 'Attempt unavailable'; END IF;
 SELECT * INTO i FROM public.invoices WHERE id=a.invoice_id AND organization_id=p_org FOR UPDATE;
 IF NOT FOUND OR i.status NOT IN ('submitted','sent','partial','overdue') OR i.amount_due*100 IS DISTINCT FROM a.amount_cents::numeric THEN RAISE EXCEPTION 'Invoice balance changed'; END IF;
 IF EXISTS(SELECT 1 FROM public.payments WHERE stripe_payment_intent_id=p_intent OR (payment_processor='stripe' AND processor_transaction_id=p_intent)) THEN RAISE EXCEPTION 'Duplicate provider transaction'; END IF;
 UPDATE public.invoice_checkout_attempts SET state='verified',payment_intent_id=p_intent WHERE id=a.id;
 INSERT INTO public.payments(organization_id,company_id,invoice_id,amount,convenience_fee_amount,payment_method,payment_date,payment_processor,processor_transaction_id,stripe_payment_intent_id,provider_environment,provider_merchant_account_id,provider_details)
 VALUES(p_org,p_org,a.invoice_id,a.amount_cents::numeric/100,0,CASE WHEN a.method='card' THEN 'credit_card' ELSE 'ach' END,current_date,'stripe',p_intent,p_intent,'sandbox',a.merchant_account_id,p_details) RETURNING id INTO pid;
 RETURN pid;
END $$;
REVOKE ALL ON FUNCTION public.record_sandbox_invoice_settlement(uuid,uuid,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.record_sandbox_invoice_settlement(uuid,uuid,text,jsonb) TO service_role;
