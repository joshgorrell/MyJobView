-- Rotate pending settlements so long-running provider processing cannot starve newer payments.
ALTER TABLE public.stripe_recurring_attempts ADD COLUMN mjv_settlement_checked_at timestamptz;
CREATE OR REPLACE FUNCTION public.list_mjv_pay_recurring_settlements(p_limit integer DEFAULT 10)
RETURNS TABLE (organization_id uuid, attempt_id uuid)
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT r.organization_id,r.id FROM public.stripe_recurring_attempts r
 WHERE current_setting('mjv.isolated_payment_test_database',true)='on'
 AND r.connect_direct AND r.execution_state='submitted' AND r.payment_intent_id IS NOT NULL
 AND public.read_sandbox_recurring_settlement_receipt(r.organization_id,r.id) IS NULL
 AND (r.mjv_settlement_checked_at IS NULL OR r.mjv_settlement_checked_at<now()-interval '1 minute')
 ORDER BY r.mjv_settlement_checked_at NULLS FIRST,r.claimed_at,r.id
 LIMIT greatest(0,least(coalesce(p_limit,10),20))
$$;
CREATE FUNCTION public.claim_mjv_pay_settlement_check(p_org uuid,p_attempt uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF current_setting('mjv.isolated_payment_test_database',true) IS DISTINCT FROM 'on' THEN RETURN false; END IF;
 UPDATE public.stripe_recurring_attempts r SET mjv_settlement_checked_at=now()
 WHERE r.id=p_attempt AND r.organization_id=p_org AND r.connect_direct AND r.execution_state='submitted'
 AND r.payment_intent_id IS NOT NULL AND (r.mjv_settlement_checked_at IS NULL OR r.mjv_settlement_checked_at<now()-interval '1 minute')
 AND public.read_sandbox_recurring_settlement_receipt(r.organization_id,r.id) IS NULL;
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.claim_mjv_pay_settlement_check(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_mjv_pay_settlement_check(uuid,uuid) TO service_role;
