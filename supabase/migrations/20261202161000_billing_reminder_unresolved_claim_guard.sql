-- An uncertain provider result must be reconciled before another cadence can send.
CREATE UNIQUE INDEX billing_reminder_one_unresolved_claim_per_account
  ON public.billing_reminder_delivery_queue (organization_id, contact_id)
  WHERE claimed_at IS NOT NULL AND confirmed_delivery_id IS NULL;

CREATE OR REPLACE FUNCTION public.billing_reminder_queue_recheck(
  p_organization_id uuid, p_contact_id uuid, p_cadence_date date
)
RETURNS TABLE (invoice_ids uuid[], amount_due numeric, stage_offset integer,
  template_subject text, template_body text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  WITH current_intent AS MATERIALIZED (
    SELECT queue.organization_id, queue.contact_id, queue.cadence_date
    FROM public.billing_reminder_delivery_queue queue
    JOIN public.organizations dealer ON dealer.id = queue.organization_id
    JOIN pg_catalog.pg_timezone_names zone ON zone.name = dealer.timezone
    WHERE queue.organization_id = p_organization_id AND queue.contact_id = p_contact_id
      AND queue.cadence_date = p_cadence_date
      AND NOT EXISTS (
        SELECT 1 FROM public.billing_reminder_delivery_queue unresolved
        WHERE unresolved.organization_id = queue.organization_id
          AND unresolved.contact_id = queue.contact_id
          AND unresolved.cadence_date <> queue.cadence_date
          AND unresolved.claimed_at IS NOT NULL AND unresolved.confirmed_delivery_id IS NULL
      )
      AND queue.cadence_date = timezone(zone.name, statement_timestamp())::date
  ), scope AS MATERIALIZED (
    SELECT intent.*, ARRAY(
      SELECT invoice.id
      FROM public.invoices invoice
      WHERE invoice.organization_id = intent.organization_id AND invoice.contact_id = intent.contact_id
        AND invoice.portal_visible IS TRUE AND invoice.security_billing_cycle_id IS NULL
        AND invoice.status IN ('submitted', 'sent', 'partial', 'overdue') AND invoice.amount_due > 0
      LIMIT 101
    ) AS ids
    FROM current_intent intent
  )
  SELECT result.invoice_ids, result.amount_due, result.stage_offset,
    result.template_subject, result.template_body
  FROM scope
  CROSS JOIN LATERAL public.billing_reminder_message_dry_run(scope.organization_id, scope.ids) result
  WHERE result.contact_id = scope.contact_id AND result.as_of = scope.cadence_date
    AND result.outcome = 'timing-clear';
$$;
