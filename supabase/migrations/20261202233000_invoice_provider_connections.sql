-- Server-only merchant connection registry; no new invoice or payment ledger.
CREATE TABLE public.invoice_provider_connections (
 organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
 provider text NOT NULL CHECK (provider IN ('quickbooks','stripe')),
 environment text NOT NULL CHECK (environment IN ('sandbox','production')),
 merchant_account_id text NOT NULL CHECK (length(trim(merchant_account_id)) > 0),
 vault_secret_id uuid REFERENCES vault.secrets(id),
 verified_at timestamptz,
 enabled boolean NOT NULL DEFAULT false,
 PRIMARY KEY (organization_id,provider,environment),
 CHECK (provider <> 'stripe' OR vault_secret_id IS NOT NULL),
 CHECK (NOT enabled OR verified_at IS NOT NULL)
);
ALTER TABLE public.invoice_provider_connections ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.invoice_provider_connections FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.invoice_provider_connections TO service_role;
-- Explicit routes never fall back to another merchant. No rows means legacy flow unchanged.
CREATE TABLE public.invoice_provider_routes (
 organization_id uuid NOT NULL,
 environment text NOT NULL,
 method text NOT NULL CHECK (method IN ('card','ach','recurring')),
 provider text NOT NULL,
 PRIMARY KEY (organization_id,environment,method),
 FOREIGN KEY (organization_id,provider,environment)
 REFERENCES public.invoice_provider_connections(organization_id,provider,environment)
);
ALTER TABLE public.invoice_provider_routes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.invoice_provider_routes FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.invoice_provider_routes TO service_role;
