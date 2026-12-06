ALTER TABLE public.mjv_pay_expiration_reminders ADD COLUMN delivery_status text NOT NULL DEFAULT 'reserved' CHECK(delivery_status IN ('reserved','accepted','review_required')), ADD COLUMN outcome_at timestamptz;
CREATE FUNCTION public.record_mjv_pay_reminder_outcome(p_org uuid,p_authorization uuid,p_expiration date,p_stage text,p_status text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF current_setting('mjv.isolated_payment_test_database',true) IS DISTINCT FROM 'on' OR p_status IS NULL OR p_status NOT IN ('accepted','review_required') THEN RETURN false; END IF;
 UPDATE public.mjv_pay_expiration_reminders SET delivery_status=p_status,outcome_at=now()
 WHERE organization_id=p_org AND authorization_id=p_authorization AND expiration_month=p_expiration AND stage=p_stage AND delivery_status='reserved';
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.record_mjv_pay_reminder_outcome(uuid,uuid,date,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.record_mjv_pay_reminder_outcome(uuid,uuid,date,text,text) TO service_role;
