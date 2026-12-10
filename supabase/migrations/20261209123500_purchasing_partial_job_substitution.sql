CREATE OR REPLACE FUNCTION public.validate_po_line_allocation()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE po record;
DECLARE so record;
DECLARE proposal_line record;
BEGIN
 -- Serialize allocations competing for either the same PO item or the same demand line.
 PERFORM 1 FROM public.po_items WHERE id=NEW.po_item_id FOR UPDATE;
 PERFORM 1 FROM public.proposal_line_items WHERE id=NEW.proposal_line_item_id FOR UPDATE;
 SELECT i.organization_id,i.product_id,i.quantity,o.document_type,o.status
 INTO po FROM public.po_items i JOIN public.purchase_orders o ON o.id=i.po_id
 WHERE i.id=NEW.po_item_id AND o.organization_id=NEW.organization_id;
 SELECT id,organization_id,proposal_id INTO so FROM public.sales_orders
 WHERE id=NEW.sales_order_id AND organization_id=NEW.organization_id;
 SELECT id,proposal_id,product_id,quantity INTO proposal_line
 FROM public.proposal_line_items WHERE id=NEW.proposal_line_item_id;
 IF po IS NULL OR so IS NULL OR proposal_line IS NULL OR
    po.document_type <> 'po' OR po.status IN ('cancelled','canceled','void') OR
    po.organization_id <> NEW.organization_id OR
    so.proposal_id IS DISTINCT FROM proposal_line.proposal_id OR
    (po.product_id IS DISTINCT FROM NEW.product_id AND NOT EXISTS (
      SELECT 1 FROM private.po_stock_item_substitutions s
      WHERE s.transaction_id = txid_current() AND s.organization_id = NEW.organization_id
        AND s.replacement_item->>'id' = NEW.po_item_id::text
        AND s.replacement_item->>'product_id' = po.product_id::text
        AND s.confirmed_jobs->0->>'sales_order_id' = NEW.sales_order_id::text
        AND s.confirmed_jobs->0->>'line_id' = NEW.proposal_line_item_id::text
        AND (s.replacement_item->>'quantity')::numeric = NEW.quantity
    )) OR
    proposal_line.product_id IS DISTINCT FROM NEW.product_id THEN
  RAISE EXCEPTION 'Invalid tenant, PO, or sales order line allocation';
 END IF;
 IF (SELECT coalesce(sum(quantity),0) FROM public.po_line_allocations
     WHERE po_item_id=NEW.po_item_id AND id<>NEW.id)+NEW.quantity>po.quantity THEN
  RAISE EXCEPTION 'PO line quantity over-allocated';
 END IF;
 IF (SELECT coalesce(sum(a.quantity),0) FROM public.po_line_allocations a
     JOIN public.po_items i ON i.id=a.po_item_id
     JOIN public.purchase_orders p ON p.id=i.po_id
     WHERE a.proposal_line_item_id=NEW.proposal_line_item_id
       AND a.sales_order_id=NEW.sales_order_id AND a.id<>NEW.id
       AND p.status NOT IN ('cancelled','canceled','void'))+NEW.quantity>proposal_line.quantity THEN
  RAISE EXCEPTION 'Sales order line quantity over-allocated';
 END IF;
 RETURN NEW;
END $$;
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
    jsonb_array_length(jobs) <> 1 OR line.product_request_item_id IS NOT NULL OR EXISTS (
      SELECT 1 FROM private.po_stock_item_substitutions s WHERE s.po_item_id = line.id
    )
  ) THEN
    RAISE EXCEPTION 'A partial replacement requires one directly allocated sales order line and the original PO model';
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
    IF jsonb_array_length(linked_jobs) <> 1 OR old_line.product_request_item_id IS NOT NULL OR EXISTS (
      SELECT 1 FROM private.po_stock_item_substitutions s WHERE s.po_item_id = old_line.id
    ) THEN
      RAISE EXCEPTION 'A partial replacement requires one directly allocated sales order line and the original PO model';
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

REVOKE ALL ON FUNCTION public.replace_open_po_item(uuid,uuid,numeric,numeric,uuid,numeric,jsonb,numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.replace_open_po_item(uuid,uuid,numeric,numeric,uuid,numeric,jsonb,numeric) TO authenticated;

CREATE FUNCTION public.get_sales_order_po_split_equipment(p_sales_order_id uuid)
RETURNS TABLE (line_id uuid, equipment text, unit_cost numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT a.proposal_line_item_id,
    concat(old_item.quantity, ' × ', coalesce(nullif(old_item.model_number, ''), old_item.product_name),
      ' / ', replacement.quantity, ' × ', coalesce(nullif(replacement.model_number, ''), replacement.product_name)),
    (old_item.total_price + replacement.total_price) / nullif(old_item.quantity + replacement.quantity, 0)
  FROM private.po_stock_item_substitutions s
  JOIN public.po_items old_item ON old_item.id = s.po_item_id AND old_item.organization_id = s.organization_id
  JOIN public.po_items replacement ON replacement.id = (s.replacement_item->>'id')::uuid
    AND replacement.organization_id = s.organization_id AND replacement.po_id = old_item.po_id
  JOIN public.purchase_orders p ON p.id = old_item.po_id AND p.organization_id = s.organization_id
  JOIN public.po_line_allocations a ON a.po_item_id = old_item.id AND a.organization_id = s.organization_id
  WHERE a.sales_order_id = p_sales_order_id AND s.organization_id = public.get_user_org_id()
    AND p.status NOT IN ('cancelled', 'canceled', 'void') AND s.replacement_item IS NOT NULL;
$$;
REVOKE ALL ON FUNCTION public.get_sales_order_po_split_equipment(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_sales_order_po_split_equipment(uuid) TO authenticated;
