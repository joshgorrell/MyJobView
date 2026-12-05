-- Tenant-scoped, aggregate-only dry run for the existing Feedback Timelines tab.
CREATE OR REPLACE FUNCTION public.preview_feedback_timeline_summary(p_organization_id uuid)
RETURNS TABLE(timeline_key text, suppression_reason text, step_count integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  as_of timestamptz := now();
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.profiles AS profile
    WHERE profile.id = auth.uid()
      AND profile.organization_id = p_organization_id
      AND profile.is_active IS TRUE
      AND profile.role = 'admin'
  ) THEN
    RAISE EXCEPTION 'Feedback timeline preview requires dealer administrator access' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
    SELECT summary.timeline_key, summary.suppression_reason, count(*)::integer
    FROM public.inspect_feedback_timeline_candidates(
      p_organization_id, as_of, as_of - interval '7 days', 100
    ) AS summary
    GROUP BY summary.timeline_key, summary.suppression_reason
    ORDER BY summary.timeline_key, summary.suppression_reason NULLS FIRST;
END;
$$;

REVOKE ALL ON FUNCTION public.preview_feedback_timeline_summary(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.preview_feedback_timeline_summary(uuid) TO authenticated;
COMMENT ON FUNCTION public.preview_feedback_timeline_summary(uuid) IS
  'Read-only counts for up to 100 due steps from the last seven days; no recipient details or send authorization.';
