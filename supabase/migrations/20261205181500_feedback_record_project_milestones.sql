-- Share the current project milestone calculation between recording and inspection.
CREATE OR REPLACE FUNCTION public.feedback_current_project_milestone(
  p_org uuid, p_project uuid, p_timeline text
) RETURNS TABLE(milestone_date date, suppression_reason text)
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  project_record record;
  tune_expiration date;
  grant_status text;
BEGIN
  SELECT project.contact_id, project.substantial_completion_date INTO project_record
  FROM public.projects AS project
  WHERE project.organization_id = p_org AND project.id = p_project;
  IF NOT FOUND THEN RETURN QUERY SELECT NULL::date, 'missing_source'::text; RETURN; END IF;

  IF p_timeline = 'test_tune' THEN
    SELECT access.expiration_date, access.status INTO tune_expiration, grant_status
    FROM public.punchlist_access_grants AS access
    WHERE access.organization_id = p_org AND access.project_id = p_project
      AND access.contact_id = project_record.contact_id AND access.access_type = 'test_and_tune'
    ORDER BY access.created_at DESC NULLS LAST, access.id DESC
    LIMIT 1;
    IF grant_status IS NULL OR grant_status NOT IN ('active', 'expired') THEN
      RETURN QUERY SELECT NULL::date, 'test_tune_access_unavailable'::text;
      RETURN;
    END IF;
  END IF;

  milestone_date := CASE WHEN p_timeline = 'job_completion' THEN project_record.substantial_completion_date
    ELSE public.feedback_future_milestone_date(p_timeline, project_record.substantial_completion_date, tune_expiration)
  END;
  IF milestone_date IS NULL OR NOT isfinite(milestone_date) THEN
    milestone_date := NULL;
    suppression_reason := 'project_milestone_unavailable';
  END IF;
  RETURN NEXT;
END;
$$;

CREATE OR REPLACE FUNCTION public.feedback_project_milestone_suppression(
  p_org uuid, p_event uuid, p_timeline text
) RETURNS text
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  project_event record;
  current_milestone record;
BEGIN
  IF p_timeline NOT IN ('job_completion', 'test_tune', 'one_year') THEN RETURN NULL; END IF;

  SELECT event.source_id, (event.occurred_at AT TIME ZONE 'UTC')::date AS recorded_date INTO project_event
  FROM public.feedback_timeline_events AS event
  WHERE event.organization_id = p_org AND event.id = p_event
    AND event.timeline_key = p_timeline AND event.cancelled_at IS NULL;
  IF NOT FOUND THEN RETURN 'missing_source'; END IF;

  SELECT * INTO current_milestone
  FROM public.feedback_current_project_milestone(p_org, project_event.source_id, p_timeline);
  IF current_milestone.suppression_reason IS NOT NULL THEN RETURN current_milestone.suppression_reason; END IF;
  IF current_milestone.milestone_date IS DISTINCT FROM project_event.recorded_date THEN
    RETURN 'project_milestone_changed';
  END IF;
  RETURN NULL;
END;
$$;

-- Explicit single-project event recording. No trigger, scheduler, enrollment or delivery.
CREATE OR REPLACE FUNCTION public.record_feedback_project_milestone(
  p_org uuid, p_project uuid, p_timeline text, p_not_before date, p_as_of date
) RETURNS uuid
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  current_milestone record;
  recorded_event_id uuid;
BEGIN
  IF p_timeline IS NULL OR p_timeline NOT IN ('test_tune', 'one_year')
     OR p_as_of > (now() AT TIME ZONE 'UTC')::date THEN RETURN NULL; END IF;

  SELECT * INTO current_milestone
  FROM public.feedback_current_project_milestone(p_org, p_project, p_timeline);
  IF current_milestone.suppression_reason IS NOT NULL
     OR NOT public.feedback_milestone_due(current_milestone.milestone_date, p_not_before, p_as_of, 7)
  THEN RETURN NULL; END IF;

  INSERT INTO public.feedback_timeline_events (
    organization_id, timeline_key, source_id, occurrence_key, occurred_at
  )
  SELECT p_org, p_timeline, p_project, 'project_milestone',
         current_milestone.milestone_date::timestamp AT TIME ZONE 'UTC'
  WHERE NOT EXISTS (
    SELECT 1 FROM public.feedback_timeline_events AS event
    WHERE event.organization_id = p_org AND event.timeline_key = p_timeline AND event.source_id = p_project
  )
  ON CONFLICT (organization_id, timeline_key, source_id, occurrence_key) DO NOTHING
  RETURNING id INTO recorded_event_id;

  RETURN recorded_event_id;
END;
$$;

REVOKE ALL ON FUNCTION public.feedback_current_project_milestone(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.feedback_current_project_milestone(uuid, uuid, text) TO service_role;
REVOKE ALL ON FUNCTION public.record_feedback_project_milestone(uuid, uuid, text, date, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_feedback_project_milestone(uuid, uuid, text, date, date) TO service_role;
