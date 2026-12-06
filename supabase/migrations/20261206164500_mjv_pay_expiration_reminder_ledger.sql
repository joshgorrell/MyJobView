CREATE TABLE public.mjv_pay_expiration_reminders (
 organization_id uuid NOT NULL,
 authorization_id uuid NOT NULL REFERENCES public.stripe_recurring_authorizations(id),
 expiration_month date NOT NULL CHECK (extract(day from expiration_month)=1),
 stage text NOT NULL CHECK(stage IN ('expires_30_days','expires_7_days','expired')),
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,authorization_id,expiration_month,stage)
);
ALTER TABLE public.mjv_pay_expiration_reminders ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mjv_pay_expiration_reminders FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.mjv_pay_expiration_reminders TO service_role;
CREATE FUNCTION public.reserve_mjv_pay_expiration_reminder(p_org uuid,p_authorization uuid,p_expiration date,p_stage text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a public.stripe_recurring_authorizations%ROWTYPE; remaining interval; expected text;
BEGIN
 IF current_setting('mjv.isolated_payment_test_database',true) IS DISTINCT FROM 'on' THEN RETURN false; END IF;
 SELECT * INTO a FROM public.stripe_recurring_authorizations
 WHERE id=p_authorization AND organization_id=p_org AND connect_direct AND revoked_at IS NULL FOR UPDATE;
 IF NOT FOUND OR public.read_mjv_pay_recurring_account(p_org,a.contact_id) IS DISTINCT FROM a.merchant_account_id THEN RETURN false; END IF;
 IF p_expiration IS NULL OR extract(day from p_expiration)<>1 THEN RETURN false; END IF;
 remaining := ((p_expiration + interval '1 month') AT TIME ZONE 'UTC') - now();
 expected := CASE WHEN remaining<=interval '0' THEN 'expired' WHEN remaining<=interval '7 days' THEN 'expires_7_days' WHEN remaining<=interval '30 days' THEN 'expires_30_days' ELSE NULL END;
 IF expected IS NULL OR p_stage IS DISTINCT FROM expected THEN RETURN false; END IF;
 INSERT INTO public.mjv_pay_expiration_reminders(organization_id,authorization_id,expiration_month,stage)
 VALUES(p_org,p_authorization,p_expiration,p_stage) ON CONFLICT DO NOTHING;
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.reserve_mjv_pay_expiration_reminder(uuid,uuid,date,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_mjv_pay_expiration_reminder(uuid,uuid,date,text) TO service_role;
