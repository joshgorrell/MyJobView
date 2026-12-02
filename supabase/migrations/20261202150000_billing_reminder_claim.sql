-- Reserve an eligible intent once. Check live data before granting the claim.
ALTER TABLE public.billing_reminder_delivery_queue ADD COLUMN claimed_at timestamptz;
GRANT UPDATE (claimed_at) ON public.billing_reminder_delivery_queue TO service_role;

CREATE FUNCTION public.billing_reminder_claim(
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
  SET claimed_at = statement_timestamp()
  FROM eligible
  WHERE queue.organization_id = p_organization_id AND queue.contact_id = p_contact_id
    AND queue.cadence_date = p_cadence_date AND queue.claimed_at IS NULL
  RETURNING eligible.invoice_ids, eligible.amount_due, eligible.stage_offset,
    eligible.template_subject, eligible.template_body;
$$;

REVOKE ALL ON FUNCTION public.billing_reminder_claim(uuid, uuid, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.billing_reminder_claim(uuid, uuid, date) TO service_role;

COMMENT ON COLUMN public.billing_reminder_delivery_queue.claimed_at IS
  'Reservation only. A claim does not confirm delivery and is never automatically released.';
