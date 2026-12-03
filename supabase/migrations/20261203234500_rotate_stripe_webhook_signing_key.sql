ALTER TABLE public.stripe_invoice_webhook_credentials ADD COLUMN previous_vault_secret_id uuid REFERENCES vault.secrets(id), ADD COLUMN previous_valid_until timestamptz;
CREATE FUNCTION public.rotate_stripe_invoice_webhook(p_org uuid,p_endpoint uuid,p_expected uuid,p_secret text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE w public.stripe_invoice_webhook_credentials%ROWTYPE; next_id uuid;
BEGIN
 IF p_secret IS NULL OR p_secret !~ '^whsec_[A-Za-z0-9_]{1,500}$' THEN RAISE EXCEPTION 'Invalid signing credential'; END IF;
 SELECT * INTO STRICT w FROM public.stripe_invoice_webhook_credentials WHERE id=p_endpoint AND organization_id=p_org FOR UPDATE;
 IF w.vault_secret_id IS DISTINCT FROM p_expected THEN RAISE EXCEPTION 'Signing binding changed'; END IF;
 next_id:=vault.create_secret(p_secret,'invoice_webhook_rotation_'||gen_random_uuid()::text,'Sandbox signing credential rotation');
 UPDATE public.stripe_invoice_webhook_credentials SET previous_vault_secret_id=vault_secret_id,previous_valid_until=now()+interval '15 minutes',vault_secret_id=next_id WHERE id=w.id;
 RETURN w.id;
END $$;
CREATE FUNCTION public.read_previous_stripe_invoice_webhook(p_endpoint uuid)
RETURNS text LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT s.decrypted_secret FROM public.stripe_invoice_webhook_credentials w JOIN vault.decrypted_secrets s ON s.id=w.previous_vault_secret_id WHERE w.id=p_endpoint AND w.previous_valid_until>now()
$$;
REVOKE ALL ON FUNCTION public.rotate_stripe_invoice_webhook(uuid,uuid,uuid,text),public.read_previous_stripe_invoice_webhook(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.rotate_stripe_invoice_webhook(uuid,uuid,uuid,text),public.read_previous_stripe_invoice_webhook(uuid) TO service_role;
