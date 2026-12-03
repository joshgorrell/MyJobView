-- Staging only: never enable routing or change an existing merchant implicitly.
CREATE FUNCTION public.stage_invoice_stripe_merchant(p_org uuid,p_environment text,p_account text,p_secret text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE existing public.invoice_provider_connections%ROWTYPE; secret_id uuid;
BEGIN
 IF p_org IS NULL OR p_environment IS NULL OR p_environment NOT IN ('sandbox','production')
 OR p_account IS NULL OR p_account !~ '^acct_[A-Za-z0-9]+$'
 OR p_secret IS NULL OR (p_environment='sandbox' AND p_secret !~ '^sk_test_[A-Za-z0-9_]+$')
 OR (p_environment='production' AND p_secret !~ '^sk_live_[A-Za-z0-9_]+$') THEN
 RAISE EXCEPTION 'Invalid merchant binding';
 END IF;
 PERFORM 1 FROM public.organizations WHERE id=p_org FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Unknown organization'; END IF;
 SELECT * INTO existing FROM public.invoice_provider_connections WHERE organization_id=p_org AND provider='stripe' AND environment=p_environment FOR UPDATE;
 IF FOUND THEN RAISE EXCEPTION 'Existing merchant requires explicit rotation'; END IF;
 secret_id:=vault.create_secret(p_secret,'invoice_stripe_'||p_org::text||'_'||p_environment,'Dealer invoice merchant credential');
 INSERT INTO public.invoice_provider_connections(organization_id,provider,environment,merchant_account_id,vault_secret_id,verified_at,enabled)
 VALUES(p_org,'stripe',p_environment,p_account,secret_id,now(),false);
END $$;
REVOKE ALL ON FUNCTION public.stage_invoice_stripe_merchant(uuid,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.stage_invoice_stripe_merchant(uuid,text,text,text) TO service_role;
