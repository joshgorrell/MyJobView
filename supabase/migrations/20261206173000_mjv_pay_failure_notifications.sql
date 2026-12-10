CREATE TABLE public.mjv_pay_failure_notifications (
 attempt_id uuid PRIMARY KEY REFERENCES public.stripe_recurring_attempts(id),
 organization_id uuid NOT NULL,
 contact_id uuid NOT NULL,
 issue text NOT NULL CHECK(issue IN ('card_declined','authentication_required','canceled')),
 created_at timestamptz NOT NULL DEFAULT now(),
 delivery_status text NOT NULL DEFAULT 'pending' CHECK(delivery_status IN ('pending','reserved','accepted','review_required','suppressed'))
);
ALTER TABLE public.mjv_pay_failure_notifications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mjv_pay_failure_notifications FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.mjv_pay_failure_notifications TO service_role;
CREATE FUNCTION public.queue_mjv_pay_failure_notifications(p_limit integer DEFAULT 20)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE n integer;
BEGIN
 IF current_setting('mjv.isolated_payment_test_database',true) IS DISTINCT FROM 'on' THEN RETURN 0; END IF;
 INSERT INTO public.mjv_pay_failure_notifications(attempt_id,organization_id,contact_id,issue)
 SELECT r.id,r.organization_id,i.contact_id,
 CASE r.provider_status WHEN 'requires_payment_method' THEN 'card_declined' WHEN 'requires_action' THEN 'authentication_required' ELSE 'canceled' END
 FROM public.stripe_recurring_attempts r
 JOIN public.invoices i ON i.id=r.invoice_id AND i.organization_id=r.organization_id
 JOIN public.stripe_recurring_authorizations a ON a.id=r.authorization_id AND a.organization_id=r.organization_id AND a.contact_id=i.contact_id
 WHERE r.connect_direct AND r.execution_state='review' AND r.provider_status IN ('requires_payment_method','requires_action','canceled')
 AND i.portal_visible IS TRUE AND i.amount_due>0 AND i.status IN ('submitted','sent','partial','overdue')
 AND NOT EXISTS(SELECT 1 FROM public.mjv_pay_failure_notifications q WHERE q.attempt_id=r.id)
 ORDER BY r.claimed_at,r.id LIMIT greatest(0,least(coalesce(p_limit,20),50))
 ON CONFLICT DO NOTHING;
 GET DIAGNOSTICS n=ROW_COUNT;
 RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.queue_mjv_pay_failure_notifications(integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.queue_mjv_pay_failure_notifications(integer) TO service_role;
