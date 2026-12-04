-- Preserve existing awards while attributing new order-linked invoices at posting.
CREATE OR REPLACE FUNCTION public.create_commission_records_for_invoice()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  plan record;
  settings public.company_commission_settings%ROWTYPE;
  salesperson uuid;
  project_id_for_commission uuid := NEW.project_id;
  project_matches integer;
  manager uuid;
  employee record;
  basis numeric;
  rate numeric;
BEGIN
  SELECT * INTO plan FROM private.read_compensation_policy(NEW.organization_id);
  IF NOT FOUND OR NOT plan.sales THEN RETURN NEW; END IF;
  IF plan.revision=0 AND (TG_OP='UPDATE' OR NEW.project_id IS NULL) THEN RETURN NEW; END IF;
  IF plan.revision>0 AND (NEW.status NOT IN ('submitted','sent','partial','paid','overdue')
      OR coalesce(NEW.total,0)<=0
      OR EXISTS (SELECT 1 FROM public.commission_records c WHERE c.invoice_id=NEW.id AND c.organization_id=NEW.organization_id))
    THEN RETURN NEW; END IF;

  -- Progress and change-order invoices can carry only the Sales Order link.
  -- Require one same-dealer project and an existing same-dealer Sales Order.
  IF project_id_for_commission IS NULL THEN
    IF NEW.sales_order_id IS NULL THEN RETURN NEW; END IF;
    SELECT count(*), (array_agg(candidate.id))[1]
      INTO project_matches, project_id_for_commission
    FROM (
      SELECT p.id FROM public.projects p
      JOIN public.sales_orders s ON s.id=p.sales_order_id AND s.organization_id=p.organization_id
      WHERE s.id=NEW.sales_order_id AND s.organization_id=NEW.organization_id
      LIMIT 2
    ) candidate;
    IF project_matches<>1 THEN RETURN NEW; END IF;
  END IF;

  SELECT CASE WHEN plan.revision>0 THEN coalesce(p.salesperson_id,s.sales_rep_id) ELSE s.created_by END, p.assigned_pm
  INTO salesperson,manager FROM public.projects p LEFT JOIN public.sales_orders s
    ON s.id=p.sales_order_id AND s.organization_id=p.organization_id
  WHERE p.id=project_id_for_commission AND p.organization_id=NEW.organization_id
    AND (plan.revision=0 OR NEW.sales_order_id IS NULL OR s.id=NEW.sales_order_id);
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
    VALUES(NEW.organization_id,employee.id,project_id_for_commission,NEW.id,employee.role_type,settings.commission_basis,basis,
      rate,round(basis*rate/100,2),0,0,0,'pending',nullif(plan.revision,0));
  END LOOP;
  PERFORM private.reconcile_unlocked_invoice_commissions(NEW.id,NEW.organization_id);
  RETURN NEW;
END;
$$;
