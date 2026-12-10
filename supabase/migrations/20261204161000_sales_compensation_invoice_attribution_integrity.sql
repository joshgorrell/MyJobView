CREATE OR REPLACE FUNCTION public.validate_invoice_staff_assignments()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_invoice public.invoices%ROWTYPE;
  v_has_work_order boolean;
BEGIN
  SELECT * INTO v_invoice FROM public.invoices WHERE id = NEW.invoice_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invoice not found';
  END IF;
  IF v_invoice.sales_order_id IS NOT NULL OR v_invoice.project_id IS NOT NULL THEN
    RAISE EXCEPTION 'Project invoice assignments must come from the sales order';
  END IF;
  IF v_invoice.status <> 'draft' THEN
    RAISE EXCEPTION 'Invoice assignments are locked after draft submission';
  END IF;
  IF EXISTS (
    SELECT 1 FROM unnest(ARRAY[NEW.sales_rep_id,NEW.service_manager_id]) AS a(employee_id)
    WHERE a.employee_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.profiles p WHERE p.id=a.employee_id
        AND p.organization_id=v_invoice.organization_id AND p.is_active AND p.contact_id IS NULL
    )
  ) THEN RAISE EXCEPTION 'Invoice staff must be active employees of the same dealer' USING ERRCODE='23514'; END IF;
  SELECT EXISTS (
    SELECT 1 FROM public.invoice_line_item_sources s
    JOIN public.invoice_line_items li ON li.id = s.invoice_line_item_id
    WHERE li.invoice_id = NEW.invoice_id AND (s.source_type = 'work_order' OR left(s.source_type, 11) = 'work_order_')
  ) INTO v_has_work_order;
  IF v_has_work_order AND NEW.invoice_kind <> 'service' THEN
    RAISE EXCEPTION 'Work-order invoices must be classified as service';
  END IF;
  IF NEW.invoice_kind = 'retail' AND NEW.service_manager_id IS NOT NULL THEN
    RAISE EXCEPTION 'Retail invoices cannot have a service manager';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

