ALTER TABLE public.mjv_pay_qbo_exports ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
CREATE TABLE public.mjv_pay_qbo_export_checks(
 payment_id uuid PRIMARY KEY REFERENCES public.payments(id) ON DELETE CASCADE,
 checked_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.mjv_pay_qbo_export_checks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mjv_pay_qbo_export_checks FROM PUBLIC,anon,authenticated;
CREATE FUNCTION public.claim_sandbox_mjv_pay_qbo_export_check(p_org uuid,p_payment uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF current_setting('mjv.isolated_payment_test_database',true) IS DISTINCT FROM 'on' THEN RETURN false; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.payments p JOIN public.mjv_pay_connect_accounts a ON a.organization_id=p.organization_id AND a.stripe_account_id=p.provider_merchant_account_id WHERE p.id=p_payment AND p.organization_id=p_org AND p.provider_environment='sandbox' AND p.payment_processor='stripe' AND p.qbo_payment_id IS NULL) THEN RETURN false; END IF;
 INSERT INTO public.mjv_pay_qbo_export_checks(payment_id,checked_at) VALUES(p_payment,now())
 ON CONFLICT(payment_id) DO UPDATE SET checked_at=excluded.checked_at WHERE mjv_pay_qbo_export_checks.checked_at<now()-interval '5 minutes';
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.claim_sandbox_mjv_pay_qbo_export_check(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_sandbox_mjv_pay_qbo_export_check(uuid,uuid) TO service_role;
CREATE OR REPLACE FUNCTION public.list_sandbox_mjv_pay_qbo_export_candidates(p_org uuid)
RETURNS SETOF uuid LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT p.id FROM public.payments p
 JOIN public.invoices i ON i.id=p.invoice_id AND i.organization_id=p.organization_id
 JOIN public.mjv_pay_connect_accounts a ON a.organization_id=p.organization_id AND a.stripe_account_id=p.provider_merchant_account_id AND a.environment='sandbox'
 LEFT JOIN public.mjv_pay_qbo_export_checks c ON c.payment_id=p.id
 WHERE current_setting('mjv.isolated_payment_test_database',true)='on'
 AND p.organization_id=p_org AND p.payment_processor='stripe' AND p.provider_environment='sandbox'
 AND p.qbo_payment_id IS NULL AND p.stripe_payment_intent_id IS NOT NULL
 AND p.amount>coalesce(p.convenience_fee_amount,0)
 AND (c.checked_at IS NULL OR c.checked_at<now()-interval '5 minutes')
 AND NOT EXISTS(SELECT 1 FROM public.mjv_pay_qbo_exports e WHERE e.payment_id=p.id)
 AND NOT EXISTS(SELECT 1 FROM public.stripe_payment_refund_evidence e WHERE e.payment_id=p.id)
 AND NOT EXISTS(SELECT 1 FROM public.stripe_payment_ach_return_evidence e WHERE e.payment_id=p.id)
 ORDER BY c.checked_at NULLS FIRST,p.id LIMIT 5;
$$;
