-- Restore compatibility columns used by Stripe invoice settlement and QuickBooks hosted checkout.
-- Existing provider mappings stay in their original columns. No historical rows are rewritten.
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS stripe_payment_intent_id text;
ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS qbo_payment_url text;

CREATE UNIQUE INDEX IF NOT EXISTS payments_stripe_intent_unique
  ON public.payments (stripe_payment_intent_id)
  WHERE stripe_payment_intent_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.guard_invoice_provider_details()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF current_user NOT IN ('service_role', 'postgres', 'supabase_admin') THEN
    IF TG_OP = 'INSERT' THEN
      IF NEW.provider_environment IS NOT NULL
        OR NEW.provider_merchant_account_id IS NOT NULL
        OR NEW.provider_details IS NOT NULL
        OR NEW.stripe_payment_intent_id IS NOT NULL THEN
        RAISE EXCEPTION 'Provider evidence is server managed' USING ERRCODE = '42501';
      END IF;
    ELSIF (NEW.provider_environment, NEW.provider_merchant_account_id,
           NEW.provider_details, NEW.stripe_payment_intent_id) IS DISTINCT FROM
          (OLD.provider_environment, OLD.provider_merchant_account_id,
           OLD.provider_details, OLD.stripe_payment_intent_id) THEN
      RAISE EXCEPTION 'Provider evidence is server managed' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

CREATE OR REPLACE FUNCTION public.guard_invoice_qbo_payment_url()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF current_user IN ('service_role', 'postgres', 'supabase_admin') THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.qbo_payment_url IS NULL THEN
      RETURN NEW;
    END IF;
  ELSIF NEW.qbo_payment_url IS NOT DISTINCT FROM OLD.qbo_payment_url THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'QuickBooks payment URL is server managed' USING ERRCODE = '42501';
END
$$;

DROP TRIGGER IF EXISTS guard_invoice_qbo_payment_url ON public.invoices;
CREATE TRIGGER guard_invoice_qbo_payment_url
  BEFORE INSERT OR UPDATE OF qbo_payment_url ON public.invoices
  FOR EACH ROW EXECUTE FUNCTION public.guard_invoice_qbo_payment_url();
