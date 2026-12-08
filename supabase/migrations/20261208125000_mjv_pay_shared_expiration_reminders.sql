-- Existing delivery worker restricts sandbox mail to an explicitly configured test inbox.
-- Preserve authorization/account checks, deduplication and scan lease.
CREATE OR REPLACE FUNCTION public.reserve_mjv_pay_expiration_reminder(p_org uuid,p_authorization uuid,p_expiration date,p_stage text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a public.stripe_recurring_authorizations%ROWTYPE; remaining interval; expected text;
BEGIN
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


CREATE OR REPLACE FUNCTION public.record_mjv_pay_reminder_outcome(p_org uuid,p_authorization uuid,p_expiration date,p_stage text,p_status text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF p_status IS NULL OR p_status NOT IN ('accepted','review_required') THEN RETURN false; END IF;
 UPDATE public.mjv_pay_expiration_reminders SET delivery_status=p_status,outcome_at=now()
 WHERE organization_id=p_org AND authorization_id=p_authorization AND expiration_month=p_expiration AND stage=p_stage AND delivery_status='reserved';
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.record_mjv_pay_reminder_outcome(uuid,uuid,date,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.record_mjv_pay_reminder_outcome(uuid,uuid,date,text,text) TO service_role;


CREATE OR REPLACE FUNCTION public.claim_mjv_pay_reminder_scan()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s public.mjv_pay_reminder_scan_state%ROWTYPE;
BEGIN
 INSERT INTO public.mjv_pay_reminder_scan_state(singleton) VALUES(true) ON CONFLICT DO NOTHING;
 UPDATE public.mjv_pay_reminder_scan_state SET lease_token=gen_random_uuid(),lease_until=now()+interval '2 minutes'
 WHERE singleton AND (lease_until IS NULL OR lease_until<=now()) RETURNING * INTO s;
 IF NOT FOUND THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('token',s.lease_token,'cursor',s.cursor_id);
END $$;
CREATE OR REPLACE FUNCTION public.finish_mjv_pay_reminder_scan(p_token uuid,p_cursor uuid,p_advance boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 UPDATE public.mjv_pay_reminder_scan_state SET cursor_id=CASE WHEN p_advance THEN p_cursor ELSE cursor_id END,lease_token=NULL,lease_until=NULL
 WHERE singleton AND lease_token=p_token AND lease_until>now();
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.claim_mjv_pay_reminder_scan() FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.finish_mjv_pay_reminder_scan(uuid,uuid,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_mjv_pay_reminder_scan() TO service_role;
GRANT EXECUTE ON FUNCTION public.finish_mjv_pay_reminder_scan(uuid,uuid,boolean) TO service_role;
