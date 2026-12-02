-- #1286: Staff can hold a disputed invoice without altering its accounting status.
CREATE TABLE public.billing_reminder_invoice_holds (
  invoice_id uuid PRIMARY KEY REFERENCES public.invoices(id) ON DELETE CASCADE,
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  held_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.billing_reminder_invoice_holds ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.billing_reminder_invoice_holds FROM PUBLIC, anon, authenticated;
GRANT SELECT, DELETE ON public.billing_reminder_invoice_holds TO authenticated;
GRANT INSERT (invoice_id, organization_id) ON public.billing_reminder_invoice_holds TO authenticated;

CREATE POLICY billing_reminder_invoice_holds_admin
ON public.billing_reminder_invoice_holds FOR ALL TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.profiles profile
    WHERE profile.id = auth.uid()
      AND profile.organization_id = billing_reminder_invoice_holds.organization_id
      AND profile.role IN ('admin', 'owner')
  )
  AND EXISTS (
    SELECT 1 FROM public.invoices invoice
    WHERE invoice.id = billing_reminder_invoice_holds.invoice_id
      AND invoice.organization_id = billing_reminder_invoice_holds.organization_id
  )
);
