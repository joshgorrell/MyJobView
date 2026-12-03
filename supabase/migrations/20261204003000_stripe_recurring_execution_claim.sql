ALTER TABLE public.stripe_recurring_attempts ADD COLUMN execution_state text NOT NULL DEFAULT 'reserved' CHECK(execution_state IN ('reserved','claimed','submitted','review')), ADD COLUMN claimed_at timestamptz, ADD COLUMN payment_intent_id text UNIQUE, ADD COLUMN provider_status text;
CREATE FUNCTION public.claim_sandbox_stripe_recurring(p_org uuid,p_attempt uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r public.stripe_recurring_attempts%ROWTYPE; i public.invoices%ROWTYPE; a public.stripe_recurring_authorizations%ROWTYPE;
BEGIN
 IF current_setting('mjv.isolated_payment_test_database',true) IS DISTINCT FROM 'on' THEN RAISE EXCEPTION 'Sandbox ledger disabled'; END IF;
 SELECT * INTO STRICT r FROM public.stripe_recurring_attempts WHERE id=p_attempt AND organization_id=p_org;
 SELECT * INTO STRICT i FROM public.invoices WHERE id=r.invoice_id AND organization_id=p_org FOR UPDATE;
 SELECT * INTO STRICT r FROM public.stripe_recurring_attempts WHERE id=p_attempt AND organization_id=p_org FOR UPDATE;
 IF r.execution_state<>'reserved' THEN RETURN false; END IF;
 SELECT * INTO STRICT a FROM public.stripe_recurring_authorizations WHERE id=r.authorization_id AND organization_id=p_org AND contact_id=i.contact_id AND revoked_at IS NULL FOR UPDATE;
 IF i.status IS NULL OR i.status NOT IN ('submitted','sent','partial','overdue') OR i.amount_due*100 IS DISTINCT FROM r.amount_cents OR r.amount_cents>a.max_amount_cents OR r.created_at<=now()-interval '23 hours' OR a.merchant_account_id<>r.merchant_account_id THEN RAISE EXCEPTION 'Recurring attempt requires review'; END IF;
 PERFORM 1 FROM public.invoice_provider_connections c JOIN public.invoice_provider_routes t USING(organization_id,provider,environment) WHERE c.organization_id=p_org AND c.provider='stripe' AND c.environment='sandbox' AND c.enabled AND c.verified_at IS NOT NULL AND c.merchant_account_id=r.merchant_account_id AND c.vault_secret_id=r.vault_secret_id AND t.method='recurring' FOR SHARE OF c,t;
 IF NOT FOUND THEN RAISE EXCEPTION 'Recurring route unavailable'; END IF;
 UPDATE public.stripe_recurring_attempts SET execution_state='claimed',claimed_at=now() WHERE id=r.id;
 RETURN true;
END $$;
CREATE FUNCTION public.bind_sandbox_stripe_recurring_result(p_org uuid,p_attempt uuid,p_intent text,p_status text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r public.stripe_recurring_attempts%ROWTYPE;
BEGIN
 IF current_setting('mjv.isolated_payment_test_database',true) IS DISTINCT FROM 'on' THEN RAISE EXCEPTION 'Sandbox ledger disabled'; END IF;
 IF p_intent IS NULL OR p_intent !~ '^pi_[A-Za-z0-9]+$' OR p_status IS NULL OR p_status NOT IN ('succeeded','processing','requires_action','requires_payment_method','canceled','review') THEN RAISE EXCEPTION 'Invalid provider result'; END IF;
 SELECT * INTO STRICT r FROM public.stripe_recurring_attempts WHERE id=p_attempt AND organization_id=p_org FOR UPDATE;
 IF r.execution_state='submitted' OR r.execution_state='review' THEN
 IF r.payment_intent_id IS DISTINCT FROM p_intent OR r.provider_status IS DISTINCT FROM p_status THEN RAISE EXCEPTION 'Result requires reconciliation'; END IF;
 RETURN true;
 END IF;
 IF r.execution_state<>'claimed' THEN RAISE EXCEPTION 'Attempt not claimed'; END IF;
 UPDATE public.stripe_recurring_attempts SET payment_intent_id=p_intent,provider_status=p_status,execution_state=CASE WHEN p_status IN ('succeeded','processing') THEN 'submitted' ELSE 'review' END WHERE id=r.id;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.claim_sandbox_stripe_recurring(uuid,uuid),public.bind_sandbox_stripe_recurring_result(uuid,uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_sandbox_stripe_recurring(uuid,uuid),public.bind_sandbox_stripe_recurring_result(uuid,uuid,text,text) TO service_role;
