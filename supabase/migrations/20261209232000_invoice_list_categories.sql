-- Invoice category is independent of billing status and tax treatment.
CREATE FUNCTION public.invoice_list_category(invoice public.invoices)
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE
  i public.invoices%ROWTYPE;
  monitoring boolean;
  vip boolean;
  project_work boolean;
  service_work boolean;
  standalone_kind text;
BEGIN
  SELECT * INTO i FROM public.invoices
  WHERE id=invoice.id AND organization_id=public.get_user_org_id()
    AND auth.uid() IS NOT NULL
    AND (public.can_view_all_org_invoices() OR created_by=auth.uid());
  IF NOT FOUND THEN RETURN NULL; END IF;

  IF EXISTS (SELECT 1 FROM private.security_buyout_invoices b WHERE b.invoice_id=i.id) THEN RETURN 'Contract Buyout'; END IF;
  IF i.security_billing_cycle_id IS NOT NULL OR i.tax_project_type='security_monitoring' THEN RETURN 'Monitoring'; END IF;

  SELECT bool_or(p.plan_type='security_monitoring'),bool_or(p.plan_type IN ('vip','vip_plan'))
  INTO monitoring,vip
  FROM public.recurring_invoices r
  JOIN public.recurring_subscriptions s ON s.id=r.subscription_id AND s.organization_id=r.organization_id
  JOIN public.recurring_plans p ON p.id=s.plan_id AND p.organization_id=s.organization_id
  WHERE r.invoice_id=i.id AND r.organization_id=i.organization_id AND s.contact_id=i.contact_id;
  IF monitoring THEN RETURN 'Monitoring'; END IF;
  IF vip THEN RETURN 'VIP'; END IF;

  SELECT bool_or(coalesce(o.behavior,w.type::text)='vip_program'),
         bool_or(coalesce(o.behavior,w.type::text)='project'),
         count(*)>0
  INTO vip,project_work,service_work
  FROM public.work_order_invoice_links l
  JOIN public.work_orders w ON w.id=l.work_order_id AND w.company_id=l.organization_id
  LEFT JOIN public.work_order_options o ON o.id=w.work_order_type_id AND o.organization_id=l.organization_id
  WHERE l.invoice_id=i.id AND l.organization_id=i.organization_id;
  IF vip THEN RETURN 'VIP'; END IF;
  IF project_work OR i.project_id IS NOT NULL THEN RETURN 'Project'; END IF;
  SELECT invoice_kind INTO standalone_kind FROM public.invoice_staff_assignments
  WHERE invoice_id=i.id AND organization_id=i.organization_id;
  IF service_work OR standalone_kind='service' OR i.work_order_billing_request_id IS NOT NULL
     OR i.invoice_type IN ('service','time_and_materials') OR i.source_type IN ('service','time_and_materials')
     THEN RETURN 'Service'; END IF;
  IF standalone_kind='retail' OR i.invoice_type IN ('retail','retail_sale','retail_invoice')
     OR i.source_type IN ('retail','retail_sale','retail_invoice') THEN RETURN 'Retail'; END IF;
  IF i.sales_order_id IS NOT NULL OR i.invoice_type IN ('deposit','progress','final','change_order')
     THEN RETURN 'Project'; END IF;
  IF i.invoice_type='recurring' THEN RETURN 'Recurring'; END IF;
  RETURN 'Standard';
END $$;

REVOKE ALL ON FUNCTION public.invoice_list_category(public.invoices) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.invoice_list_category(public.invoices) TO authenticated;
NOTIFY pgrst,'reload schema';
