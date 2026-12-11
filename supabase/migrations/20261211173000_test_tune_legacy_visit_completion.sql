-- #2048: remove duplicate legacy visit closeout, retaining explicit follow-up.
BEGIN;
CREATE OR REPLACE FUNCTION private.require_punchlist_visit_outcomes()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NEW.status IN ('completed','cancelled') AND NEW.status IS DISTINCT FROM OLD.status THEN
  PERFORM pg_advisory_xact_lock(hashtextextended('punchlist-visit:'||coalesce(NEW.creation_request_id::text,NEW.id::text),0));
 END IF;
 IF NEW.status='completed' AND OLD.status IS DISTINCT FROM 'completed' THEN
  UPDATE public.punchlist_tasks t SET status='completed',completed_at=now(),
    completed_by=(SELECT id FROM public.profiles WHERE id=auth.uid() AND organization_id=NEW.organization_id),
    completed_by_customer=false,updated_at=now()
  WHERE t.organization_id=NEW.organization_id AND t.contact_id=NEW.contact_id
    AND t.status<>'completed'
    AND EXISTS (SELECT 1 FROM public.work_order_punchlist_items a
      WHERE a.work_order_id=NEW.id AND a.punchlist_task_id=t.id AND a.organization_id=t.organization_id
        AND a.visit_result IS DISTINCT FROM 'unfinished')
    AND NOT EXISTS (SELECT 1 FROM public.work_order_punchlist_items a JOIN public.work_orders w ON w.id=a.work_order_id
      WHERE a.punchlist_task_id=t.id AND a.organization_id=t.organization_id AND w.organization_id=t.organization_id
        AND w.contact_id=t.contact_id AND w.id<>NEW.id AND w.status NOT IN ('completed','cancelled'));
  -- Existing bidirectional synchronization skips nested triggers; update canonical rows explicitly.
  UPDATE public.project_tasks p SET status='completed',progress_status='completed',completed_at=t.completed_at
  FROM public.punchlist_tasks t
  WHERE p.legacy_punchlist_id=t.id AND p.organization_id=t.organization_id
    AND t.organization_id=NEW.organization_id AND t.contact_id=NEW.contact_id
    AND t.status='completed' AND p.status<>'completed'
    AND EXISTS (SELECT 1 FROM public.work_order_punchlist_items a WHERE a.work_order_id=NEW.id
      AND a.punchlist_task_id=t.id AND a.organization_id=t.organization_id);
 END IF;
 RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION private.require_punchlist_visit_outcomes() FROM PUBLIC,anon,authenticated;
COMMIT;
