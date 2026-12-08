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

CREATE OR REPLACE FUNCTION public.read_sandbox_recurring_settlement_receipt(p_org uuid, p_attempt uuid)
RETURNS uuid LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  SELECT p.id
  FROM public.stripe_recurring_attempts a
  JOIN public.payments p ON p.id = a.settled_payment_id
    AND p.organization_id = a.organization_id
    AND p.invoice_id = a.invoice_id
    AND p.stripe_payment_intent_id = a.payment_intent_id
    AND p.provider_environment = 'sandbox'
    AND p.amount = a.amount_cents::numeric / 100
  WHERE a.organization_id = p_org AND a.id = p_attempt
    AND a.execution_state = 'submitted'
    AND p.provider_merchant_account_id=a.merchant_account_id
    AND (current_setting('mjv.isolated_payment_test_database', true) = 'on'
      OR (a.connect_direct AND EXISTS(SELECT 1 FROM public.mjv_pay_connect_accounts c WHERE c.organization_id=p_org AND c.environment='sandbox' AND c.stripe_account_id=a.merchant_account_id)))
$$;
REVOKE ALL ON FUNCTION public.read_sandbox_recurring_settlement_receipt(uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.read_sandbox_recurring_settlement_receipt(uuid,uuid) TO service_role;
