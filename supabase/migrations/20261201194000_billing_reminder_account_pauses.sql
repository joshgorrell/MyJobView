-- #1286: Account-level hold settings for billing reminders.
CREATE TABLE public.billing_reminder_account_pauses (
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  contact_id uuid NOT NULL REFERENCES public.contacts(id) ON DELETE CASCADE,
  paused_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, contact_id)
);

ALTER TABLE public.billing_reminder_account_pauses ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.billing_reminder_account_pauses FROM PUBLIC, anon, authenticated;
GRANT SELECT, DELETE ON public.billing_reminder_account_pauses TO authenticated;
GRANT INSERT (organization_id, contact_id) ON public.billing_reminder_account_pauses TO authenticated;

CREATE POLICY billing_reminder_account_pause_admin
ON public.billing_reminder_account_pauses
FOR ALL TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = auth.uid()
      AND p.organization_id = billing_reminder_account_pauses.organization_id
      AND p.role IN ('admin', 'owner')
  )
  AND EXISTS (
    SELECT 1 FROM public.contacts c
    WHERE c.id = billing_reminder_account_pauses.contact_id
      AND c.organization_id = billing_reminder_account_pauses.organization_id
  )
);

COMMENT ON TABLE public.billing_reminder_account_pauses IS
  'An account hold suppresses automated billing reminders. Removing a hold grants no delivery authorization.';
