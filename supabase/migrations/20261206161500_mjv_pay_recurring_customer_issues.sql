CREATE FUNCTION public.list_mjv_pay_customer_recurring_issues(p_org uuid,p_contact uuid)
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
 WHERE current_setting('mjv.isolated_payment_test_database',true)='on'
 AND r.organization_id=p_org AND i.contact_id=p_contact AND r.connect_direct
 AND i.portal_visible IS TRUE AND i.amount_due>0 AND i.status IN ('submitted','sent','partial','overdue')
 AND (r.execution_state='review' OR (r.execution_state='claimed' AND r.claimed_at<now()-interval '5 minutes'))
 ORDER BY r.claimed_at DESC,r.id LIMIT 50
$$;
REVOKE ALL ON FUNCTION public.list_mjv_pay_customer_recurring_issues(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.list_mjv_pay_customer_recurring_issues(uuid,uuid) TO service_role;
