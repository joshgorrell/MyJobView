ALTER TABLE private.po_stock_item_substitutions
  ADD COLUMN confirmed_jobs jsonb NOT NULL DEFAULT '[]'::jsonb;

-- Keep the approved commercial line as the demand source and the PO as the
-- fulfillment source. A substitution does not reprice the customer contract.
CREATE FUNCTION private.po_item_replacement_jobs(line public.po_items)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  jobs jsonb;
  quantity_linked numeric;
  all_lines_replaceable boolean;
BEGIN
  SELECT jsonb_agg(jsonb_build_object(
    'sales_order_id', so.id, 'order_number', so.order_number,
    'line_id', li.id, 'quantity', a.quantity,
    'current_unit_cost', CASE WHEN EXISTS (
      SELECT 1 FROM private.po_stock_item_substitutions s
      WHERE s.po_item_id = line.id AND s.organization_id = line.organization_id
    ) THEN line.unit_price ELSE li.cost END
  ) ORDER BY so.id, li.id), sum(a.quantity), bool_and(
    a.quantity = li.quantity AND so.status NOT IN ('complete', 'closed', 'cancelled', 'canceled', 'void')
    AND NOT coalesce(li.is_hidden, false)
    AND li.proposal_id = so.proposal_id
  )
  INTO jobs, quantity_linked, all_lines_replaceable
  FROM public.po_line_allocations a
  JOIN public.sales_orders so ON so.id = a.sales_order_id AND so.organization_id = a.organization_id
  JOIN public.proposal_line_items li ON li.id = a.proposal_line_item_id AND li.organization_id = a.organization_id
  WHERE a.po_item_id = line.id AND a.organization_id = line.organization_id;

  IF jobs IS NULL THEN
    IF line.product_request_item_id IS NOT NULL OR line.sales_order_id IS NOT NULL
       OR line.project_id IS NOT NULL OR line.work_order_id IS NOT NULL
       OR line.service_request_id IS NOT NULL OR coalesce(line.job_reference, 'Stock') NOT IN ('Stock', '')
       OR EXISTS (SELECT 1 FROM public.po_line_allocations WHERE po_item_id = line.id) THEN
      RAISE EXCEPTION 'This line has no complete sales order allocation';
    END IF;
    RETURN '[]'::jsonb;
  END IF;

  IF quantity_linked <> line.quantity OR all_lines_replaceable IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'This replacement requires full quantities on open sales order lines';
  END IF;
  RETURN jobs;
END;
$$;

