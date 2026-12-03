-- One award per Sales Order across legacy and current project incentives.
CREATE TABLE private.fixed_incentive_rules (
  organization_id uuid PRIMARY KEY REFERENCES public.organizations(id),
  amount_cents integer NOT NULL CHECK (amount_cents BETWEEN 1 AND 10000000),
  quality_delay_days integer NOT NULL CHECK (quality_delay_days BETWEEN 0 AND 365),
  require_final_payment boolean NOT NULL,
  revision integer NOT NULL,
  saved_by uuid NOT NULL,
  saved_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE private.fixed_incentive_rule_audit (
  LIKE private.fixed_incentive_rules INCLUDING CONSTRAINTS,
  PRIMARY KEY(organization_id,revision)
);
CREATE TABLE private.fixed_incentive_evidence (
  calculation_id uuid PRIMARY KEY REFERENCES public.test_tune_bonus_calculations(id) ON DELETE RESTRICT,
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE RESTRICT,
  organization_id uuid NOT NULL,
  rule_revision integer NOT NULL,
  actual_hours numeric NOT NULL,
  time_entry_ids uuid[] NOT NULL,
  completion_date date NOT NULL,
  quality_verified_by uuid NOT NULL,
  approval_by uuid,
  approved_at timestamptz
);
CREATE TABLE private.fixed_incentive_allocations (
  calculation_id uuid NOT NULL REFERENCES private.fixed_incentive_evidence(calculation_id) ON DELETE RESTRICT,
  employee_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  assignment text NOT NULL CHECK (assignment IN ('Technician','Project manager')),
  amount_cents integer NOT NULL CHECK (amount_cents>0),
  PRIMARY KEY(calculation_id,employee_id)
);
REVOKE ALL ON private.fixed_incentive_rules,private.fixed_incentive_rule_audit,
  private.fixed_incentive_evidence,private.fixed_incentive_allocations FROM PUBLIC, anon, authenticated;

ALTER TABLE public.test_tune_bonus_calculations DROP CONSTRAINT test_tune_bonus_calculations_bonus_tier_check;
ALTER TABLE public.test_tune_bonus_calculations ADD CONSTRAINT test_tune_bonus_calculations_bonus_tier_check
  CHECK (bonus_tier IN ('on_target','tier_1','tier_2','tier_3','over_target','fixed'));

-- Current awards can move to approval only through the verified review RPC.
CREATE POLICY fixed_incentive_legacy_update_guard ON public.test_tune_bonus_calculations AS RESTRICTIVE
  FOR UPDATE TO authenticated USING (bonus_tier<>'fixed') WITH CHECK (bonus_tier<>'fixed');
CREATE POLICY fixed_incentive_legacy_insert_guard ON public.test_tune_bonus_calculations AS RESTRICTIVE
  FOR INSERT TO authenticated WITH CHECK (bonus_tier<>'fixed');

CREATE FUNCTION private.guard_fixed_incentive_snapshot() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  IF OLD.bonus_tier='fixed' AND (
    to_jsonb(NEW)-'status'-'updated_at' IS DISTINCT FROM to_jsonb(OLD)-'status'-'updated_at'
    OR (NEW.status IS DISTINCT FROM OLD.status AND NEW.status NOT IN ('approved','paid'))
  ) THEN RAISE EXCEPTION 'Fixed award evidence is immutable' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.guard_fixed_incentive_snapshot() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER guard_fixed_incentive_snapshot BEFORE UPDATE ON public.test_tune_bonus_calculations
FOR EACH ROW EXECUTE FUNCTION private.guard_fixed_incentive_snapshot();

CREATE FUNCTION public.save_fixed_project_incentive_rule(p_cents integer,p_delay integer,p_final boolean,p_revision integer)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=auth.uid(); org uuid; prior integer; saved private.fixed_incentive_rules%ROWTYPE;
BEGIN
  SELECT organization_id INTO org FROM public.profiles
  WHERE id=actor AND role='admin' AND is_active AND contact_id IS NULL FOR SHARE;
  IF org IS NULL THEN RAISE EXCEPTION 'Dealer administrator required' USING ERRCODE='42501'; END IF;
  IF p_cents IS NULL OR p_cents NOT BETWEEN 1 AND 10000000 OR p_delay IS NULL OR p_delay NOT BETWEEN 0 AND 365
    OR p_final IS NULL OR p_revision IS NULL THEN RAISE EXCEPTION 'Invalid incentive rule' USING ERRCODE='22023'; END IF;
  PERFORM 1 FROM public.organizations WHERE id=org FOR UPDATE;
  SELECT revision INTO prior FROM private.fixed_incentive_rules WHERE organization_id=org;
  IF coalesce(prior,0)<>p_revision THEN RAISE EXCEPTION 'Rule changed; reload before saving' USING ERRCODE='40001'; END IF;
  INSERT INTO private.fixed_incentive_rules VALUES(org,p_cents,p_delay,p_final,p_revision+1,actor,clock_timestamp())
  ON CONFLICT(organization_id) DO UPDATE SET amount_cents=excluded.amount_cents,
    quality_delay_days=excluded.quality_delay_days,require_final_payment=excluded.require_final_payment,
    revision=excluded.revision,saved_by=excluded.saved_by,saved_at=excluded.saved_at RETURNING * INTO saved;
  INSERT INTO private.fixed_incentive_rule_audit SELECT saved.*;
  RETURN saved.revision;
END;
$$;
REVOKE ALL ON FUNCTION public.save_fixed_project_incentive_rule(integer,integer,boolean,integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_fixed_project_incentive_rule(integer,integer,boolean,integer) TO authenticated;

CREATE FUNCTION public.get_fixed_project_incentive(p_project uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=auth.uid(); org uuid; actor_role text; target_order uuid; review jsonb; rule jsonb;
BEGIN
  SELECT organization_id,role INTO org,actor_role FROM public.profiles
    WHERE id=actor AND is_active AND contact_id IS NULL AND role IN ('admin','finance','production_manager');
  IF org IS NULL THEN RAISE EXCEPTION 'Incentive reviewer required' USING ERRCODE='42501'; END IF;
  SELECT jsonb_build_object('amountCents',r.amount_cents,'delay',r.quality_delay_days,'finalPayment',r.require_final_payment,'revision',r.revision)
  INTO rule FROM private.fixed_incentive_rules r WHERE r.organization_id=org;
  IF p_project IS NOT NULL THEN
    SELECT sales_order_id INTO target_order FROM public.projects WHERE id=p_project AND organization_id=org;
    IF NOT FOUND THEN RAISE EXCEPTION 'Project belongs to another dealer' USING ERRCODE='42501'; END IF;
    SELECT jsonb_build_object('id',b.id,'status',b.status,'fixed',b.bonus_tier='fixed','submittedBy',e.quality_verified_by,
      'amount',b.total_bonus_amount,'actualHours',e.actual_hours,'canApprove',e.quality_verified_by<>actor
      AND NOT EXISTS(SELECT 1 FROM private.fixed_incentive_allocations a WHERE a.calculation_id=b.id AND a.employee_id=actor))
    INTO review FROM public.test_tune_bonus_calculations b LEFT JOIN private.fixed_incentive_evidence e ON e.calculation_id=b.id
    WHERE b.sales_order_id=target_order AND b.organization_id=org ORDER BY b.created_at,b.id LIMIT 1;
  END IF;
  RETURN jsonb_build_object('rule',rule,'review',review);
END;
$$;
REVOKE ALL ON FUNCTION public.get_fixed_project_incentive(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_fixed_project_incentive(uuid) TO authenticated;

CREATE FUNCTION public.submit_fixed_project_incentive(p_project uuid,p_revision integer,p_quality boolean,p_allocations jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=auth.uid(); org uuid; project_row public.projects%ROWTYPE; order_row public.sales_orders%ROWTYPE;
  rule private.fixed_incentive_rules%ROWTYPE; policy record; calculation uuid; hours numeric; entries uuid[]; technicians uuid[];
  allocation record; count_alloc integer:=0; allocation_total bigint:=0;
BEGIN
  SELECT organization_id INTO org FROM public.profiles
    WHERE id=actor AND is_active AND contact_id IS NULL AND role IN ('admin','production_manager') FOR SHARE;
  SELECT * INTO project_row FROM public.projects WHERE id=p_project AND organization_id=org FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Project manager authorization required' USING ERRCODE='42501'; END IF;
  SELECT * INTO order_row FROM public.sales_orders WHERE id=project_row.sales_order_id AND organization_id=org FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'A matching Sales Order is required' USING ERRCODE='23514'; END IF;
  IF EXISTS(SELECT 1 FROM public.test_tune_bonus_calculations WHERE sales_order_id=order_row.id) THEN
    RAISE EXCEPTION 'An incentive already exists for this order' USING ERRCODE='23505';
  END IF;
  SELECT * INTO policy FROM private.read_compensation_policy(org);
  IF NOT FOUND OR NOT policy.incentives OR policy.revision=0 THEN RAISE EXCEPTION 'Project Incentives must be enabled in dealer settings' USING ERRCODE='23514'; END IF;
  SELECT * INTO rule FROM private.fixed_incentive_rules WHERE organization_id=org;
  IF NOT FOUND OR p_revision IS DISTINCT FROM rule.revision THEN RAISE EXCEPTION 'Reload the current incentive rule' USING ERRCODE='40001'; END IF;
  IF p_quality IS DISTINCT FROM true OR project_row.status NOT IN ('complete','closed')
     OR project_row.actual_completion_date IS NULL OR current_date<project_row.actual_completion_date+rule.quality_delay_days THEN
    RAISE EXCEPTION 'Verified completion and quality review are required' USING ERRCODE='23514';
  END IF;
  IF rule.require_final_payment AND (
    NOT EXISTS (SELECT 1 FROM public.invoices i WHERE (i.project_id=p_project OR i.sales_order_id=order_row.id) AND i.organization_id=org AND i.status='paid')
    OR EXISTS (SELECT 1 FROM public.invoices i WHERE (i.project_id=p_project OR i.sales_order_id=order_row.id) AND i.organization_id=org
              AND i.status NOT IN ('paid','void','voided'))
  ) THEN RAISE EXCEPTION 'Final payment is required' USING ERRCODE='23514'; END IF;

  SELECT sum(t.total_hours),array_agg(t.id ORDER BY t.id),array_agg(DISTINCT t.technician_id)
    INTO hours,entries,technicians FROM public.time_entries t
  LEFT JOIN public.work_orders w ON w.id=t.work_order_id AND w.organization_id=org
  WHERE t.organization_id=org AND (t.work_order_id IS NULL OR w.id IS NOT NULL)
    AND coalesce(w.project_id,t.project_id)=p_project
    AND t.status='approved' AND t.approved_by IS NOT NULL AND t.approved_at IS NOT NULL
    AND t.clock_out IS NOT NULL AND t.total_hours>0;
  IF hours IS NULL THEN RAISE EXCEPTION 'Approved native project hours are required' USING ERRCODE='23514'; END IF;

  IF p_allocations IS NULL OR jsonb_typeof(p_allocations)<>'array' OR jsonb_array_length(p_allocations) NOT BETWEEN 1 AND 30 THEN
    RAISE EXCEPTION 'Enter one to thirty recipient allocations' USING ERRCODE='22023';
  END IF;
  FOR allocation IN SELECT * FROM jsonb_to_recordset(p_allocations) AS a(employee_id uuid,assignment text,amount_cents integer) LOOP
    IF allocation.amount_cents IS NULL OR allocation.amount_cents NOT BETWEEN 1 AND rule.amount_cents
       OR allocation.assignment IS NULL OR allocation.assignment NOT IN ('Technician','Project manager')
       OR NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=allocation.employee_id AND organization_id=org AND contact_id IS NULL)
       OR (allocation.assignment='Technician' AND NOT allocation.employee_id=ANY(technicians))
       OR (allocation.assignment='Project manager' AND allocation.employee_id IS DISTINCT FROM project_row.assigned_pm) THEN
      RAISE EXCEPTION 'Each recipient needs approved project hours or the project manager assignment' USING ERRCODE='22023';
    END IF;
    count_alloc:=count_alloc+1;
    allocation_total:=allocation_total+allocation.amount_cents;
  END LOOP;
  IF allocation_total<>rule.amount_cents OR count_alloc<>(
    SELECT count(DISTINCT (a->>'employee_id')::uuid) FROM jsonb_array_elements(p_allocations) a
  ) THEN RAISE EXCEPTION 'Allocate the full pool once per employee' USING ERRCODE='22023'; END IF;

  INSERT INTO public.test_tune_bonus_calculations(organization_id,sales_order_id,bonus_tier,total_bonus_amount,status)
  VALUES(org,order_row.id,'fixed',rule.amount_cents/100.0,'provisional') RETURNING id INTO calculation;
  IF calculation IS NULL THEN RAISE EXCEPTION 'Incentive is disabled or already exists' USING ERRCODE='23514'; END IF;
  INSERT INTO private.fixed_incentive_evidence(calculation_id,project_id,organization_id,rule_revision,actual_hours,time_entry_ids,completion_date,quality_verified_by)
  VALUES(calculation,p_project,org,rule.revision,hours,entries,project_row.actual_completion_date,actor);
  INSERT INTO private.fixed_incentive_allocations
  SELECT calculation,a.employee_id,a.assignment,a.amount_cents
  FROM jsonb_to_recordset(p_allocations) AS a(employee_id uuid,assignment text,amount_cents integer);
  RETURN calculation;
END;
$$;
REVOKE ALL ON FUNCTION public.submit_fixed_project_incentive(uuid,integer,boolean,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_fixed_project_incentive(uuid,integer,boolean,jsonb) TO authenticated;

CREATE FUNCTION public.approve_fixed_project_incentive(p_calculation uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=auth.uid(); org uuid; evidence private.fixed_incentive_evidence%ROWTYPE; final_payment boolean; target_order uuid;
BEGIN
  SELECT organization_id INTO org FROM public.profiles
    WHERE id=actor AND is_active AND contact_id IS NULL AND role IN ('admin','finance','production_manager') FOR SHARE;
  SELECT e.* INTO evidence FROM private.fixed_incentive_evidence e
  JOIN public.test_tune_bonus_calculations b ON b.id=e.calculation_id AND b.organization_id=e.organization_id
  WHERE e.calculation_id=p_calculation AND e.organization_id=org AND b.status='provisional' FOR UPDATE OF e,b;
  IF NOT FOUND OR evidence.quality_verified_by=actor OR EXISTS (
    SELECT 1 FROM private.fixed_incentive_allocations a WHERE a.calculation_id=p_calculation AND a.employee_id=actor
  ) THEN RAISE EXCEPTION 'A separate authorized reviewer must approve this incentive' USING ERRCODE='42501'; END IF;
  PERFORM 1 FROM public.projects WHERE id=evidence.project_id AND organization_id=org
    AND status IN ('complete','closed') AND actual_completion_date=evidence.completion_date FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Project completion changed; review this award' USING ERRCODE='23514'; END IF;
  SELECT require_final_payment INTO final_payment FROM private.fixed_incentive_rule_audit
    WHERE organization_id=org AND revision=evidence.rule_revision;
  SELECT sales_order_id INTO target_order FROM public.test_tune_bonus_calculations WHERE id=p_calculation AND organization_id=org;
  IF final_payment AND (
    NOT EXISTS (SELECT 1 FROM public.invoices i WHERE (i.project_id=evidence.project_id OR i.sales_order_id=target_order) AND i.organization_id=org AND i.status='paid')
    OR EXISTS (SELECT 1 FROM public.invoices i WHERE (i.project_id=evidence.project_id OR i.sales_order_id=target_order) AND i.organization_id=org
              AND i.status NOT IN ('paid','void','voided'))
  ) THEN RAISE EXCEPTION 'Final payment is required' USING ERRCODE='23514'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.time_entries t LEFT JOIN public.work_orders w ON w.id=t.work_order_id AND w.organization_id=org
    WHERE t.id=ANY(evidence.time_entry_ids) AND t.organization_id=org AND (t.work_order_id IS NULL OR w.id IS NOT NULL)
      AND coalesce(w.project_id,t.project_id)=evidence.project_id AND t.status='approved' AND t.approved_by IS NOT NULL AND t.approved_at IS NOT NULL AND t.clock_out IS NOT NULL
    HAVING count(*)=cardinality(evidence.time_entry_ids) AND sum(t.total_hours)=evidence.actual_hours
  ) THEN RAISE EXCEPTION 'Approved labor evidence changed; review this award' USING ERRCODE='23514'; END IF;
  UPDATE private.fixed_incentive_evidence SET approval_by=actor,approved_at=clock_timestamp() WHERE calculation_id=p_calculation;
  UPDATE public.test_tune_bonus_calculations SET status='approved' WHERE id=p_calculation AND organization_id=org;
END;
$$;
REVOKE ALL ON FUNCTION public.approve_fixed_project_incentive(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_fixed_project_incentive(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_compensation_earnings(p_employee uuid DEFAULT NULL,p_incentives_only boolean DEFAULT false)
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
    WHERE b.organization_id=org AND b.bonus_tier<>'fixed' AND (target IS NULL OR a.employee_id=target)
    UNION ALL
    SELECT b.id,p.full_name,p.id,'project_incentive',a.assignment,b.evaluation_date,b.status,
      CASE WHEN b.status IN ('approved','paid') THEN 'approved' ELSE 'pending_approval' END,
      a.amount_cents/100.0,CASE WHEN b.status='paid' THEN a.amount_cents/100.0 ELSE 0 END
    FROM private.fixed_incentive_allocations a JOIN private.fixed_incentive_evidence e ON e.calculation_id=a.calculation_id
    JOIN public.test_tune_bonus_calculations b ON b.id=e.calculation_id AND b.organization_id=e.organization_id
    JOIN public.profiles p ON p.id=a.employee_id AND p.organization_id=e.organization_id
    WHERE e.organization_id=org AND (target IS NULL OR a.employee_id=target)
  )
  SELECT coalesce(jsonb_agg(to_jsonb(page) ORDER BY earned_at DESC,id,employee_id,earning_type),'[]'::jsonb) INTO result
  FROM (SELECT * FROM earnings ORDER BY earned_at DESC,id,employee_id,earning_type LIMIT 100) page;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.get_compensation_earnings(uuid,boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_compensation_earnings(uuid,boolean) TO authenticated;

CREATE FUNCTION public.get_compensation_payroll_review()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid; result jsonb;
BEGIN
  SELECT organization_id INTO org FROM public.profiles
  WHERE id=auth.uid() AND is_active AND contact_id IS NULL AND role IN ('admin','finance');
  IF org IS NULL THEN RAISE EXCEPTION 'Payroll reviewer required' USING ERRCODE='42501'; END IF;
  WITH amounts AS (
    SELECT c.employee_id,greatest(coalesce(c.amount_earned,0)-coalesce(c.amount_paid,0),0) AS sales_due,0::numeric AS incentives
    FROM public.commission_records c
    WHERE c.organization_id=org AND c.approval_status IN ('approved','auto_approved') AND c.status='ready_to_pay'
    UNION ALL
    SELECT a.employee_id,0,a.amount FROM public.test_tune_bonus_calculations b
    JOIN public.sales_orders s ON s.id=b.sales_order_id AND s.organization_id=org
    CROSS JOIN LATERAL (VALUES (b.lead_technician_id,b.tech_bonus_amount),(b.project_manager_id,b.pm_bonus_amount)) a(employee_id,amount)
    WHERE b.organization_id=org AND b.status='approved' AND b.bonus_tier<>'fixed'
    UNION ALL
    SELECT a.employee_id,0,a.amount_cents/100.0 FROM private.fixed_incentive_allocations a
    JOIN private.fixed_incentive_evidence e ON e.calculation_id=a.calculation_id AND e.organization_id=org
    JOIN public.test_tune_bonus_calculations b ON b.id=e.calculation_id AND b.organization_id=org AND b.status='approved'
  ), employee_amounts AS (
    SELECT p.id,p.full_name,sum(sales_due) AS sales_due,sum(incentives) AS incentives FROM amounts a
    JOIN public.profiles p ON p.id=a.employee_id AND p.organization_id=org
    GROUP BY p.id,p.full_name
    HAVING sum(sales_due)>0 OR sum(incentives)>0
  )
  SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY full_name,id),'[]'::jsonb) INTO result FROM employee_amounts r;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.get_compensation_payroll_review() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_compensation_payroll_review() TO authenticated;
