ALTER TABLE public.mjv_pay_qbo_exports
 ADD COLUMN sandbox_realm_id text CHECK (sandbox_realm_id ~ '^\d+$'),
 ADD COLUMN recovery_checked_at timestamptz;

CREATE FUNCTION public.reserve_sandbox_mjv_pay_qbo_export(p_org uuid,p_payment uuid,p_realm text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE request_key text;
BEGIN
 IF p_realm IS NULL OR NOT EXISTS(SELECT 1 FROM public.quickbooks_settings
   WHERE organization_id=p_org AND realm_id::text=p_realm AND is_connected AND environment='sandbox' FOR SHARE)
 THEN RAISE EXCEPTION 'Sandbox accounting connection changed'; END IF;
 request_key:=public.reserve_sandbox_mjv_pay_qbo_export(p_org,p_payment);
 IF request_key IS NOT NULL THEN
   UPDATE public.mjv_pay_qbo_exports SET sandbox_realm_id=p_realm WHERE payment_id=p_payment AND organization_id=p_org;
 END IF;
 RETURN request_key;
END $$;

CREATE FUNCTION public.finish_sandbox_mjv_pay_qbo_export(p_org uuid,p_payment uuid,p_qbo_id text,p_realm text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF p_realm IS NULL OR NOT EXISTS(SELECT 1 FROM public.quickbooks_settings
   WHERE organization_id=p_org AND realm_id::text=p_realm AND is_connected AND environment='sandbox' FOR SHARE)
 THEN RAISE EXCEPTION 'Sandbox accounting connection changed'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.mjv_pay_qbo_exports
   WHERE payment_id=p_payment AND organization_id=p_org AND (sandbox_realm_id IS NULL OR sandbox_realm_id=p_realm))
 THEN RAISE EXCEPTION 'Export belongs to another QuickBooks company'; END IF;
 RETURN public.finish_sandbox_mjv_pay_qbo_export(p_org,p_payment,p_qbo_id);
END $$;

CREATE FUNCTION public.claim_sandbox_mjv_pay_qbo_recovery_candidates()
RETURNS TABLE(organization_id uuid,payment_id uuid) LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 WITH candidate AS (
   SELECT e.payment_id
   FROM public.mjv_pay_qbo_exports e
   JOIN public.quickbooks_settings q ON q.organization_id=e.organization_id AND q.is_connected
     AND q.environment='sandbox' AND q.realm_id::text=e.sandbox_realm_id
   WHERE current_setting('mjv.isolated_payment_test_database',true)='on'
     AND e.state IN ('reserved','review_required') AND e.created_at < now()-interval '5 minutes'
     AND (e.recovery_checked_at IS NULL OR e.recovery_checked_at < now()-interval '1 hour')
   ORDER BY e.recovery_checked_at NULLS FIRST,e.created_at,e.payment_id
   LIMIT 2 FOR UPDATE OF e SKIP LOCKED
 )
 UPDATE public.mjv_pay_qbo_exports e SET recovery_checked_at=now()
 FROM candidate c WHERE e.payment_id=c.payment_id RETURNING e.organization_id,e.payment_id;
$$;
REVOKE ALL ON FUNCTION public.reserve_sandbox_mjv_pay_qbo_export(uuid,uuid,text),
 public.finish_sandbox_mjv_pay_qbo_export(uuid,uuid,text,text),public.claim_sandbox_mjv_pay_qbo_recovery_candidates()
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.reserve_sandbox_mjv_pay_qbo_export(uuid,uuid,text),
 public.finish_sandbox_mjv_pay_qbo_export(uuid,uuid,text,text),public.claim_sandbox_mjv_pay_qbo_recovery_candidates() TO service_role;

CREATE OR REPLACE FUNCTION public.list_sandbox_mjv_pay_qbo_export_candidates(p_org uuid)
RETURNS SETOF uuid LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT p.id FROM public.payments p
 JOIN public.invoices i ON i.id=p.invoice_id AND i.organization_id=p.organization_id
 JOIN public.contacts c ON c.id=i.contact_id AND c.organization_id=i.organization_id
 JOIN public.mjv_pay_connect_accounts a ON a.organization_id=p.organization_id AND a.stripe_account_id=p.provider_merchant_account_id AND a.environment='sandbox'
 WHERE current_setting('mjv.isolated_payment_test_database',true)='on'
 AND p.organization_id=p_org AND p.payment_processor='stripe' AND p.provider_environment='sandbox'
 AND p.qbo_payment_id IS NULL AND p.stripe_payment_intent_id IS NOT NULL
 AND p.amount>coalesce(p.convenience_fee_amount,0)
 AND i.qbo_invoice_id IS NOT NULL AND c.qbo_customer_id IS NOT NULL
 AND NOT EXISTS(SELECT 1 FROM public.mjv_pay_invoice_refund_requests r WHERE r.payment_id=p.id)
 AND NOT EXISTS(SELECT 1 FROM public.mjv_pay_qbo_exports e WHERE e.payment_id=p.id)
 AND NOT EXISTS(SELECT 1 FROM public.stripe_payment_refund_evidence e WHERE e.payment_id=p.id)
 AND NOT EXISTS(SELECT 1 FROM public.stripe_payment_ach_return_evidence e WHERE e.payment_id=p.id)
 ORDER BY p.payment_date,p.id LIMIT 5;
$$;

CREATE OR REPLACE FUNCTION public.list_sandbox_mjv_pay_qbo_scheduled_candidates()
RETURNS TABLE(organization_id uuid,payment_id uuid) LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT a.organization_id,p.id FROM public.mjv_pay_connect_accounts a
 JOIN public.quickbooks_settings q ON q.organization_id=a.organization_id AND q.is_connected=true AND q.environment='sandbox'
 CROSS JOIN LATERAL public.list_sandbox_mjv_pay_qbo_export_candidates(a.organization_id) candidate(id)
 JOIN public.payments p ON p.id=candidate.id AND p.organization_id=a.organization_id
 WHERE current_setting('mjv.isolated_payment_test_database',true)='on'
 ORDER BY p.payment_date,p.id LIMIT 5;
$$;

CREATE FUNCTION public.list_sandbox_mjv_pay_qbo_export_review(p_org uuid,p_realm text)
RETURNS TABLE(payment_id uuid,state text,created_at timestamptz,can_find boolean,checked_at timestamptz,
 payment_date date,amount numeric,invoice_number text)
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT e.payment_id,e.state,e.created_at,coalesce(e.sandbox_realm_id=p_realm,false),
   e.recovery_checked_at,p.payment_date,p.amount,i.invoice_number::text
 FROM public.mjv_pay_qbo_exports e
 JOIN public.payments p ON p.id=e.payment_id AND p.organization_id=e.organization_id
 JOIN public.invoices i ON i.id=p.invoice_id AND i.organization_id=p.organization_id
 WHERE current_setting('mjv.isolated_payment_test_database',true)='on'
   AND e.organization_id=p_org AND e.state IN ('reserved','review_required')
 ORDER BY e.created_at,e.payment_id LIMIT 20;
$$;
REVOKE ALL ON FUNCTION public.list_sandbox_mjv_pay_qbo_export_review(uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.list_sandbox_mjv_pay_qbo_export_review(uuid,text) TO service_role;
