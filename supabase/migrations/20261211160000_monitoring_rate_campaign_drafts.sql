-- Draft preparation only. No delivery, approval or billing side effects.
CREATE FUNCTION public.save_monitoring_rate_campaign_drafts(p_organization_id uuid,p_proposal_ids uuid[],p_subject text,p_introduction text,p_closing text)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE affected integer;
BEGIN
 IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id=auth.uid() AND p.organization_id=p_organization_id AND p.role='admin' AND p.is_active)
 OR NOT private.security_staff_access(p_organization_id) THEN RAISE EXCEPTION 'Dealer admin access required' USING ERRCODE='42501'; END IF;
 IF coalesce(cardinality(p_proposal_ids),0) NOT BETWEEN 1 AND 5000 THEN RAISE EXCEPTION 'Select 1 to 5000 proposals'; END IF;
 IF (SELECT count(DISTINCT id) FROM unnest(p_proposal_ids) AS ids(id)) <> cardinality(p_proposal_ids) THEN RAISE EXCEPTION 'Duplicate or missing proposal identifier'; END IF;
 IF (SELECT count(*) FROM public.security_monitoring_rate_proposals p WHERE p.organization_id=p_organization_id AND p.id=ANY(p_proposal_ids)) <> cardinality(p_proposal_ids) THEN RAISE EXCEPTION 'Proposal unavailable'; END IF;
 INSERT INTO public.security_monitoring_rate_notice_drafts(proposal_id,organization_id,subject,introduction,closing,individual_message,updated_by)
 SELECT p.id,p_organization_id,p_subject,p_introduction,p_closing,'',auth.uid()
 FROM public.security_monitoring_rate_proposals p WHERE p.organization_id=p_organization_id AND p.id=ANY(p_proposal_ids) ORDER BY p.id
 ON CONFLICT(proposal_id) DO UPDATE SET subject=excluded.subject,introduction=excluded.introduction,closing=excluded.closing,updated_by=excluded.updated_by,updated_at=now()
 WHERE security_monitoring_rate_notice_drafts.organization_id=p_organization_id;
 GET DIAGNOSTICS affected=ROW_COUNT;
 IF affected <> cardinality(p_proposal_ids) THEN RAISE EXCEPTION 'Draft batch incomplete'; END IF;
 RETURN affected;
END $$;
REVOKE ALL ON FUNCTION public.save_monitoring_rate_campaign_drafts(uuid,uuid[],text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.save_monitoring_rate_campaign_drafts(uuid,uuid[],text,text,text) TO authenticated;
