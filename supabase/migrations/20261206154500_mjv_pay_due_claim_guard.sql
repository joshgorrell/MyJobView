-- Recheck due date and competing checkout under the invoice lock.
CREATE OR REPLACE FUNCTION public.claim_mjv_pay_recurring_invoice(p_org uuid, p_invoice uuid, p_authorization uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  i public.invoices%ROWTYPE;
  a public.stripe_recurring_authorizations%ROWTYPE;
  attempt_id uuid;
BEGIN
  SELECT * INTO STRICT i FROM public.invoices WHERE id = p_invoice AND organization_id = p_org FOR UPDATE;
  SELECT * INTO STRICT a FROM public.stripe_recurring_authorizations
    WHERE id = p_authorization AND organization_id = p_org AND contact_id = i.contact_id
      AND connect_direct AND revoked_at IS NULL FOR UPDATE;
  IF i.due_date IS NULL OR i.due_date > (now() AT TIME ZONE 'UTC')::date
     OR EXISTS (SELECT 1 FROM public.invoice_checkout_attempts c WHERE c.organization_id=p_org AND c.invoice_id=p_invoice)
     OR i.source_type IS DISTINCT FROM 'recurring' OR i.invoice_type IS DISTINCT FROM 'recurring'
     OR NOT EXISTS (
       SELECT 1 FROM public.read_mjv_pay_checkout_quote(p_org, p_invoice, i.contact_id) q
       WHERE q.card_available AND q.amount_cents <= a.max_amount_cents
         AND q.stripe_account_id = a.merchant_account_id
     )
     OR public.read_mjv_pay_recurring_account(p_org, i.contact_id) IS DISTINCT FROM a.merchant_account_id THEN
    RAISE EXCEPTION 'Invoice outside authorization';
  END IF;
  INSERT INTO public.stripe_recurring_attempts
    (organization_id, invoice_id, authorization_id, merchant_account_id, amount_cents,
     connect_direct, execution_state, claimed_at)
  VALUES (p_org, p_invoice, a.id, a.merchant_account_id, i.amount_due * 100, true, 'claimed', now())
  ON CONFLICT (organization_id, invoice_id) DO NOTHING
  RETURNING id INTO attempt_id;
  RETURN attempt_id;
END;
$$;

