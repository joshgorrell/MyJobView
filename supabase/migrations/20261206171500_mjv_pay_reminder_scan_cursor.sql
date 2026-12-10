CREATE TABLE public.mjv_pay_reminder_scan_state (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 cursor_id uuid,
 lease_token uuid,
 lease_until timestamptz
);
ALTER TABLE public.mjv_pay_reminder_scan_state ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mjv_pay_reminder_scan_state FROM PUBLIC,anon,authenticated;
CREATE FUNCTION public.claim_mjv_pay_reminder_scan()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s public.mjv_pay_reminder_scan_state%ROWTYPE;
BEGIN
 IF current_setting('mjv.isolated_payment_test_database',true) IS DISTINCT FROM 'on' THEN RETURN NULL; END IF;
 INSERT INTO public.mjv_pay_reminder_scan_state(singleton) VALUES(true) ON CONFLICT DO NOTHING;
 UPDATE public.mjv_pay_reminder_scan_state SET lease_token=gen_random_uuid(),lease_until=now()+interval '2 minutes'
 WHERE singleton AND (lease_until IS NULL OR lease_until<=now()) RETURNING * INTO s;
 IF NOT FOUND THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('token',s.lease_token,'cursor',s.cursor_id);
END $$;
CREATE FUNCTION public.finish_mjv_pay_reminder_scan(p_token uuid,p_cursor uuid,p_advance boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF current_setting('mjv.isolated_payment_test_database',true) IS DISTINCT FROM 'on' THEN RETURN false; END IF;
 UPDATE public.mjv_pay_reminder_scan_state SET cursor_id=CASE WHEN p_advance THEN p_cursor ELSE cursor_id END,lease_token=NULL,lease_until=NULL
 WHERE singleton AND lease_token=p_token AND lease_until>now();
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.claim_mjv_pay_reminder_scan() FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.finish_mjv_pay_reminder_scan(uuid,uuid,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_mjv_pay_reminder_scan() TO service_role;
GRANT EXECUTE ON FUNCTION public.finish_mjv_pay_reminder_scan(uuid,uuid,boolean) TO service_role;
