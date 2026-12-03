-- Only service-side callers can retrieve a credential bound to a reserved attempt.
CREATE FUNCTION public.read_sandbox_checkout_secret(p_attempt uuid,p_org uuid)
RETURNS text LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT s.decrypted_secret FROM public.invoice_checkout_attempts a
 JOIN vault.decrypted_secrets s ON s.id=a.vault_secret_id
 WHERE a.id=p_attempt AND a.organization_id=p_org AND a.state IN ('reserved','open')
 AND s.decrypted_secret LIKE 'sk_test_%'
$$;
REVOKE ALL ON FUNCTION public.read_sandbox_checkout_secret(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.read_sandbox_checkout_secret(uuid,uuid) TO service_role;
ALTER TABLE public.invoice_checkout_attempts ADD COLUMN checkout_url text;
CREATE FUNCTION public.bind_sandbox_checkout_session(p_attempt uuid,p_org uuid,p_session text,p_url text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF p_session IS NULL OR p_session !~ '^cs_test_[A-Za-z0-9]+$' OR p_url IS NULL OR p_url !~ '^https://checkout\.stripe\.com/' THEN RAISE EXCEPTION 'Invalid sandbox session'; END IF;
 UPDATE public.invoice_checkout_attempts SET session_id=p_session,checkout_url=p_url,state='open'
 WHERE id=p_attempt AND organization_id=p_org AND (state='reserved' OR (state='open' AND session_id=p_session AND checkout_url=p_url));
 IF NOT FOUND THEN RAISE EXCEPTION 'Session binding conflict'; END IF;
END $$;
REVOKE ALL ON FUNCTION public.bind_sandbox_checkout_session(uuid,uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.bind_sandbox_checkout_session(uuid,uuid,text,text) TO service_role;
