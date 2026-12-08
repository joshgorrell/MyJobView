-- The primary role continues to drive existing role-specific business workflows.
-- Additional roles contribute their configured page grants to the same resolver.
-- Existing profiles keep their primary role and every existing override.
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS additional_role_ids uuid[] NOT NULL DEFAULT '{}';

CREATE OR REPLACE FUNCTION private.guard_additional_user_roles()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF TG_OP='UPDATE' THEN
    IF NEW.additional_role_ids IS NOT DISTINCT FROM OLD.additional_role_ids
       AND (cardinality(NEW.additional_role_ids)=0 OR
         (NEW.role_id IS NOT DISTINCT FROM OLD.role_id AND NEW.organization_id IS NOT DISTINCT FROM OLD.organization_id)) THEN
      RETURN NEW;
    END IF;
    IF NEW.organization_id IS DISTINCT FROM OLD.organization_id THEN
      RAISE EXCEPTION 'Remove additional roles before moving organizations' USING ERRCODE='42501';
    END IF;
  ELSIF cardinality(NEW.additional_role_ids)=0 THEN
    RETURN NEW;
  END IF;

  IF auth.uid() IS NOT NULL THEN
    IF NOT private.permission_admin_for_org(NEW.organization_id) THEN
      RAISE EXCEPTION 'Administrator access required to assign roles' USING ERRCODE='42501';
    END IF;
  ELSIF current_setting('role',true) IN ('anon','authenticated')
     OR coalesce(current_setting('request.jwt.claim.role',true),'') IN ('anon','authenticated') THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE='42501';
  END IF;

  PERFORM id FROM public.roles
  WHERE id=NEW.role_id OR id=ANY(NEW.additional_role_ids)
  ORDER BY id FOR KEY SHARE;

  IF cardinality(NEW.additional_role_ids)>0 AND (
    NOT EXISTS (
      SELECT 1 FROM public.roles r WHERE r.id=NEW.role_id AND r.organization_id=NEW.organization_id AND r.is_active
    ) OR EXISTS (
      SELECT 1 FROM unnest(NEW.additional_role_ids) AS selected(id)
      WHERE selected.id IS NULL OR selected.id=NEW.role_id OR NOT EXISTS (
        SELECT 1 FROM public.roles r
        WHERE r.id=selected.id AND r.organization_id=NEW.organization_id AND r.is_active AND r.role_key<>'admin'
      )
    ) OR cardinality(NEW.additional_role_ids)<>(
      SELECT count(DISTINCT selected.id) FROM unnest(NEW.additional_role_ids) AS selected(id)
    )
  ) THEN
    RAISE EXCEPTION 'Choose distinct active roles from this organization. Administrator must be the primary role.' USING ERRCODE='22023';
  END IF;
  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION private.guard_additional_user_roles() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER zz_guard_additional_user_roles
BEFORE INSERT OR UPDATE ON public.profiles
FOR EACH ROW EXECUTE FUNCTION private.guard_additional_user_roles();

CREATE OR REPLACE FUNCTION private.guard_assigned_additional_role_deletion()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.profiles p WHERE p.organization_id=OLD.organization_id AND OLD.id=ANY(p.additional_role_ids)) THEN
    RAISE EXCEPTION 'Remove this role from users before deleting it' USING ERRCODE='23503';
  END IF;
  RETURN OLD;
END $$;

REVOKE ALL ON FUNCTION private.guard_assigned_additional_role_deletion() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER guard_assigned_additional_role_deletion
BEFORE DELETE ON public.roles FOR EACH ROW EXECUTE FUNCTION private.guard_assigned_additional_role_deletion();

CREATE OR REPLACE FUNCTION private.can_access_page(p_user_id uuid,p_key text)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE p public.profiles;
BEGIN
 SELECT * INTO p FROM public.profiles WHERE id=p_user_id AND is_active=true;
 IF NOT FOUND THEN RETURN false; END IF;
 IF p_key IN ('preferences','feature_suggestions') THEN RETURN true; END IF;
 IF p_key='settings' THEN RETURN p.role='admin'; END IF;
 IF p_key='my_time_off' AND p.employment_classification IS DISTINCT FROM 'employee' THEN RETURN false; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.department_modules m JOIN public.departments d ON d.id=m.department_id
   WHERE m.organization_id=p.organization_id AND d.organization_id=p.organization_id AND m.module_key=p_key AND m.is_active AND d.is_active AND private.is_current_page_key(p_key)) THEN RETURN false; END IF;
 IF p.role='admin' THEN RETURN true; END IF;
 IF EXISTS(SELECT 1 FROM public.user_permission_overrides u JOIN public.department_modules m ON m.id=u.module_id
   WHERE u.user_id=p.id AND u.organization_id=p.organization_id AND m.organization_id=p.organization_id AND m.module_key=p_key AND m.is_active AND u.override_type='revoke') THEN RETURN false; END IF;
 IF EXISTS(SELECT 1 FROM public.user_permission_overrides u JOIN public.department_modules m ON m.id=u.module_id
   WHERE u.user_id=p.id AND u.organization_id=p.organization_id AND m.organization_id=p.organization_id AND m.module_key=p_key AND m.is_active AND u.override_type='grant') THEN RETURN true; END IF;
 RETURN EXISTS(SELECT 1 FROM public.role_module_access a JOIN public.department_modules m ON m.id=a.module_id JOIN public.roles r ON r.id=a.role_id
   WHERE (a.role_id=p.role_id OR a.role_id=ANY(p.additional_role_ids)) AND r.is_active AND r.organization_id=p.organization_id AND a.organization_id=p.organization_id AND m.organization_id=p.organization_id AND m.module_key=p_key AND m.is_active AND a.has_access);
END $$;
REVOKE ALL ON FUNCTION private.can_access_page(uuid,text) FROM PUBLIC,anon,authenticated;

NOTIFY pgrst, 'reload schema';
