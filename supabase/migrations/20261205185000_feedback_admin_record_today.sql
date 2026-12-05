-- Manual event recording for the existing Feedback Timelines workspace.
CREATE OR REPLACE FUNCTION public.record_today_feedback_project_milestones(
  p_organization_id uuid, p_after uuid DEFAULT NULL, p_run_date date DEFAULT NULL
) RETURNS TABLE(
  run_date date,
  projects_examined integer,
  test_tune_recorded integer,
  annual_check_in_recorded integer,
  next_after uuid
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  today date := (now() AT TIME ZONE 'UTC')::date;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.profiles AS profile
    WHERE profile.id = auth.uid()
      AND profile.organization_id = p_organization_id
      AND profile.is_active IS TRUE
      AND profile.role = 'admin'
  ) THEN
    RAISE EXCEPTION 'Recording Feedback milestones requires dealer administrator access' USING ERRCODE = '42501';
  END IF;

  IF (p_run_date IS NOT NULL AND p_run_date <> today)
     OR (p_after IS NOT NULL AND p_run_date IS NULL) THEN
    RAISE EXCEPTION 'Start a new milestone check for today' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
    SELECT today, batch.projects_examined, batch.test_tune_recorded, batch.annual_check_in_recorded, batch.next_after
    FROM public.record_feedback_project_milestone_batch(p_organization_id, today, today, p_after, 50) AS batch;
END;
$$;

REVOKE ALL ON FUNCTION public.record_today_feedback_project_milestones(uuid, uuid, date)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_today_feedback_project_milestones(uuid, uuid, date)
  TO authenticated;
COMMENT ON FUNCTION public.record_today_feedback_project_milestones(uuid, uuid, date) IS
  'Manual, tenant-scoped recording of today''s milestone events for draft preview. No backfill, scheduler, enrollment or delivery.';
