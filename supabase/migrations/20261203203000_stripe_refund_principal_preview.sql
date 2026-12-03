-- Current sandbox checkout always records zero convenience fee.
-- Fee-bearing payments require explicit allocation; never guess a split.
CREATE FUNCTION public.preview_sandbox_stripe_refund_principal(p_org uuid,p_payment uuid)
RETURNS TABLE(gross_cents bigint,refund_cents bigint,remaining_principal_cents bigint,requires_review boolean)
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT round(p.amount*100)::bigint,
 COALESCE(r.cents,0)::bigint,
 CASE WHEN p.convenience_fee_amount=0 AND COALESCE(r.cents,0)<=round(p.amount*100)
 THEN (round(p.amount*100)-COALESCE(r.cents,0))::bigint ELSE NULL END,
 (p.convenience_fee_amount IS DISTINCT FROM 0 OR COALESCE(r.cents,0)>round(p.amount*100))
 FROM public.payments p
 LEFT JOIN LATERAL (SELECT sum(e.amount_cents) AS cents FROM public.stripe_payment_refund_evidence e WHERE e.payment_id=p.id) r ON true
 WHERE p.id=p_payment AND p.organization_id=p_org AND p.payment_processor='stripe' AND p.provider_environment='sandbox'
$$;
REVOKE ALL ON FUNCTION public.preview_sandbox_stripe_refund_principal(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.preview_sandbox_stripe_refund_principal(uuid,uuid) TO service_role;
