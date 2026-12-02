-- #1286: Confirmed reminder history for the read-only billing preview.
CREATE TABLE public.billing_reminder_confirmed_history (
  delivery_id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  contact_id uuid NOT NULL REFERENCES public.contacts(id) ON DELETE CASCADE,
  sent_at timestamptz NOT NULL CHECK (isfinite(sent_at))
);

CREATE INDEX billing_reminder_confirmed_history_account
  ON public.billing_reminder_confirmed_history (organization_id, contact_id, sent_at DESC);

ALTER TABLE public.billing_reminder_confirmed_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.billing_reminder_confirmed_history FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.billing_reminder_confirmed_history TO authenticated;

CREATE POLICY billing_reminder_confirmed_history_admin_read
ON public.billing_reminder_confirmed_history FOR SELECT TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = auth.uid()
      AND p.organization_id = billing_reminder_confirmed_history.organization_id
      AND p.role IN ('admin', 'owner')
  )
  AND EXISTS (
    SELECT 1 FROM public.contacts c
    WHERE c.id = billing_reminder_confirmed_history.contact_id
      AND c.organization_id = billing_reminder_confirmed_history.organization_id
  )
);

CREATE FUNCTION public.billing_reminder_account_preview(
  p_organization_id uuid,
  p_contact_ids uuid[]
)
RETURNS TABLE (
  contact_id uuid,
  organization_id uuid,
  email_on_file boolean,
  account_paused boolean,
  pending_payment boolean,
  last_confirmed_sent_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT readiness.*, history.sent_at
  FROM public.billing_reminder_account_readiness(p_organization_id, p_contact_ids) readiness
  LEFT JOIN LATERAL (
    SELECT event.sent_at
    FROM public.billing_reminder_confirmed_history event
    WHERE event.organization_id = readiness.organization_id
      AND event.contact_id = readiness.contact_id
    ORDER BY event.sent_at DESC
    LIMIT 1
  ) history ON true;
$$;

REVOKE ALL ON FUNCTION public.billing_reminder_account_preview(uuid, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.billing_reminder_account_preview(uuid, uuid[]) TO authenticated;
