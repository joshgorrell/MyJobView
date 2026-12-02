ALTER TABLE public.billing_reminder_delivery_queue
  ADD COLUMN acknowledged_delivery_id uuid UNIQUE,
  ADD COLUMN acknowledged_sent_at timestamptz,
  ADD CONSTRAINT billing_reminder_acknowledgment_pair CHECK (
    (acknowledged_delivery_id IS NULL) = (acknowledged_sent_at IS NULL)
  );

-- Persist the provider acknowledgment before attempting the history write.
CREATE FUNCTION public.billing_reminder_store_acknowledgment(
  p_organization_id uuid, p_contact_id uuid, p_cadence_date date,
  p_delivery_id uuid, p_sent_at timestamptz
)
RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path = ''
AS $$
  WITH stored AS (
    UPDATE public.billing_reminder_delivery_queue queue
    SET acknowledged_delivery_id = p_delivery_id, acknowledged_sent_at = p_sent_at
    WHERE queue.organization_id = p_organization_id AND queue.contact_id = p_contact_id
      AND queue.cadence_date = p_cadence_date
      AND queue.claimed_invoice_stages IS NOT NULL
      AND p_delivery_id IS NOT NULL AND isfinite(p_sent_at)
      AND p_sent_at BETWEEN queue.claimed_at AND statement_timestamp()
      AND (
        (queue.acknowledged_delivery_id IS NULL AND queue.confirmed_delivery_id IS NULL)
        OR (queue.acknowledged_delivery_id = p_delivery_id AND queue.acknowledged_sent_at = p_sent_at)
      )
    RETURNING 1
  )
  SELECT EXISTS (SELECT 1 FROM stored);
$$;

REVOKE ALL ON FUNCTION public.billing_reminder_store_acknowledgment(uuid, uuid, date, uuid, timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.billing_reminder_store_acknowledgment(uuid, uuid, date, uuid, timestamptz)
  TO service_role;

CREATE OR REPLACE FUNCTION public.billing_reminder_confirm_delivery(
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

  IF intent.acknowledged_delivery_id IS NOT NULL AND (
    intent.acknowledged_delivery_id <> p_delivery_id OR intent.acknowledged_sent_at <> p_sent_at
  ) THEN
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
