-- Existing visits retain their saved address when copied, split or repeated.
DROP FUNCTION IF EXISTS public.create_combined_work_orders(uuid,uuid[],uuid[],date,time,time,numeric,text,text);
CREATE OR REPLACE FUNCTION public.create_combined_work_orders(p_request_id uuid,p_service_request_ids uuid[],p_tech_ids uuid[],p_date date,p_start time,p_end time,p_estimated_hours numeric,p_description text,p_internal_notes text DEFAULT NULL,p_service_location_verified boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
DECLARE sr public.service_requests; v_org uuid:=public.get_user_org_id(); result jsonb; orders jsonb; group_id uuid:=gen_random_uuid();
BEGIN
 IF auth.uid() IS NULL OR p_request_id IS NULL OR v_org IS NULL THEN RAISE EXCEPTION 'Authentication and retry key required'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(v_org::text||p_request_id::text,0));
 SELECT jsonb_agg(jsonb_build_object('id',id,'work_order_number',work_order_number) ORDER BY creation_sequence) INTO result FROM public.work_orders WHERE organization_id=v_org AND creation_request_id=p_request_id;
 IF result IS NOT NULL THEN RETURN result; END IF;
 IF coalesce(cardinality(p_service_request_ids),0)=0 OR coalesce(cardinality(p_tech_ids),0)=0 OR nullif(btrim(p_description),'') IS NULL OR coalesce(p_estimated_hours,0)<=0 THEN RAISE EXCEPTION 'Select requests, technicians, description and positive estimated hours'; END IF;
 PERFORM id FROM public.service_requests WHERE id=ANY(p_service_request_ids) AND organization_id=v_org ORDER BY id FOR UPDATE;
 IF (SELECT count(*) FROM public.service_requests WHERE id=ANY(p_service_request_ids) AND organization_id=v_org AND work_order_id IS NULL AND status NOT IN ('cancelled','closed','completed')) <> cardinality(p_service_request_ids) THEN RAISE EXCEPTION 'Requests are missing, closed or already scheduled'; END IF;
 SELECT * INTO sr FROM public.service_requests WHERE id=p_service_request_ids[1] AND organization_id=v_org;
 IF sr.contact_id IS NULL OR EXISTS(SELECT 1 FROM public.service_requests WHERE id=ANY(p_service_request_ids) AND (contact_id IS DISTINCT FROM sr.contact_id OR project_id IS DISTINCT FROM sr.project_id OR billable_type IS DISTINCT FROM sr.billable_type OR customer_location_id IS DISTINCT FROM sr.customer_location_id OR lower(btrim(coalesce(job_location_address,'')))<>lower(btrim(coalesce(sr.job_location_address,''))) OR lower(btrim(coalesce(job_location_city,'')))<>lower(btrim(coalesce(sr.job_location_city,''))) OR lower(btrim(coalesce(job_location_state,'')))<>lower(btrim(coalesce(sr.job_location_state,''))) OR lower(btrim(coalesce(job_location_zip,'')))<>lower(btrim(coalesce(sr.job_location_zip,''))))) THEN RAISE EXCEPTION 'Combine requests for the same customer, project, billing type and location'; END IF;
 IF NOT coalesce(p_service_location_verified,false) OR nullif(btrim(sr.job_location_address),'') IS NULL THEN RAISE EXCEPTION 'Verify the correct service address'; END IF;
 IF EXISTS(SELECT 1 FROM public.service_requests r WHERE id=ANY(p_service_request_ids) AND nullif(to_jsonb(r)->>'earliest_date','')::date>p_date) THEN RAISE EXCEPTION 'Booking is before a request’s earliest date'; END IF;
 SELECT jsonb_agg(jsonb_build_object('service_location_verified',p_service_location_verified,'work_order',jsonb_build_object('company_id',v_org,'assigned_to',tech,'contact_id',sr.contact_id,'customer_location_id',sr.customer_location_id,'project_id',sr.project_id,'type',CASE WHEN sr.project_id IS NULL THEN 'service' ELSE 'project' END,'title','Service: '||left(p_description,60),'description',p_description,'priority',CASE WHEN sr.priority='emergency' THEN 'urgent' WHEN sr.priority='urgent' THEN 'high' ELSE 'medium' END,'start_date',p_date,'start_time',p_start,'end_time',p_end,'estimated_hours',p_estimated_hours,'internal_notes',p_internal_notes,'customer_contacted',true,'billable_type',sr.billable_type,'is_billable',sr.billable_type='billable','work_order_group_id',group_id,'service_location_address',sr.job_location_address,'service_location_city',sr.job_location_city,'service_location_state',sr.job_location_state,'service_location_zip',sr.job_location_zip,'address',sr.job_location_address))) INTO orders FROM (SELECT DISTINCT unnest(p_tech_ids) tech ORDER BY tech) ids;
 result:=public.create_work_order_assignments(p_request_id,orders,NULL);
 UPDATE public.service_requests SET status='scheduled',work_order_id=(result->0->>'id')::uuid,updated_at=now() WHERE id=ANY(p_service_request_ids) AND organization_id=v_org;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.create_combined_work_orders(uuid,uuid[],uuid[],date,time,time,numeric,text,text,boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.create_combined_work_orders(uuid,uuid[],uuid[],date,time,time,numeric,text,text,boolean) TO authenticated;

DROP FUNCTION IF EXISTS public.create_scheduled_work_order_copy(uuid,uuid,uuid,date,time,time);
CREATE OR REPLACE FUNCTION public.create_scheduled_work_order_copy(p_source_id uuid,p_request_id uuid,p_tech_id uuid,p_date date,p_start time,p_end time,p_estimated_hours numeric DEFAULT NULL,p_description text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
DECLARE source public.work_orders; group_id uuid; result jsonb; tasks jsonb;
BEGIN
 IF auth.uid() IS NULL OR p_request_id IS NULL THEN RAISE EXCEPTION 'Authentication and retry key required'; END IF;
 SELECT * INTO source FROM public.work_orders WHERE id=p_source_id AND organization_id=public.get_user_org_id() FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Source work order not found'; END IF;
 IF p_estimated_hours IS NOT NULL AND p_estimated_hours<=0 THEN RAISE EXCEPTION 'Estimated hours must be positive'; END IF;
 SELECT jsonb_agg(jsonb_build_object('project_task_id',t.project_task_id,'title',t.title,'description',t.description,'estimated_hours',t.estimated_hours,'visit_instructions',t.visit_instructions) ORDER BY t.sort_order)
 INTO tasks FROM public.work_order_tasks t LEFT JOIN public.project_tasks pt ON pt.id=t.project_task_id
 WHERE t.work_order_id=source.id AND t.status<>'completed' AND (t.project_task_id IS NULL OR pt.status='open');
 group_id:=coalesce(source.work_order_group_id,gen_random_uuid());
 result:=public.create_work_order_assignments(p_request_id,jsonb_build_array(jsonb_build_object('service_location_verified',true,'work_order',to_jsonb(source)||jsonb_build_object('company_id',source.organization_id,'estimated_hours',coalesce(p_estimated_hours,source.estimated_hours),'description',coalesce(p_description,source.description),'assigned_to',p_tech_id,'start_date',p_date,'start_time',p_start,'end_time',p_end,'work_order_group_id',group_id,'is_recurring_parent',false,'recurrence_rule',NULL),'tasks',coalesce(tasks,'[]'))),NULL);
 UPDATE public.work_orders SET work_order_group_id=group_id WHERE id=source.id;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.create_scheduled_work_order_copy(uuid,uuid,uuid,date,time,time,numeric,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.create_scheduled_work_order_copy(uuid,uuid,uuid,date,time,time,numeric,text) TO authenticated;

CREATE OR REPLACE FUNCTION public.split_scheduled_work_order(p_source_id uuid,p_request_id uuid,p_split_type text,p_reason text,p_parts jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
DECLARE source public.work_orders; split_id uuid; result jsonb; orders jsonb; part jsonb; pos integer:=0;
BEGIN
 IF auth.uid() IS NULL OR p_request_id IS NULL THEN RAISE EXCEPTION 'Authentication and retry key required'; END IF;
 SELECT * INTO source FROM public.work_orders WHERE id=p_source_id AND organization_id=public.get_user_org_id() FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Source work order not found'; END IF;
 SELECT jsonb_agg(jsonb_build_object('id',id,'work_order_number',work_order_number) ORDER BY creation_sequence) INTO result FROM public.work_orders WHERE organization_id=source.organization_id AND creation_request_id=p_request_id;
 IF result IS NOT NULL THEN RETURN result; END IF;
 IF source.status IN ('completed','cancelled','archived','split') OR source.is_archived OR EXISTS(SELECT 1 FROM public.job_splits WHERE parent_work_order_id=source.id) THEN RAISE EXCEPTION 'This work order cannot be split again'; END IF;
 IF jsonb_typeof(p_parts) IS DISTINCT FROM 'array' OR jsonb_array_length(p_parts)<2 OR jsonb_array_length(p_parts)>50 THEN RAISE EXCEPTION 'A split needs 2–50 fully scheduled parts'; END IF;
 INSERT INTO public.job_splits(parent_work_order_id,split_type,split_reason,total_parts,created_by) VALUES(source.id,p_split_type,p_reason,jsonb_array_length(p_parts),auth.uid()) RETURNING id INTO split_id;
 orders:='[]';
 FOR part IN SELECT value FROM jsonb_array_elements(p_parts) LOOP
  pos:=pos+1;
  IF nullif(btrim(part->>'description'),'') IS NULL OR coalesce((part->>'estimated_hours')::numeric,0)<=0 THEN RAISE EXCEPTION 'Every split part needs a description and positive estimated hours'; END IF;
  orders:=orders||jsonb_build_array(jsonb_build_object('service_location_verified',true,'work_order',to_jsonb(source)||jsonb_build_object('company_id',source.organization_id,'title',source.title||' (Part '||pos||'/'||jsonb_array_length(p_parts)||')','description',part->>'description','assigned_to',part->>'assigned_to','start_date',part->>'date','start_time',part->>'start','end_time',part->>'end','estimated_hours',part->>'estimated_hours','work_order_group_id',split_id,'is_recurring_parent',false,'recurrence_rule',NULL)));
 END LOOP;
 -- Cancel the original booking inside this transaction, freeing its slot for children.
 -- Notes, tasks, time, parts, photos and billing history remain on the original.
 UPDATE public.work_orders SET status='cancelled',notes=concat_ws(E'\n',notes,'Split into '||jsonb_array_length(p_parts)||' scheduled parts. '||coalesce(p_reason,'')) WHERE id=source.id;
 result:=public.create_work_order_assignments(p_request_id,orders,NULL);
 pos:=0;
 FOR part IN SELECT value FROM jsonb_array_elements(p_parts) LOOP
  UPDATE public.work_orders SET is_split_part=true,parent_split_id=split_id WHERE id=(result->pos->>'id')::uuid;
  INSERT INTO public.job_split_parts(job_split_id,work_order_id,part_number,assigned_to,scheduled_date,description,estimated_hours,status)
  VALUES(split_id,(result->pos->>'id')::uuid,pos+1,(part->>'assigned_to')::uuid,(part->>'date')::date,part->>'description',(part->>'estimated_hours')::numeric,'assigned');
  pos:=pos+1;
 END LOOP;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.split_scheduled_work_order(uuid,uuid,text,text,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.split_scheduled_work_order(uuid,uuid,text,text,jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.generate_recurring_work_orders(parent_work_order_id uuid,generate_until date DEFAULT NULL)
RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
DECLARE parent public.work_orders; rule jsonb; horizon date; cursor_date date; step integer; freq text; generated integer:=0; occurrence integer:=0; max_count integer; due boolean; child jsonb; tasks jsonb;
BEGIN
 SELECT * INTO parent FROM public.work_orders WHERE id=parent_work_order_id AND organization_id=public.get_user_org_id() AND is_recurring_parent FOR UPDATE;
 IF auth.uid() IS NULL OR NOT FOUND THEN RAISE EXCEPTION 'Recurring parent not found in your organization'; END IF;
 IF parent.scheduled_date IS NULL OR parent.scheduled_start_time IS NULL OR parent.scheduled_end_time IS NULL THEN RAISE EXCEPTION 'Schedule the recurring parent first'; END IF;
 rule:=parent.recurrence_rule; freq:=rule->>'frequency'; step:=coalesce((rule->>'interval')::integer,1); max_count:=(rule->>'occurrences')::integer;
 IF freq NOT IN ('daily','weekly','monthly','yearly') OR freq IS NULL OR step<1 OR step>365 OR max_count<1 OR max_count>500 THEN RAISE EXCEPTION 'Invalid recurrence rule'; END IF;
 IF (rule->>'day_of_month')::integer NOT BETWEEN 1 AND 31 OR EXISTS(SELECT 1 FROM jsonb_array_elements_text(coalesce(rule->'days_of_week','[]')) d WHERE d::integer NOT BETWEEN 0 AND 6) THEN RAISE EXCEPTION 'Invalid recurrence day'; END IF;
 horizon:=coalesce((rule->>'end_date')::date,generate_until,(parent.scheduled_date+interval '1 year')::date);
 IF horizon>parent.scheduled_date+interval '5 years' THEN RAISE EXCEPTION 'Recurring bookings may extend at most five years'; END IF;
 SELECT jsonb_agg(jsonb_build_object('project_task_id',t.project_task_id,'title',t.title,'description',t.description,'estimated_hours',t.estimated_hours,'visit_instructions',t.visit_instructions) ORDER BY t.sort_order) INTO tasks
 FROM public.work_order_tasks t LEFT JOIN public.project_tasks pt ON pt.id=t.project_task_id WHERE t.work_order_id=parent.id AND t.status<>'completed' AND (t.project_task_id IS NULL OR pt.status='open');
 cursor_date:=parent.scheduled_date+1;
 WHILE cursor_date<=horizon AND (max_count IS NULL OR occurrence<max_count) LOOP
  due:=CASE freq
   WHEN 'daily' THEN (cursor_date-parent.scheduled_date)%step=0
   WHEN 'weekly' THEN ((date_trunc('week',cursor_date)::date-date_trunc('week',parent.scheduled_date)::date)/7)%step=0
    AND CASE WHEN jsonb_array_length(coalesce(rule->'days_of_week','[]'))>0 THEN EXISTS(SELECT 1 FROM jsonb_array_elements_text(rule->'days_of_week') d WHERE d::integer=extract(dow FROM cursor_date)::integer) ELSE extract(dow FROM cursor_date)=extract(dow FROM parent.scheduled_date) END
   WHEN 'monthly' THEN ((extract(year FROM cursor_date)::int-extract(year FROM parent.scheduled_date)::int)*12+extract(month FROM cursor_date)::int-extract(month FROM parent.scheduled_date)::int)%step=0
    AND extract(day FROM cursor_date)=least(coalesce((rule->>'day_of_month')::int,extract(day FROM parent.scheduled_date)::int),extract(day FROM date_trunc('month',cursor_date)+interval '1 month - 1 day')::int)
   WHEN 'yearly' THEN (extract(year FROM cursor_date)::int-extract(year FROM parent.scheduled_date)::int)%step=0 AND extract(month FROM cursor_date)=extract(month FROM parent.scheduled_date)
    AND extract(day FROM cursor_date)=least(extract(day FROM parent.scheduled_date)::int,extract(day FROM date_trunc('month',cursor_date)+interval '1 month - 1 day')::int)
  END;
  IF due THEN
   occurrence:=occurrence+1;
   IF occurrence>500 THEN RAISE EXCEPTION 'Limit recurring bookings to 500 occurrences'; END IF;
   IF NOT EXISTS(SELECT 1 FROM public.work_orders WHERE recurrence_parent_id=parent.id AND scheduled_date=cursor_date) THEN
    child:=public.create_work_order_assignments(gen_random_uuid(),jsonb_build_array(jsonb_build_object('service_location_verified',true,'work_order',to_jsonb(parent)||jsonb_build_object('company_id',parent.organization_id,'start_date',cursor_date,'start_time',parent.scheduled_start_time,'end_time',parent.scheduled_end_time,'is_recurring_parent',false,'recurrence_rule',NULL),'tasks',coalesce(tasks,'[]'))),NULL);
    UPDATE public.work_orders SET recurrence_parent_id=parent.id WHERE id=(child->0->>'id')::uuid;
    generated:=generated+1;
   END IF;
  END IF;
  cursor_date:=cursor_date+1;
 END LOOP;
 RETURN generated;
END $$;
REVOKE ALL ON FUNCTION public.generate_recurring_work_orders(uuid,date) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.generate_recurring_work_orders(uuid,date) TO authenticated;
NOTIFY pgrst,'reload schema';
