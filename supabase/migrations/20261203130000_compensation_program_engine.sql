-- Existing dealers retain their incentive defaults until their first explicit save.
CREATE TABLE private.compensation_legacy_dealers (
  organization_id uuid PRIMARY KEY REFERENCES public.organizations(id) ON DELETE CASCADE
);
REVOKE ALL ON private.compensation_legacy_dealers FROM PUBLIC, anon, authenticated;
INSERT INTO private.compensation_legacy_dealers SELECT id FROM public.organizations;

-- Preserve the existing allocation limit and reject edits to a retired workflow.
REVOKE INSERT, UPDATE ON public.compensation_program_drafts FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.set_company_pm_allocation(numeric,date,text) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION private.read_compensation_policy(p_org uuid)
RETURNS TABLE(sales boolean, incentives boolean, allowance_bps integer, revision bigint)
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT coalesce(c.sales_commissions_enabled, true),
    coalesce(c.project_incentives_enabled, l.organization_id IS NOT NULL),
    coalesce(c.pm_allowance_bps, round(private.company_pm_percentage(o.id,current_date)*100)::integer),
    coalesce(c.revision,0)
  FROM public.organizations o
  LEFT JOIN public.compensation_current_program_settings c ON c.organization_id=o.id
  LEFT JOIN private.compensation_legacy_dealers l ON l.organization_id=o.id
  WHERE o.id=p_org;
$$;
REVOKE ALL ON FUNCTION private.read_compensation_policy(uuid) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.get_compensation_program_settings()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid; settings jsonb;
BEGIN
  SELECT organization_id INTO org FROM public.profiles
  WHERE id=auth.uid() AND is_active AND role='admin' AND contact_id IS NULL;
  IF org IS NULL THEN RAISE EXCEPTION 'Dealer administrator required' USING ERRCODE='42501'; END IF;
  SELECT to_jsonb(p) INTO settings FROM private.read_compensation_policy(org) p;
  RETURN settings;
END;
$$;
REVOKE ALL ON FUNCTION public.get_compensation_program_settings() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_compensation_program_settings() TO authenticated;

CREATE OR REPLACE FUNCTION public.save_compensation_program_settings(p_sales boolean,p_incentives boolean,p_allowance_bps integer,p_expected_revision bigint)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid := auth.uid(); org uuid; saved public.compensation_current_program_settings%ROWTYPE;
BEGIN
  SELECT organization_id INTO org FROM public.profiles
  WHERE id=actor AND is_active AND role='admin' AND contact_id IS NULL FOR SHARE;
  IF org IS NULL THEN RAISE EXCEPTION 'Dealer administrator required' USING ERRCODE='42501'; END IF;
  IF p_sales IS NULL OR p_incentives IS NULL OR p_allowance_bps IS NULL OR p_allowance_bps NOT BETWEEN 0 AND 5000
     OR p_expected_revision IS NULL OR p_expected_revision < 0 THEN
    RAISE EXCEPTION 'Invalid settings' USING ERRCODE='22023';
  END IF;
  PERFORM 1 FROM public.organizations WHERE id=org FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Dealer required' USING ERRCODE='42501'; END IF;
  IF p_expected_revision=0 THEN
    INSERT INTO public.compensation_current_program_settings VALUES
      (org,p_sales,p_incentives,p_allowance_bps,1,clock_timestamp(),actor)
    ON CONFLICT (organization_id) DO NOTHING RETURNING * INTO saved;
  ELSE
    UPDATE public.compensation_current_program_settings SET sales_commissions_enabled=p_sales,
      project_incentives_enabled=p_incentives,pm_allowance_bps=p_allowance_bps,
      revision=revision+1,saved_at=clock_timestamp(),saved_by=actor
    WHERE organization_id=org AND revision=p_expected_revision RETURNING * INTO saved;
  END IF;
  IF NOT FOUND THEN RAISE EXCEPTION 'Settings changed; reload before saving' USING ERRCODE='40001'; END IF;
  INSERT INTO public.compensation_program_audit SELECT saved.*;
  RETURN saved.revision;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_company_pm_allocation()
RETURNS numeric LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE allowance numeric;
BEGIN
  SELECT s.allowance_bps/100.0 INTO allowance FROM public.profiles p
  CROSS JOIN LATERAL private.read_compensation_policy(p.organization_id) s
  WHERE p.id=auth.uid() AND p.is_active AND p.contact_id IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Authenticated company required' USING ERRCODE='42501'; END IF;
  RETURN allowance;
END;
$$;

