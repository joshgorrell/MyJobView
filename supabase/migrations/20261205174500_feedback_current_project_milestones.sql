-- Recheck the current project milestone against the existing event.
CREATE OR REPLACE FUNCTION public.feedback_project_milestone_suppression(
  p_org uuid, p_event uuid, p_timeline text
) RETURNS text
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  project_milestone record;
  tune_expiration date;
  grant_status text;
  expected_date date;
BEGIN
  IF p_timeline NOT IN ('job_completion', 'test_tune', 'one_year') THEN RETURN NULL; END IF;

  SELECT project.id, project.contact_id, project.substantial_completion_date,
         (event.occurred_at AT TIME ZONE 'UTC')::date AS recorded_date
    INTO project_milestone
  FROM public.feedback_timeline_events AS event
  JOIN public.projects AS project
    ON project.organization_id = event.organization_id AND project.id = event.source_id
  WHERE event.organization_id = p_org AND event.id = p_event
    AND event.timeline_key = p_timeline AND event.cancelled_at IS NULL;
  IF NOT FOUND THEN RETURN 'missing_source'; END IF;

  IF p_timeline = 'test_tune' THEN
    SELECT access.expiration_date, access.status INTO tune_expiration, grant_status
    FROM public.punchlist_access_grants AS access
    WHERE access.organization_id = p_org AND access.project_id = project_milestone.id
      AND access.contact_id = project_milestone.contact_id AND access.access_type = 'test_and_tune'
    ORDER BY access.created_at DESC NULLS LAST, access.id DESC
    LIMIT 1;
    IF grant_status IS NULL OR grant_status NOT IN ('active', 'expired') THEN
      RETURN 'test_tune_access_unavailable';
    END IF;
  END IF;

  expected_date := CASE WHEN p_timeline = 'job_completion' THEN project_milestone.substantial_completion_date
    ELSE public.feedback_future_milestone_date(p_timeline, project_milestone.substantial_completion_date, tune_expiration)
  END;
  IF expected_date IS NULL OR NOT isfinite(expected_date) THEN RETURN 'project_milestone_unavailable'; END IF;
  IF expected_date IS DISTINCT FROM project_milestone.recorded_date THEN RETURN 'project_milestone_changed'; END IF;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.feedback_project_milestone_suppression(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.feedback_project_milestone_suppression(uuid, uuid, text) TO service_role;

-- Read-only inspection of bounded draft candidates and their current safety status.
CREATE OR REPLACE FUNCTION public.inspect_feedback_timeline_candidates(
  p_organization_id uuid,
  p_as_of timestamptz,
  p_not_before timestamptz,
  p_limit integer DEFAULT 100
) RETURNS TABLE(
  event_id uuid,
  timeline_key text,
  step_number bigint,
  template_key text,
  due_at timestamptz,
  suppression_reason text,
  delivery_status text
)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT preview.event_id, preview.timeline_key, preview.step_number, preview.template_key,
         preview.due_at,
         CASE WHEN delivery.id IS NOT NULL THEN 'delivery_already_recorded'
              ELSE coalesce(
                public.feedback_candidate_suppression(p_organization_id, preview.event_id, preview.template_key),
                public.feedback_project_milestone_suppression(p_organization_id, preview.event_id, preview.timeline_key),
                public.feedback_recipient_suppression(p_organization_id, preview.event_id)
              )
         END,
         delivery.status
  FROM public.preview_feedback_timeline_steps(
    p_organization_id, p_as_of, p_not_before, p_limit
  ) AS preview
  LEFT JOIN public.feedback_timeline_deliveries AS delivery
    ON delivery.organization_id = p_organization_id
   AND delivery.event_id = preview.event_id
   AND delivery.step_number = preview.step_number
  ORDER BY preview.due_at, preview.event_id, preview.step_number;
$$;

REVOKE ALL ON FUNCTION public.inspect_feedback_timeline_candidates(uuid, timestamptz, timestamptz, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.inspect_feedback_timeline_candidates(uuid, timestamptz, timestamptz, integer)
  TO service_role;
COMMENT ON FUNCTION public.inspect_feedback_timeline_candidates(uuid, timestamptz, timestamptz, integer) IS
  'Read-only draft inspection. Null suppression is preliminary; activation and final delivery checks still apply.';
