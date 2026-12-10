CREATE FUNCTION public.claim_mjv_pay_failure_notification()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE q public.mjv_pay_failure_notifications%ROWTYPE;
BEGIN
 IF current_setting('mjv.isolated_payment_test_database',true) IS DISTINCT FROM 'on' THEN RETURN NULL; END IF;
 UPDATE public.mjv_pay_failure_notifications n SET delivery_status='suppressed'
 WHERE n.delivery_status='pending' AND NOT EXISTS (
 SELECT 1 FROM public.stripe_recurring_attempts r JOIN public.invoices i ON i.id=r.invoice_id AND i.organization_id=r.organization_id
 WHERE r.id=n.attempt_id AND r.organization_id=n.organization_id AND i.contact_id=n.contact_id AND r.connect_direct AND r.execution_state='review'
 AND i.portal_visible AND i.amount_due>0 AND i.status IN ('submitted','sent','partial','overdue')
 AND r.provider_status=CASE n.issue WHEN 'card_declined' THEN 'requires_payment_method' WHEN 'authentication_required' THEN 'requires_action' ELSE 'canceled' END);
 SELECT * INTO q FROM public.mjv_pay_failure_notifications WHERE delivery_status='pending' ORDER BY created_at,attempt_id LIMIT 1 FOR UPDATE SKIP LOCKED;
 IF NOT FOUND THEN RETURN NULL; END IF;
 UPDATE public.mjv_pay_failure_notifications SET delivery_status='reserved' WHERE attempt_id=q.attempt_id;
 RETURN jsonb_build_object('attempt_id',q.attempt_id,'organization_id',q.organization_id,'issue',q.issue);
END $$;
CREATE FUNCTION public.finish_mjv_pay_failure_notification(p_org uuid,p_attempt uuid,p_status text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF current_setting('mjv.isolated_payment_test_database',true) IS DISTINCT FROM 'on' OR p_status IS NULL OR p_status NOT IN ('accepted','review_required') THEN RETURN false; END IF;
 UPDATE public.mjv_pay_failure_notifications SET delivery_status=p_status WHERE attempt_id=p_attempt AND organization_id=p_org AND delivery_status='reserved';
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.claim_mjv_pay_failure_notification() FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.finish_mjv_pay_failure_notification(uuid,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_mjv_pay_failure_notification() TO service_role;
GRANT EXECUTE ON FUNCTION public.finish_mjv_pay_failure_notification(uuid,uuid,text) TO service_role;
