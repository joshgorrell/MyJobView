-- Expose sandbox notification health and customer issues without enabling outbound test emails.
CREATE OR REPLACE FUNCTION public.read_mjv_pay_notification_health(p_org uuid)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT CASE WHEN EXISTS (SELECT 1 FROM public.mjv_pay_connect_accounts c WHERE c.organization_id=p_org AND c.environment='sandbox') THEN jsonb_build_object(
 'expiration',coalesce((SELECT jsonb_object_agg(delivery_status,n) FROM (SELECT delivery_status,count(*) n FROM public.mjv_pay_expiration_reminders WHERE organization_id=p_org GROUP BY delivery_status) x),'{}'::jsonb),
 'failures',coalesce((SELECT jsonb_object_agg(delivery_status,n) FROM (SELECT delivery_status,count(*) n FROM public.mjv_pay_failure_notifications WHERE organization_id=p_org GROUP BY delivery_status) x),'{}'::jsonb),
 'card_updates',coalesce((SELECT jsonb_object_agg(delivery_status,n) FROM (SELECT delivery_status,count(*) n FROM public.mjv_pay_card_update_notifications WHERE organization_id=p_org GROUP BY delivery_status) x),'{}'::jsonb),
 'active_authorizations',(SELECT count(*) FROM public.stripe_recurring_authorizations WHERE organization_id=p_org AND connect_direct AND revoked_at IS NULL),
 'payment_attempts_needing_review',(SELECT count(*) FROM public.stripe_recurring_attempts WHERE organization_id=p_org AND connect_direct AND (execution_state='review' OR (execution_state='claimed' AND claimed_at<now()-interval '5 minutes')))
 ) ELSE NULL END
$$;
REVOKE ALL ON FUNCTION public.read_mjv_pay_notification_health(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.read_mjv_pay_notification_health(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.list_mjv_pay_customer_recurring_issues(p_org uuid,p_contact uuid)
RETURNS TABLE(invoice_id uuid,amount_cents bigint,issue text)
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT i.id,r.amount_cents,
 CASE WHEN r.execution_state='review' AND r.provider_status='requires_payment_method' THEN 'card_declined'
      WHEN r.execution_state='review' AND r.provider_status='requires_action' THEN 'authentication_required'
      WHEN r.execution_state='review' AND r.provider_status='canceled' THEN 'canceled'
      ELSE 'review_required' END
 FROM public.stripe_recurring_attempts r
 JOIN public.invoices i ON i.id=r.invoice_id AND i.organization_id=r.organization_id
 JOIN public.stripe_recurring_authorizations a ON a.id=r.authorization_id AND a.organization_id=r.organization_id AND a.contact_id=i.contact_id
 WHERE EXISTS (SELECT 1 FROM public.mjv_pay_connect_accounts c WHERE c.organization_id=r.organization_id AND c.environment='sandbox' AND c.stripe_account_id=r.merchant_account_id)
 AND r.organization_id=p_org AND i.contact_id=p_contact AND r.connect_direct
 AND i.portal_visible IS TRUE AND i.amount_due>0 AND i.status IN ('submitted','sent','partial','overdue')
 AND (r.execution_state='review' OR (r.execution_state='claimed' AND r.claimed_at<now()-interval '5 minutes'))
 ORDER BY r.claimed_at DESC,r.id LIMIT 50
$$;
REVOKE ALL ON FUNCTION public.list_mjv_pay_customer_recurring_issues(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.list_mjv_pay_customer_recurring_issues(uuid,uuid) TO service_role;
