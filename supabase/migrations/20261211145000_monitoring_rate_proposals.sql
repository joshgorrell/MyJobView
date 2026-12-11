-- Planning records only. No trigger, worker, or billing mutation is authorized here.
CREATE TABLE public.security_monitoring_rate_proposals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  contract_id uuid NOT NULL REFERENCES public.security_contracts(id) ON DELETE RESTRICT,
  request_id uuid NOT NULL,
  effective_date date NOT NULL,
  original_monthly_cents integer NOT NULL CHECK (original_monthly_cents >= 0),
  proposed_monthly_cents integer NOT NULL CHECK (proposed_monthly_cents > original_monthly_cents),
  created_by uuid NOT NULL REFERENCES public.profiles(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, request_id, contract_id)
);
ALTER TABLE public.security_monitoring_rate_proposals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.security_monitoring_rate_proposals FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.security_monitoring_rate_proposals TO authenticated;
CREATE POLICY monitoring_rate_proposals_read ON public.security_monitoring_rate_proposals
FOR SELECT TO authenticated USING (
  private.security_staff_access(organization_id)
  AND EXISTS (SELECT 1 FROM public.security_contracts c WHERE c.id=contract_id AND c.organization_id=security_monitoring_rate_proposals.organization_id)
);
-- Deliberately no client insert/update/delete grants. A reviewed proposal RPC
-- must derive original rates server-side and verify tenant and contract state.
COMMENT ON TABLE public.security_monitoring_rate_proposals IS
'Immutable planning snapshots only; not approved rates, notices, or billing instructions.';
