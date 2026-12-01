-- Conservative removal: retain all historical records until hard-delete dependency audit is complete.
CREATE OR REPLACE FUNCTION public.remove_work_order_from_schedule(p_work_order_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
DECLARE w public.work_orders; v_org uuid:=public.get_user_org_id();
BEGIN
 IF auth.uid() IS NULL OR v_org IS NULL OR NOT EXISTS (SELECT 1 FROM public.profiles WHERE id=auth.uid() AND organization_id=v_org AND is_active AND role::text IN ('admin','manager','finance')) THEN RAISE EXCEPTION 'Work order removal permission required'; END IF;
 SELECT * INTO w FROM public.work_orders WHERE id=p_work_order_id AND organization_id=v_org FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Work order not found'; END IF;
 IF w.is_recurring_parent OR w.recurrence_parent_id IS NOT NULL THEN RAISE EXCEPTION 'Recurring visits require series-aware removal'; END IF;
 IF EXISTS (SELECT 1 FROM public.time_entries WHERE work_order_id=w.id AND clock_out IS NULL) THEN RAISE EXCEPTION 'Clock out active technicians before removing this visit'; END IF;
 IF w.status='completed' OR w.is_archived OR EXISTS (SELECT 1 FROM public.work_order_invoice_links WHERE work_order_id=w.id) THEN RAISE EXCEPTION 'Completed or invoiced visits must retain their current history'; END IF;
 UPDATE public.work_orders SET status='cancelled' WHERE id=w.id AND organization_id=v_org;
END $$;
REVOKE ALL ON FUNCTION public.remove_work_order_from_schedule(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.remove_work_order_from_schedule(uuid) TO authenticated;
NOTIFY pgrst,'reload schema';