CREATE TABLE private.project_pm_allowance_changes (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sales_order_id uuid NOT NULL REFERENCES public.sales_orders(id) ON DELETE CASCADE,
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  previous_percentage numeric NOT NULL,
  percentage numeric NOT NULL CHECK (percentage BETWEEN 0 AND 50),
  actor_id uuid NOT NULL,
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX project_pm_allowance_order_idx ON private.project_pm_allowance_changes(sales_order_id,id DESC);
REVOKE ALL ON private.project_pm_allowance_changes FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.snapshot_order_pm_allocation()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE allocation numeric;
BEGIN
  IF TG_OP='INSERT' THEN
    SELECT s.allowance_bps/100.0 INTO NEW.pm_allocation_percentage
      FROM private.read_compensation_policy(NEW.organization_id) s;
    IF NEW.total_estimated_labor_hours>0 AND NEW.pm_allocation_percentage IS NOT NULL THEN
      NEW.pm_labor_allocation_hours:=NEW.total_estimated_labor_hours*NEW.pm_allocation_percentage/100;
      NEW.field_labor_target_hours:=NEW.total_estimated_labor_hours-NEW.pm_labor_allocation_hours;
    END IF;
  ELSIF NEW.pm_allocation_percentage IS DISTINCT FROM OLD.pm_allocation_percentage THEN
    SELECT h.percentage INTO allocation FROM private.project_pm_allowance_changes h
    WHERE h.sales_order_id=OLD.id AND h.organization_id=OLD.organization_id ORDER BY h.id DESC LIMIT 1;
    IF allocation IS NULL OR allocation IS DISTINCT FROM NEW.pm_allocation_percentage THEN
      RAISE EXCEPTION 'Use the authorized project allowance action' USING ERRCODE='42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.set_project_pm_allowance(p_order uuid,p_percentage numeric,p_reason text,p_expected numeric)
RETURNS numeric LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid := auth.uid(); org uuid; order_row public.sales_orders%ROWTYPE;
BEGIN
  SELECT organization_id INTO org FROM public.profiles
    WHERE id=actor AND is_active AND role='admin' AND contact_id IS NULL FOR SHARE;
  SELECT * INTO order_row FROM public.sales_orders WHERE id=p_order AND organization_id=org FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Project administrator required' USING ERRCODE='42501'; END IF;
  IF p_percentage IS NULL OR p_percentage NOT BETWEEN 0 AND 50 OR round(p_percentage,2)<>p_percentage
     OR p_reason IS NULL OR length(trim(p_reason)) NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION 'Enter an allowance from 0 to 50 percent and a reason' USING ERRCODE='22023';
  END IF;
  IF order_row.pm_allocation_percentage IS DISTINCT FROM p_expected THEN
    RAISE EXCEPTION 'Project allowance changed; reload before saving' USING ERRCODE='40001';
  END IF;
  IF p_percentage IS NOT DISTINCT FROM p_expected THEN RETURN p_percentage; END IF;
  IF EXISTS (SELECT 1 FROM public.test_tune_bonus_calculations b WHERE b.sales_order_id=p_order
        AND b.organization_id=org AND b.status IN ('approved','paid')) THEN
    RAISE EXCEPTION 'An approved incentive has locked this allowance' USING ERRCODE='23514';
  END IF;
  INSERT INTO private.project_pm_allowance_changes(sales_order_id,organization_id,previous_percentage,percentage,actor_id,reason)
  VALUES(p_order,org,coalesce(p_expected,5),p_percentage,actor,trim(p_reason));
  UPDATE public.sales_orders SET pm_allocation_percentage=p_percentage,
    pm_labor_allocation_hours=coalesce(total_estimated_labor_hours,0)*p_percentage/100,
    field_labor_target_hours=coalesce(total_estimated_labor_hours,0)*(1-p_percentage/100)
  WHERE id=p_order AND organization_id=org;
  RETURN p_percentage;
END;
$$;
REVOKE ALL ON FUNCTION public.set_project_pm_allowance(uuid,numeric,text,numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_project_pm_allowance(uuid,numeric,text,numeric) TO authenticated;

ALTER TABLE public.commission_records ADD COLUMN compensation_program_revision bigint;
ALTER TABLE public.test_tune_bonus_calculations ADD COLUMN compensation_program_revision bigint;

-- Both historical bonus entry points still write the same calculation table.
-- Use one order lock for accrual, retry and allowance changes.
CREATE FUNCTION private.guard_project_incentive() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid; policy record;
BEGIN
  IF TG_OP='UPDATE' THEN
    IF (NEW.sales_order_id,NEW.organization_id,NEW.compensation_program_revision)
        IS DISTINCT FROM (OLD.sales_order_id,OLD.organization_id,OLD.compensation_program_revision) THEN
      RAISE EXCEPTION 'Incentive source and revision are immutable' USING ERRCODE='23514';
    END IF;
    IF OLD.status IN ('approved','paid') AND (
      (OLD.status='paid' AND NEW.status<>'paid') OR
      (OLD.status='approved' AND NEW.status NOT IN ('approved','paid')) OR
      (NEW.total_bonus_amount,NEW.tech_bonus_amount,NEW.pm_bonus_amount,NEW.lead_technician_id,NEW.project_manager_id)
      IS DISTINCT FROM
      (OLD.total_bonus_amount,OLD.tech_bonus_amount,OLD.pm_bonus_amount,OLD.lead_technician_id,OLD.project_manager_id)
    ) THEN
      RAISE EXCEPTION 'Approved or paid incentive requires an adjustment' USING ERRCODE='23514';
    END IF;
    IF (NEW.lead_technician_id IS DISTINCT FROM OLD.lead_technician_id AND NEW.lead_technician_id IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM public.profiles WHERE id=NEW.lead_technician_id AND organization_id=OLD.organization_id))
       OR (NEW.project_manager_id IS DISTINCT FROM OLD.project_manager_id AND NEW.project_manager_id IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM public.profiles WHERE id=NEW.project_manager_id AND organization_id=OLD.organization_id)) THEN
      RAISE EXCEPTION 'Incentive recipient belongs to another dealer' USING ERRCODE='42501';
    END IF;
    RETURN NEW;
  END IF;

  SELECT organization_id INTO org FROM public.sales_orders WHERE id=NEW.sales_order_id FOR UPDATE;
  IF org IS NULL OR (NEW.organization_id IS NOT NULL AND NEW.organization_id<>org)
     OR (NEW.lead_technician_id IS NOT NULL AND NOT EXISTS
       (SELECT 1 FROM public.profiles WHERE id=NEW.lead_technician_id AND organization_id=org))
     OR (NEW.project_manager_id IS NOT NULL AND NOT EXISTS
       (SELECT 1 FROM public.profiles WHERE id=NEW.project_manager_id AND organization_id=org)) THEN
    RAISE EXCEPTION 'Incentive source or participant is outside the dealer' USING ERRCODE='42501';
  END IF;
  SELECT * INTO policy FROM private.read_compensation_policy(org);
  IF NOT FOUND OR NOT policy.incentives OR EXISTS (
    SELECT 1 FROM public.test_tune_bonus_calculations b WHERE b.sales_order_id=NEW.sales_order_id
  ) THEN RETURN NULL; END IF;
  NEW.organization_id:=org;
  NEW.compensation_program_revision:=nullif(policy.revision,0);
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.guard_project_incentive() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER guard_project_incentive BEFORE INSERT OR UPDATE ON public.test_tune_bonus_calculations
FOR EACH ROW EXECUTE FUNCTION private.guard_project_incentive();

