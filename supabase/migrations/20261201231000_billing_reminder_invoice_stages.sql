-- #1286: Link confirmed reminder deliveries to the invoice stages they covered.
CREATE TABLE public.billing_reminder_confirmed_invoice_stages (
  delivery_id uuid NOT NULL REFERENCES public.billing_reminder_confirmed_history(delivery_id) ON DELETE CASCADE,
  invoice_id uuid NOT NULL REFERENCES public.invoices(id) ON DELETE CASCADE,
  stage_offset integer NOT NULL CHECK (stage_offset BETWEEN -365 AND 365),
  PRIMARY KEY (delivery_id, invoice_id)
);

CREATE INDEX billing_reminder_confirmed_invoice_stages_invoice
  ON public.billing_reminder_confirmed_invoice_stages (invoice_id);

ALTER TABLE public.billing_reminder_confirmed_invoice_stages ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.billing_reminder_confirmed_invoice_stages FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.billing_reminder_confirmed_invoice_stages TO authenticated;

CREATE POLICY confirmed_invoice_stage_admin_read
ON public.billing_reminder_confirmed_invoice_stages FOR SELECT TO authenticated
USING (EXISTS (
  SELECT 1
  FROM public.billing_reminder_confirmed_history event
  JOIN public.invoices invoice ON invoice.organization_id = event.organization_id
    AND invoice.contact_id = event.contact_id
  WHERE event.delivery_id = billing_reminder_confirmed_invoice_stages.delivery_id
    AND invoice.id = billing_reminder_confirmed_invoice_stages.invoice_id
));

CREATE FUNCTION public.billing_reminder_invoice_stages(p_organization_id uuid, p_invoice_ids uuid[])
RETURNS TABLE (invoice_id uuid, last_stage_offset integer)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT stage.invoice_id, max(stage.stage_offset)
  FROM public.billing_reminder_confirmed_invoice_stages stage
  JOIN public.invoices invoice ON invoice.id = stage.invoice_id
  WHERE invoice.organization_id = p_organization_id AND stage.invoice_id = ANY(p_invoice_ids)
  GROUP BY stage.invoice_id;
$$;

REVOKE ALL ON FUNCTION public.billing_reminder_invoice_stages(uuid, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.billing_reminder_invoice_stages(uuid, uuid[]) TO authenticated;
