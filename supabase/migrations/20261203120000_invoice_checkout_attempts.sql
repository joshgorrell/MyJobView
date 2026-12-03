-- Sandbox attempts are operational evidence, not a second payment ledger.
CREATE TABLE public.invoice_checkout_attempts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 invoice_id uuid NOT NULL REFERENCES public.invoices(id),
 merchant_account_id text NOT NULL,
 vault_secret_id uuid NOT NULL REFERENCES vault.secrets(id),
 amount_cents bigint NOT NULL CHECK(amount_cents BETWEEN 1 AND 9999999999),
 method text NOT NULL CHECK(method IN ('card','ach')),
 created_at timestamptz NOT NULL DEFAULT now(),
 session_id text UNIQUE,
 payment_intent_id text UNIQUE,
 state text NOT NULL DEFAULT 'reserved' CHECK(state IN ('reserved','open','verified','review')),
 UNIQUE(organization_id,invoice_id)
);
ALTER TABLE public.invoice_checkout_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.invoice_checkout_attempts FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE ON public.invoice_checkout_attempts TO service_role;
-- No automatic expiration/retry after an ambiguous provider response.
CREATE FUNCTION public.reserve_sandbox_invoice_checkout(p_org uuid,p_invoice uuid,p_contact uuid,p_method text)
RETURNS public.invoice_checkout_attempts LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE inv public.invoices%ROWTYPE; merchant public.invoice_provider_connections%ROWTYPE; attempt public.invoice_checkout_attempts%ROWTYPE;
BEGIN
 SELECT * INTO inv FROM public.invoices WHERE id=p_invoice AND organization_id=p_org AND contact_id=p_contact FOR UPDATE;
 IF NOT FOUND OR inv.status NOT IN ('submitted','sent','partial','overdue') OR inv.amount_due IS NULL OR inv.amount_due<=0 THEN RAISE EXCEPTION 'Invoice unavailable'; END IF;
 SELECT c.* INTO merchant FROM public.invoice_provider_connections c JOIN public.invoice_provider_routes r USING(organization_id,provider,environment)
 WHERE c.organization_id=p_org AND c.environment='sandbox' AND c.provider='stripe' AND r.method=p_method AND c.enabled AND c.verified_at IS NOT NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'Sandbox route unavailable'; END IF;
 SELECT * INTO attempt FROM public.invoice_checkout_attempts WHERE organization_id=p_org AND invoice_id=p_invoice;
 IF FOUND THEN
 IF attempt.amount_cents<>inv.amount_due*100 OR attempt.method<>p_method OR attempt.merchant_account_id<>merchant.merchant_account_id OR attempt.vault_secret_id<>merchant.vault_secret_id OR attempt.state NOT IN ('reserved','open') THEN RAISE EXCEPTION 'Attempt requires review'; END IF;
 RETURN attempt;
 END IF;
 INSERT INTO public.invoice_checkout_attempts(organization_id,invoice_id,merchant_account_id,vault_secret_id,amount_cents,method)
 VALUES(p_org,p_invoice,merchant.merchant_account_id,merchant.vault_secret_id,inv.amount_due*100,p_method) RETURNING * INTO attempt;
 RETURN attempt;
END $$;
REVOKE ALL ON FUNCTION public.reserve_sandbox_invoice_checkout(uuid,uuid,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_sandbox_invoice_checkout(uuid,uuid,uuid,text) TO service_role;
