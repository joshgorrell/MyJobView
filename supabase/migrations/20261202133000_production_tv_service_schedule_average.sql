ALTER TABLE public.service_requests
  ADD COLUMN IF NOT EXISTS first_scheduled_at timestamptz;

CREATE OR REPLACE FUNCTION public.record_service_request_first_schedule()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    NEW.first_scheduled_at := OLD.first_scheduled_at;
    IF OLD.status = 'scheduled' AND OLD.work_order_id IS NOT NULL THEN
      RETURN NEW;
    END IF;
  ELSE
    NEW.first_scheduled_at := NULL;
  END IF;

  IF NEW.first_scheduled_at IS NULL
     AND NEW.status = 'scheduled'
     AND NEW.work_order_id IS NOT NULL THEN
    NEW.first_scheduled_at := statement_timestamp();
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE TRIGGER record_service_request_first_schedule
BEFORE INSERT OR UPDATE ON public.service_requests
FOR EACH ROW EXECUTE FUNCTION public.record_service_request_first_schedule();

CREATE INDEX IF NOT EXISTS service_requests_org_first_schedule_idx
  ON public.service_requests (organization_id, first_scheduled_at)
  WHERE first_scheduled_at IS NOT NULL;

CREATE OR REPLACE FUNCTION public.production_tv_service_schedule_average()
RETURNS TABLE (average_minutes numeric, request_count bigint)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT avg(extract(epoch FROM (r.first_scheduled_at - r.created_at)) / 60), count(*)
  FROM public.service_requests AS r
  WHERE r.organization_id = public.get_user_org_id()
    AND (r.request_type IS NULL OR r.request_type = 'service')
    AND r.first_scheduled_at >= now() - interval '30 days'
    AND r.first_scheduled_at <= now()
    AND r.first_scheduled_at >= r.created_at;
$$;

REVOKE ALL ON FUNCTION public.production_tv_service_schedule_average() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.production_tv_service_schedule_average() TO authenticated;
