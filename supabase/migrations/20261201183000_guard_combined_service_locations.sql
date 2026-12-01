-- Enforce a common service site for requests linked to the same work order.
CREATE OR REPLACE FUNCTION public.guard_combined_service_locations()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NEW.work_order_id IS NULL THEN RETURN NEW; END IF;
  -- Serialize linking operations for the same work order.
  PERFORM 1 FROM public.work_orders WHERE id = NEW.work_order_id FOR UPDATE;
  IF EXISTS (
    SELECT 1 FROM public.service_requests s
    WHERE s.work_order_id = NEW.work_order_id AND s.id <> NEW.id
      AND ROW(s.contact_id, s.customer_location_id,
        lower(trim(coalesce(s.job_location_address,''))),
        lower(trim(coalesce(s.job_location_city,''))),
        lower(trim(coalesce(s.job_location_state,''))),
        lower(trim(coalesce(s.job_location_zip,''))))
      IS DISTINCT FROM ROW(NEW.contact_id, NEW.customer_location_id,
        lower(trim(coalesce(NEW.job_location_address,''))),
        lower(trim(coalesce(NEW.job_location_city,''))),
        lower(trim(coalesce(NEW.job_location_state,''))),
        lower(trim(coalesce(NEW.job_location_zip,''))))
  ) THEN
    RAISE EXCEPTION 'Service requests at different locations cannot share a work order';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS guard_combined_service_locations ON public.service_requests;
CREATE TRIGGER guard_combined_service_locations
BEFORE INSERT OR UPDATE OF work_order_id, contact_id, customer_location_id, job_location_address, job_location_city, job_location_state, job_location_zip
ON public.service_requests FOR EACH ROW EXECUTE FUNCTION public.guard_combined_service_locations();
