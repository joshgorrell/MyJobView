-- Capture an approved fiscal YTD sales goal against booked orders at approval.
-- Anniversary quotas and inferred booking dates are outside this policy.
CREATE TABLE private.compensation_service_qualification (
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  employee_id uuid NOT NULL REFERENCES public.profiles(id),
  month_end date NOT NULL,
  fiscal_start date NOT NULL,
  booked numeric(16,2) NOT NULL CHECK (booked>=0),
  goal numeric(16,2) NOT NULL CHECK (goal>0),
  approved_by uuid NOT NULL REFERENCES public.profiles(id),
  approved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(organization_id,employee_id,month_end)
);
REVOKE ALL ON private.compensation_service_qualification FROM PUBLIC, anon, authenticated;
CREATE TABLE private.compensation_retail_rate (
  organization_id uuid PRIMARY KEY REFERENCES public.organizations(id),
  rate numeric(5,2) NOT NULL CHECK(rate BETWEEN 0 AND 100),
  saved_by uuid NOT NULL REFERENCES public.profiles(id)
);
REVOKE ALL ON private.compensation_retail_rate FROM PUBLIC, anon, authenticated;
CREATE TABLE private.compensation_retail_rate_audit (
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  prior_rate numeric(5,2),
  rate numeric(5,2) NOT NULL,
  actor_id uuid NOT NULL,
  saved_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON private.compensation_retail_rate_audit FROM PUBLIC, anon, authenticated;
ALTER TABLE public.commission_records ADD COLUMN standalone_invoice_kind text CHECK (standalone_invoice_kind IN ('retail','service')),
  ADD COLUMN service_qualification_month date,
  ADD COLUMN service_qualification_booked numeric,
  ADD COLUMN service_qualification_goal numeric;

CREATE FUNCTION private.compensation_month_end(p_org uuid,p_at timestamptz)
RETURNS date LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT date_trunc('month',p_at AT TIME ZONE coalesce(z.name,'UTC'))::date-1
  FROM public.organizations o LEFT JOIN pg_timezone_names z ON z.name=o.timezone
  WHERE o.id=p_org;
$$;
REVOKE ALL ON FUNCTION private.compensation_month_end(uuid,timestamptz) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION private.compensation_fiscal_start(p_month_end date)
RETURNS date LANGUAGE sql IMMUTABLE STRICT SET search_path='' AS $$
  SELECT make_date(extract(year FROM p_month_end)::integer -
    CASE WHEN extract(month FROM p_month_end)<7 THEN 1 ELSE 0 END,7,1);
$$;
REVOKE ALL ON FUNCTION private.compensation_fiscal_start(date) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.get_sales_qualification(p_employee uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=auth.uid(); org uuid; actor_role text; period date; fiscal date; zone text;
  target uuid:=coalesce(p_employee,actor); snapshot private.compensation_service_qualification%ROWTYPE; booked numeric;
BEGIN
  SELECT organization_id,role INTO org,actor_role FROM public.profiles
  WHERE id=actor AND is_active AND contact_id IS NULL;
  IF org IS NULL OR (target<>actor AND actor_role NOT IN ('admin','finance'))
     OR NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id=target AND p.organization_id=org AND p.contact_id IS NULL) THEN
    RAISE EXCEPTION 'Dealer employee access required' USING ERRCODE='42501';
  END IF;
  period:=private.compensation_month_end(org,now());
  fiscal:=private.compensation_fiscal_start(period);
  SELECT * INTO snapshot FROM private.compensation_service_qualification q
  WHERE q.organization_id=org AND q.employee_id=target AND q.month_end=period;
  IF FOUND THEN booked:=snapshot.booked;
  ELSE
    SELECT coalesce(z.name,'UTC') INTO zone FROM public.organizations o
      LEFT JOIN pg_timezone_names z ON z.name=o.timezone WHERE o.id=org;
    SELECT greatest(coalesce(sum(s.contract_total),0),0) INTO booked FROM public.sales_orders s
    WHERE s.organization_id=org AND s.sales_rep_id=target AND s.status NOT IN ('cancelled','voided')
      AND s.booked_at >= fiscal::timestamp AT TIME ZONE zone
      AND s.booked_at < (period+1)::timestamp AT TIME ZONE zone;
  END IF;
  RETURN jsonb_build_object('period',period,'fiscalStart',fiscal,'booked',booked,'goal',snapshot.goal,
    'retailRate',CASE WHEN actor_role='admin' THEN
      (SELECT r.rate FROM private.compensation_retail_rate r WHERE r.organization_id=org) END);
END;
$$;
REVOKE ALL ON FUNCTION public.get_sales_qualification(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_sales_qualification(uuid) TO authenticated;

CREATE FUNCTION public.save_service_sales_goal(p_employee uuid,p_period date,p_goal numeric)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=auth.uid(); org uuid; evidence jsonb;
BEGIN
  SELECT organization_id INTO org FROM public.profiles
  WHERE id=actor AND is_active AND role='admin' AND contact_id IS NULL FOR SHARE;
  IF org IS NULL THEN RAISE EXCEPTION 'Dealer administrator required' USING ERRCODE='42501'; END IF;
  IF p_employee IS NULL OR p_period IS NULL OR p_goal IS NULL OR p_goal<=0 OR p_goal>99999999999999.99
      OR round(p_goal,2)<>p_goal OR p_period<>private.compensation_month_end(org,now()) THEN
    RAISE EXCEPTION 'An approved positive goal for the prior completed month is required' USING ERRCODE='22023';
  END IF;
  evidence:=public.get_sales_qualification(p_employee);
  INSERT INTO private.compensation_service_qualification(organization_id,employee_id,month_end,fiscal_start,booked,goal,approved_by)
  VALUES(org,p_employee,p_period,(evidence->>'fiscalStart')::date,(evidence->>'booked')::numeric,p_goal,actor);
END;
$$;
REVOKE ALL ON FUNCTION public.save_service_sales_goal(uuid,date,numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_service_sales_goal(uuid,date,numeric) TO authenticated;

CREATE FUNCTION public.save_compensation_retail_rate(p_rate numeric,p_expected numeric)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=auth.uid(); org uuid; prior numeric;
BEGIN
  SELECT organization_id INTO org FROM public.profiles
  WHERE id=actor AND is_active AND role='admin' AND contact_id IS NULL FOR SHARE;
  IF org IS NULL THEN RAISE EXCEPTION 'Dealer administrator required' USING ERRCODE='42501'; END IF;
  IF p_rate IS NULL OR p_rate NOT BETWEEN 0 AND 100 OR round(p_rate,2)<>p_rate THEN
    RAISE EXCEPTION 'Enter a rate between 0 and 100 percent' USING ERRCODE='22023';
  END IF;
  PERFORM 1 FROM public.organizations WHERE id=org FOR UPDATE;
  SELECT rate INTO prior FROM private.compensation_retail_rate WHERE organization_id=org;
  IF prior IS DISTINCT FROM p_expected THEN
    RAISE EXCEPTION 'Retail rate changed; reload before saving' USING ERRCODE='40001';
  END IF;
  INSERT INTO private.compensation_retail_rate VALUES(org,p_rate,actor)
    ON CONFLICT (organization_id) DO UPDATE SET rate=excluded.rate,saved_by=excluded.saved_by;
  INSERT INTO private.compensation_retail_rate_audit(organization_id,prior_rate,rate,actor_id)
  VALUES(org,prior,p_rate,actor);
END;
$$;
REVOKE ALL ON FUNCTION public.save_compensation_retail_rate(numeric,numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_compensation_retail_rate(numeric,numeric) TO authenticated;

-- Standalone role attribution is locked once billing leaves draft.
CREATE FUNCTION private.accrue_standalone_invoice_commission()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE plan record; assignment public.invoice_staff_assignments%ROWTYPE;
  settings public.company_commission_settings%ROWTYPE; qualification private.compensation_service_qualification%ROWTYPE;
  person public.employee_commission_config%ROWTYPE; rate numeric; basis numeric;
BEGIN
  IF NEW.project_id IS NOT NULL OR NEW.sales_order_id IS NOT NULL OR coalesce(NEW.total,0)<=0 THEN RETURN NEW; END IF;
  SELECT * INTO plan FROM private.read_compensation_policy(NEW.organization_id);
  IF NOT FOUND OR NOT plan.sales OR plan.revision=0 THEN RETURN NEW; END IF;
  IF EXISTS(SELECT 1 FROM public.commission_records c WHERE c.invoice_id=NEW.id AND c.organization_id=NEW.organization_id)
  THEN RETURN NEW; END IF;
  SELECT a.* INTO assignment FROM public.invoice_staff_assignments a
  JOIN public.profiles p ON p.id=a.sales_rep_id AND p.organization_id=NEW.organization_id AND p.contact_id IS NULL
  WHERE a.invoice_id=NEW.id;
  IF NOT FOUND THEN RETURN NEW; END IF;
  SELECT * INTO person FROM public.employee_commission_config c
  WHERE c.organization_id=NEW.organization_id AND c.employee_id=assignment.sales_rep_id;
  IF FOUND AND NOT coalesce(person.eligible_for_commissions,false) THEN RETURN NEW; END IF;

  IF assignment.invoice_kind='retail' THEN
    SELECT r.rate INTO rate FROM private.compensation_retail_rate r WHERE r.organization_id=NEW.organization_id;
  ELSE
    SELECT * INTO qualification FROM private.compensation_service_qualification q
    WHERE q.organization_id=NEW.organization_id AND q.employee_id=assignment.sales_rep_id
      AND q.month_end=private.compensation_month_end(NEW.organization_id,now());
    IF NOT FOUND THEN RETURN NEW; END IF;
    SELECT * INTO settings FROM public.company_commission_settings c WHERE c.organization_id=NEW.organization_id
      ORDER BY c.updated_at DESC NULLS LAST,c.id LIMIT 1;
    IF NOT FOUND OR settings.commission_basis<>'gross' THEN RETURN NEW; END IF;
    rate:=round(least(coalesce(person.custom_service_sales_rate,settings.default_service_sales_rate),3)
      * least(qualification.booked/qualification.goal,1),2);
  END IF;
  IF rate IS NULL OR rate NOT BETWEEN 0 AND 100 THEN RETURN NEW; END IF;
  basis:=public.commissionable_invoice_amount(NEW);
  INSERT INTO public.commission_records(organization_id,employee_id,invoice_id,role_type,basis_type,basis_amount,
    commission_rate,total_potential_commission,amount_collected,amount_earned,amount_paid,status,compensation_program_revision,
    standalone_invoice_kind,service_qualification_month,service_qualification_booked,service_qualification_goal)
  VALUES(NEW.organization_id,assignment.sales_rep_id,NEW.id,
    CASE WHEN assignment.invoice_kind='retail' THEN 'sales_projects' ELSE 'service_sales' END,'gross',basis,rate,
    round(basis*rate/100,2),0,0,0,'pending',plan.revision,assignment.invoice_kind,qualification.month_end,qualification.booked,qualification.goal);
  PERFORM private.reconcile_unlocked_invoice_commissions(NEW.id,NEW.organization_id);
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.accrue_standalone_invoice_commission() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER accrue_standalone_invoice_commission
AFTER UPDATE OF status ON public.invoices
FOR EACH ROW WHEN (OLD.status='draft' AND NEW.status IN ('submitted','sent','partial','paid','overdue'))
EXECUTE FUNCTION private.accrue_standalone_invoice_commission();
