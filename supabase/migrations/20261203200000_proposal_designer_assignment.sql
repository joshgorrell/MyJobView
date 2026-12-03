ALTER TABLE public.proposals ADD COLUMN IF NOT EXISTS designer_id uuid REFERENCES public.profiles(id) ON DELETE RESTRICT;
CREATE OR REPLACE FUNCTION private.guard_proposal_designer() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF TG_OP='UPDATE' THEN
   IF NEW.designer_id IS NOT DISTINCT FROM OLD.designer_id AND NEW.organization_id IS NOT DISTINCT FROM OLD.organization_id THEN RETURN NEW; END IF;
   IF OLD.status='approved' THEN RAISE EXCEPTION 'Approved proposal designer is immutable' USING ERRCODE='23514'; END IF;
 END IF;
 IF NEW.designer_id IS NOT NULL AND NOT EXISTS (
   SELECT 1 FROM public.profiles p WHERE p.id=NEW.designer_id AND p.organization_id=NEW.organization_id AND p.is_active AND p.contact_id IS NULL
 ) THEN RAISE EXCEPTION 'Designer must be an active employee of this dealer' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.guard_proposal_designer() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER guard_proposal_designer BEFORE INSERT OR UPDATE OF designer_id,organization_id ON public.proposals
FOR EACH ROW EXECUTE FUNCTION private.guard_proposal_designer();
