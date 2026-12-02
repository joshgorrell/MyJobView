-- Snapshot invoice stages at claim time and record successful delivery atomically.
ALTER TABLE public.billing_reminder_delivery_queue
  ADD COLUMN claimed_invoice_stages jsonb,
  ADD COLUMN confirmed_delivery_id uuid;
GRANT UPDATE (claimed_invoice_stages) ON public.billing_reminder_delivery_queue TO service_role;

CREATE OR REPLACE FUNCTION public.billing_reminder_claim(
  p_organization_id uuid, p_contact_id uuid, p_cadence_date date
)
RETURNS TABLE (invoice_ids uuid[], amount_due numeric, stage_offset integer,
  template_subject text, template_body text)
LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path = ''
AS $$
  WITH eligible AS MATERIALIZED (
    SELECT * FROM public.billing_reminder_queue_recheck(p_organization_id, p_contact_id, p_cadence_date)
  )
  UPDATE public.billing_reminder_delivery_queue queue
  SET claimed_at = statement_timestamp(),
    claimed_invoice_stages = (
      SELECT jsonb_object_agg(timing.invoice_id, timing.stage_offset)
      FROM public.billing_reminder_dry_run_timing(p_organization_id, eligible.invoice_ids) timing
    )
  FROM eligible
  WHERE queue.organization_id = p_organization_id AND queue.contact_id = p_contact_id
    AND queue.cadence_date = p_cadence_date AND queue.claimed_at IS NULL
  RETURNING eligible.invoice_ids, eligible.amount_due, eligible.stage_offset,
    eligible.template_subject, eligible.template_body;
$$;

CREATE FUNCTION public.billing_reminder_confirm_delivery(
  p_organization_id uuid, p_contact_id uuid, p_cadence_date date,
  p_delivery_id uuid, p_sent_at timestamptz
)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  intent public.billing_reminder_delivery_queue%ROWTYPE;
BEGIN
  SELECT * INTO intent
  FROM public.billing_reminder_delivery_queue queue
  WHERE queue.organization_id = p_organization_id AND queue.contact_id = p_contact_id
    AND queue.cadence_date = p_cadence_date
  FOR UPDATE;

  IF NOT FOUND OR intent.claimed_at IS NULL OR intent.claimed_invoice_stages IS NULL
    OR p_delivery_id IS NULL OR p_sent_at IS NULL OR NOT isfinite(p_sent_at)
    OR p_sent_at < intent.claimed_at OR p_sent_at > statement_timestamp()
  THEN
    RETURN false;
  END IF;

  IF intent.confirmed_delivery_id IS NOT NULL THEN
    RETURN intent.confirmed_delivery_id = p_delivery_id AND EXISTS (
      SELECT 1 FROM public.billing_reminder_confirmed_history history
      WHERE history.delivery_id = p_delivery_id AND history.sent_at = p_sent_at
    );
  END IF;

  INSERT INTO public.billing_reminder_confirmed_history (delivery_id, organization_id, contact_id, sent_at)
  VALUES (p_delivery_id, p_organization_id, p_contact_id, p_sent_at);

  INSERT INTO public.billing_reminder_confirmed_invoice_stages (delivery_id, invoice_id, stage_offset)
  SELECT p_delivery_id, invoice.id, stage.value::integer
  FROM jsonb_each_text(intent.claimed_invoice_stages) stage
  JOIN public.invoices invoice ON invoice.id = stage.key::uuid
    AND invoice.organization_id = p_organization_id AND invoice.contact_id = p_contact_id;

  UPDATE public.billing_reminder_delivery_queue queue SET confirmed_delivery_id = p_delivery_id
  WHERE queue.organization_id = p_organization_id AND queue.contact_id = p_contact_id
    AND queue.cadence_date = p_cadence_date;
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.billing_reminder_confirm_delivery(uuid, uuid, date, uuid, timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.billing_reminder_confirm_delivery(uuid, uuid, date, uuid, timestamptz)
  TO service_role;
