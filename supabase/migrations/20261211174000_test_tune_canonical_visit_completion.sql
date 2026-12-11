BEGIN;
CREATE OR REPLACE FUNCTION private.finish_support_visit_request()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s public.service_requests; primary_order public.work_orders;
BEGIN
 IF NEW.status IS NOT DISTINCT FROM OLD.status OR NEW.status NOT IN ('completed','cancelled','in_progress') THEN RETURN NEW; END IF;
 IF NEW.status='completed' THEN
 UPDATE public.project_tasks t SET status='completed',progress_status='completed',completed_at=now()
 FROM public.projects p WHERE p.id=t.project_id AND p.organization_id=t.organization_id AND p.contact_id=NEW.contact_id
 AND t.organization_id=NEW.organization_id AND t.is_test_and_tune AND t.status='open'
 AND EXISTS(SELECT 1 FROM public.work_order_tasks a WHERE a.work_order_id=NEW.id AND a.project_task_id=t.id AND a.organization_id=t.organization_id AND a.status='completed')
 AND NOT EXISTS(SELECT 1 FROM public.work_order_tasks a JOIN public.work_orders w ON w.id=a.work_order_id WHERE a.project_task_id=t.id AND w.organization_id=t.organization_id AND w.contact_id=NEW.contact_id AND w.status NOT IN ('completed','cancelled'));
 UPDATE public.punchlist_tasks l SET status='completed',completed_at=t.completed_at,completed_by_customer=false,updated_at=now()
 FROM public.project_tasks t WHERE t.legacy_punchlist_id=l.id AND t.organization_id=l.organization_id AND l.organization_id=NEW.organization_id AND l.contact_id=NEW.contact_id AND t.status='completed' AND l.status<>'completed'
 AND EXISTS(SELECT 1 FROM public.work_order_tasks a WHERE a.work_order_id=NEW.id AND a.project_task_id=t.id AND a.organization_id=t.organization_id AND a.status='completed');
 END IF;
 FOR s IN SELECT r.* FROM public.service_requests r JOIN public.work_orders w ON w.id=r.work_order_id
 WHERE r.organization_id=NEW.organization_id AND r.contact_id=NEW.contact_id AND w.organization_id=r.organization_id AND w.contact_id=r.contact_id
 AND (w.id=NEW.id OR (w.creation_request_id IS NOT NULL AND w.creation_request_id=NEW.creation_request_id))
 AND r.status NOT IN ('closed','cancelled')
 AND (r.source_type IN ('customer_portal','punchlist') OR EXISTS(SELECT 1 FROM public.project_punchlist_requests pr WHERE pr.request_id=r.id AND pr.organization_id=r.organization_id)) LOOP
 SELECT * INTO primary_order FROM public.work_orders WHERE id=s.work_order_id;
 IF NOT EXISTS(SELECT 1 FROM public.work_orders w WHERE (w.id=primary_order.id OR (primary_order.creation_request_id IS NOT NULL AND w.creation_request_id=primary_order.creation_request_id))
 AND w.organization_id=s.organization_id AND w.contact_id=s.contact_id AND w.status NOT IN ('completed','cancelled')) THEN
 UPDATE public.service_requests SET status=CASE WHEN EXISTS(SELECT 1 FROM public.work_orders w WHERE (w.id=primary_order.id OR (primary_order.creation_request_id IS NOT NULL AND w.creation_request_id=primary_order.creation_request_id)) AND w.organization_id=s.organization_id AND w.contact_id=s.contact_id AND w.status='completed') THEN 'closed' ELSE 'cancelled' END WHERE id=s.id;
 ELSIF NEW.status='in_progress' THEN UPDATE public.service_requests SET status='in_progress' WHERE id=s.id; END IF;
 END LOOP;
 RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION private.finish_support_visit_request() FROM PUBLIC,anon,authenticated;
COMMIT;
