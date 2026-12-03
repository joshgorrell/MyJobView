CREATE FUNCTION public.read_sandbox_recurring_context(p_org uuid,p_attempt uuid)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT jsonb_build_object('attempt',to_jsonb(r),'authorization',to_jsonb(a),'secret',s.decrypted_secret)
 FROM public.stripe_recurring_attempts r
 JOIN public.stripe_recurring_authorizations a ON a.id=r.authorization_id AND a.organization_id=r.organization_id AND a.merchant_account_id=r.merchant_account_id
 JOIN vault.decrypted_secrets s ON s.id=r.vault_secret_id
 WHERE r.id=p_attempt AND r.organization_id=p_org AND r.execution_state IN ('claimed','submitted') AND s.decrypted_secret LIKE 'sk_test_%'
 AND current_setting('mjv.isolated_payment_test_database',true)='on'
 AND (r.execution_state='submitted' OR a.revoked_at IS NULL)
$$;
REVOKE ALL ON FUNCTION public.read_sandbox_recurring_context(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.read_sandbox_recurring_context(uuid,uuid) TO service_role;
