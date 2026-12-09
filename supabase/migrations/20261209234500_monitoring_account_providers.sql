CREATE TABLE public.security_monitoring_providers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 100),
  UNIQUE (organization_id,id)
);
CREATE UNIQUE INDEX security_monitoring_providers_name
  ON public.security_monitoring_providers (organization_id,lower(name));

CREATE TABLE public.security_monitoring_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  contract_id uuid NOT NULL REFERENCES public.security_contracts(id) ON DELETE CASCADE,
  provider_id uuid NOT NULL,
  account_number text NOT NULL CHECK (length(btrim(account_number)) BETWEEN 1 AND 100),
  services text[] NOT NULL DEFAULT '{}',
  position integer NOT NULL,
  FOREIGN KEY (organization_id,provider_id) REFERENCES public.security_monitoring_providers(organization_id,id),
  UNIQUE (contract_id,provider_id,account_number)
);
CREATE INDEX security_monitoring_accounts_provider ON public.security_monitoring_accounts(organization_id,provider_id);
CREATE INDEX security_monitoring_accounts_services ON public.security_monitoring_accounts USING gin (services);

ALTER TABLE public.security_monitoring_providers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.security_monitoring_accounts ENABLE ROW LEVEL SECURITY;
CREATE POLICY security_monitoring_providers_read ON public.security_monitoring_providers
  FOR SELECT TO authenticated USING (private.security_staff_access(organization_id));
CREATE POLICY security_monitoring_accounts_read ON public.security_monitoring_accounts
  FOR SELECT TO authenticated USING (private.security_staff_access(organization_id));
REVOKE ALL ON public.security_monitoring_providers,public.security_monitoring_accounts FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.security_monitoring_providers,public.security_monitoring_accounts TO authenticated;

CREATE FUNCTION public.security_monitoring_provider_options(p_organization_id uuid,p_provider_id uuid DEFAULT NULL,p_name text DEFAULT NULL)
RETURNS TABLE(id uuid,name text) LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NOT private.security_staff_access(p_organization_id) THEN
    RAISE EXCEPTION 'Security Onboarding access is required' USING ERRCODE='42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.security_monitoring_providers p WHERE p.organization_id=p_organization_id) THEN
    INSERT INTO public.security_monitoring_providers(organization_id,name)
    SELECT p_organization_id,initial.name FROM unnest(ARRAY['CMS','Alarm.com','Total Connect','COPS','Alert360','Brinks','ADT','Affiliated']) initial(name)
    ON CONFLICT DO NOTHING;
  END IF;
  IF p_name IS NOT NULL OR p_provider_id IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id=auth.uid()
      AND p.organization_id=p_organization_id AND p.role='admin' AND p.is_active) THEN
      RAISE EXCEPTION 'Only a dealer Admin can manage monitoring providers' USING ERRCODE='42501';
    END IF;
    IF p_name IS NULL OR length(btrim(p_name)) NOT BETWEEN 1 AND 100 THEN
      RAISE EXCEPTION 'Enter a provider name';
    END IF;
    IF p_provider_id IS NULL THEN
      INSERT INTO public.security_monitoring_providers(organization_id,name) VALUES(p_organization_id,btrim(p_name));
    ELSE
      UPDATE public.security_monitoring_providers p SET name=btrim(p_name)
      WHERE p.id=p_provider_id AND p.organization_id=p_organization_id;
      IF NOT FOUND THEN RAISE EXCEPTION 'Monitoring provider not found'; END IF;
    END IF;
  END IF;
  RETURN QUERY SELECT p.id,p.name FROM public.security_monitoring_providers p WHERE p.organization_id=p_organization_id ORDER BY lower(p.name);
END $$;
REVOKE ALL ON FUNCTION public.security_monitoring_provider_options(uuid,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.security_monitoring_provider_options(uuid,uuid,text) TO authenticated;

CREATE FUNCTION private.save_monitoring_accounts(p_contract_id uuid,p_organization_id uuid,p_accounts jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE account jsonb; row_number integer := 0; provider uuid; number text; selected_services text[];
BEGIN
  IF jsonb_typeof(p_accounts) IS DISTINCT FROM 'array' OR jsonb_array_length(p_accounts)<1 THEN
    RAISE EXCEPTION 'Enter at least one monitoring account';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_accounts) AS rows(account)
    GROUP BY rows.account->>'provider_id', btrim(rows.account->>'account_number') HAVING count(*)>1
  ) THEN RAISE EXCEPTION 'Enter each provider and account number only once'; END IF;
  FOR account IN SELECT value FROM jsonb_array_elements(p_accounts) LOOP
    provider := nullif(account->>'provider_id','')::uuid;
    number := btrim(account->>'account_number');
    IF NOT EXISTS (SELECT 1 FROM public.security_monitoring_providers p WHERE p.id=provider AND p.organization_id=p_organization_id)
       OR number IS NULL OR length(number) NOT BETWEEN 1 AND 100
       OR jsonb_typeof(account->'services') IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'Select a dealer monitoring provider and enter its account number';
    END IF;
    SELECT coalesce(array_agg(DISTINCT value ORDER BY value),'{}') INTO selected_services
    FROM jsonb_array_elements_text(account->'services');
    IF NOT selected_services <@ ARRAY['dial_up','telguard','alarmnet','alarm_com','video_monitoring','access_control'] THEN
      RAISE EXCEPTION 'Choose the services provided on this monitoring account';
    END IF;
    INSERT INTO public.security_monitoring_accounts(organization_id,contract_id,provider_id,account_number,services,position)
    VALUES(p_organization_id,p_contract_id,provider,number,selected_services,row_number)
    ON CONFLICT(contract_id,provider_id,account_number) DO UPDATE SET services=excluded.services,position=excluded.position;
    row_number := row_number+1;
  END LOOP;
  DELETE FROM public.security_monitoring_accounts a WHERE a.contract_id=p_contract_id AND a.organization_id=p_organization_id
    AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_accounts) incoming
      WHERE (incoming->>'provider_id')::uuid=a.provider_id AND btrim(incoming->>'account_number')=a.account_number);
END $$;
REVOKE ALL ON FUNCTION private.save_monitoring_accounts(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated;
