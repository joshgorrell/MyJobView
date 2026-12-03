CREATE FUNCTION public.get_fixed_incentive_payroll_awards()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid; result jsonb;
BEGIN
 SELECT organization_id INTO org FROM public.profiles WHERE id=auth.uid() AND is_active AND contact_id IS NULL AND role IN ('admin','finance');
 IF org IS NULL THEN RAISE EXCEPTION 'Payroll reviewer required' USING ERRCODE='42501'; END IF;
 SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.id),'[]'::jsonb) INTO result FROM (
 SELECT b.id,e.project_id,b.sales_order_id,b.total_bonus_amount*100 AS amount_cents,
 (SELECT jsonb_agg(jsonb_build_object('employee_id',a.employee_id,'name',p.full_name,'amount_cents',a.amount_cents) ORDER BY p.full_name,a.employee_id)
 FROM private.fixed_incentive_allocations a JOIN public.profiles p ON p.id=a.employee_id AND p.organization_id=org WHERE a.calculation_id=b.id) AS recipients
 FROM public.test_tune_bonus_calculations b JOIN private.fixed_incentive_evidence e ON e.calculation_id=b.id AND e.organization_id=org
 WHERE b.organization_id=org AND b.bonus_tier='fixed' AND b.status='approved' AND e.approved_at IS NOT NULL
 ) q;
 RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.get_fixed_incentive_payroll_awards() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.get_fixed_incentive_payroll_awards() TO authenticated;
