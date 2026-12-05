-- Owner removed security onboarding feedback. Preserve existing rows, prohibit new writes.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.feedback_timeline_drafts'::regclass
      AND conname IN ('feedback_draft_no_security_onboarding', 'feedback_drafts_no_security_onboarding')
  ) THEN
    ALTER TABLE public.feedback_timeline_drafts ADD CONSTRAINT feedback_drafts_no_security_onboarding
      CHECK (timeline_key <> 'security_onboarding') NOT VALID;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.feedback_timeline_events'::regclass
      AND conname = 'feedback_events_no_security_onboarding'
  ) THEN
    ALTER TABLE public.feedback_timeline_events ADD CONSTRAINT feedback_events_no_security_onboarding
      CHECK (timeline_key <> 'security_onboarding') NOT VALID;
  END IF;
END;
$$;
