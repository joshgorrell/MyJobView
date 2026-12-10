ALTER TABLE public.purchase_orders
  ADD COLUMN archived_at timestamptz,
  ADD COLUMN archived_by uuid REFERENCES public.profiles(id);

CREATE FUNCTION private.validate_purchase_order_archive()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.archived_at IS NOT DISTINCT FROM OLD.archived_at
       AND NEW.archived_by IS NOT DISTINCT FROM OLD.archived_by
       AND (OLD.archived_at IS NULL OR NEW.status IS NOT DISTINCT FROM OLD.status) THEN
      RETURN NEW;
    END IF;
    IF OLD.archived_at IS NOT NULL THEN
      RAISE EXCEPTION 'Archived purchase orders cannot be reopened';
    END IF;
  END IF;

  IF NEW.archived_at IS NOT NULL OR NEW.archived_by IS NOT NULL THEN
    IF TG_OP = 'INSERT' OR NEW.document_type <> 'po'
       OR NEW.status IS DISTINCT FROM 'received'
       OR NOT EXISTS (SELECT 1 FROM public.po_items WHERE po_id = NEW.id)
       OR EXISTS (
         SELECT 1 FROM public.po_items
         WHERE po_id = NEW.id AND coalesce(quantity_received, 0) <> quantity
       ) THEN
      RAISE EXCEPTION 'Receive every line in full before archiving this purchase order';
    END IF;
    IF NEW.organization_id IS DISTINCT FROM public.get_user_org_id()
       OR NOT coalesce(public.can_manage_purchasing(), false) THEN
      RAISE EXCEPTION 'Purchasing permission required';
    END IF;
    NEW.archived_at := now();
    NEW.archived_by := auth.uid();
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER validate_purchase_order_archive
BEFORE INSERT OR UPDATE OF archived_at, archived_by, status ON public.purchase_orders
FOR EACH ROW EXECUTE FUNCTION private.validate_purchase_order_archive();

-- Lock the parent before accepting additional lines or changing receipt quantities.
-- This serializes these writes with closeout and preserves the archived record.
CREATE FUNCTION private.protect_archived_purchase_order_lines()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE archive_time timestamptz;
BEGIN
  SELECT archived_at INTO archive_time
  FROM public.purchase_orders WHERE id = NEW.po_id FOR UPDATE;
  IF archive_time IS NOT NULL THEN
    RAISE EXCEPTION 'Archived purchase order lines cannot be changed';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER protect_archived_purchase_order_lines
BEFORE INSERT OR UPDATE OF quantity_received ON public.po_items
FOR EACH ROW EXECUTE FUNCTION private.protect_archived_purchase_order_lines();

REVOKE ALL ON FUNCTION private.validate_purchase_order_archive() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.protect_archived_purchase_order_lines() FROM PUBLIC, anon, authenticated;
