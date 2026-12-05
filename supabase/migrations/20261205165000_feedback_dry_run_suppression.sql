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
              ELSE public.feedback_candidate_suppression(
                p_organization_id, preview.event_id, preview.template_key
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
  'Read-only draft inspection. Null suppression is preliminary; recipient, consent, activation and delivery checks still apply.';
