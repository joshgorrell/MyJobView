-- With no confirmed history, start only on the first configured cadence day.
-- This prevents a first reminder from catching up at a later escalation stage.
CREATE OR REPLACE FUNCTION public.billing_reminder_dry_run_timing(p_organization_id uuid, p_invoice_ids uuid[])
RETURNS TABLE (invoice_id uuid, contact_id uuid, amount_due numeric, stage_offset integer,
  as_of date, timing_status text, requires_internal_review boolean)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  WITH candidates AS MATERIALIZED (
    SELECT * FROM public.billing_reminder_dry_run_candidates(p_organization_id, p_invoice_ids)
  ), settings AS (
    SELECT d.minimum_days, d.templates, timezone(z.name, statement_timestamp())::date AS local_day, z.name AS dealer_zone
    FROM public.billing_reminder_drafts d
    JOIN public.organizations o ON o.id = d.organization_id
    JOIN pg_catalog.pg_timezone_names z ON z.name = o.timezone
    WHERE d.organization_id = p_organization_id
  )
  SELECT c.invoice_id, c.contact_id, c.amount_due, stage.stage_offset, s.local_day,
    CASE
      WHEN history.sent_at IS NULL AND c.last_stage_offset IS NULL
        AND stage.stage_offset = stage.first_offset
        AND s.local_day - i.due_date = stage.first_offset THEN 'timing-clear'
      WHEN history.sent_at IS NULL THEN 'history-unavailable'
      WHEN s.local_day - timezone(s.dealer_zone, history.sent_at)::date < s.minimum_days THEN 'cadence-hold'
      ELSE 'timing-clear'
    END,
    stage.stage_offset >= 60
  FROM candidates c
  JOIN public.invoices i ON i.id = c.invoice_id AND i.organization_id = p_organization_id
  CROSS JOIN settings s
  CROSS JOIN LATERAL (
    SELECT max((item->>'offset')::integer) FILTER (
      WHERE (item->>'offset')::integer <= s.local_day - i.due_date
    ) AS stage_offset, min((item->>'offset')::integer) AS first_offset
    FROM jsonb_array_elements(s.templates) item
  ) stage
  LEFT JOIN LATERAL (
    SELECT max(h.sent_at) AS sent_at
    FROM public.billing_reminder_confirmed_history h
    WHERE h.organization_id = p_organization_id AND h.contact_id = c.contact_id
  ) history ON true
  WHERE i.invoice_date <= s.local_day AND stage.stage_offset IS NOT NULL
    AND (c.last_stage_offset IS NULL OR stage.stage_offset > c.last_stage_offset)
  ORDER BY c.invoice_id;
$$;
