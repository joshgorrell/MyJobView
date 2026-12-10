ALTER TABLE public.company_offices
  ADD COLUMN dispatch_opens_at time,
  ADD COLUMN dispatch_closes_at time,
  ADD CONSTRAINT company_offices_dispatch_hours_check CHECK (
    (dispatch_opens_at IS NULL AND dispatch_closes_at IS NULL)
    OR (dispatch_opens_at IS NOT NULL AND dispatch_closes_at IS NOT NULL
        AND dispatch_opens_at < dispatch_closes_at)
  );
