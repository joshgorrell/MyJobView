CREATE TABLE public.security_monitoring_rate_notice_drafts (
 proposal_id uuid PRIMARY KEY REFERENCES public.security_monitoring_rate_proposals(id) ON DELETE RESTRICT,
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 subject text NOT NULL CHECK (length(btrim(subject)) BETWEEN 1 AND 250),
 introduction text NOT NULL CHECK (length(introduction)<=4000),
 closing text NOT NULL CHECK (length(closing)<=4000),
 individual_message text NOT NULL CHECK (length(individual_message)<=4000),
 updated_by uuid NOT NULL REFERENCES public.profiles(id),
 updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.security_monitoring_rate_notice_drafts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.security_monitoring_rate_notice_drafts FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.security_monitoring_rate_notice_drafts TO authenticated;
CREATE POLICY monitoring_notice_drafts_read ON public.security_monitoring_rate_notice_drafts FOR SELECT TO authenticated USING (
 private.security_staff_access(organization_id) AND EXISTS (
 SELECT 1 FROM public.security_monitoring_rate_proposals p WHERE p.id=proposal_id AND p.organization_id=security_monitoring_rate_notice_drafts.organization_id));
CREATE FUNCTION public.save_monitoring_rate_notice_draft(p_organization_id uuid,p_proposal_id uuid,p_subject text,p_introduction text,p_closing text,p_individual_message text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id=auth.uid() AND p.organization_id=p_organization_id AND p.role='admin' AND p.is_active)
 OR NOT private.security_staff_access(p_organization_id) THEN RAISE EXCEPTION 'Dealer admin access required' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS (SELECT 1 FROM public.security_monitoring_rate_proposals p WHERE p.id=p_proposal_id AND p.organization_id=p_organization_id) THEN RAISE EXCEPTION 'Proposal unavailable'; END IF;
 INSERT INTO public.security_monitoring_rate_notice_drafts(proposal_id,organization_id,subject,introduction,closing,individual_message,updated_by)
 VALUES(p_proposal_id,p_organization_id,p_subject,p_introduction,p_closing,p_individual_message,auth.uid())
 ON CONFLICT(proposal_id) DO UPDATE SET subject=excluded.subject,introduction=excluded.introduction,closing=excluded.closing,individual_message=excluded.individual_message,updated_by=excluded.updated_by,updated_at=now()
 WHERE security_monitoring_rate_notice_drafts.organization_id=p_organization_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Draft unavailable'; END IF;
END $$;
REVOKE ALL ON FUNCTION public.save_monitoring_rate_notice_draft(uuid,uuid,text,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.save_monitoring_rate_notice_draft(uuid,uuid,text,text,text,text) TO authenticated;
