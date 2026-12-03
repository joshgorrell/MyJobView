CREATE TABLE public.stripe_invoice_webhook_credentials(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 merchant_account_id text NOT NULL,
 vault_secret_id uuid NOT NULL REFERENCES vault.secrets(id),
 UNIQUE(organization_id,merchant_account_id)
);
ALTER TABLE public.stripe_invoice_webhook_credentials ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.stripe_invoice_webhook_credentials FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.stripe_invoice_webhook_credentials TO service_role;
CREATE FUNCTION public.stage_stripe_invoice_webhook(p_org uuid,p_secret text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE merchant text; secret_id uuid; endpoint_id uuid;
BEGIN
 IF p_secret IS NULL OR p_secret !~ '^whsec_[A-Za-z0-9_]+$' OR length(p_secret)>512 THEN RAISE EXCEPTION 'Invalid signing credential'; END IF;
 SELECT merchant_account_id INTO STRICT merchant FROM public.invoice_provider_connections WHERE organization_id=p_org AND provider='stripe' AND environment='sandbox' AND verified_at IS NOT NULL FOR UPDATE;
 IF EXISTS(SELECT 1 FROM public.stripe_invoice_webhook_credentials WHERE organization_id=p_org AND merchant_account_id=merchant) THEN RAISE EXCEPTION 'Explicit rotation required'; END IF;
 SELECT vault.create_secret(p_secret,'invoice_webhook_'||p_org::text,'Sandbox invoice signing credential') INTO secret_id;
 INSERT INTO public.stripe_invoice_webhook_credentials(organization_id,merchant_account_id,vault_secret_id) VALUES(p_org,merchant,secret_id) RETURNING id INTO endpoint_id;
 RETURN endpoint_id;
END $$;
CREATE FUNCTION public.read_stripe_invoice_webhook(p_endpoint uuid)
RETURNS TABLE(organization_id uuid,merchant_account_id text,signing_secret text)
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT w.organization_id,w.merchant_account_id,s.decrypted_secret FROM public.stripe_invoice_webhook_credentials w JOIN vault.decrypted_secrets s ON s.id=w.vault_secret_id WHERE w.id=p_endpoint
$$;
REVOKE ALL ON FUNCTION public.stage_stripe_invoice_webhook(uuid,text),public.read_stripe_invoice_webhook(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.stage_stripe_invoice_webhook(uuid,text),public.read_stripe_invoice_webhook(uuid) TO service_role;
