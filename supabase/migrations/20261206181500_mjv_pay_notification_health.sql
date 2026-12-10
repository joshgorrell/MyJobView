CREATE FUNCTION public.read_mjv_pay_notification_health(p_org uuid)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT CASE WHEN current_setting('mjv.isolated_payment_test_database',true)='on' THEN jsonb_build_object(
 'expiration',coalesce((SELECT jsonb_object_agg(delivery_status,n) FROM (SELECT delivery_status,count(*) n FROM public.mjv_pay_expiration_reminders WHERE organization_id=p_org GROUP BY delivery_status) x),'{}'::jsonb),
 'failures',coalesce((SELECT jsonb_object_agg(delivery_status,n) FROM (SELECT delivery_status,count(*) n FROM public.mjv_pay_failure_notifications WHERE organization_id=p_org GROUP BY delivery_status) x),'{}'::jsonb),
 'card_updates',coalesce((SELECT jsonb_object_agg(delivery_status,n) FROM (SELECT delivery_status,count(*) n FROM public.mjv_pay_card_update_notifications WHERE organization_id=p_org GROUP BY delivery_status) x),'{}'::jsonb),
 'active_authorizations',(SELECT count(*) FROM public.stripe_recurring_authorizations WHERE organization_id=p_org AND connect_direct AND revoked_at IS NULL),
 'payment_attempts_needing_review',(SELECT count(*) FROM public.stripe_recurring_attempts WHERE organization_id=p_org AND connect_direct AND (execution_state='review' OR (execution_state='claimed' AND claimed_at<now()-interval '5 minutes')))
 ) ELSE NULL END
$$;
REVOKE ALL ON FUNCTION public.read_mjv_pay_notification_health(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.read_mjv_pay_notification_health(uuid) TO service_role;