CREATE OR REPLACE FUNCTION public.create_commission_records_for_invoice()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  plan record;
  settings public.company_commission_settings%ROWTYPE;
  salesperson uuid;
  manager uuid;
  employee record;
  basis numeric;
  rate numeric;
BEGIN
  IF NEW.project_id IS NULL THEN RETURN NEW; END IF;
  SELECT * INTO plan FROM private.read_compensation_policy(NEW.organization_id);
  IF NOT FOUND OR NOT plan.sales THEN RETURN NEW; END IF;
  IF plan.revision=0 AND TG_OP='UPDATE' THEN RETURN NEW; END IF;
  IF plan.revision>0 AND (NEW.status NOT IN ('submitted','sent','partial','paid','overdue')
      OR coalesce(NEW.total,0)<=0
      OR EXISTS (SELECT 1 FROM public.commission_records c WHERE c.invoice_id=NEW.id AND c.organization_id=NEW.organization_id))
    THEN RETURN NEW; END IF;

  SELECT CASE WHEN plan.revision>0 THEN coalesce(p.salesperson_id,s.sales_rep_id) ELSE s.created_by END, p.assigned_pm
  INTO salesperson,manager FROM public.projects p LEFT JOIN public.sales_orders s
    ON s.id=p.sales_order_id AND s.organization_id=p.organization_id
  WHERE p.id=NEW.project_id AND p.organization_id=NEW.organization_id;
  IF salesperson IS NULL THEN RETURN NEW; END IF;
  SELECT * INTO settings FROM public.company_commission_settings c WHERE c.organization_id=NEW.organization_id
  ORDER BY c.updated_at DESC NULLS LAST,c.id LIMIT 1;
  IF NOT FOUND OR (plan.revision>0 AND settings.commission_basis<>'gross') THEN RETURN NEW; END IF;
  basis:=public.commissionable_invoice_amount(NEW);

  FOR employee IN
    SELECT p.id, candidate.role_type,
      CASE candidate.role_type WHEN 'sales_projects' THEN coalesce(c.custom_sales_projects_rate,settings.default_sales_projects_rate)
        ELSE coalesce(c.custom_pm_rate,settings.default_pm_rate) END AS rate
    FROM (VALUES (salesperson,'sales_projects'),(manager,'pm')) candidate(id,role_type)
    JOIN public.profiles p ON p.id=candidate.id AND p.organization_id=NEW.organization_id
    LEFT JOIN public.employee_commission_config c ON c.employee_id=p.id AND c.organization_id=p.organization_id
    WHERE (c.employee_id IS NULL OR c.eligible_for_commissions)
      AND (candidate.role_type='sales_projects' OR (plan.revision=0 AND manager<>salesperson))
  LOOP
    rate:=employee.rate;
    IF rate IS NULL OR rate NOT BETWEEN 0 AND 100 THEN CONTINUE; END IF;
    INSERT INTO public.commission_records(organization_id,employee_id,project_id,invoice_id,role_type,
      basis_type,basis_amount,commission_rate,total_potential_commission,amount_collected,amount_earned,amount_paid,status,compensation_program_revision)
    VALUES(NEW.organization_id,employee.id,NEW.project_id,NEW.id,employee.role_type,settings.commission_basis,basis,
      rate,round(basis*rate/100,2),0,0,0,'pending',nullif(plan.revision,0));
  END LOOP;
  PERFORM private.reconcile_unlocked_invoice_commissions(NEW.id,NEW.organization_id);
  RETURN NEW;
