-- Archive is a visibility change, not a billing or completion event.
CREATE OR REPLACE FUNCTION public.archive_work_order(p_work_order_id uuid,p_user_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE org uuid:=public.get_user_org_id();
BEGIN
 IF auth.uid() IS NULL OR p_user_id IS DISTINCT FROM auth.uid() OR org IS NULL OR NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=auth.uid() AND organization_id=org AND is_active AND role::text IN ('admin','manager','finance')) THEN RAISE EXCEPTION 'Archive permission required'; END IF;
 PERFORM id FROM public.work_orders WHERE id=p_work_order_id AND organization_id=org FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Work order not found'; END IF;
 IF EXISTS(SELECT 1 FROM public.time_entries WHERE work_order_id=p_work_order_id AND clock_out IS NULL AND coalesce(status,'draft') NOT IN ('rejected','cancelled')) THEN RAISE EXCEPTION 'Clock out technicians before archiving'; END IF;
 UPDATE public.work_orders SET is_archived=true,archived_at=now(),archived_by=auth.uid() WHERE id=p_work_order_id AND organization_id=org AND NOT coalesce(is_archived,false);
END $$;
CREATE OR REPLACE FUNCTION public.unarchive_work_order(p_work_order_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE org uuid:=public.get_user_org_id();
BEGIN
 IF auth.uid() IS NULL OR org IS NULL OR NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=auth.uid() AND organization_id=org AND is_active AND role::text IN ('admin','manager','finance')) THEN RAISE EXCEPTION 'Archive permission required'; END IF;
 UPDATE public.work_orders SET is_archived=false,archived_at=NULL,archived_by=NULL WHERE id=p_work_order_id AND organization_id=org;
 IF NOT FOUND THEN RAISE EXCEPTION 'Work order not found'; END IF;
END $$;
REVOKE ALL ON FUNCTION public.archive_work_order(uuid,uuid),public.unarchive_work_order(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.archive_work_order(uuid,uuid),public.unarchive_work_order(uuid) TO authenticated;
COMMENT ON COLUMN public.work_orders.is_archived IS 'Hidden from active work queues; preserves actual completion and billing history.';
NOTIFY pgrst,'reload schema';
