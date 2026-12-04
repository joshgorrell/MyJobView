CREATE FUNCTION public.read_sandbox_recurring_settlement_receipt(p_org uuid, p_attempt uuid)
RETURNS uuid LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  SELECT p.id
  FROM public.stripe_recurring_attempts a
  JOIN public.payments p ON p.id = a.settled_payment_id
    AND p.organization_id = a.organization_id
    AND p.invoice_id = a.invoice_id
    AND p.stripe_payment_intent_id = a.payment_intent_id
    AND p.provider_environment = 'sandbox'
    AND p.amount = a.amount_cents::numeric / 100
  WHERE a.organization_id = p_org AND a.id = p_attempt
    AND a.execution_state = 'submitted'
    AND current_setting('mjv.isolated_payment_test_database', true) = 'on'
$$;
REVOKE ALL ON FUNCTION public.read_sandbox_recurring_settlement_receipt(uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.read_sandbox_recurring_settlement_receipt(uuid,uuid) TO service_role;
