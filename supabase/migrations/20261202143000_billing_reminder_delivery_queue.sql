-- Durable account-level reminder intent. A future worker must recheck eligibility
-- and render the current balance immediately before attempting delivery.
CREATE UNIQUE INDEX IF NOT EXISTS contacts_organization_id_id_uidx
  ON public.contacts (organization_id, id);

CREATE TABLE public.billing_reminder_delivery_queue (
  organization_id uuid NOT NULL,
  contact_id uuid NOT NULL,
  cadence_date date NOT NULL,
  queued_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, contact_id, cadence_date),
  FOREIGN KEY (organization_id, contact_id)
    REFERENCES public.contacts (organization_id, id) ON DELETE CASCADE
);

ALTER TABLE public.billing_reminder_delivery_queue ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.billing_reminder_delivery_queue FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.billing_reminder_delivery_queue TO service_role;
GRANT INSERT (organization_id, contact_id, cadence_date)
  ON public.billing_reminder_delivery_queue TO service_role;

COMMENT ON COLUMN public.billing_reminder_delivery_queue.cadence_date IS
  'Dealer-local date of the cadence occurrence; use the same date on enqueue retries.';
