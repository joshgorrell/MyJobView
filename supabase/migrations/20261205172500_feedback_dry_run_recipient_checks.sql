-- Read-only recipient and consent checks for draft inspection. Return reasons only.
CREATE OR REPLACE FUNCTION public.feedback_recipient_suppression(p_org uuid, p_event uuid)
RETURNS text
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  candidate record;
  recipient_id uuid;
  recipient_email text;
  opted_out boolean;
BEGIN
  SELECT event.timeline_key, event.source_id INTO candidate
  FROM public.feedback_timeline_events AS event
  WHERE event.organization_id = p_org AND event.id = p_event AND event.cancelled_at IS NULL;
  IF NOT FOUND THEN RETURN 'event_ineligible'; END IF;

  CASE
    WHEN candidate.timeline_key IN ('proposal_check', 'lost_opportunity') THEN
      SELECT source.contact_id INTO recipient_id FROM public.proposals AS source
      WHERE source.organization_id = p_org AND source.id = candidate.source_id;
    WHEN candidate.timeline_key IN ('job_completion', 'test_tune', 'one_year') THEN
      SELECT source.contact_id INTO recipient_id FROM public.projects AS source
      WHERE source.organization_id = p_org AND source.id = candidate.source_id;
    WHEN candidate.timeline_key = 'service_completion' THEN
      SELECT source.contact_id INTO recipient_id FROM public.service_requests AS source
      WHERE source.organization_id = p_org AND source.id = candidate.source_id;
    WHEN candidate.timeline_key = 'support_completion' THEN
      SELECT source.contact_id INTO recipient_id FROM public.tasks AS source
      WHERE source.organization_id = p_org AND source.id = candidate.source_id;
    ELSE RETURN 'invalid_timeline';
  END CASE;
  IF recipient_id IS NULL THEN RETURN 'missing_source_contact'; END IF;

  SELECT regexp_replace(contact.email, '^[[:space:]]+|[[:space:]]+$', '', 'g') INTO recipient_email
  FROM public.contacts AS contact WHERE contact.organization_id = p_org AND contact.id = recipient_id;
  IF NOT FOUND THEN RETURN 'missing_contact'; END IF;
  IF recipient_email IS NULL OR recipient_email !~ '^[^[:space:]@,;<>]+@[^[:space:]@,;<>]+\.[^[:space:]@,;<>]+$'
  THEN RETURN 'invalid_recipient'; END IF;

  SELECT preference.opted_out INTO opted_out
  FROM public.feedback_recipient_preferences AS preference
  WHERE preference.organization_id = p_org AND preference.contact_id = recipient_id;
  IF opted_out IS TRUE THEN RETURN 'recipient_opted_out'; END IF;
  IF opted_out IS DISTINCT FROM FALSE THEN RETURN 'recipient_consent_unverified'; END IF;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.feedback_recipient_suppression(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.feedback_recipient_suppression(uuid, uuid) TO service_role;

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
  'Read-only draft inspection. Null suppression is preliminary; activation, milestone and final delivery checks still apply.';
