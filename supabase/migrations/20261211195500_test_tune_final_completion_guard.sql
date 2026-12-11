BEGIN;
-- Resolve only canonical Test & Tune assignments; ordinary tasks retain their guard.
CREATE OR REPLACE FUNCTION public.require_visit_task_outcomes()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NEW.status='completed' AND OLD.status IS DISTINCT FROM 'completed' THEN
  PERFORM pg_advisory_xact_lock(hashtextextended('punchlist-visit:'||coalesce(NEW.creation_request_id::text,NEW.id::text),0));
  UPDATE public.work_order_tasks a SET status='completed'
  FROM public.project_tasks t JOIN public.projects p ON p.id=t.project_id AND p.organization_id=t.organization_id
  WHERE a.work_order_id=NEW.id AND a.organization_id=NEW.organization_id AND a.project_task_id=t.id
  AND t.organization_id=NEW.organization_id AND p.contact_id=NEW.contact_id
  AND t.is_test_and_tune AND t.status IN ('open','completed') AND a.status IN ('pending','in_progress');
  IF EXISTS(SELECT 1 FROM public.work_order_tasks WHERE work_order_id=NEW.id AND status IN ('pending','in_progress')) THEN
   RAISE EXCEPTION 'Record an outcome for every assigned task: complete, partial, or blocked';
  END IF;
 END IF;
 RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION public.require_visit_task_outcomes() FROM PUBLIC,anon,authenticated;
-- Explicit request closure resolves linked Test & Tune tasks, except recorded follow-up.
CREATE OR REPLACE FUNCTION private.complete_test_tune_request_items()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NEW.status IS DISTINCT FROM 'closed' OR OLD.status IS NOT DISTINCT FROM NEW.status THEN RETURN NEW; END IF;
 UPDATE public.project_tasks t SET status='completed',progress_status='completed',completed_at=now()
 FROM public.projects p
 WHERE p.id=t.project_id AND p.organization_id=t.organization_id AND p.contact_id=NEW.contact_id
 AND t.organization_id=NEW.organization_id AND t.is_test_and_tune AND t.status='open'
 AND EXISTS (SELECT 1 FROM public.project_punchlist_requests r WHERE r.request_id=NEW.id AND r.task_id=t.id AND r.organization_id=t.organization_id)
 AND NOT EXISTS (SELECT 1 FROM public.work_order_tasks a JOIN public.work_orders w ON w.id=a.work_order_id
 WHERE a.project_task_id=t.id AND w.organization_id=t.organization_id AND w.contact_id=NEW.contact_id
 AND (w.status NOT IN ('completed','cancelled') OR a.status IN ('partial','blocked','cancelled')));
 UPDATE public.punchlist_tasks l SET status='completed',completed_at=now(),completed_by_customer=false,
 completed_by=(SELECT id FROM public.profiles WHERE id=auth.uid() AND organization_id=NEW.organization_id),updated_at=now()
 WHERE l.organization_id=NEW.organization_id AND l.contact_id=NEW.contact_id AND l.status<>'completed'
 AND (l.service_request_id=NEW.id OR EXISTS (SELECT 1 FROM public.project_tasks t JOIN public.project_punchlist_requests r ON r.task_id=t.id
 WHERE t.legacy_punchlist_id=l.id AND t.organization_id=l.organization_id AND r.organization_id=l.organization_id AND r.request_id=NEW.id AND t.status='completed'))
 AND NOT EXISTS (SELECT 1 FROM public.work_order_punchlist_items a JOIN public.work_orders w ON w.id=a.work_order_id
 WHERE a.punchlist_task_id=l.id AND a.organization_id=l.organization_id AND w.organization_id=l.organization_id AND w.contact_id=l.contact_id
 AND (w.status NOT IN ('completed','cancelled') OR a.visit_result='unfinished'));
 UPDATE public.project_tasks t SET status='completed',progress_status='completed',completed_at=l.completed_at
 FROM public.punchlist_tasks l WHERE t.legacy_punchlist_id=l.id AND t.organization_id=l.organization_id
 AND l.organization_id=NEW.organization_id AND l.contact_id=NEW.contact_id AND l.service_request_id=NEW.id
 AND l.status='completed' AND t.status='open';
 RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION private.complete_test_tune_request_items() FROM PUBLIC,anon,authenticated;

COMMIT;
