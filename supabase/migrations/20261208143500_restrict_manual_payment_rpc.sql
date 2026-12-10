-- Supabase grants direct execute privileges to anon on new public functions.
REVOKE EXECUTE ON FUNCTION public.record_manual_invoice_payment_batch(uuid, uuid, text, date, text, text, jsonb) FROM PUBLIC, anon;
