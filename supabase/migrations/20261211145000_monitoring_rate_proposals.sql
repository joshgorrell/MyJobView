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

CREATE FUNCTION public.save_monitoring_rate_proposals(p_organization_id uuid,p_request_id uuid,p_effective_date date,p_rows jsonb)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE item jsonb; c public.security_contracts%ROWTYPE; old_rate integer; new_rate integer; existing public.security_monitoring_rate_proposals%ROWTYPE; saved integer := 0;
BEGIN
 IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id=auth.uid() AND p.organization_id=p_organization_id AND p.role='admin' AND p.is_active)
 OR NOT private.security_staff_access(p_organization_id) THEN RAISE EXCEPTION 'Dealer admin access required' USING ERRCODE='42501'; END IF;
 IF p_request_id IS NULL OR p_effective_date IS NULL OR p_effective_date <= CURRENT_DATE OR jsonb_typeof(p_rows) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Invalid proposal request'; END IF;
 IF jsonb_array_length(p_rows) NOT BETWEEN 1 AND 5000 THEN RAISE EXCEPTION 'Select 1 to 5000 agreements'; END IF;
 IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_rows) x GROUP BY x->>'id' HAVING count(*)>1) THEN RAISE EXCEPTION 'Duplicate agreement'; END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(p_rows) ORDER BY value->>'id' LOOP
   SELECT * INTO c FROM public.security_contracts WHERE id=(item->>'id')::uuid AND organization_id=p_organization_id FOR UPDATE;
   IF NOT FOUND OR c.status IS DISTINCT FROM 'active' OR coalesce(c.agreement_type,'monitoring') <> 'monitoring' OR c.monthly_price IS NULL THEN RAISE EXCEPTION 'Agreement unavailable'; END IF;
   old_rate := round(c.monthly_price*100)::integer - round(coalesce(c.mail_invoice_fee,0)*100)::integer;
   new_rate := (item->>'proposedMonthlyCents')::integer;
   IF old_rate < 0 OR old_rate IS DISTINCT FROM (item->>'originalMonthlyCents')::integer OR new_rate IS NULL OR new_rate <= old_rate THEN RAISE EXCEPTION 'Rate changed or invalid; refresh preview'; END IF;
   SELECT * INTO existing FROM public.security_monitoring_rate_proposals WHERE organization_id=p_organization_id AND request_id=p_request_id AND contract_id=c.id;
   IF FOUND THEN
     IF existing.original_monthly_cents IS DISTINCT FROM old_rate OR existing.proposed_monthly_cents IS DISTINCT FROM new_rate OR existing.effective_date IS DISTINCT FROM p_effective_date THEN RAISE EXCEPTION 'Request identifier already used for different proposal'; END IF;
   ELSE
     INSERT INTO public.security_monitoring_rate_proposals(organization_id,contract_id,request_id,effective_date,original_monthly_cents,proposed_monthly_cents,created_by)
     VALUES(p_organization_id,c.id,p_request_id,p_effective_date,old_rate,new_rate,auth.uid());
   END IF;
   saved := saved+1;
 END LOOP;
 RETURN saved;
END $$;
REVOKE ALL ON FUNCTION public.save_monitoring_rate_proposals(uuid,uuid,date,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.save_monitoring_rate_proposals(uuid,uuid,date,jsonb) TO authenticated;
