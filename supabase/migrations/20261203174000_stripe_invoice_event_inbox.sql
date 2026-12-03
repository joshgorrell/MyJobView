-- Operational event inbox, not a payment ledger. No automatic reversal or charge.
CREATE TABLE public.stripe_invoice_event_inbox(
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 merchant_account_id text NOT NULL,
 event_id text NOT NULL CHECK(event_id ~ '^evt_[A-Za-z0-9]+$'),
 kind text NOT NULL CHECK(kind IN ('settlement','payment_failure','refund_review','dispute_review')),
 payment_intent_id text,
 session_id text,
 received_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,merchant_account_id,event_id),
 CHECK(payment_intent_id IS NOT NULL OR session_id IS NOT NULL)
);
ALTER TABLE public.stripe_invoice_event_inbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.stripe_invoice_event_inbox FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT ON public.stripe_invoice_event_inbox TO service_role;
