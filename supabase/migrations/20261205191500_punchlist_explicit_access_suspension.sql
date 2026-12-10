-- Use the grant table's existing staff-management RLS and apply only the intended transition.
CREATE OR REPLACE FUNCTION public.set_punchlist_access_suspension(
  p_access_grant_id uuid, p_status text
) RETURNS text
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  changed_status text;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;
  IF p_status IS NULL OR p_status NOT IN ('active', 'suspended') THEN
    RAISE EXCEPTION 'Choose active or suspended access' USING ERRCODE = '22023';
  END IF;

  UPDATE public.punchlist_access_grants AS grant_row
  SET status = p_status,
      suspended_at = CASE WHEN p_status = 'suspended' THEN now() ELSE NULL END,
      suspended_by = CASE WHEN p_status = 'suspended' THEN auth.uid() ELSE NULL END,
      updated_at = now()
  WHERE grant_row.id = p_access_grant_id
    AND grant_row.status = CASE WHEN p_status = 'suspended' THEN 'active' ELSE 'suspended' END
    AND (grant_row.expiration_date IS NULL OR grant_row.expiration_date >= (now() AT TIME ZONE 'UTC')::date)
  RETURNING grant_row.status INTO changed_status;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Access could not be updated. It may have changed, expired, or be unavailable to you.'
      USING ERRCODE = 'P0001';
  END IF;

  RETURN changed_status;
END;
$$;

-- Existing published clients can still toggle until they switch to the explicit RPC.
CREATE OR REPLACE FUNCTION public.toggle_punchlist_access_suspension(p_access_grant_id uuid)
RETURNS text
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  requested_status text;
BEGIN
  SELECT CASE grant_row.status WHEN 'active' THEN 'suspended' WHEN 'suspended' THEN 'active' END
  INTO requested_status
  FROM public.punchlist_access_grants AS grant_row
  WHERE grant_row.id = p_access_grant_id;

  IF requested_status IS NULL THEN
    RAISE EXCEPTION 'Access could not be updated. It may have changed, expired, or be unavailable to you.'
      USING ERRCODE = 'P0001';
  END IF;

  RETURN public.set_punchlist_access_suspension(p_access_grant_id, requested_status);
END;
$$;

REVOKE ALL ON FUNCTION public.set_punchlist_access_suspension(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_punchlist_access_suspension(uuid, text) TO authenticated;
REVOKE ALL ON FUNCTION public.toggle_punchlist_access_suspension(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.toggle_punchlist_access_suspension(uuid) TO authenticated;
