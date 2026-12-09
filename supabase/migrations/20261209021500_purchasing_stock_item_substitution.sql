CREATE TABLE private.po_stock_item_substitutions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  po_item_id uuid NOT NULL,
  old_item jsonb NOT NULL,
  new_item jsonb NOT NULL,
  changed_by uuid NOT NULL REFERENCES public.profiles(id),
  changed_at timestamptz NOT NULL DEFAULT now(),
  transaction_id bigint NOT NULL DEFAULT txid_current()
);
CREATE INDEX po_stock_item_substitutions_line_idx
  ON private.po_stock_item_substitutions (po_item_id, transaction_id);
REVOKE ALL ON private.po_stock_item_substitutions FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.prevent_issued_po_line_rewrite()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE parent_status text;
DECLARE parent_type text;
BEGIN
  SELECT status, document_type INTO parent_status, parent_type
  FROM public.purchase_orders WHERE id = OLD.po_id;
  IF parent_type = 'po' AND parent_status NOT IN ('draft') THEN
    IF TG_OP = 'DELETE' THEN
      RAISE EXCEPTION 'Issued purchase order lines cannot be deleted'
        USING ERRCODE = '23514';
    END IF;
    IF NEW.product_id IS DISTINCT FROM OLD.product_id
       OR NEW.product_name IS DISTINCT FROM OLD.product_name
       OR NEW.model_number IS DISTINCT FROM OLD.model_number
       OR NEW.po_id IS DISTINCT FROM OLD.po_id
       OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
       OR NEW.quantity IS DISTINCT FROM OLD.quantity
       OR NEW.unit_price IS DISTINCT FROM OLD.unit_price
       OR NEW.total_price IS DISTINCT FROM OLD.total_price THEN
      IF EXISTS (
        SELECT 1 FROM private.po_stock_item_substitutions s
        WHERE s.po_item_id = OLD.id
          AND s.transaction_id = txid_current()
          AND s.old_item = to_jsonb(OLD)
          AND s.new_item = to_jsonb(NEW)
      ) THEN
        RETURN NEW;
      END IF;
      RAISE EXCEPTION 'Issued purchase order lines are historical snapshots'
        USING ERRCODE = '23514';
    END IF;
  ELSIF TG_OP = 'UPDATE' AND
      (NEW.po_id IS DISTINCT FROM OLD.po_id OR
       NEW.organization_id IS DISTINCT FROM OLD.organization_id) THEN
    RAISE EXCEPTION 'Purchase order lines cannot be moved between orders or tenants'
      USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;


CREATE FUNCTION public.replace_unreceived_po_stock_item(
  p_po_item_id uuid,
  p_expected_product_id uuid,
  p_expected_unit_cost numeric,
  p_expected_quantity numeric,
  p_replacement_id uuid,
  p_unit_cost numeric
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
  IF old_line.product_request_item_id IS NOT NULL OR old_line.sales_order_id IS NOT NULL
     OR old_line.project_id IS NOT NULL OR old_line.work_order_id IS NOT NULL
     OR old_line.service_request_id IS NOT NULL
     OR coalesce(old_line.job_reference, 'Stock') NOT IN ('Stock', '')
     OR EXISTS (SELECT 1 FROM public.po_line_allocations WHERE po_item_id = old_line.id) THEN
    RAISE EXCEPTION 'This line is linked to a job or request';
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
  INSERT INTO private.po_stock_item_substitutions (organization_id, po_item_id, old_item, new_item, changed_by)
  VALUES (org, old_line.id, to_jsonb(old_line), to_jsonb(new_line), auth.uid());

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
REVOKE ALL ON FUNCTION public.replace_unreceived_po_stock_item(uuid,uuid,numeric,numeric,uuid,numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.replace_unreceived_po_stock_item(uuid,uuid,numeric,numeric,uuid,numeric) TO authenticated;
