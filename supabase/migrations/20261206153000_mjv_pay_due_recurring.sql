-- Discovery only: execution still uses the existing atomic invoice claim.
CREATE FUNCTION public.list_mjv_pay_due_recurring(p_limit integer DEFAULT 20)
RETURNS TABLE (organization_id uuid, invoice_id uuid, authorization_id uuid)
LANGUAGE sql SECURITY DEFINER SET search_path = ''
AS $$
 SELECT i.organization_id, i.id, a.id
 FROM public.invoices i
 JOIN LATERAL public.read_mjv_pay_checkout_quote(i.organization_id,i.id,i.contact_id) q ON q.card_available
 JOIN LATERAL (
   SELECT x.id FROM public.stripe_recurring_authorizations x
   WHERE x.organization_id=i.organization_id AND x.contact_id=i.contact_id
     AND x.connect_direct AND x.revoked_at IS NULL
     AND x.merchant_account_id=q.stripe_account_id AND x.max_amount_cents>=q.amount_cents
   ORDER BY x.authorized_at DESC,x.id LIMIT 1
 ) a ON true
 WHERE current_setting('mjv.isolated_payment_test_database',true)='on'
   AND i.source_type='recurring' AND i.invoice_type='recurring'
   AND i.due_date <= (now() AT TIME ZONE 'UTC')::date
   AND public.read_mjv_pay_recurring_account(i.organization_id,i.contact_id)=q.stripe_account_id
   AND NOT EXISTS (SELECT 1 FROM public.stripe_recurring_attempts r WHERE r.organization_id=i.organization_id AND r.invoice_id=i.id)
   AND NOT EXISTS (SELECT 1 FROM public.invoice_checkout_attempts c WHERE c.organization_id=i.organization_id AND c.invoice_id=i.id)
 ORDER BY i.due_date,i.id
 LIMIT greatest(0,least(coalesce(p_limit,20),50))
$$;
REVOKE ALL ON FUNCTION public.list_mjv_pay_due_recurring(integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.list_mjv_pay_due_recurring(integer) TO service_role;
