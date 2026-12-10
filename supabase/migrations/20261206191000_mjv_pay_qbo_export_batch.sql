CREATE FUNCTION public.list_sandbox_mjv_pay_qbo_export_candidates(p_org uuid)
RETURNS SETOF uuid LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT p.id FROM public.payments p
 JOIN public.invoices i ON i.id=p.invoice_id AND i.organization_id=p.organization_id
 JOIN public.mjv_pay_connect_accounts a ON a.organization_id=p.organization_id AND a.stripe_account_id=p.provider_merchant_account_id AND a.environment='sandbox'
 WHERE current_setting('mjv.isolated_payment_test_database',true)='on'
 AND p.organization_id=p_org AND p.payment_processor='stripe' AND p.provider_environment='sandbox'
 AND p.qbo_payment_id IS NULL AND p.stripe_payment_intent_id IS NOT NULL
 AND p.amount>coalesce(p.convenience_fee_amount,0)
 AND NOT EXISTS(SELECT 1 FROM public.mjv_pay_qbo_exports e WHERE e.payment_id=p.id)
 AND NOT EXISTS(SELECT 1 FROM public.stripe_payment_refund_evidence e WHERE e.payment_id=p.id)
 AND NOT EXISTS(SELECT 1 FROM public.stripe_payment_ach_return_evidence e WHERE e.payment_id=p.id)
 ORDER BY p.id LIMIT 5;
$$;
CREATE FUNCTION public.read_sandbox_mjv_pay_qbo_export_status(p_org uuid)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT CASE WHEN current_setting('mjv.isolated_payment_test_database',true)='on' THEN
 jsonb_build_object('confirmed',count(*) FILTER(WHERE state='confirmed'),'review_required',count(*) FILTER(WHERE state='review_required' OR (state='reserved' AND created_at<now()-interval '5 minutes')),'reserved',count(*) FILTER(WHERE state='reserved' AND created_at>=now()-interval '5 minutes')) ELSE NULL END
 FROM public.mjv_pay_qbo_exports WHERE organization_id=p_org;
$$;
REVOKE ALL ON FUNCTION public.list_sandbox_mjv_pay_qbo_export_candidates(uuid),public.read_sandbox_mjv_pay_qbo_export_status(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.list_sandbox_mjv_pay_qbo_export_candidates(uuid),public.read_sandbox_mjv_pay_qbo_export_status(uuid) TO service_role;
