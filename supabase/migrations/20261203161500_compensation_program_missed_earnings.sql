-- Prospective evidence only; never infer historical rates.
ALTER TABLE public.commission_records ADD COLUMN service_unqualified_rate numeric CHECK(service_unqualified_rate BETWEEN 0 AND 3);
CREATE OR REPLACE FUNCTION private.accrue_standalone_invoice_commission()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE plan record; assignment public.invoice_staff_assignments%ROWTYPE;
  settings public.company_commission_settings%ROWTYPE; qualification private.compensation_service_qualification%ROWTYPE;
  person public.employee_commission_config%ROWTYPE; rate numeric; basis numeric; full_rate numeric;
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
    full_rate:=least(coalesce(person.custom_service_sales_rate,settings.default_service_sales_rate),3);
    rate:=round(full_rate * least(qualification.booked/qualification.goal,1),2);
  END IF;
  IF rate IS NULL OR rate NOT BETWEEN 0 AND 100 THEN RETURN NEW; END IF;
  basis:=public.commissionable_invoice_amount(NEW);
  INSERT INTO public.commission_records(organization_id,employee_id,invoice_id,role_type,basis_type,basis_amount,
    commission_rate,total_potential_commission,amount_collected,amount_earned,amount_paid,status,compensation_program_revision,
    standalone_invoice_kind,service_qualification_month,service_qualification_booked,service_qualification_goal,service_unqualified_rate)
  VALUES(NEW.organization_id,assignment.sales_rep_id,NEW.id,
    CASE WHEN assignment.invoice_kind='retail' THEN 'sales_projects' ELSE 'service_sales' END,'gross',basis,rate,
    round(basis*rate/100,2),0,0,0,'pending',plan.revision,assignment.invoice_kind,qualification.month_end,qualification.booked,qualification.goal,full_rate);
  PERFORM private.reconcile_unlocked_invoice_commissions(NEW.id,NEW.organization_id);
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.accrue_standalone_invoice_commission() FROM PUBLIC, anon, authenticated;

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
      c.created_at AS earned_at,c.status,c.approval_status,c.amount_earned AS amount,c.amount_paid AS paid, c.service_unqualified_rate AS full_service_rate,
      CASE WHEN c.service_unqualified_rate IS NOT NULL THEN greatest(round(c.basis_amount*c.service_unqualified_rate/100,2)-c.total_potential_commission,0) END AS missed_potential
    FROM public.commission_records c JOIN public.profiles p ON p.id=c.employee_id AND p.organization_id=org
    WHERE NOT p_incentives_only AND c.organization_id=org AND (target IS NULL OR c.employee_id=target)
    UNION ALL
    SELECT b.id,p.full_name,p.id,'project_incentive',a.assignment,b.evaluation_date,b.status,
      CASE WHEN b.status IN ('approved','paid') THEN 'approved'
           WHEN b.status='denied' THEN 'rejected' ELSE 'pending_approval' END,
      a.amount,CASE WHEN b.status='paid' THEN a.amount ELSE 0 END,NULL::numeric,NULL::numeric
    FROM public.test_tune_bonus_calculations b JOIN public.sales_orders s ON s.id=b.sales_order_id AND s.organization_id=org
    CROSS JOIN LATERAL (VALUES (b.lead_technician_id,'Technician',b.tech_bonus_amount),
      (b.project_manager_id,'Project manager',b.pm_bonus_amount)) a(employee_id,assignment,amount)
    JOIN public.profiles p ON p.id=a.employee_id AND p.organization_id=org
    WHERE b.organization_id=org AND b.bonus_tier<>'fixed' AND (target IS NULL OR a.employee_id=target)
    UNION ALL
    SELECT b.id,p.full_name,p.id,'project_incentive',a.assignment,b.evaluation_date,b.status,
      CASE WHEN b.status IN ('approved','paid') THEN 'approved' ELSE 'pending_approval' END,
      a.amount_cents/100.0,CASE WHEN b.status='paid' THEN a.amount_cents/100.0 ELSE 0 END,NULL::numeric,NULL::numeric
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

