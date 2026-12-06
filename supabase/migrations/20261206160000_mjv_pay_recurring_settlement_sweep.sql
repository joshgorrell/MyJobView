-- Only previously bound intents may be automatically reconciled; never create a charge here.
CREATE FUNCTION public.list_mjv_pay_recurring_settlements(p_limit integer DEFAULT 10)
RETURNS TABLE (organization_id uuid, attempt_id uuid)
LANGUAGE sql SECURITY DEFINER SET search_path=''
AS $$
 SELECT r.organization_id,r.id FROM public.stripe_recurring_attempts r
 WHERE current_setting('mjv.isolated_payment_test_database',true)='on'
   AND r.connect_direct AND r.execution_state='submitted' AND r.payment_intent_id IS NOT NULL
   AND public.read_sandbox_recurring_settlement_receipt(r.organization_id,r.id) IS NULL
 ORDER BY r.claimed_at,r.id
 LIMIT greatest(0,least(coalesce(p_limit,10),20))
$$;
REVOKE ALL ON FUNCTION public.list_mjv_pay_recurring_settlements(integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.list_mjv_pay_recurring_settlements(integer) TO service_role;
