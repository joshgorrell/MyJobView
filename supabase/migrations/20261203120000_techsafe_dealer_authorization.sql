-- Tenant-level authorization is separate from Sales Order certification.
CREATE TABLE techsafe_source.dealer_authorization_attempts (
  state_hash text PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  user_id uuid NOT NULL,
  redirect_uri text NOT NULL,
  verifier text NOT NULL,
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '10 minutes')
);
CREATE INDEX techsafe_authorization_attempt_expiry ON techsafe_source.dealer_authorization_attempts(expires_at);
CREATE INDEX techsafe_authorization_attempt_tenant ON techsafe_source.dealer_authorization_attempts(organization_id);
CREATE TABLE techsafe_source.dealer_authorizations (
  organization_id uuid PRIMARY KEY REFERENCES public.organizations(id),
  connection_id uuid NOT NULL UNIQUE,
  generation integer NOT NULL CHECK (generation > 0),
  vault_secret_id uuid NOT NULL REFERENCES vault.secrets(id),
  disconnected_at timestamptz
);
ALTER TABLE techsafe_source.dealer_authorization_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE techsafe_source.dealer_authorizations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON techsafe_source.dealer_authorization_attempts, techsafe_source.dealer_authorizations
  FROM PUBLIC, anon, authenticated, service_role;
