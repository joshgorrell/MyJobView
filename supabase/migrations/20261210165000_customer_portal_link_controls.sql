ALTER TABLE public.portal_access_tokens
  ADD COLUMN IF NOT EXISTS single_use boolean NOT NULL DEFAULT false;

-- Called only by the portal verifier before it exchanges a copied link for an auth session.
CREATE OR REPLACE FUNCTION public.consume_staff_portal_link(p_token_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  UPDATE public.portal_access_tokens AS token
  SET last_used_at = now(), use_count = 1
  WHERE token.id = p_token_id AND token.single_use
    AND token.invalidated_at IS NULL AND token.expires_at > now()
    AND COALESCE(token.use_count, 0) = 0
    AND EXISTS (
      SELECT 1 FROM public.contacts AS contact
      WHERE contact.id = token.contact_id AND contact.portal_access_enabled
    );
  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.consume_staff_portal_link(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_staff_portal_link(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.manage_customer_portal_link(p_contact_id uuid, p_action text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  customer public.contacts%ROWTYPE;
  token text;
BEGIN
  IF COALESCE(auth.jwt()->'app_metadata'->>'is_portal_user', 'false') = 'true' THEN
    RAISE EXCEPTION 'Staff access required' USING ERRCODE = '42501';
  END IF;

  SELECT contact.* INTO customer
  FROM public.contacts AS contact
  JOIN public.profiles AS staff ON staff.organization_id = contact.organization_id
  WHERE contact.id = p_contact_id AND staff.id = auth.uid() AND staff.is_active
    AND (staff.role = 'admin' OR (p_action = 'copy' AND staff.can_send_portal_invites))
  FOR UPDATE OF contact;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Portal management access required' USING ERRCODE = '42501';
  END IF;

  IF p_action = 'copy' THEN
    IF NOT COALESCE(customer.portal_access_enabled, false) OR NULLIF(trim(customer.email), '') IS NULL THEN
      RAISE EXCEPTION 'Enable portal access and add an email before creating a link';
    END IF;
    token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
    INSERT INTO public.portal_access_tokens (token, contact_id, expires_at, single_use)
    VALUES (token, customer.id, now() + interval '30 minutes', true);
    RETURN token;
  ELSIF p_action = 'reset' THEN
    IF customer.portal_user_id IS NOT NULL THEN
      -- Never revoke sessions on a staff account or an identity shared with another contact.
      IF EXISTS (
        SELECT 1 FROM public.contacts AS other
        WHERE other.portal_user_id = customer.portal_user_id AND other.id <> customer.id
      ) OR NOT EXISTS (
        SELECT 1 FROM auth.users AS portal_user
        WHERE portal_user.id = customer.portal_user_id
          AND portal_user.raw_app_meta_data->>'is_portal_user' = 'true'
          AND portal_user.raw_app_meta_data->>'contact_id' = customer.id::text
          AND portal_user.raw_app_meta_data->>'organization_id' = customer.organization_id::text
      ) THEN
        RAISE EXCEPTION 'The portal identity needs review before its access can be reset';
      END IF;
      DELETE FROM auth.refresh_tokens WHERE user_id = customer.portal_user_id::text;
      DELETE FROM auth.sessions WHERE user_id = customer.portal_user_id;
    END IF;
    UPDATE public.portal_access_tokens
    SET invalidated_at = now()
    WHERE contact_id = customer.id AND invalidated_at IS NULL;
    RETURN NULL;
  END IF;

  RAISE EXCEPTION 'Unknown portal link action';
END;
$$;

REVOKE ALL ON FUNCTION public.manage_customer_portal_link(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.manage_customer_portal_link(uuid, text) TO authenticated;
