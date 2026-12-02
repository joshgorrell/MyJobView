-- Immediate settings foundation. No legacy accrual consumer is switched by this migration.
CREATE TABLE public.compensation_current_program_settings (
  organization_id uuid PRIMARY KEY,
  sales_commissions_enabled boolean NOT NULL,
  project_incentives_enabled boolean NOT NULL DEFAULT false,
  pm_allowance_bps integer NOT NULL CHECK (pm_allowance_bps BETWEEN 0 AND 10000),
  revision bigint NOT NULL CHECK (revision > 0),
  saved_at timestamptz NOT NULL,
  saved_by uuid NOT NULL
);
CREATE TABLE public.compensation_program_audit (
  LIKE public.compensation_current_program_settings INCLUDING CONSTRAINTS,
  PRIMARY KEY (organization_id, revision)
);
ALTER TABLE public.compensation_current_program_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.compensation_program_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.compensation_current_program_settings, public.compensation_program_audit FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.compensation_current_program_settings, public.compensation_program_audit TO authenticated;
CREATE POLICY compensation_current_admin_read ON public.compensation_current_program_settings FOR SELECT TO authenticated
USING (EXISTS (SELECT 1 FROM public.profiles p WHERE p.id=auth.uid() AND p.is_active AND p.role='admin' AND p.organization_id=compensation_current_program_settings.organization_id));
CREATE POLICY compensation_audit_admin_read ON public.compensation_program_audit FOR SELECT TO authenticated
USING (EXISTS (SELECT 1 FROM public.profiles p WHERE p.id=auth.uid() AND p.is_active AND p.role='admin' AND p.organization_id=compensation_program_audit.organization_id));

CREATE FUNCTION public.save_compensation_program_settings(p_sales boolean,p_incentives boolean,p_allowance_bps integer,p_expected_revision bigint)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_org uuid;
  v_row public.compensation_current_program_settings%ROWTYPE;
BEGIN
  SELECT organization_id INTO v_org FROM public.profiles WHERE id=v_actor AND is_active AND role='admin';
  IF v_org IS NULL THEN RAISE EXCEPTION 'Administrator required' USING ERRCODE='42501'; END IF;
  IF p_sales IS NULL OR p_incentives IS NULL OR p_allowance_bps IS NULL OR p_allowance_bps NOT BETWEEN 0 AND 10000 OR p_expected_revision IS NULL OR p_expected_revision < 0 THEN
    RAISE EXCEPTION 'Invalid settings' USING ERRCODE='22023';
  END IF;
  IF p_expected_revision = 0 THEN
    INSERT INTO public.compensation_current_program_settings VALUES (v_org,p_sales,p_incentives,p_allowance_bps,1,clock_timestamp(),v_actor)
    ON CONFLICT (organization_id) DO NOTHING RETURNING * INTO v_row;
  ELSE
    UPDATE public.compensation_current_program_settings SET sales_commissions_enabled=p_sales,project_incentives_enabled=p_incentives,pm_allowance_bps=p_allowance_bps,revision=revision+1,saved_at=clock_timestamp(),saved_by=v_actor
    WHERE organization_id=v_org AND revision=p_expected_revision RETURNING * INTO v_row;
  END IF;
  IF NOT FOUND THEN RAISE EXCEPTION 'Settings changed; reload before saving' USING ERRCODE='40001'; END IF;
  INSERT INTO public.compensation_program_audit SELECT v_row.*;
  RETURN v_row.revision;
END;
$$;
REVOKE ALL ON FUNCTION public.save_compensation_program_settings(boolean,boolean,integer,bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_compensation_program_settings(boolean,boolean,integer,bigint) TO authenticated;
-- Retire manual preview publishing without deleting existing history.
REVOKE EXECUTE ON FUNCTION public.publish_compensation_program_preview(timestamptz) FROM authenticated;
