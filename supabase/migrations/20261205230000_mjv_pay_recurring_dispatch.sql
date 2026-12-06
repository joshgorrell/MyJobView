CREATE INDEX stripe_connect_recurring_latest_authorization
  ON public.stripe_recurring_authorizations (organization_id, contact_id, authorized_at DESC, id DESC)
  WHERE connect_direct;

CREATE FUNCTION public.find_mjv_pay_due_recurring(
  p_org uuid, p_start_date date, p_limit integer, p_invoice uuid DEFAULT NULL, p_attempt uuid DEFAULT NULL
)
RETURNS TABLE (invoice_id uuid, authorization_id uuid, amount_cents bigint)
LANGUAGE sql SECURITY DEFINER SET search_path = ''
AS $$
  SELECT i.id, consent.id, q.amount_cents
  FROM public.invoices i
  CROSS JOIN LATERAL (
    SELECT a.id, a.revoked_at, a.authorized_at, a.max_amount_cents, a.merchant_account_id
    FROM public.stripe_recurring_authorizations a
    WHERE a.organization_id = i.organization_id AND a.contact_id = i.contact_id AND a.connect_direct
    ORDER BY a.authorized_at DESC, a.id DESC
    LIMIT 1
  ) consent
  CROSS JOIN LATERAL public.read_mjv_pay_checkout_quote(p_org, i.id, i.contact_id) q
  WHERE current_setting('mjv.isolated_payment_test_database', true) = 'on'
    AND i.organization_id = p_org AND (p_invoice IS NULL OR i.id = p_invoice)
    AND i.source_type = 'recurring' AND i.invoice_type = 'recurring'
    AND i.status IN ('submitted', 'sent', 'overdue') AND coalesce(i.amount_paid, 0) = 0
    AND i.due_date BETWEEN p_start_date AND (now() AT TIME ZONE 'UTC')::date
    AND i.created_at >= (p_start_date::timestamp AT TIME ZONE 'UTC')
    AND i.created_at >= consent.authorized_at AND consent.revoked_at IS NULL
    AND q.card_available AND q.amount_cents <= consent.max_amount_cents
    AND q.stripe_account_id = consent.merchant_account_id
    AND EXISTS (SELECT 1 FROM public.recurring_invoices ri
      WHERE ri.invoice_id = i.id AND ri.status IN ('generated', 'sent'))
    AND NOT EXISTS (SELECT 1 FROM public.invoice_checkout_attempts a
      WHERE a.organization_id = p_org AND a.invoice_id = i.id)
    AND NOT EXISTS (SELECT 1 FROM public.stripe_recurring_attempts a
      WHERE a.organization_id = p_org AND a.invoice_id = i.id AND a.id IS DISTINCT FROM p_attempt)
  ORDER BY i.due_date, i.id
  LIMIT greatest(0, least(coalesce(p_limit, 0), 2))
$$;

CREATE FUNCTION public.claim_mjv_pay_due_recurring(
  p_org uuid, p_invoice uuid, p_authorization uuid, p_start_date date
)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  -- The same invoice lock is used by direct checkout and manual recurring execution.
  PERFORM 1 FROM public.invoices WHERE id = p_invoice AND organization_id = p_org FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  PERFORM 1 FROM public.mjv_pay_connect_accounts WHERE organization_id = p_org FOR SHARE;
  IF NOT EXISTS (
    SELECT 1 FROM public.find_mjv_pay_due_recurring(p_org, p_start_date, 1, p_invoice)
    WHERE authorization_id = p_authorization
  ) THEN RETURN NULL; END IF;
  RETURN public.claim_mjv_pay_recurring_invoice(p_org, p_invoice, p_authorization);
END;
$$;

REVOKE ALL ON FUNCTION public.find_mjv_pay_due_recurring(uuid, date, integer, uuid, uuid),
  public.claim_mjv_pay_due_recurring(uuid, uuid, uuid, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.find_mjv_pay_due_recurring(uuid, date, integer, uuid, uuid),
  public.claim_mjv_pay_due_recurring(uuid, uuid, uuid, date) TO service_role;
