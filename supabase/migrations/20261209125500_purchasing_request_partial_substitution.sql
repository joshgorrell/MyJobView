CREATE OR REPLACE FUNCTION public.preview_po_item_replacement(p_po_item_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  line public.po_items%ROWTYPE;
  jobs jsonb;
BEGIN
  IF public.get_user_org_id() IS NULL OR NOT coalesce(public.can_manage_purchasing(), false) THEN
    RAISE EXCEPTION 'Purchasing permission required';
  END IF;
  SELECT i.* INTO line FROM public.po_items i JOIN public.purchase_orders p ON p.id = i.po_id
  WHERE i.id = p_po_item_id AND i.organization_id = public.get_user_org_id()
    AND p.organization_id = i.organization_id AND p.document_type = 'po'
    AND p.status IN ('draft', 'submitted', 'sent', 'partial');
  IF NOT FOUND OR coalesce(line.quantity_received, 0) >= line.quantity THEN
    RAISE EXCEPTION 'Select a line with units still due on an open purchase order';
  END IF;
  jobs := private.po_item_replacement_jobs(line);
  IF coalesce(line.quantity_received, 0) > 0 AND jobs <> '[]'::jsonb AND (
    jsonb_array_length(jobs) <> 1 OR EXISTS (
      SELECT 1 FROM private.po_stock_item_substitutions s WHERE s.po_item_id = line.id
    )
  ) THEN
    RAISE EXCEPTION 'A partial replacement requires one fully allocated sales order line and the original PO model';
  END IF;
  RETURN jobs;
END;
$$;

CREATE OR REPLACE FUNCTION public.replace_open_po_item(
  p_po_item_id uuid,
  p_expected_product_id uuid,
  p_expected_unit_cost numeric,
  p_expected_quantity numeric,
  p_replacement_id uuid,
  p_unit_cost numeric,
  p_confirmed_jobs jsonb,
  p_expected_received numeric
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  org uuid := public.get_user_org_id();
  po public.purchase_orders%ROWTYPE;
  old_line public.po_items%ROWTYPE;
  new_line public.po_items%ROWTYPE;
  replacement public.products%ROWTYPE;
  revised_subtotal numeric;
  linked_jobs jsonb;
  received numeric;
  received_line public.po_items%ROWTYPE;
  replacement_line public.po_items%ROWTYPE;
  allocation public.po_line_allocations%ROWTYPE;
BEGIN
  IF org IS NULL OR NOT coalesce(public.can_manage_purchasing(), false) THEN
    RAISE EXCEPTION 'Purchasing permission required';
  END IF;
  IF p_expected_received = 0 THEN
    PERFORM public.replace_unreceived_po_item(p_po_item_id, p_expected_product_id,
      p_expected_unit_cost, p_expected_quantity, p_replacement_id, p_unit_cost, p_confirmed_jobs);
    RETURN;
  END IF;
  IF p_unit_cost IS NULL OR p_unit_cost::text IN ('NaN', 'Infinity', '-Infinity')
     OR p_unit_cost < 0 OR p_unit_cost <> round(p_unit_cost, 2) THEN
    RAISE EXCEPTION 'Enter a valid replacement unit cost';
  END IF;

  SELECT p.* INTO po FROM public.purchase_orders p
  JOIN public.po_items i ON i.po_id = p.id
  WHERE i.id = p_po_item_id AND i.organization_id = org AND p.organization_id = org
  FOR UPDATE OF p;
  IF NOT FOUND OR po.document_type <> 'po' OR po.status NOT IN ('draft', 'submitted', 'sent', 'partial') THEN
    RAISE EXCEPTION 'Select a line from an open purchase order';
  END IF;

  SELECT * INTO old_line FROM public.po_items
  WHERE id = p_po_item_id AND po_id = po.id AND organization_id = org FOR UPDATE;
  IF NOT FOUND OR old_line.product_id IS DISTINCT FROM p_expected_product_id
     OR old_line.unit_price IS DISTINCT FROM p_expected_unit_cost
     OR old_line.quantity IS DISTINCT FROM p_expected_quantity
     OR coalesce(old_line.quantity_received, 0) IS DISTINCT FROM p_expected_received
     OR coalesce(old_line.quantity_received, 0) >= old_line.quantity THEN
    RAISE EXCEPTION 'This line changed or is fully received. Reload the purchase order.';
  END IF;
  PERFORM 1 FROM public.proposal_line_items li
  JOIN public.po_line_allocations a ON a.proposal_line_item_id = li.id
  WHERE a.po_item_id = old_line.id
  ORDER BY li.id FOR UPDATE OF li;

  linked_jobs := private.po_item_replacement_jobs(old_line);
  IF linked_jobs IS DISTINCT FROM coalesce(p_confirmed_jobs, '[]'::jsonb) THEN
    RAISE EXCEPTION 'Sales order allocations or costs changed. Review the replacement again.';
  END IF;

  received := coalesce(old_line.quantity_received, 0);
  IF linked_jobs <> '[]'::jsonb THEN
    IF jsonb_array_length(linked_jobs) <> 1 OR EXISTS (
      SELECT 1 FROM private.po_stock_item_substitutions s WHERE s.po_item_id = old_line.id
    ) THEN
      RAISE EXCEPTION 'A partial replacement requires one fully allocated sales order line and the original PO model';
    END IF;
    SELECT * INTO STRICT allocation FROM public.po_line_allocations
    WHERE po_item_id = old_line.id AND organization_id = org FOR UPDATE;
  END IF;

  SELECT * INTO replacement FROM public.products
  WHERE id = p_replacement_id AND organization_id = org AND is_active AND NOT coalesce(is_discontinued, false)
  FOR SHARE;
  IF NOT FOUND OR replacement.id IS NOT DISTINCT FROM old_line.product_id THEN
    RAISE EXCEPTION 'Select a different active catalog item';
  END IF;
  new_line := old_line;
  new_line.product_id := replacement.id;
  new_line.product_name := replacement.name;
  new_line.model_number := replacement.sku;
  new_line.unit_price := p_unit_cost;
  new_line.total_price := round(p_unit_cost * old_line.quantity, 2);
  received_line := old_line;
  received_line.quantity := received;
  received_line.total_price := round(received * old_line.unit_price, 2);
  new_line.quantity := old_line.quantity - received;
  new_line.total_price := round(p_unit_cost * new_line.quantity, 2);

  INSERT INTO public.po_items (
    po_id, organization_id, product_id, product_name, model_number, vendor,
    quantity, unit_price, total_price, job_reference, quantity_received
  ) VALUES (
    po.id, org, new_line.product_id, new_line.product_name, new_line.model_number, old_line.vendor,
    new_line.quantity, new_line.unit_price, new_line.total_price, old_line.job_reference, 0
  ) RETURNING * INTO replacement_line;

  -- The request-backed insertion trigger expects the original catalog model.
  -- The explicit allocation below links the substitute to the same demand.
  IF old_line.product_request_item_id IS NOT NULL THEN
    UPDATE public.po_items
    SET product_request_item_id = old_line.product_request_item_id,
        sales_order_id = old_line.sales_order_id,
        project_id = old_line.project_id,
        work_order_id = old_line.work_order_id,
        service_request_id = old_line.service_request_id
    WHERE id = replacement_line.id
    RETURNING * INTO replacement_line;
  END IF;

  INSERT INTO private.po_stock_item_substitutions (
    organization_id, po_item_id, old_item, new_item, changed_by, confirmed_jobs, replacement_item
  ) VALUES (org, old_line.id, to_jsonb(old_line), to_jsonb(received_line), auth.uid(), linked_jobs, to_jsonb(replacement_line));
  IF allocation.po_item_id IS NOT NULL THEN
    UPDATE public.po_line_allocations SET quantity = received
    WHERE po_item_id = old_line.id AND organization_id = org;
    INSERT INTO public.po_line_allocations (
      organization_id, po_item_id, sales_order_id, proposal_line_item_id, product_id, quantity
    ) VALUES (
      org, replacement_line.id, allocation.sales_order_id, allocation.proposal_line_item_id,
      allocation.product_id, replacement_line.quantity
    );
  END IF;

  UPDATE public.po_items SET quantity = received_line.quantity, total_price = received_line.total_price
  WHERE id = old_line.id;

  SELECT sum(total_price) INTO revised_subtotal FROM public.po_items WHERE po_id = po.id AND organization_id = org;
  UPDATE public.purchase_orders
  SET subtotal = revised_subtotal, total = revised_subtotal + coalesce(shipping_cost, 0) + coalesce(tax_amount, 0)
  WHERE id = po.id;
END;
$$;

