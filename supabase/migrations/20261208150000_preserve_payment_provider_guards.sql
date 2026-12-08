-- Preserve both the immutable sandbox receipt and server-managed Stripe intent checks.
CREATE OR REPLACE FUNCTION public.guard_invoice_provider_details() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF TG_OP='UPDATE' AND OLD.provider_environment='sandbox' AND
   (NEW.provider_environment,NEW.payment_processor,NEW.provider_merchant_account_id,
    NEW.stripe_payment_intent_id,NEW.organization_id,NEW.invoice_id,NEW.amount,NEW.convenience_fee_amount)
   IS DISTINCT FROM
   (OLD.provider_environment,OLD.payment_processor,OLD.provider_merchant_account_id,
    OLD.stripe_payment_intent_id,OLD.organization_id,OLD.invoice_id,OLD.amount,OLD.convenience_fee_amount)
 THEN RAISE EXCEPTION 'Sandbox receipt identity and principal are immutable' USING ERRCODE='42501'; END IF;
 IF current_user NOT IN ('service_role','postgres','supabase_admin') THEN
  IF TG_OP='INSERT' THEN
   IF NEW.provider_environment IS NOT NULL OR NEW.provider_merchant_account_id IS NOT NULL OR NEW.provider_details IS NOT NULL
      OR NEW.stripe_payment_intent_id IS NOT NULL THEN
    RAISE EXCEPTION 'Provider evidence is server managed' USING ERRCODE='42501';
   END IF;
  ELSIF (NEW.provider_environment,NEW.provider_merchant_account_id,NEW.provider_details,NEW.stripe_payment_intent_id)
     IS DISTINCT FROM
        (OLD.provider_environment,OLD.provider_merchant_account_id,OLD.provider_details,OLD.stripe_payment_intent_id) THEN
   RAISE EXCEPTION 'Provider evidence is server managed' USING ERRCODE='42501';
  END IF;
 END IF;
 RETURN NEW;
END $$;
