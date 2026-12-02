-- Share the staff preview's eligibility rules with the trusted queue reader.
CREATE OR REPLACE FUNCTION public.billing_reminder_account_readiness(
  p_organization_id uuid,
  p_contact_ids uuid[]
)
RETURNS TABLE (
  contact_id uuid,
  organization_id uuid,
  email_on_file boolean,
  account_paused boolean,
  pending_payment boolean
)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  IF current_user <> 'service_role' THEN
    IF NOT EXISTS (
      SELECT 1
      FROM public.profiles profile
      WHERE profile.id = auth.uid()
        AND profile.organization_id = p_organization_id
        AND profile.role IN ('admin', 'owner')
    ) THEN
      RAISE EXCEPTION 'Dealer administrator access required' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF p_contact_ids IS NULL OR cardinality(p_contact_ids) > 100 THEN
    RAISE EXCEPTION 'Invalid account preview scope' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  SELECT
    contact.id,
    contact.organization_id,
    COALESCE(contact.email ~ '[^[:space:]]', false),
    EXISTS (
      SELECT 1
      FROM public.billing_reminder_account_pauses pause
      WHERE pause.organization_id = contact.organization_id
        AND pause.contact_id = contact.id
    ),
    EXISTS (
      SELECT 1
      FROM public.pending_payments payment
      WHERE payment.organization_id = contact.organization_id
        AND payment.contact_id = contact.id
        AND payment.payment_type = 'invoice'
        AND payment.status = 'awaiting_payment'
    )
  FROM public.contacts contact
  WHERE contact.organization_id = p_organization_id
    AND contact.id = ANY (p_contact_ids);
END;
$$;

CREATE OR REPLACE FUNCTION public.billing_reminder_dry_run_candidates(p_organization_id uuid, p_invoice_ids uuid[])
RETURNS TABLE (invoice_id uuid, contact_id uuid, amount_due numeric, last_stage_offset integer)
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  IF current_user <> 'service_role' THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.profiles p WHERE p.id = auth.uid()
        AND p.organization_id = p_organization_id AND p.role IN ('admin', 'owner')
    ) THEN
      RAISE EXCEPTION 'Dealer administrator access required' USING ERRCODE = '42501';
    END IF;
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

CREATE OR REPLACE FUNCTION public.billing_reminder_invoice_stages(p_organization_id uuid, p_invoice_ids uuid[])
RETURNS TABLE (invoice_id uuid, last_stage_offset integer)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT stage.invoice_id, max(stage.stage_offset)
  FROM public.billing_reminder_confirmed_invoice_stages stage
  JOIN public.invoices invoice ON invoice.id = stage.invoice_id
  JOIN public.billing_reminder_confirmed_history event ON event.delivery_id = stage.delivery_id
    AND event.organization_id = invoice.organization_id AND event.contact_id = invoice.contact_id
  WHERE invoice.organization_id = p_organization_id AND stage.invoice_id = ANY(p_invoice_ids)
  GROUP BY stage.invoice_id;
$$;

GRANT SELECT ON public.organizations, public.contacts, public.invoices, public.pending_payments,
  public.billing_reminder_drafts, public.billing_reminder_account_pauses,
  public.billing_reminder_invoice_holds, public.billing_reminder_confirmed_history,
  public.billing_reminder_confirmed_invoice_stages TO service_role;
GRANT EXECUTE ON FUNCTION public.billing_reminder_account_readiness(uuid, uuid[]),
  public.billing_reminder_invoice_stages(uuid, uuid[]),
  public.billing_reminder_dry_run_candidates(uuid, uuid[]),
  public.billing_reminder_dry_run_timing(uuid, uuid[]),
  public.billing_reminder_account_dry_run(uuid, uuid[]),
  public.billing_reminder_message_dry_run(uuid, uuid[]) TO service_role;

CREATE FUNCTION public.billing_reminder_queue_recheck(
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

REVOKE ALL ON FUNCTION public.billing_reminder_queue_recheck(uuid, uuid, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.billing_reminder_queue_recheck(uuid, uuid, date) TO service_role;
