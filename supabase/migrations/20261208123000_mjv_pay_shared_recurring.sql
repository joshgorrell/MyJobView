-- Connect-only recurring eligibility in shared sandbox; existing service grants retained.
CREATE OR REPLACE FUNCTION public.read_mjv_pay_recurring_account(p_org uuid, p_contact uuid)
RETURNS text LANGUAGE sql SECURITY DEFINER SET search_path = ''
AS $$
  SELECT c.stripe_account_id
  FROM public.mjv_pay_connect_accounts c
  JOIN public.organizations o ON o.id = c.organization_id
  JOIN public.contacts ct ON ct.organization_id = o.id AND ct.id = p_contact
  WHERE c.organization_id = p_org AND c.environment = 'sandbox' AND c.activated_at IS NOT NULL
    AND o.payment_processor IS NULL
    AND EXISTS (SELECT 1 FROM public.company_settings s WHERE s.organization_id = o.id)
    AND NOT EXISTS (
      SELECT 1 FROM public.company_settings s WHERE s.organization_id = o.id
        AND (s.cc_convenience_fee_enabled IS NOT FALSE OR s.portal_invoices_enabled IS NOT TRUE)
    )

$$;

CREATE OR REPLACE FUNCTION public.revoke_mjv_pay_recurring_authorization(p_org uuid, p_contact uuid, p_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  UPDATE public.stripe_recurring_authorizations SET revoked_at = COALESCE(revoked_at, now())
    WHERE id = p_id AND organization_id = p_org AND contact_id = p_contact AND connect_direct;
  RETURN FOUND;
END;
$$;

CREATE OR REPLACE FUNCTION public.read_mjv_pay_recurring_context(p_org uuid, p_attempt uuid)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = ''
AS $$
  SELECT jsonb_build_object('attempt', to_jsonb(r), 'authorization', to_jsonb(a))
    FROM public.stripe_recurring_attempts r
    JOIN public.stripe_recurring_authorizations a ON a.id = r.authorization_id
      AND a.organization_id = r.organization_id AND a.merchant_account_id = r.merchant_account_id
    WHERE r.id = p_attempt AND r.organization_id = p_org AND r.connect_direct AND a.connect_direct
      AND EXISTS (SELECT 1 FROM public.mjv_pay_connect_accounts c WHERE c.organization_id=r.organization_id AND c.environment='sandbox' AND c.stripe_account_id=r.merchant_account_id)
      AND (r.execution_state = 'submitted' OR (r.execution_state = 'claimed' AND a.revoked_at IS NULL
        AND public.read_mjv_pay_recurring_account(r.organization_id, a.contact_id) = r.merchant_account_id
        AND EXISTS (SELECT 1 FROM public.read_mjv_pay_checkout_quote(r.organization_id, r.invoice_id, a.contact_id) q
          WHERE q.card_available AND q.amount_cents = r.amount_cents AND q.stripe_account_id = r.merchant_account_id)))
$$;

-- Discovery only: execution still uses the existing atomic invoice claim.
CREATE OR REPLACE FUNCTION public.list_mjv_pay_due_recurring(p_limit integer DEFAULT 20)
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
 WHERE i.source_type='recurring' AND i.invoice_type='recurring'
   AND i.due_date <= (now() AT TIME ZONE 'UTC')::date
   AND public.read_mjv_pay_recurring_account(i.organization_id,i.contact_id)=q.stripe_account_id
   AND NOT EXISTS (SELECT 1 FROM public.stripe_recurring_attempts r WHERE r.organization_id=i.organization_id AND r.invoice_id=i.id)
   AND NOT EXISTS (SELECT 1 FROM public.invoice_checkout_attempts c WHERE c.organization_id=i.organization_id AND c.invoice_id=i.id)
 ORDER BY i.due_date,i.id
 LIMIT greatest(0,least(coalesce(p_limit,20),50))
$$;
REVOKE ALL ON FUNCTION public.list_mjv_pay_due_recurring(integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.list_mjv_pay_due_recurring(integer) TO service_role;
