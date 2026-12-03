-- Sandbox-only posting. Preserve original payment and immutable evidence.
CREATE FUNCTION public.apply_sandbox_stripe_refund_balance(p_org uuid,p_payment uuid)
RETURNS numeric LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE p public.payments%ROWTYPE; i public.invoices%ROWTYPE; paid numeric; reversed numeric;
BEGIN
 IF current_setting('mjv.isolated_payment_test_database',true) IS DISTINCT FROM 'on' THEN RAISE EXCEPTION 'Sandbox ledger disabled'; END IF;
 SELECT * INTO STRICT p FROM public.payments WHERE id=p_payment AND organization_id=p_org AND payment_processor='stripe' AND provider_environment='sandbox';
 SELECT * INTO STRICT i FROM public.invoices WHERE id=p.invoice_id AND organization_id=p_org FOR UPDATE;
 -- Recompute from all payments and evidence, not a delta from the previous balance.
 IF EXISTS(SELECT 1 FROM public.payments x JOIN public.stripe_payment_refund_evidence e ON e.payment_id=x.id WHERE x.invoice_id=i.id AND (x.organization_id IS DISTINCT FROM p_org OR x.provider_environment IS DISTINCT FROM 'sandbox' OR x.payment_processor IS DISTINCT FROM 'stripe' OR x.convenience_fee_amount IS DISTINCT FROM 0)) THEN RAISE EXCEPTION 'Refund allocation requires review'; END IF;
 SELECT COALESCE(sum(amount-convenience_fee_amount),0) INTO paid FROM public.payments WHERE invoice_id=i.id;
 SELECT COALESCE(sum(e.amount_cents),0)/100 INTO reversed FROM public.stripe_payment_refund_evidence e JOIN public.payments x ON x.id=e.payment_id WHERE x.invoice_id=i.id;
 paid:=paid-reversed;
 IF paid<0 OR i.status NOT IN ('paid','partial','submitted','sent','overdue') OR i.status IS NULL THEN RAISE EXCEPTION 'Invoice requires review'; END IF;
 UPDATE public.invoices SET amount_paid=paid,amount_due=total-paid,status=CASE WHEN paid=0 THEN 'submitted' WHEN paid>=total THEN 'paid' ELSE 'partial' END,updated_at=now() WHERE id=i.id AND (amount_paid IS DISTINCT FROM paid OR amount_due IS DISTINCT FROM total-paid);
 RETURN paid;
END $$;
REVOKE ALL ON FUNCTION public.apply_sandbox_stripe_refund_balance(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.apply_sandbox_stripe_refund_balance(uuid,uuid) TO service_role;
