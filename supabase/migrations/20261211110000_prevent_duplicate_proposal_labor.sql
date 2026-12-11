-- Keep the existing pricing trigger; prevent double-counting on changed draft
-- pricing inputs sent by older clients. Do not rewrite historical offers.
CREATE OR REPLACE FUNCTION public.auto_compute_line_item_totals()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND private.is_proposal_internal_line_edit(to_jsonb(OLD),to_jsonb(NEW))
    AND (NEW.is_customer_supplied IS NOT TRUE OR coalesce(NEW.cost,0)=0) THEN RETURN NEW; END IF;
  -- If customer-supplied, force only material pricing to zero; labor stays editable
  IF NEW.is_customer_supplied = true THEN
    NEW.unit_price  := 0;
    NEW.line_total  := 0;
    NEW.cost        := 0;
    -- Still compute labor_total if labor fields are set
    IF NEW.labor_hours IS NOT NULL AND NEW.labor_hours > 0
       AND NEW.labor_rate IS NOT NULL AND NEW.labor_rate > 0
    THEN
      NEW.labor_total := NEW.labor_hours * COALESCE(NEW.quantity, 1) * NEW.labor_rate;
    END IF;
    RETURN NEW;
  END IF;

  -- Auto-compute line_total if unit_price is set but line_total is missing/zero
  IF NEW.unit_price IS NOT NULL AND NEW.unit_price > 0
     AND NEW.quantity IS NOT NULL AND NEW.quantity > 0
     AND (NEW.line_total IS NULL OR NEW.line_total = 0)
  THEN
    NEW.line_total := NEW.quantity * NEW.unit_price;
  END IF;

  -- Auto-compute labor_total if labor_hours and labor_rate are set but labor_total is missing/zero
  IF NEW.labor_hours IS NOT NULL AND NEW.labor_hours > 0
     AND NEW.labor_rate IS NOT NULL AND NEW.labor_rate > 0
     AND (NEW.labor_total IS NULL OR NEW.labor_total = 0)
  THEN
    NEW.labor_total := NEW.labor_hours * COALESCE(NEW.quantity, 1) * NEW.labor_rate;
  END IF;

  -- Older compact-builder clients sometimes send installed price as line_total.
  -- Recognize only that exact signature on a changed draft pricing row, never
  -- reinterpret existing locked/accepted prices or an internal-only edit.
  IF TG_OP = 'UPDATE'
     AND (NEW.quantity, NEW.unit_price, NEW.line_total, NEW.labor_hours, NEW.labor_rate)
       IS DISTINCT FROM (OLD.quantity, OLD.unit_price, OLD.line_total, OLD.labor_hours, OLD.labor_rate)
     AND coalesce(NEW.item_type, 'part') <> 'labor'
     AND NEW.quantity > 0 AND NEW.unit_price >= 0
     AND NEW.labor_hours > 0 AND NEW.labor_rate > 0
     AND round(NEW.line_total, 2) = round(NEW.quantity * NEW.unit_price + NEW.quantity * NEW.labor_hours * NEW.labor_rate, 2)
     AND EXISTS (SELECT 1 FROM public.proposals p WHERE p.id = NEW.proposal_id
       AND p.status IN ('designing','ready_to_submit') AND p.is_locked IS NOT TRUE
       AND p.is_portal_visible IS NOT TRUE)
  THEN
    NEW.line_total := round(NEW.quantity * NEW.unit_price, 2);
  END IF;

  RETURN NEW;
END;
$$;

-- Repair only unpublished, unlocked draft equipment rows matching the precise
-- historical compact-builder error. Never modify a published snapshot, accepted
-- sales order, custom amount, labor-only row, or customer-supplied material.
-- Existing line-item triggers recalculate the affected draft's totals.
UPDATE public.proposal_line_items i
SET line_total = round(i.quantity * i.unit_price, 2)
FROM public.proposals p
WHERE p.id = i.proposal_id
  AND p.status IN ('designing','ready_to_submit')
  AND p.is_locked IS NOT TRUE AND p.is_portal_visible IS NOT TRUE
  AND i.product_id IS NOT NULL
  AND coalesce(i.item_type, 'material') IN ('material','part')
  AND i.is_customer_supplied IS NOT TRUE
  AND i.quantity > 0 AND i.unit_price > 0
  AND i.labor_hours > 0 AND i.labor_rate > 0
  AND round(i.labor_total, 2) = round(i.quantity * i.labor_hours * i.labor_rate, 2)
  AND round(i.line_total, 2) = round(i.quantity * i.unit_price + i.labor_total, 2);
NOTIFY pgrst, 'reload schema';
