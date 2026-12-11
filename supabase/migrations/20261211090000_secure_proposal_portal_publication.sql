-- Publication history contains internal costing: it is not a customer API.
-- Do not backfill older publications from today's mutable proposal records.
CREATE FUNCTION public.can_read_proposal_portal_history(p_proposal_id uuid, p_org uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.proposals p
    JOIN public.profiles u ON u.organization_id = p.organization_id
    WHERE p.id = p_proposal_id AND p.organization_id = p_org
      AND u.id = auth.uid() AND u.is_active
      AND u.role NOT IN ('portal_user', 'customer')
      AND private.can_access_page(u.id, 'proposals')
  );
$$;
REVOKE ALL ON FUNCTION public.can_read_proposal_portal_history(uuid,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_read_proposal_portal_history(uuid,uuid) TO authenticated;

DROP POLICY IF EXISTS "Org members can view portal versions" ON public.proposal_portal_versions;
DROP POLICY IF EXISTS "Org members can create portal versions" ON public.proposal_portal_versions;
CREATE POLICY "Authorized staff can view proposal publication history"
ON public.proposal_portal_versions FOR SELECT TO authenticated
USING (public.can_read_proposal_portal_history(proposal_id, organization_id));
REVOKE ALL ON public.proposal_portal_versions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.proposal_portal_versions TO authenticated;

ALTER TABLE public.proposal_portal_versions
ADD COLUMN capture_format text NOT NULL DEFAULT 'legacy_partial';

-- All publication entry points update the proposal row. Capture in that same
-- transaction instead of trusting a second, optional client RPC. The proposal
-- row lock serializes version allocation and rejects forged version counters.
CREATE FUNCTION private.capture_proposal_publication()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  next_version integer;
  captured jsonb;
BEGIN
  IF NEW.current_portal_version IS DISTINCT FROM OLD.current_portal_version THEN
    RAISE EXCEPTION 'Publication version is managed by the server' USING ERRCODE = '42501';
  END IF;
  IF NEW.is_portal_visible IS TRUE AND NEW.is_active_revision IS TRUE
    AND NEW.status IN ('sent','viewed','portal')
    AND (OLD.is_portal_visible IS NOT TRUE OR OLD.is_active_revision IS NOT TRUE
      OR OLD.status NOT IN ('sent','viewed','portal')) THEN
    IF OLD.status IN ('approved','accepted','approved_pending_action','declined') THEN
      RAISE EXCEPTION 'A decided proposal cannot be republished' USING ERRCODE = '23514';
    END IF;
    IF auth.uid() IS NOT NULL AND NOT public.can_read_proposal_portal_history(OLD.id, OLD.organization_id) THEN
      RAISE EXCEPTION 'Proposal publication requires staff access' USING ERRCODE = '42501';
    END IF;
    SELECT greatest(coalesce(OLD.current_portal_version,0),coalesce(max(portal_version_number),0))+1
      INTO next_version FROM public.proposal_portal_versions WHERE proposal_id=NEW.id;
    NEW.current_portal_version := next_version;
    captured := jsonb_build_object(
      'proposal',to_jsonb(NEW),
      'rooms',coalesce((SELECT jsonb_agg(jsonb_build_object(
        'room',to_jsonb(r),'line_items',coalesce((SELECT jsonb_agg(to_jsonb(i) ORDER BY i.sort_order,i.id)
          FROM public.proposal_line_items i WHERE i.proposal_id=NEW.id AND i.organization_id=NEW.organization_id AND i.room_id=r.id),'[]'::jsonb))
        ORDER BY r.sort_order,r.id) FROM public.proposal_rooms r
        WHERE r.proposal_id=NEW.id AND r.organization_id=NEW.organization_id),'[]'::jsonb),
      'items',coalesce((SELECT jsonb_agg(to_jsonb(i) ORDER BY i.sort_order,i.id)
        FROM public.proposal_line_items i WHERE i.proposal_id=NEW.id AND i.organization_id=NEW.organization_id),'[]'::jsonb),
      'settings',coalesce((SELECT jsonb_agg(to_jsonb(s)) FROM public.proposal_settings s
        WHERE s.proposal_id=NEW.id AND s.organization_id=NEW.organization_id),'[]'::jsonb)
    );
    INSERT INTO public.proposal_portal_versions(proposal_id,organization_id,portal_version_number,snapshot_data,submitted_by,title,total,capture_format)
      VALUES(NEW.id,NEW.organization_id,next_version,captured,auth.uid(),NEW.title,NEW.total,'publication_rows_v1');
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.capture_proposal_publication() FROM PUBLIC,anon,authenticated;
-- Run after the other BEFORE UPDATE triggers, including validity and auto lock.
CREATE TRIGGER zz_capture_proposal_publication BEFORE UPDATE ON public.proposals
FOR EACH ROW EXECUTE FUNCTION private.capture_proposal_publication();

-- Legacy clients can acknowledge an existing capture but cannot manufacture a
-- history entry, increment the version, or reconstruct a historical offer.
CREATE OR REPLACE FUNCTION public.save_portal_version_snapshot(proposal_id_param uuid, notes_param text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE p public.proposals; v public.proposal_portal_versions;
BEGIN
  SELECT * INTO p FROM public.proposals WHERE id=proposal_id_param;
  IF NOT FOUND OR NOT public.can_read_proposal_portal_history(p.id,p.organization_id) THEN
    RAISE EXCEPTION 'Proposal history access denied' USING ERRCODE='42501';
  END IF;
  SELECT * INTO v FROM public.proposal_portal_versions
    WHERE proposal_id=p.id AND organization_id=p.organization_id AND portal_version_number=p.current_portal_version;
  IF NOT FOUND OR p.is_portal_visible IS NOT TRUE THEN
    RETURN jsonb_build_object('success',false,'error','No recorded current publication');
  END IF;
  RETURN jsonb_build_object('success',true,'version_id',v.id,'portal_version_number',v.portal_version_number);
END $$;
REVOKE ALL ON FUNCTION public.save_portal_version_snapshot(uuid,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.save_portal_version_snapshot(uuid,text) TO authenticated;

-- Retain the existing restoration implementation, behind an explicit tenant,
-- active staff and state check. Never allow restoration to rewrite an accepted
-- contractual record. Fidelity improvements to restoration are separate.
ALTER FUNCTION public.restore_portal_version(uuid) SET SCHEMA private;
REVOKE ALL ON FUNCTION private.restore_portal_version(uuid) FROM PUBLIC,anon,authenticated;
CREATE FUNCTION public.restore_portal_version(portal_version_id_param uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v public.proposal_portal_versions; p public.proposals;
BEGIN
  SELECT * INTO v FROM public.proposal_portal_versions WHERE id=portal_version_id_param;
  IF NOT FOUND OR NOT public.can_read_proposal_portal_history(v.proposal_id,v.organization_id) THEN
    RAISE EXCEPTION 'Proposal history access denied' USING ERRCODE='42501';
  END IF;
  SELECT * INTO p FROM public.proposals WHERE id=v.proposal_id AND organization_id=v.organization_id FOR UPDATE;
  IF NOT FOUND OR p.is_active_revision IS NOT TRUE OR p.status IN ('approved','accepted','approved_pending_action','declined') THEN
    RAISE EXCEPTION 'Decided or inactive proposals cannot be restored' USING ERRCODE='23514';
  END IF;
  RETURN private.restore_portal_version(portal_version_id_param);
END $$;
REVOKE ALL ON FUNCTION public.restore_portal_version(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.restore_portal_version(uuid) TO authenticated;
NOTIFY pgrst,'reload schema';
