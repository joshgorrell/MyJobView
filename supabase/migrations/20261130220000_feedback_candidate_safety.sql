-- Unified read-only candidate safety gate. No enrollment or transport.
CREATE FUNCTION public.feedback_candidate_suppression(p_org uuid,p_event uuid,p_template text)
RETURNS text LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=public AS $$
DECLARE e record;
BEGIN
 SELECT * INTO e FROM public.feedback_timeline_events WHERE organization_id=p_org AND id=p_event;
 IF NOT FOUND THEN RETURN 'missing_event'; END IF;
 IF e.cancelled_at IS NOT NULL THEN RETURN 'cancelled_event'; END IF;
 IF NOT public.feedback_template_compatible(e.timeline_key,p_template) THEN RETURN 'incompatible_template'; END IF;
 IF NOT EXISTS (SELECT 1 FROM public.email_templates t WHERE t.organization_id=p_org AND t.template_type=p_template AND t.is_active IS TRUE) THEN RETURN 'unavailable_template'; END IF;
 CASE
 WHEN e.timeline_key IN ('proposal_check','lost_opportunity') THEN
 RETURN public.feedback_proposal_suppression(p_org,e.source_id,e.timeline_key,e.occurred_at);
 WHEN e.timeline_key IN ('service_completion','support_completion') THEN
 RETURN public.feedback_resolution_suppression(p_org,e.source_id,e.timeline_key);
 WHEN e.timeline_key IN ('job_completion','test_tune','one_year') THEN
 RETURN public.feedback_project_legacy_suppression(p_org,e.source_id,e.timeline_key);
 ELSE RETURN 'invalid_candidate';
 END CASE;
END;
$$;
REVOKE ALL ON FUNCTION public.feedback_candidate_suppression(uuid,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.feedback_candidate_suppression(uuid,uuid,text) TO service_role;
COMMENT ON FUNCTION public.feedback_candidate_suppression(uuid,uuid,text) IS 'Read-only preliminary guard; NULL is not authorization to send. Recipient, consent, milestone and activation checks remain mandatory.';
