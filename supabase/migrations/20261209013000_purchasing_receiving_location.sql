ALTER TABLE public.purchase_receipt_batches
 ADD COLUMN warehouse_id uuid REFERENCES public.warehouses(id);

CREATE FUNCTION public.receive_purchase_document(p_po_id uuid,p_lines jsonb,p_retry uuid,p_warehouse_id uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=public.get_user_org_id(); po public.purchase_orders; line public.po_items; payload jsonb; qty numeric; previous numeric; location_id uuid;
BEGIN
 IF NOT public.can_manage_purchasing() THEN RAISE EXCEPTION 'Purchasing permission required'; END IF;
 SELECT * INTO po FROM public.purchase_orders WHERE id=p_po_id AND organization_id=org FOR UPDATE;
 IF NOT FOUND OR po.document_type<>'po' OR po.status NOT IN('submitted','sent','partial','received') THEN RAISE EXCEPTION 'Only issued purchase orders can be received'; END IF;
 IF p_retry IS NULL OR jsonb_array_length(p_lines)=0 THEN RAISE EXCEPTION 'Enter quantities to receive'; END IF;
 IF EXISTS(SELECT 1 FROM public.purchase_receipt_batches WHERE id=p_retry AND organization_id=org AND po_id=po.id) THEN RETURN; END IF;
 location_id:=coalesce(p_warehouse_id,po.warehouse_id);
 IF NOT EXISTS(SELECT 1 FROM public.warehouses WHERE id=location_id AND organization_id=org) THEN
  RAISE EXCEPTION 'Invalid receiving location';
 END IF;
 INSERT INTO public.purchase_receipt_batches(id,organization_id,po_id,created_by,warehouse_id) VALUES(p_retry,org,po.id,auth.uid(),location_id);
 IF (SELECT count(DISTINCT x->>'id') FROM jsonb_array_elements(p_lines) x)<>jsonb_array_length(p_lines) THEN RAISE EXCEPTION 'Duplicate receipt lines'; END IF;
 FOR payload IN SELECT * FROM jsonb_array_elements(p_lines) ORDER BY (value->>'id') LOOP
  SELECT * INTO line FROM public.po_items WHERE id=(payload->>'id')::uuid AND po_id=po.id AND organization_id=org FOR UPDATE;
  qty:=(payload->>'quantity')::numeric;
  IF NOT FOUND OR qty IS NULL OR qty<=0 OR qty<>trunc(qty) OR coalesce(line.quantity_received,0)+qty>line.quantity THEN RAISE EXCEPTION 'Invalid receipt quantity for the job line'; END IF;
  UPDATE public.po_items SET quantity_received=coalesce(quantity_received,0)+qty,received_at=now() WHERE id=line.id;
  INSERT INTO public.purchase_receipt_lines(batch_id,po_item_id,quantity) VALUES(p_retry,line.id,qty);
  IF line.product_id IS NOT NULL THEN
   PERFORM pg_advisory_xact_lock(hashtextextended(line.product_id::text||location_id::text,0));
   SELECT quantity_on_hand INTO previous FROM public.product_inventory WHERE product_id=line.product_id AND warehouse_id=location_id FOR UPDATE;
   previous:=coalesce(previous,0);
   INSERT INTO public.product_inventory(organization_id,product_id,warehouse_id,quantity_on_hand,quantity_reserved) VALUES(org,line.product_id,location_id,qty,0)
   ON CONFLICT(product_id,warehouse_id) DO UPDATE SET quantity_on_hand=public.product_inventory.quantity_on_hand+qty;
   INSERT INTO public.stock_movements(organization_id,product_id,warehouse_id,movement_type,quantity,quantity_before,quantity_after,reference_type,reference_id,notes,created_by) VALUES(org,line.product_id,location_id,'purchase',qty,previous,previous+qty,'purchase_order',po.id,coalesce(line.job_reference,'Stock')||' · '||po.po_number,auth.uid());
  END IF;
  UPDATE public.product_request_items SET ordered_status=CASE WHEN coalesce(line.quantity_received,0)+qty>=line.quantity THEN 'received' ELSE 'ordered' END WHERE id=line.product_request_item_id;
 END LOOP;
 UPDATE public.purchase_orders SET status=CASE WHEN EXISTS(SELECT 1 FROM public.po_items WHERE po_id=po.id AND coalesce(quantity_received,0)<quantity) THEN 'partial' ELSE 'received' END,received_date=CASE WHEN NOT EXISTS(SELECT 1 FROM public.po_items WHERE po_id=po.id AND coalesce(quantity_received,0)<quantity) THEN current_date ELSE null END WHERE id=po.id;
 UPDATE public.product_requests r SET status='received' WHERE EXISTS(SELECT 1 FROM public.product_request_items i WHERE i.request_id=r.id AND i.purchase_order_id=po.id) AND NOT EXISTS(SELECT 1 FROM public.product_request_items i WHERE i.request_id=r.id AND coalesce(i.ordered_status,'')<>'received');
END $$;
REVOKE ALL ON FUNCTION public.receive_purchase_document(uuid,jsonb,uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.receive_purchase_document(uuid,jsonb,uuid,uuid) TO authenticated;

-- Preserve callers that receive at the original PO destination.
CREATE OR REPLACE FUNCTION public.receive_purchase_document(p_po_id uuid,p_lines jsonb,p_retry uuid)
RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT public.receive_purchase_document(p_po_id,p_lines,p_retry,NULL::uuid);
$$;
