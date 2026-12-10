ALTER TABLE public.security_contract_cancellations
 ADD COLUMN buyout_override_amount numeric(10,2),
 ADD COLUMN buyout_override_reason text,
 ADD COLUMN buyout_override_by uuid,
 ADD COLUMN buyout_override_at timestamptz,
 ADD CONSTRAINT security_buyout_override_evidence CHECK (
   (buyout_override_amount IS NULL AND buyout_override_reason IS NULL
     AND buyout_override_by IS NULL AND buyout_override_at IS NULL)
   OR (buyout_override_amount IS NOT NULL AND buyout_override_amount>=0 AND buyout_override_amount<100000000
     AND buyout_override_reason IS NOT NULL AND length(btrim(buyout_override_reason)) BETWEEN 1 AND 500
     AND buyout_override_by IS NOT NULL AND buyout_override_at IS NOT NULL)
 );

CREATE FUNCTION private.security_guard_buyout_override()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF TG_OP='INSERT' THEN
   IF NEW.buyout_override_amount IS NOT NULL OR NEW.buyout_override_reason IS NOT NULL
      OR NEW.buyout_override_by IS NOT NULL OR NEW.buyout_override_at IS NOT NULL THEN
     RAISE EXCEPTION 'Save the cancellation request before overriding its buyout';
   END IF;
   RETURN NEW;
 END IF;
 IF ROW(NEW.buyout_amount,NEW.monthly_rate,NEW.months_remaining,NEW.contract_end_date,NEW.is_early_termination)
    IS DISTINCT FROM ROW(OLD.buyout_amount,OLD.monthly_rate,OLD.months_remaining,OLD.contract_end_date,OLD.is_early_termination) THEN
   RAISE EXCEPTION 'The original buyout estimate is retained; use an authorized override';
 END IF;
 IF ROW(NEW.buyout_override_by,NEW.buyout_override_at) IS DISTINCT FROM ROW(OLD.buyout_override_by,OLD.buyout_override_at) THEN
   RAISE EXCEPTION 'Buyout override audit fields are set by MyJobView';
 END IF;
 IF OLD.buyout_override_amount IS NOT NULL AND
    ROW(NEW.contract_id,NEW.contact_id,NEW.organization_id,NEW.requested_end_date)
    IS DISTINCT FROM ROW(OLD.contract_id,OLD.contact_id,OLD.organization_id,OLD.requested_end_date) THEN
   RAISE EXCEPTION 'The cancellation terms used for the buyout override must stay the same';
 END IF;
 IF ROW(NEW.buyout_override_amount,NEW.buyout_override_reason) IS NOT DISTINCT FROM
    ROW(OLD.buyout_override_amount,OLD.buyout_override_reason) THEN RETURN NEW; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=auth.uid() AND organization_id=OLD.organization_id
     AND role='admin' AND is_active AND NOT coalesce((auth.jwt()->'app_metadata'->>'is_portal_user')::boolean,false)) THEN
   RAISE EXCEPTION 'Only a dealer Admin can override a security buyout' USING ERRCODE='42501';
 END IF;
 IF OLD.status NOT IN ('pending','approved') OR NEW.status IS DISTINCT FROM OLD.status
    OR coalesce(OLD.buyout_amount,0)<=0 OR OLD.requested_end_date>=OLD.contract_end_date
    OR ROW(NEW.contract_id,NEW.contact_id,NEW.organization_id,NEW.requested_end_date)
       IS DISTINCT FROM ROW(OLD.contract_id,OLD.contact_id,OLD.organization_id,OLD.requested_end_date) THEN
   RAISE EXCEPTION 'Override an open cancellation with a buyout before completing it';
 END IF;
 IF NEW.buyout_override_amount IS NULL OR NEW.buyout_override_amount<0
    OR length(btrim(coalesce(NEW.buyout_override_reason,''))) NOT BETWEEN 1 AND 500 THEN
   RAISE EXCEPTION 'Enter a valid buyout amount and an override reason';
 END IF;
 NEW.buyout_override_reason := btrim(NEW.buyout_override_reason);
 NEW.buyout_override_by := auth.uid();
 NEW.buyout_override_at := now();
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.security_guard_buyout_override() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER security_guard_buyout_override
 BEFORE INSERT OR UPDATE ON public.security_contract_cancellations
 FOR EACH ROW EXECUTE FUNCTION private.security_guard_buyout_override();
