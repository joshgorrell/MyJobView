-- #1286: Read-only account checks for the billing reminder draft preview.
CREATE FUNCTION public.billing_reminder_account_readiness(
  p_organization_id uuid,
  p_contact_ids uuid[]
)
RETURNS TABLE (
  contact_id uuid,
  organization_id uuid,
  email_on_file boolean,
  account_paused boolean,
  pending_payment boolean
)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.profiles profile
    WHERE profile.id = auth.uid()
      AND profile.organization_id = p_organization_id
      AND profile.role IN ('admin', 'owner')
  ) THEN
    RAISE EXCEPTION 'Dealer administrator access required' USING ERRCODE = '42501';
  END IF;

  IF p_contact_ids IS NULL OR cardinality(p_contact_ids) > 100 THEN
    RAISE EXCEPTION 'Invalid account preview scope' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  SELECT
    contact.id,
    contact.organization_id,
    COALESCE(contact.email ~ '[^[:space:]]', false),
    EXISTS (
      SELECT 1
      FROM public.billing_reminder_account_pauses pause
      WHERE pause.organization_id = contact.organization_id
        AND pause.contact_id = contact.id
    ),
    EXISTS (
      SELECT 1
      FROM public.pending_payments payment
      WHERE payment.organization_id = contact.organization_id
        AND payment.contact_id = contact.id
        AND payment.payment_type = 'invoice'
        AND payment.status = 'awaiting_payment'
    )
  FROM public.contacts contact
  WHERE contact.organization_id = p_organization_id
    AND contact.id = ANY (p_contact_ids);
END;
$$;

REVOKE ALL ON FUNCTION public.billing_reminder_account_readiness(uuid, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.billing_reminder_account_readiness(uuid, uuid[]) TO authenticated;
