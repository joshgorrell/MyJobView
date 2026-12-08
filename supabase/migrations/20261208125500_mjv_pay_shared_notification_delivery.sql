-- Existing workers send only to configured sandbox test inbox; scope claims to sandbox Connect accounts.
CREATE OR REPLACE FUNCTION public.queue_mjv_pay_failure_notifications(p_limit integer DEFAULT 20)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE n integer;
BEGIN
 INSERT INTO public.mjv_pay_failure_notifications(attempt_id,organization_id,contact_id,issue)
 SELECT r.id,r.organization_id,i.contact_id,
 CASE r.provider_status WHEN 'requires_payment_method' THEN 'card_declined' WHEN 'requires_action' THEN 'authentication_required' ELSE 'canceled' END
 FROM public.stripe_recurring_attempts r
 JOIN public.invoices i ON i.id=r.invoice_id AND i.organization_id=r.organization_id
 JOIN public.stripe_recurring_authorizations a ON a.id=r.authorization_id AND a.organization_id=r.organization_id AND a.contact_id=i.contact_id
 WHERE EXISTS (SELECT 1 FROM public.mjv_pay_connect_accounts c WHERE c.organization_id=r.organization_id AND c.environment='sandbox' AND c.stripe_account_id=r.merchant_account_id) AND r.connect_direct AND r.execution_state='review' AND r.provider_status IN ('requires_payment_method','requires_action','canceled')
 AND i.portal_visible IS TRUE AND i.amount_due>0 AND i.status IN ('submitted','sent','partial','overdue')
 AND NOT EXISTS(SELECT 1 FROM public.mjv_pay_failure_notifications q WHERE q.attempt_id=r.id)
 ORDER BY r.claimed_at,r.id LIMIT greatest(0,least(coalesce(p_limit,20),50))
 ON CONFLICT DO NOTHING;
 GET DIAGNOSTICS n=ROW_COUNT;
 RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.queue_mjv_pay_failure_notifications(integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.queue_mjv_pay_failure_notifications(integer) TO service_role;


CREATE OR REPLACE FUNCTION public.claim_mjv_pay_failure_notification()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE q public.mjv_pay_failure_notifications%ROWTYPE;
BEGIN
 UPDATE public.mjv_pay_failure_notifications n SET delivery_status='suppressed'
 WHERE n.delivery_status='pending' AND NOT EXISTS (
 SELECT 1 FROM public.stripe_recurring_attempts r JOIN public.invoices i ON i.id=r.invoice_id AND i.organization_id=r.organization_id
 WHERE r.id=n.attempt_id AND r.organization_id=n.organization_id AND i.contact_id=n.contact_id AND r.connect_direct AND r.execution_state='review'
 AND EXISTS (SELECT 1 FROM public.mjv_pay_connect_accounts c WHERE c.organization_id=r.organization_id AND c.environment='sandbox' AND c.stripe_account_id=r.merchant_account_id) AND i.portal_visible AND i.amount_due>0 AND i.status IN ('submitted','sent','partial','overdue')
 AND r.provider_status=CASE n.issue WHEN 'card_declined' THEN 'requires_payment_method' WHEN 'authentication_required' THEN 'requires_action' ELSE 'canceled' END);
 SELECT * INTO q FROM public.mjv_pay_failure_notifications WHERE delivery_status='pending' AND EXISTS (SELECT 1 FROM public.stripe_recurring_attempts r WHERE r.id=mjv_pay_failure_notifications.attempt_id AND r.organization_id=mjv_pay_failure_notifications.organization_id AND r.connect_direct AND EXISTS (SELECT 1 FROM public.mjv_pay_connect_accounts c WHERE c.organization_id=r.organization_id AND c.environment='sandbox' AND c.stripe_account_id=r.merchant_account_id)) ORDER BY created_at,attempt_id LIMIT 1 FOR UPDATE SKIP LOCKED;
 IF NOT FOUND THEN RETURN NULL; END IF;
 UPDATE public.mjv_pay_failure_notifications SET delivery_status='reserved' WHERE attempt_id=q.attempt_id;
 RETURN jsonb_build_object('attempt_id',q.attempt_id,'organization_id',q.organization_id,'issue',q.issue);
END $$;
CREATE OR REPLACE FUNCTION public.finish_mjv_pay_failure_notification(p_org uuid,p_attempt uuid,p_status text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF p_status IS NULL OR p_status NOT IN ('accepted','review_required') THEN RETURN false; END IF;
 UPDATE public.mjv_pay_failure_notifications SET delivery_status=p_status WHERE attempt_id=p_attempt AND organization_id=p_org AND delivery_status='reserved';
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.claim_mjv_pay_failure_notification() FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.finish_mjv_pay_failure_notification(uuid,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_mjv_pay_failure_notification() TO service_role;
GRANT EXECUTE ON FUNCTION public.finish_mjv_pay_failure_notification(uuid,uuid,text) TO service_role;


CREATE OR REPLACE FUNCTION public.claim_mjv_pay_card_update_notification()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE q public.mjv_pay_card_update_notifications%ROWTYPE;
BEGIN
 SELECT * INTO q FROM public.mjv_pay_card_update_notifications WHERE delivery_status='pending' AND EXISTS (SELECT 1 FROM public.stripe_recurring_authorizations a JOIN public.mjv_pay_connect_accounts c ON c.organization_id=a.organization_id AND c.environment='sandbox' AND c.stripe_account_id=a.merchant_account_id WHERE a.id=mjv_pay_card_update_notifications.authorization_id AND a.organization_id=mjv_pay_card_update_notifications.organization_id AND a.contact_id=mjv_pay_card_update_notifications.contact_id AND a.connect_direct) ORDER BY created_at,authorization_id LIMIT 1 FOR UPDATE SKIP LOCKED;
 IF NOT FOUND THEN RETURN NULL; END IF;
 UPDATE public.mjv_pay_card_update_notifications SET delivery_status='reserved' WHERE authorization_id=q.authorization_id;
 RETURN jsonb_build_object('authorization_id',q.authorization_id,'organization_id',q.organization_id);
END $$;
CREATE OR REPLACE FUNCTION public.finish_mjv_pay_card_update_notification(p_org uuid,p_id uuid,p_status text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF p_status IS NULL OR p_status NOT IN ('accepted','review_required') THEN RETURN false; END IF;
 UPDATE public.mjv_pay_card_update_notifications SET delivery_status=p_status WHERE authorization_id=p_id AND organization_id=p_org AND delivery_status='reserved';
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.claim_mjv_pay_card_update_notification() FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.finish_mjv_pay_card_update_notification(uuid,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_mjv_pay_card_update_notification() TO service_role;
GRANT EXECUTE ON FUNCTION public.finish_mjv_pay_card_update_notification(uuid,uuid,text) TO service_role;
