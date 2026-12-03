CREATE FUNCTION public.record_sandbox_stripe_recurring_authorization(p_org uuid,p_contact uuid,p_merchant text,p_customer text,p_setup text,p_method text,p_consent text,p_max bigint)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a public.stripe_recurring_authorizations%ROWTYPE;
BEGIN
 IF current_setting('mjv.isolated_payment_test_database',true) IS DISTINCT FROM 'on' THEN RAISE EXCEPTION 'Sandbox ledger disabled'; END IF;
 PERFORM 1 FROM public.invoice_provider_connections WHERE organization_id=p_org AND provider='stripe' AND environment='sandbox' AND merchant_account_id=p_merchant AND verified_at IS NOT NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Merchant unavailable'; END IF;
 PERFORM 1 FROM public.contacts WHERE id=p_contact AND organization_id=p_org;
 IF NOT FOUND THEN RAISE EXCEPTION 'Contact unavailable'; END IF;
 SELECT * INTO a FROM public.stripe_recurring_authorizations WHERE organization_id=p_org AND merchant_account_id=p_merchant AND setup_intent_id=p_setup;
 IF FOUND THEN
 IF a.contact_id IS DISTINCT FROM p_contact OR a.stripe_customer_id IS DISTINCT FROM p_customer OR a.payment_method_id IS DISTINCT FROM p_method OR a.consent_reference IS DISTINCT FROM p_consent OR a.max_amount_cents IS DISTINCT FROM p_max OR a.revoked_at IS NOT NULL THEN RAISE EXCEPTION 'Authorization replay mismatch'; END IF;
 RETURN a.id;
 END IF;
 INSERT INTO public.stripe_recurring_authorizations(organization_id,contact_id,merchant_account_id,stripe_customer_id,setup_intent_id,payment_method_id,consent_reference,max_amount_cents) VALUES(p_org,p_contact,p_merchant,p_customer,p_setup,p_method,p_consent,p_max) RETURNING * INTO a;
 RETURN a.id;
END $$;
REVOKE ALL ON FUNCTION public.record_sandbox_stripe_recurring_authorization(uuid,uuid,text,text,text,text,text,bigint) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.record_sandbox_stripe_recurring_authorization(uuid,uuid,text,text,text,text,text,bigint) TO service_role;
