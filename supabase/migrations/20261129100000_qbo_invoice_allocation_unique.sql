-- Draft #1286: enforce one provider accounting payment allocation per dealer and invoice.
-- This migration must be validated in staging before merge. Never delete or merge duplicates automatically.
CREATE UNIQUE INDEX IF NOT EXISTS payments_qbo_invoice_allocation_unique
  ON public.payments (organization_id, invoice_id, qbo_payment_id)
  WHERE qbo_payment_id IS NOT NULL AND btrim(qbo_payment_id) <> '';
