-- Bounded operator-run event recording. No scheduling, enrollment or transport.
CREATE INDEX IF NOT EXISTS idx_projects_organization_milestone_batch
  ON public.projects (organization_id, id);

CREATE OR REPLACE FUNCTION public.record_feedback_project_milestone_batch(
  p_org uuid,
  p_not_before date,
  p_as_of date,
  p_after uuid DEFAULT NULL,
  p_limit integer DEFAULT 50
) RETURNS TABLE(
  projects_examined integer,
  test_tune_recorded integer,
  annual_check_in_recorded integer,
  next_after uuid
)
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  project_id uuid;
  last_project_id uuid;
BEGIN
  IF p_org IS NULL OR p_not_before IS NULL OR p_as_of IS NULL
     OR NOT isfinite(p_not_before) OR NOT isfinite(p_as_of)
     OR p_not_before > p_as_of OR p_as_of > (now() AT TIME ZONE 'UTC')::date
     OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'Choose a valid milestone date window and a batch size from 1 to 100' USING ERRCODE = '22023';
  END IF;

  projects_examined := 0;
  test_tune_recorded := 0;
  annual_check_in_recorded := 0;
  next_after := NULL;

  FOR project_id IN
    SELECT project.id FROM public.projects AS project
    WHERE project.organization_id = p_org AND (p_after IS NULL OR project.id > p_after)
    ORDER BY project.id
    LIMIT p_limit + 1
  LOOP
    IF projects_examined = p_limit THEN
      next_after := last_project_id;
      EXIT;
    END IF;

    IF public.record_feedback_project_milestone(p_org, project_id, 'test_tune', p_not_before, p_as_of) IS NOT NULL THEN
      test_tune_recorded := test_tune_recorded + 1;
    END IF;
    IF public.record_feedback_project_milestone(p_org, project_id, 'one_year', p_not_before, p_as_of) IS NOT NULL THEN
      annual_check_in_recorded := annual_check_in_recorded + 1;
    END IF;
    projects_examined := projects_examined + 1;
    last_project_id := project_id;
  END LOOP;

  RETURN NEXT;
END;
$$;

REVOKE ALL ON FUNCTION public.record_feedback_project_milestone_batch(uuid, date, date, uuid, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_feedback_project_milestone_batch(uuid, date, date, uuid, integer)
  TO service_role;
COMMENT ON FUNCTION public.record_feedback_project_milestone_batch(uuid, date, date, uuid, integer) IS
  'Manually invoked milestone event batch. Continue after next_after using the same dealer and dates, even when no events were recorded. A null cursor ends the scan.';
