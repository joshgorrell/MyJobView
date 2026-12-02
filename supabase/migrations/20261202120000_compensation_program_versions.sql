-- Immutable prospective program snapshots. No accrual path reads these yet.
CREATE TABLE public.compensation_program_versions (
  organization_id uuid NOT NULL,
  effective_at timestamptz NOT NULL,
  published_at timestamptz NOT NULL DEFAULT now(),
  published_by uuid NOT NULL,
  sales_commissions_enabled boolean NOT NULL,
  project_incentives_enabled boolean NOT NULL,
  pm_allowance_bps integer NOT NULL CHECK (pm_allowance_bps BETWEEN 0 AND 10000),
  PRIMARY KEY (organization_id, effective_at),
  CHECK (effective_at > published_at)
);
ALTER TABLE public.compensation_program_versions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.compensation_program_versions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.compensation_program_versions TO authenticated;
CREATE POLICY compensation_program_versions_admin_read
ON public.compensation_program_versions FOR SELECT TO authenticated
USING (EXISTS (
  SELECT 1 FROM public.profiles actor WHERE actor.id = auth.uid()
    AND actor.is_active AND actor.role = 'admin'
    AND actor.organization_id = compensation_program_versions.organization_id
));

-- Snapshot the saved draft atomically; never accept tenant or plan values from callers.
CREATE FUNCTION public.publish_compensation_program_preview(p_effective_at timestamptz)
RETURNS timestamptz
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_org uuid;
  v_actor uuid := auth.uid();
  v_draft public.compensation_program_drafts%ROWTYPE;
  v_now timestamptz := clock_timestamp();
BEGIN
  SELECT organization_id INTO v_org FROM public.profiles
    WHERE id = v_actor AND is_active AND role = 'admin';
  IF v_org IS NULL THEN RAISE EXCEPTION 'Administrator required' USING ERRCODE = '42501'; END IF;
  IF p_effective_at IS NULL OR NOT isfinite(p_effective_at) OR p_effective_at <= v_now THEN
    RAISE EXCEPTION 'Effective time must be in the future' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_draft FROM public.compensation_program_drafts
    WHERE organization_id = v_org FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Save a draft first'; END IF;
  INSERT INTO public.compensation_program_versions (
    organization_id, effective_at, published_at, published_by,
    sales_commissions_enabled, project_incentives_enabled, pm_allowance_bps
  ) VALUES (
    v_org, p_effective_at, v_now, v_actor,
    v_draft.sales_commissions_enabled, v_draft.project_incentives_enabled, v_draft.pm_allowance_bps
  );
  RETURN p_effective_at;
END;
$$;
REVOKE ALL ON FUNCTION public.publish_compensation_program_preview(timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.publish_compensation_program_preview(timestamptz) TO authenticated;
