CREATE TABLE public.mjv_pay_connect_provisioning (
  organization_id uuid PRIMARY KEY REFERENCES public.organizations(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.mjv_pay_connect_provisioning ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mjv_pay_connect_provisioning FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON public.mjv_pay_connect_provisioning TO service_role;
