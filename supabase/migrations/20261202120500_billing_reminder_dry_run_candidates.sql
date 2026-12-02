-- Read-only recheck of explicitly selected invoices. No dispatch or payment side effects.
CREATE FUNCTION public.billing_reminder_dry_run_candidates(p_organization_id uuid, p_invoice_ids uuid[])
RETURNS TABLE (invoice_id uuid, contact_id uuid, amount_due numeric, last_stage_offset integer)
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.profiles p WHERE p.id = auth.uid()
      AND p.organization_id = p_organization_id AND p.role IN ('admin', 'owner')
  ) THEN
    RAISE EXCEPTION 'Dealer administrator access required' USING ERRCODE = '42501';
  END IF;
  IF p_invoice_ids IS NULL OR cardinality(p_invoice_ids) > 100 THEN
    RAISE EXCEPTION 'Invalid invoice dry-run scope' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  WITH candidates AS (
    SELECT i.id, i.contact_id, i.amount_due::numeric AS balance
    FROM public.invoices i
    WHERE i.organization_id = p_organization_id AND i.id = ANY(p_invoice_ids)
      AND i.portal_visible IS TRUE AND i.security_billing_cycle_id IS NULL
      AND i.status IN ('submitted', 'sent', 'partial', 'overdue') AND i.amount_due > 0
      AND NOT EXISTS (
        SELECT 1 FROM public.billing_reminder_invoice_holds h
        WHERE h.organization_id = p_organization_id AND h.invoice_id = i.id
      )
  )
  SELECT c.id, c.contact_id, c.balance, stage.last_stage_offset
  FROM candidates c
  JOIN public.billing_reminder_account_readiness(p_organization_id,
    ARRAY(SELECT DISTINCT candidate.contact_id FROM candidates candidate WHERE candidate.contact_id IS NOT NULL)
  ) readiness ON readiness.contact_id = c.contact_id
  LEFT JOIN public.billing_reminder_invoice_stages(p_organization_id, p_invoice_ids) stage ON stage.invoice_id = c.id
  WHERE readiness.email_on_file AND NOT readiness.account_paused AND NOT readiness.pending_payment
  ORDER BY c.id;
END;
$$;

REVOKE ALL ON FUNCTION public.billing_reminder_dry_run_candidates(uuid, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.billing_reminder_dry_run_candidates(uuid, uuid[]) TO authenticated;
