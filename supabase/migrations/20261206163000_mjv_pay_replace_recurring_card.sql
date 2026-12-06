CREATE FUNCTION public.replace_mjv_pay_recurring_authorization(
 p_org uuid,p_contact uuid,p_old uuid,p_merchant text,p_customer text,p_setup text,p_method text,p_consent text,p_max bigint
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE old_auth public.stripe_recurring_authorizations%ROWTYPE; new_id uuid;
BEGIN
 PERFORM 1 FROM public.mjv_pay_connect_accounts WHERE organization_id=p_org FOR UPDATE;
 SELECT * INTO STRICT old_auth FROM public.stripe_recurring_authorizations
 WHERE id=p_old AND organization_id=p_org AND contact_id=p_contact AND connect_direct AND merchant_account_id=p_merchant FOR UPDATE;
 IF old_auth.max_amount_cents IS DISTINCT FROM p_max THEN RAISE EXCEPTION 'Replacement limit mismatch'; END IF;
 IF old_auth.revoked_at IS NOT NULL THEN
   SELECT id INTO new_id FROM public.stripe_recurring_authorizations
   WHERE organization_id=p_org AND contact_id=p_contact AND merchant_account_id=p_merchant AND setup_intent_id=p_setup
   AND stripe_customer_id=p_customer AND payment_method_id=p_method AND consent_reference=p_consent AND max_amount_cents=p_max AND connect_direct AND revoked_at IS NULL;
   IF new_id IS NULL OR public.read_mjv_pay_recurring_account(p_org,p_contact) IS DISTINCT FROM p_merchant THEN RAISE EXCEPTION 'Replacement unavailable'; END IF;
   RETURN new_id;
 END IF;
 new_id := public.record_mjv_pay_recurring_authorization(p_org,p_contact,p_merchant,p_customer,p_setup,p_method,p_consent,p_max);
 IF new_id=p_old THEN RAISE EXCEPTION 'Replacement must be new'; END IF;
 UPDATE public.stripe_recurring_authorizations SET revoked_at=now() WHERE id=p_old;
 RETURN new_id;
END $$;
REVOKE ALL ON FUNCTION public.replace_mjv_pay_recurring_authorization(uuid,uuid,uuid,text,text,text,text,text,bigint) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.replace_mjv_pay_recurring_authorization(uuid,uuid,uuid,text,text,text,text,text,bigint) TO service_role;
