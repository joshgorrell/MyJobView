CREATE FUNCTION public.list_feedback_schedule(p_organization_id uuid, p_offset integer DEFAULT 0)
RETURNS TABLE(event_id uuid, timeline_key text, step_number bigint, template_key text, due_at timestamptz, suppression_reason text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid()
    AND p.organization_id = p_organization_id AND p.is_active IS TRUE AND p.role = 'admin') THEN
    RAISE EXCEPTION 'Feedback schedule requires dealer administrator access' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  WITH page AS MATERIALIZED (
    SELECT e.id, e.timeline_key AS program, s.ordinality, s.value->>'template_key' AS template,
      e.occurred_at + make_interval(days => (s.value->>'delay_days')::integer) AS due
    FROM public.feedback_timeline_events e
    JOIN public.feedback_timeline_drafts d ON d.organization_id = e.organization_id AND d.timeline_key = e.timeline_key
    CROSS JOIN LATERAL jsonb_array_elements(d.steps) WITH ORDINALITY s(value, ordinality)
    WHERE e.organization_id = p_organization_id AND e.cancelled_at IS NULL
      AND e.timeline_key <> 'security_onboarding'
      AND e.occurred_at + make_interval(days => (s.value->>'delay_days')::integer) >= now()
      AND NOT EXISTS (
        SELECT 1 FROM public.feedback_timeline_deliveries delivery
        WHERE delivery.organization_id = e.organization_id AND delivery.event_id = e.id
          AND delivery.step_number = s.ordinality
      )
    ORDER BY due, e.id, s.ordinality
    LIMIT 51 OFFSET greatest(coalesce(p_offset, 0), 0)
  )
  SELECT page.id, page.program, page.ordinality, page.template, page.due,
    coalesce(public.feedback_candidate_suppression(p_organization_id, page.id, page.template),
             public.feedback_project_milestone_suppression(p_organization_id, page.id, page.program),
             public.feedback_recipient_suppression(p_organization_id, page.id))
  FROM page ORDER BY page.due, page.id, page.ordinality;
END;
$$;

REVOKE ALL ON FUNCTION public.list_feedback_schedule(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_feedback_schedule(uuid, integer) TO authenticated;
