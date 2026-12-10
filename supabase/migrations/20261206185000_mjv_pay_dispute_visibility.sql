-- Read-only operational visibility; disputes remain managed in Stripe.
CREATE FUNCTION public.read_mjv_pay_dispute_activity(p_org uuid)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT CASE WHEN current_setting('mjv.isolated_payment_test_database',true)='on' THEN
 jsonb_build_object('affected_payments',count(DISTINCT e.payment_intent_id),'last_received_at',max(e.received_at))
 ELSE NULL END
 FROM public.stripe_invoice_event_inbox e
 JOIN public.mjv_pay_connect_accounts a ON a.organization_id=e.organization_id AND a.stripe_account_id=e.merchant_account_id AND a.environment='sandbox'
 WHERE e.organization_id=p_org AND e.kind='dispute_review'
 AND e.received_at>=now()-interval '30 days'
 AND (EXISTS(SELECT 1 FROM public.invoice_checkout_attempts c WHERE c.organization_id=e.organization_id AND c.merchant_account_id=e.merchant_account_id AND c.connect_direct AND c.payment_intent_id=e.payment_intent_id)
 OR EXISTS(SELECT 1 FROM public.stripe_recurring_attempts r WHERE r.organization_id=e.organization_id AND r.merchant_account_id=e.merchant_account_id AND r.connect_direct AND r.payment_intent_id=e.payment_intent_id))
$$;
REVOKE ALL ON FUNCTION public.read_mjv_pay_dispute_activity(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.read_mjv_pay_dispute_activity(uuid) TO service_role;
