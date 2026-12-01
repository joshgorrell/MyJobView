-- Reject deletion of any visit with actual activity, even through direct table access.
CREATE OR REPLACE FUNCTION public.guard_work_order_delete()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 IF OLD.status NOT IN ('pending','assigned','cancelled') OR coalesce(OLD.is_archived,false)
 OR EXISTS (SELECT 1 FROM public.work_order_invoice_links WHERE work_order_id=OLD.id)
 OR EXISTS (SELECT 1 FROM public.service_billing_queue WHERE work_order_id=OLD.id)
 OR EXISTS (SELECT 1 FROM public.time_entries WHERE work_order_id=OLD.id)
 OR EXISTS (SELECT 1 FROM public.work_order_materials WHERE work_order_id=OLD.id)
 OR EXISTS (SELECT 1 FROM public.service_parts_used WHERE work_order_id=OLD.id)
 OR EXISTS (SELECT 1 FROM public.job_photos WHERE work_order_id=OLD.id)
 OR EXISTS (SELECT 1 FROM public.job_completions WHERE work_order_id=OLD.id)
 OR EXISTS (SELECT 1 FROM public.product_requests WHERE work_order_id=OLD.id)
 OR EXISTS (SELECT 1 FROM public.work_order_tasks WHERE work_order_id=OLD.id AND status IS DISTINCT FROM 'pending')
 OR nullif(btrim(OLD.notes),'') IS NOT NULL
 THEN RAISE EXCEPTION 'Work order has activity or billing history. Archive it instead.'; END IF;
 IF coalesce(OLD.is_recurring_parent,false) OR OLD.recurrence_parent_id IS NOT NULL THEN
 RAISE EXCEPTION 'Recurring visits require series-aware deletion'; END IF;
 IF EXISTS (SELECT 1 FROM public.service_requests WHERE work_order_id=OLD.id) THEN
 RAISE EXCEPTION 'Linked service requests require scheduling-aware deletion'; END IF;
 RETURN OLD;
END $$;
REVOKE ALL ON FUNCTION public.guard_work_order_delete() FROM PUBLIC,anon,authenticated;
DROP TRIGGER IF EXISTS guard_work_order_delete ON public.work_orders;
CREATE TRIGGER guard_work_order_delete BEFORE DELETE ON public.work_orders FOR EACH ROW EXECUTE FUNCTION public.guard_work_order_delete();
CREATE OR REPLACE FUNCTION public.remove_work_order_from_schedule(p_work_order_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
DECLARE v_org uuid:=public.get_user_org_id(); w public.work_orders; replacement uuid;
BEGIN
 IF auth.uid() IS NULL OR v_org IS NULL OR NOT EXISTS (SELECT 1 FROM public.profiles WHERE id=auth.uid() AND organization_id=v_org AND is_active AND role::text IN ('admin','manager','finance')) THEN RAISE EXCEPTION 'Work order deletion permission required'; END IF;
 SELECT * INTO w FROM public.work_orders WHERE id=p_work_order_id AND organization_id=v_org FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Work order not found'; END IF;
 IF w.work_order_group_id IS NOT NULL THEN
 SELECT id INTO replacement FROM public.work_orders WHERE organization_id=v_org AND work_order_group_id=w.work_order_group_id AND id<>w.id AND status NOT IN ('cancelled','completed') AND NOT coalesce(is_archived,false) AND contact_id IS NOT DISTINCT FROM w.contact_id AND customer_location_id IS NOT DISTINCT FROM w.customer_location_id AND service_location_address IS NOT DISTINCT FROM w.service_location_address AND service_location_city IS NOT DISTINCT FROM w.service_location_city AND service_location_state IS NOT DISTINCT FROM w.service_location_state AND service_location_zip IS NOT DISTINCT FROM w.service_location_zip ORDER BY id LIMIT 1 FOR UPDATE;
 END IF;
 UPDATE public.service_requests SET work_order_id=replacement,status=CASE WHEN replacement IS NULL THEN 'pending' ELSE 'scheduled' END,updated_at=now() WHERE organization_id=v_org AND work_order_id=w.id AND status='scheduled';
 DELETE FROM public.work_orders WHERE id=p_work_order_id AND organization_id=v_org;
 IF NOT FOUND THEN RAISE EXCEPTION 'Work order not found or deletion not permitted'; END IF;
END $$;
REVOKE ALL ON FUNCTION public.remove_work_order_from_schedule(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.remove_work_order_from_schedule(uuid) TO authenticated;
NOTIFY pgrst,'reload schema';

CREATE OR REPLACE FUNCTION public.can_delete_unused_work_order(p_work_order_id uuid)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE w public.work_orders;
BEGIN
 IF auth.uid() IS NULL OR NOT EXISTS (SELECT 1 FROM public.profiles WHERE id=auth.uid() AND organization_id=public.get_user_org_id() AND is_active AND role::text IN ('admin','manager','finance')) THEN RETURN false; END IF;
 SELECT * INTO w FROM public.work_orders WHERE id=p_work_order_id AND organization_id=public.get_user_org_id();
 IF NOT FOUND THEN RETURN false; END IF;
 RETURN NOT (w.status NOT IN ('pending','assigned','cancelled') OR coalesce(w.is_archived,false)
 OR EXISTS (SELECT 1 FROM public.work_order_invoice_links WHERE work_order_id=w.id)
 OR EXISTS (SELECT 1 FROM public.service_billing_queue WHERE work_order_id=w.id)
 OR EXISTS (SELECT 1 FROM public.time_entries WHERE work_order_id=w.id)
 OR EXISTS (SELECT 1 FROM public.work_order_materials WHERE work_order_id=w.id)
 OR EXISTS (SELECT 1 FROM public.service_parts_used WHERE work_order_id=w.id)
 OR EXISTS (SELECT 1 FROM public.job_photos WHERE work_order_id=w.id)
 OR EXISTS (SELECT 1 FROM public.job_completions WHERE work_order_id=w.id)
 OR EXISTS (SELECT 1 FROM public.product_requests WHERE work_order_id=w.id)
 OR EXISTS (SELECT 1 FROM public.work_order_tasks WHERE work_order_id=w.id AND status IS DISTINCT FROM 'pending')
 OR nullif(btrim(w.notes),'') IS NOT NULL
) AND NOT coalesce(w.is_recurring_parent,false) AND w.recurrence_parent_id IS NULL;
END $$;
REVOKE ALL ON FUNCTION public.can_delete_unused_work_order(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.can_delete_unused_work_order(uuid) TO authenticated;
NOTIFY pgrst,'reload schema';
