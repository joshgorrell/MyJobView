CREATE FUNCTION public.read_sandbox_recurring_enrollment_merchant(p_org uuid,p_contact uuid)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT jsonb_build_object('merchantAccountId',c.merchant_account_id,'secret',s.decrypted_secret)
 FROM public.invoice_provider_connections c JOIN vault.decrypted_secrets s ON s.id=c.vault_secret_id
 JOIN public.contacts ct ON ct.organization_id=c.organization_id AND ct.id=p_contact
 WHERE c.organization_id=p_org AND c.provider='stripe' AND c.environment='sandbox' AND c.verified_at IS NOT NULL AND s.decrypted_secret LIKE 'sk_test_%'
 AND current_setting('mjv.isolated_payment_test_database',true)='on'
$$;
REVOKE ALL ON FUNCTION public.read_sandbox_recurring_enrollment_merchant(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.read_sandbox_recurring_enrollment_merchant(uuid,uuid) TO service_role;
