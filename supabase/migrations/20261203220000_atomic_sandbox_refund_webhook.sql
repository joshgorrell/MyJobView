CREATE FUNCTION public.reconcile_sandbox_stripe_refund(p_org uuid,p_merchant text,p_intent text,p_refund text,p_cents bigint)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE pid uuid; invoice_key uuid;
BEGIN
 IF current_setting('mjv.isolated_payment_test_database',true) IS DISTINCT FROM 'on' THEN RAISE EXCEPTION 'Sandbox ledger disabled'; END IF;
 SELECT invoice_id INTO STRICT invoice_key FROM public.payments WHERE organization_id=p_org AND payment_processor='stripe' AND provider_environment='sandbox' AND provider_merchant_account_id=p_merchant AND stripe_payment_intent_id=p_intent;
 -- Serialize all refund postings for the invoice before acquiring payment locks.
 PERFORM 1 FROM public.invoices WHERE id=invoice_key AND organization_id=p_org FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Invoice unavailable'; END IF;
 pid:=public.record_sandbox_stripe_refund_evidence(p_org,p_merchant,p_intent,p_refund,p_cents);
 PERFORM public.persist_sandbox_refund_posting(p_org,pid);
 RETURN pid;
END $$;
REVOKE ALL ON FUNCTION public.reconcile_sandbox_stripe_refund(uuid,text,text,text,bigint) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.reconcile_sandbox_stripe_refund(uuid,text,text,text,bigint) TO service_role;
