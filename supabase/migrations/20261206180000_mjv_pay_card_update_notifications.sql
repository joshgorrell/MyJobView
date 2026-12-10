CREATE TABLE public.mjv_pay_card_update_notifications (
 authorization_id uuid PRIMARY KEY REFERENCES public.stripe_recurring_authorizations(id),
 previous_authorization_id uuid NOT NULL REFERENCES public.stripe_recurring_authorizations(id),
 organization_id uuid NOT NULL,
 contact_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 delivery_status text NOT NULL DEFAULT 'pending' CHECK(delivery_status IN ('pending','reserved','accepted','review_required'))
);
ALTER TABLE public.mjv_pay_card_update_notifications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mjv_pay_card_update_notifications FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.mjv_pay_card_update_notifications TO service_role;
CREATE OR REPLACE FUNCTION public.replace_mjv_pay_recurring_authorization(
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
   IF NOT EXISTS (SELECT 1 FROM public.mjv_pay_card_update_notifications WHERE authorization_id=new_id AND previous_authorization_id=p_old AND organization_id=p_org AND contact_id=p_contact) THEN RAISE EXCEPTION 'Replacement replay unavailable'; END IF;
   RETURN new_id;
 END IF;
 new_id := public.record_mjv_pay_recurring_authorization(p_org,p_contact,p_merchant,p_customer,p_setup,p_method,p_consent,p_max);
 IF EXISTS (SELECT 1 FROM public.stripe_recurring_attempts WHERE authorization_id=p_old AND organization_id=p_org AND execution_state='claimed') THEN RAISE EXCEPTION 'Payment attempt requires review'; END IF;
 IF new_id=p_old THEN RAISE EXCEPTION 'Replacement must be new'; END IF;
 UPDATE public.stripe_recurring_authorizations SET revoked_at=now() WHERE id=p_old;
 INSERT INTO public.mjv_pay_card_update_notifications(authorization_id,previous_authorization_id,organization_id,contact_id) VALUES(new_id,p_old,p_org,p_contact);
 RETURN new_id;
END $$;
REVOKE ALL ON FUNCTION public.replace_mjv_pay_recurring_authorization(uuid,uuid,uuid,text,text,text,text,text,bigint) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.replace_mjv_pay_recurring_authorization(uuid,uuid,uuid,text,text,text,text,text,bigint) TO service_role;

CREATE FUNCTION public.claim_mjv_pay_card_update_notification()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE q public.mjv_pay_card_update_notifications%ROWTYPE;
BEGIN
 IF current_setting('mjv.isolated_payment_test_database',true) IS DISTINCT FROM 'on' THEN RETURN NULL; END IF;
 SELECT * INTO q FROM public.mjv_pay_card_update_notifications WHERE delivery_status='pending' ORDER BY created_at,authorization_id LIMIT 1 FOR UPDATE SKIP LOCKED;
 IF NOT FOUND THEN RETURN NULL; END IF;
 UPDATE public.mjv_pay_card_update_notifications SET delivery_status='reserved' WHERE authorization_id=q.authorization_id;
 RETURN jsonb_build_object('authorization_id',q.authorization_id,'organization_id',q.organization_id);
END $$;
CREATE FUNCTION public.finish_mjv_pay_card_update_notification(p_org uuid,p_id uuid,p_status text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF current_setting('mjv.isolated_payment_test_database',true) IS DISTINCT FROM 'on' OR p_status IS NULL OR p_status NOT IN ('accepted','review_required') THEN RETURN false; END IF;
 UPDATE public.mjv_pay_card_update_notifications SET delivery_status=p_status WHERE authorization_id=p_id AND organization_id=p_org AND delivery_status='reserved';
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.claim_mjv_pay_card_update_notification() FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.finish_mjv_pay_card_update_notification(uuid,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_mjv_pay_card_update_notification() TO service_role;
GRANT EXECUTE ON FUNCTION public.finish_mjv_pay_card_update_notification(uuid,uuid,text) TO service_role;