CREATE FUNCTION public.preview_po_item_replacement(p_po_item_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  line public.po_items%ROWTYPE;
BEGIN
  IF public.get_user_org_id() IS NULL OR NOT coalesce(public.can_manage_purchasing(), false) THEN
    RAISE EXCEPTION 'Purchasing permission required';
  END IF;
  SELECT i.* INTO line FROM public.po_items i JOIN public.purchase_orders p ON p.id = i.po_id
  WHERE i.id = p_po_item_id AND i.organization_id = public.get_user_org_id()
    AND p.organization_id = i.organization_id AND p.document_type = 'po'
    AND p.status IN ('draft', 'submitted', 'sent', 'partial');
  IF NOT FOUND OR coalesce(line.quantity_received, 0) <> 0 THEN
    RAISE EXCEPTION 'Select an unreceived line on an open purchase order';
  END IF;
  RETURN private.po_item_replacement_jobs(line);
END;
$$;

CREATE OR REPLACE FUNCTION public.protect_allocated_po_line_identity()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.po_line_allocations WHERE po_item_id = OLD.id)
     AND (NEW.product_id IS DISTINCT FROM OLD.product_id
          OR NEW.po_id IS DISTINCT FROM OLD.po_id
          OR NEW.organization_id IS DISTINCT FROM OLD.organization_id)
     AND NOT EXISTS (
       SELECT 1 FROM private.po_stock_item_substitutions s
       WHERE s.po_item_id = OLD.id AND s.transaction_id = txid_current()
         AND s.old_item = to_jsonb(OLD) AND s.new_item = to_jsonb(NEW)
     ) THEN
    RAISE EXCEPTION 'Cannot change product, PO, or tenant of allocated equipment';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.replace_unreceived_po_item(
  p_po_item_id uuid,
  p_expected_product_id uuid,
  p_expected_unit_cost numeric,
  p_expected_quantity numeric,
  p_replacement_id uuid,
  p_unit_cost numeric,
  p_confirmed_jobs jsonb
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
BEGIN
  IF org IS NULL OR NOT coalesce(public.can_manage_purchasing(), false) THEN
    RAISE EXCEPTION 'Purchasing permission required';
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
     OR coalesce(old_line.quantity_received, 0) <> 0 THEN
    RAISE EXCEPTION 'This line changed or has a receipt. Reload the purchase order.';
  END IF;
  PERFORM 1 FROM public.proposal_line_items li
  JOIN public.po_line_allocations a ON a.proposal_line_item_id = li.id
  WHERE a.po_item_id = old_line.id
  ORDER BY li.id FOR UPDATE OF li;

  linked_jobs := private.po_item_replacement_jobs(old_line);
  IF linked_jobs IS DISTINCT FROM coalesce(p_confirmed_jobs, '[]'::jsonb) THEN
    RAISE EXCEPTION 'Sales order allocations or costs changed. Review the replacement again.';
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
  INSERT INTO private.po_stock_item_substitutions (organization_id, po_item_id, old_item, new_item, changed_by, confirmed_jobs)
  VALUES (org, old_line.id, to_jsonb(old_line), to_jsonb(new_line), auth.uid(), linked_jobs);

  UPDATE public.po_items
  SET product_id = new_line.product_id, product_name = new_line.product_name,
      model_number = new_line.model_number, unit_price = new_line.unit_price, total_price = new_line.total_price
  WHERE id = old_line.id;

  SELECT sum(total_price) INTO revised_subtotal FROM public.po_items WHERE po_id = po.id AND organization_id = org;
  UPDATE public.purchase_orders
  SET subtotal = revised_subtotal, total = revised_subtotal + coalesce(shipping_cost, 0) + coalesce(tax_amount, 0)
  WHERE id = po.id;
END;
$$;

CREATE OR REPLACE FUNCTION public.replace_unreceived_po_stock_item(
  p_po_item_id uuid, p_expected_product_id uuid, p_expected_unit_cost numeric,
  p_expected_quantity numeric, p_replacement_id uuid, p_unit_cost numeric
)
RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path = ''
AS $$
  SELECT public.replace_unreceived_po_item(p_po_item_id, p_expected_product_id,
    p_expected_unit_cost, p_expected_quantity, p_replacement_id, p_unit_cost, '[]'::jsonb);
$$;

CREATE FUNCTION public.get_sales_order_po_replacements(p_sales_order_id uuid)
RETURNS TABLE (line_id uuid, product_id uuid, product_name text, model_number text, unit_cost numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT a.proposal_line_item_id, i.product_id, i.product_name, i.model_number, i.unit_price
  FROM public.po_line_allocations a
  JOIN public.sales_orders so ON so.id = a.sales_order_id AND so.organization_id = a.organization_id
  JOIN public.po_items i ON i.id = a.po_item_id AND i.organization_id = a.organization_id
  JOIN public.purchase_orders p ON p.id = i.po_id AND p.organization_id = a.organization_id
  JOIN public.proposal_line_items li ON li.id = a.proposal_line_item_id
    AND li.organization_id = a.organization_id AND li.proposal_id = so.proposal_id
  WHERE a.sales_order_id = p_sales_order_id AND a.organization_id = public.get_user_org_id()
    AND p.document_type = 'po' AND p.status NOT IN ('cancelled', 'canceled', 'void')
    AND a.quantity = li.quantity
    AND EXISTS (SELECT 1 FROM private.po_stock_item_substitutions s WHERE s.po_item_id = i.id
      AND s.organization_id = a.organization_id AND s.new_item->>'product_id' = i.product_id::text);
$$;

REVOKE ALL ON FUNCTION private.po_item_replacement_jobs(public.po_items) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.preview_po_item_replacement(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.replace_unreceived_po_item(uuid,uuid,numeric,numeric,uuid,numeric,jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_sales_order_po_replacements(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.preview_po_item_replacement(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.replace_unreceived_po_item(uuid,uuid,numeric,numeric,uuid,numeric,jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_sales_order_po_replacements(uuid) TO authenticated;
