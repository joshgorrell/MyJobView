-- Additive, nullable fields preserve all historical payment rows and mappings.
ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS provider_environment text CHECK (provider_environment IN ('sandbox','production')),
 ADD COLUMN IF NOT EXISTS provider_merchant_account_id text,
 ADD COLUMN IF NOT EXISTS provider_details jsonb CHECK (provider_details IS NULL OR jsonb_typeof(provider_details)='object');
-- Metadata is informational, never an authority for principal or settlement.
-- Prevent client-side mutation of provider evidence while preserving existing manual writers.
CREATE FUNCTION public.guard_invoice_provider_details() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF current_user NOT IN ('service_role','postgres','supabase_admin') THEN
  IF TG_OP='INSERT' THEN
   IF NEW.provider_environment IS NOT NULL OR NEW.provider_merchant_account_id IS NOT NULL OR NEW.provider_details IS NOT NULL THEN
    RAISE EXCEPTION 'Provider evidence is server managed' USING ERRCODE='42501';
   END IF;
  ELSIF (NEW.provider_environment,NEW.provider_merchant_account_id,NEW.provider_details) IS DISTINCT FROM
        (OLD.provider_environment,OLD.provider_merchant_account_id,OLD.provider_details) THEN
   RAISE EXCEPTION 'Provider evidence is server managed' USING ERRCODE='42501';
  END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER guard_invoice_provider_details BEFORE INSERT OR UPDATE ON public.payments
 FOR EACH ROW EXECUTE FUNCTION public.guard_invoice_provider_details();
