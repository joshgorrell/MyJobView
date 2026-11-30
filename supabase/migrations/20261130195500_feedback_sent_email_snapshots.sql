-- Immutable provider-accepted email snapshots; no backfill or sending.
CREATE TABLE public.feedback_sent_email_snapshots (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 source_type text NOT NULL CHECK (source_type IN ('satisfaction','google_review','proposal_check','lost_opportunity','timeline')),
 source_id uuid NOT NULL,
 recipient text NOT NULL,
 subject text NOT NULL,
 html_body text NOT NULL,
 provider_message_id text NOT NULL UNIQUE,
 sent_at timestamptz NOT NULL DEFAULT now(),
 is_follow_up boolean NOT NULL DEFAULT false
);
ALTER TABLE public.feedback_sent_email_snapshots ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.feedback_sent_email_snapshots FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.feedback_sent_email_snapshots TO authenticated;
GRANT INSERT, SELECT ON public.feedback_sent_email_snapshots TO service_role;
CREATE POLICY feedback_snapshot_admin_read ON public.feedback_sent_email_snapshots FOR SELECT TO authenticated
 USING (EXISTS (SELECT 1 FROM public.profiles p WHERE p.id=auth.uid() AND p.organization_id=feedback_sent_email_snapshots.organization_id AND p.role IN ('admin','owner')));
CREATE INDEX feedback_snapshot_source_idx ON public.feedback_sent_email_snapshots(organization_id,source_type,source_id,sent_at DESC);