END;
$$;
CREATE TRIGGER create_commission_records_on_post
AFTER UPDATE OF status ON public.invoices
FOR EACH ROW WHEN (OLD.status='draft' AND NEW.status IN ('submitted','sent','partial','paid','overdue'))
EXECUTE FUNCTION public.create_commission_records_for_invoice();

CREATE FUNCTION public.get_compensation_earnings(p_employee uuid DEFAULT NULL,p_incentives_only boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=auth.uid(); org uuid; role_name text; target uuid; result jsonb;
BEGIN
  SELECT organization_id,role INTO org,role_name FROM public.profiles
  WHERE id=actor AND is_active AND contact_id IS NULL;
  IF org IS NULL THEN RAISE EXCEPTION 'Active employee required' USING ERRCODE='42501'; END IF;
  IF role_name IN ('admin','finance') THEN target:=p_employee;
  ELSE
    IF p_employee IS NOT NULL AND p_employee<>actor THEN RAISE EXCEPTION 'Employee access required' USING ERRCODE='42501'; END IF;
    target:=actor;
  END IF;
  WITH earnings AS (
    SELECT c.id,p.full_name AS employee,c.employee_id,'sale'::text AS program,c.role_type AS earning_type,
      c.created_at AS earned_at,c.status,c.approval_status,c.amount_earned AS amount,c.amount_paid AS paid
    FROM public.commission_records c JOIN public.profiles p ON p.id=c.employee_id AND p.organization_id=org
    WHERE NOT p_incentives_only AND c.organization_id=org AND (target IS NULL OR c.employee_id=target)
    UNION ALL
    SELECT b.id,p.full_name,p.id,'project_incentive',a.assignment,b.evaluation_date,b.status,
      CASE WHEN b.status IN ('approved','paid') THEN 'approved'
           WHEN b.status='denied' THEN 'rejected' ELSE 'pending_approval' END,
      a.amount,CASE WHEN b.status='paid' THEN a.amount ELSE 0 END
    FROM public.test_tune_bonus_calculations b JOIN public.sales_orders s ON s.id=b.sales_order_id AND s.organization_id=org
    CROSS JOIN LATERAL (VALUES (b.lead_technician_id,'Technician',b.tech_bonus_amount),
      (b.project_manager_id,'Project manager',b.pm_bonus_amount)) a(employee_id,assignment,amount)
    JOIN public.profiles p ON p.id=a.employee_id AND p.organization_id=org
    WHERE b.organization_id=org AND (target IS NULL OR a.employee_id=target)
  )
  SELECT coalesce(jsonb_agg(to_jsonb(page) ORDER BY earned_at DESC,id,employee_id,earning_type),'[]'::jsonb) INTO result
  FROM (SELECT * FROM earnings ORDER BY earned_at DESC,id,employee_id,earning_type LIMIT 100) page;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.get_compensation_earnings(uuid,boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_compensation_earnings(uuid,boolean) TO authenticated;
