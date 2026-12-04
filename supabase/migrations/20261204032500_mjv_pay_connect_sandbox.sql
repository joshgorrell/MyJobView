-- Separate Connect mapping: never modify legacy merchant credentials or routing.
CREATE TABLE public.mjv_pay_connect_accounts (
 organization_id uuid PRIMARY KEY REFERENCES public.organizations(id) ON DELETE RESTRICT,
 stripe_account_id text NOT NULL UNIQUE CHECK (stripe_account_id ~ '^acct_[A-Za-z0-9]+$'),
 environment text NOT NULL DEFAULT 'sandbox' CHECK (environment = 'sandbox'),
 charges_enabled boolean NOT NULL DEFAULT false,
 payouts_enabled boolean NOT NULL DEFAULT false,
 card_active boolean NOT NULL DEFAULT false,
 ach_active boolean NOT NULL DEFAULT false,
 details_submitted boolean NOT NULL DEFAULT false,
 checked_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.mjv_pay_connect_accounts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mjv_pay_connect_accounts FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.mjv_pay_connect_accounts TO service_role;
-- No activation flag or routing change in this migration.
