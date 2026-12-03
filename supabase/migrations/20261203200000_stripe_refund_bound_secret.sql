CREATE FUNCTION public.read_sandbox_refund_secret(p_org uuid,p_merchant text,p_intent text)
RETURNS text LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT s.decrypted_secret FROM public.invoice_checkout_attempts a
 JOIN vault.decrypted_secrets s ON s.id=a.vault_secret_id
 JOIN public.payments p ON p.organization_id=a.organization_id AND p.invoice_id=a.invoice_id AND p.stripe_payment_intent_id=a.payment_intent_id
 WHERE a.organization_id=p_org AND a.merchant_account_id=p_merchant AND a.payment_intent_id=p_intent AND a.state='verified'
 AND p.payment_processor='stripe' AND p.provider_environment='sandbox' AND p.provider_merchant_account_id=p_merchant
 AND s.decrypted_secret ~ '^sk_test_'
$$;
REVOKE ALL ON FUNCTION public.read_sandbox_refund_secret(uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.read_sandbox_refund_secret(uuid,text,text) TO service_role;
