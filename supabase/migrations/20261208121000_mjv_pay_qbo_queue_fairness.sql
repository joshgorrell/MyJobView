CREATE TABLE public.mjv_pay_qbo_export_checks(
 payment_id uuid PRIMARY KEY REFERENCES public.payments(id) ON DELETE CASCADE,
 checked_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.mjv_pay_qbo_export_checks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mjv_pay_qbo_export_checks FROM PUBLIC,anon,authenticated;
CREATE FUNCTION public.claim_sandbox_mjv_pay_qbo_export_check(p_org uuid,p_payment uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.payments p JOIN public.mjv_pay_connect_accounts a ON a.organization_id=p.organization_id AND a.stripe_account_id=p.provider_merchant_account_id AND a.environment='sandbox'
 JOIN public.quickbooks_settings q ON q.organization_id=p.organization_id AND q.is_connected AND q.environment='sandbox'
 WHERE p.id=p_payment AND p.organization_id=p_org AND p.provider_environment='sandbox' AND p.payment_processor='stripe' AND p.qbo_payment_id IS NULL
 AND NOT EXISTS(SELECT 1 FROM public.mjv_pay_qbo_exports e WHERE e.payment_id=p.id)) THEN RETURN false; END IF;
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
 JOIN public.contacts c ON c.id=i.contact_id AND c.organization_id=i.organization_id
 JOIN public.mjv_pay_connect_accounts a ON a.organization_id=p.organization_id AND a.stripe_account_id=p.provider_merchant_account_id AND a.environment='sandbox'
 LEFT JOIN public.mjv_pay_qbo_export_checks ck ON ck.payment_id=p.id
 WHERE (ck.checked_at IS NULL OR ck.checked_at<now()-interval '5 minutes')
 AND p.organization_id=p_org AND p.payment_processor='stripe' AND p.provider_environment='sandbox'
 AND p.qbo_payment_id IS NULL AND p.stripe_payment_intent_id IS NOT NULL
 AND p.amount>coalesce(p.convenience_fee_amount,0)
 AND i.qbo_invoice_id IS NOT NULL AND c.qbo_customer_id IS NOT NULL
 AND NOT EXISTS(SELECT 1 FROM public.mjv_pay_invoice_refund_requests r WHERE r.payment_id=p.id)
 AND NOT EXISTS(SELECT 1 FROM public.mjv_pay_qbo_exports e WHERE e.payment_id=p.id)
 AND NOT EXISTS(SELECT 1 FROM public.stripe_payment_refund_evidence e WHERE e.payment_id=p.id)
 AND NOT EXISTS(SELECT 1 FROM public.stripe_payment_ach_return_evidence e WHERE e.payment_id=p.id)
 ORDER BY ck.checked_at NULLS FIRST,p.payment_date,p.id LIMIT 5;
$$;

CREATE OR REPLACE FUNCTION public.list_sandbox_mjv_pay_qbo_scheduled_candidates()
RETURNS TABLE(organization_id uuid,payment_id uuid) LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT a.organization_id,p.id FROM public.mjv_pay_connect_accounts a
 JOIN public.quickbooks_settings q ON q.organization_id=a.organization_id AND q.is_connected=true AND q.environment='sandbox'
 CROSS JOIN LATERAL public.list_sandbox_mjv_pay_qbo_export_candidates(a.organization_id) candidate(id)
 JOIN public.payments p ON p.id=candidate.id AND p.organization_id=a.organization_id
 LEFT JOIN public.mjv_pay_qbo_export_checks ck ON ck.payment_id=p.id
 WHERE a.environment='sandbox'
 ORDER BY ck.checked_at NULLS FIRST,p.payment_date,p.id LIMIT 5;
$$;

