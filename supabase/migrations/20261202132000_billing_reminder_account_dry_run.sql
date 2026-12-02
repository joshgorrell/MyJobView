-- Consolidate the saved-rule dry run into one result per account. No writes or dispatch.
CREATE FUNCTION public.billing_reminder_account_dry_run(p_organization_id uuid, p_invoice_ids uuid[])
RETURNS TABLE (contact_id uuid, invoice_ids uuid[], amount_due numeric, stage_offset integer,
  as_of date, outcome text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT timing.contact_id, array_agg(timing.invoice_id ORDER BY timing.invoice_id),
    sum(timing.amount_due), max(timing.stage_offset), timing.as_of,
    CASE
      WHEN bool_or(timing.requires_internal_review) THEN 'internal-review'
      WHEN bool_or(timing.timing_status = 'history-unavailable') THEN 'history-unavailable'
      WHEN bool_or(timing.timing_status = 'cadence-hold') THEN 'cadence-hold'
      ELSE 'timing-clear'
    END
  FROM public.billing_reminder_dry_run_timing(p_organization_id, p_invoice_ids) timing
  GROUP BY timing.contact_id, timing.as_of
  ORDER BY timing.contact_id;
$$;

REVOKE ALL ON FUNCTION public.billing_reminder_account_dry_run(uuid, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.billing_reminder_account_dry_run(uuid, uuid[]) TO authenticated;
