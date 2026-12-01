-- New timeline-only contact preferences; does not change legacy senders.
CREATE TABLE public.feedback_recipient_preferences (
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 contact_id uuid NOT NULL REFERENCES public.contacts(id) ON DELETE CASCADE,
 opted_out boolean NOT NULL DEFAULT true,
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,contact_id)
);
ALTER TABLE public.feedback_recipient_preferences ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.feedback_recipient_preferences FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.feedback_recipient_preferences TO service_role;
CREATE FUNCTION public.feedback_recipient_preference_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM public.contacts c WHERE c.id=NEW.contact_id AND c.organization_id=NEW.organization_id)
 THEN RAISE EXCEPTION 'Contact outside feedback organization'; END IF;
 NEW.updated_at=now();
 RETURN NEW;
END;
$$;
CREATE TRIGGER feedback_recipient_preference_guard BEFORE INSERT OR UPDATE ON public.feedback_recipient_preferences
FOR EACH ROW EXECUTE FUNCTION public.feedback_recipient_preference_guard();
COMMENT ON TABLE public.feedback_recipient_preferences IS 'Timeline-only preference foundation. No public opt-out endpoint or activation. Absence of a preference does not establish consent.';
