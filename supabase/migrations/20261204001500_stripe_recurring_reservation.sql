CREATE TABLE public.stripe_recurring_attempts(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 invoice_id uuid NOT NULL REFERENCES public.invoices(id),
 authorization_id uuid NOT NULL REFERENCES public.stripe_recurring_authorizations(id),
 merchant_account_id text NOT NULL,
 vault_secret_id uuid NOT NULL REFERENCES vault.secrets(id),
 amount_cents bigint NOT NULL CHECK(amount_cents BETWEEN 1 AND 9999999999),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(organization_id,invoice_id)
);
ALTER TABLE public.stripe_recurring_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.stripe_recurring_attempts FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.stripe_recurring_attempts TO service_role;
CREATE FUNCTION public.guard_invoice_attempt_exclusion() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM 1 FROM public.invoices WHERE id=NEW.invoice_id AND organization_id=NEW.organization_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Invoice unavailable'; END IF;
 IF TG_TABLE_NAME='stripe_recurring_attempts' THEN
 IF EXISTS(SELECT 1 FROM public.invoice_checkout_attempts WHERE invoice_id=NEW.invoice_id) THEN RAISE EXCEPTION 'Checkout already reserved'; END IF;
 ELSE
 IF EXISTS(SELECT 1 FROM public.stripe_recurring_attempts WHERE invoice_id=NEW.invoice_id) THEN RAISE EXCEPTION 'Recurring charge already reserved'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER recurring_attempt_exclusion BEFORE INSERT ON public.stripe_recurring_attempts FOR EACH ROW EXECUTE FUNCTION public.guard_invoice_attempt_exclusion();
CREATE TRIGGER checkout_attempt_exclusion BEFORE INSERT ON public.invoice_checkout_attempts FOR EACH ROW EXECUTE FUNCTION public.guard_invoice_attempt_exclusion();
CREATE FUNCTION public.reserve_sandbox_stripe_recurring(p_org uuid,p_invoice uuid,p_authorization uuid)
RETURNS public.stripe_recurring_attempts LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE i public.invoices%ROWTYPE; a public.stripe_recurring_authorizations%ROWTYPE; c public.invoice_provider_connections%ROWTYPE; r public.stripe_recurring_attempts%ROWTYPE;
BEGIN
 IF current_setting('mjv.isolated_payment_test_database',true) IS DISTINCT FROM 'on' THEN RAISE EXCEPTION 'Sandbox ledger disabled'; END IF;
 SELECT * INTO STRICT i FROM public.invoices WHERE id=p_invoice AND organization_id=p_org FOR UPDATE;
 SELECT * INTO STRICT a FROM public.stripe_recurring_authorizations WHERE id=p_authorization AND organization_id=p_org AND contact_id=i.contact_id AND revoked_at IS NULL FOR UPDATE;
 IF i.status IS NULL OR i.status NOT IN ('submitted','sent','partial','overdue') OR i.amount_due IS NULL OR i.amount_due<=0 OR i.amount_due*100>a.max_amount_cents THEN RAISE EXCEPTION 'Invoice outside authorization'; END IF;
 SELECT c0.* INTO STRICT c FROM public.invoice_provider_connections c0 JOIN public.invoice_provider_routes r0 USING(organization_id,provider,environment) WHERE c0.organization_id=p_org AND c0.provider='stripe' AND c0.environment='sandbox' AND c0.enabled AND c0.verified_at IS NOT NULL AND r0.method='recurring' AND c0.merchant_account_id=a.merchant_account_id;
 SELECT * INTO r FROM public.stripe_recurring_attempts WHERE organization_id=p_org AND invoice_id=p_invoice;
 IF FOUND THEN
 IF r.authorization_id<>a.id OR r.amount_cents<>i.amount_due*100 OR r.vault_secret_id<>c.vault_secret_id THEN RAISE EXCEPTION 'Recurring attempt requires review'; END IF;
 RETURN r;
 END IF;
 INSERT INTO public.stripe_recurring_attempts(organization_id,invoice_id,authorization_id,merchant_account_id,vault_secret_id,amount_cents) VALUES(p_org,p_invoice,a.id,c.merchant_account_id,c.vault_secret_id,i.amount_due*100) RETURNING * INTO r;
 RETURN r;
END $$;
REVOKE ALL ON FUNCTION public.reserve_sandbox_stripe_recurring(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_sandbox_stripe_recurring(uuid,uuid,uuid) TO service_role;
