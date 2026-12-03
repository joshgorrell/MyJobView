CREATE FUNCTION public.rotate_sandbox_invoice_stripe_key(p_org uuid,p_account text,p_expected_secret uuid,p_secret text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE c public.invoice_provider_connections%ROWTYPE; next_id uuid;
BEGIN
 IF p_account IS NULL OR p_account !~ '^acct_[A-Za-z0-9]+$' OR p_expected_secret IS NULL OR p_secret IS NULL OR p_secret !~ '^sk_test_[A-Za-z0-9_]+$' THEN RAISE EXCEPTION 'Invalid rotation'; END IF;
 SELECT * INTO STRICT c FROM public.invoice_provider_connections WHERE organization_id=p_org AND provider='stripe' AND environment='sandbox' FOR UPDATE;
 IF c.merchant_account_id IS DISTINCT FROM p_account OR c.vault_secret_id IS DISTINCT FROM p_expected_secret OR c.verified_at IS NULL THEN RAISE EXCEPTION 'Merchant binding changed'; END IF;
 next_id:=vault.create_secret(p_secret,'invoice_stripe_rotation_'||gen_random_uuid()::text,'Dealer invoice merchant credential rotation');
 UPDATE public.invoice_provider_connections SET vault_secret_id=next_id,verified_at=now() WHERE organization_id=p_org AND provider='stripe' AND environment='sandbox';
 -- Preserve old Vault references for existing attempts; revocation is a separate operation.
 RETURN next_id;
END $$;
REVOKE ALL ON FUNCTION public.rotate_sandbox_invoice_stripe_key(uuid,text,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.rotate_sandbox_invoice_stripe_key(uuid,text,uuid,text) TO service_role;
