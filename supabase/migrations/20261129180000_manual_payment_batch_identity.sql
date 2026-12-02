-- Draft #1286. Do not apply until the manual transaction writer and staging checks are ready.
-- Optional identifier for a single immutable manual collection request.
ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS manual_payment_batch_id uuid;
CREATE UNIQUE INDEX IF NOT EXISTS payments_manual_batch_invoice_unique
  ON public.payments (organization_id, manual_payment_batch_id, invoice_id)
  WHERE manual_payment_batch_id IS NOT NULL;
-- Existing provider import rows and manual historical rows do not need a batch identifier.
