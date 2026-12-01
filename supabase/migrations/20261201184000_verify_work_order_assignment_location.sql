CREATE OR REPLACE FUNCTION public.create_work_order_assignments(p_request_id uuid,p_assignments jsonb,p_service_request_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
DECLARE v_request public.service_requests; v_org uuid:=public.get_user_org_id(); v_entry jsonb; v_task jsonb; v_part jsonb; v_order public.work_orders; v_existing public.work_orders; v_master public.project_tasks; v_result jsonb:='[]'; v_index integer;
BEGIN
 IF auth.uid() IS NULL OR v_org IS NULL OR p_request_id IS NULL THEN RAISE EXCEPTION 'Authentication and retry key required'; END IF;
 IF jsonb_typeof(p_assignments) IS DISTINCT FROM 'array' OR jsonb_array_length(p_assignments)=0 THEN RAISE EXCEPTION 'Assignments required'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(v_org::text||p_request_id::text,0));
 -- A replay returns the original result; it never adds technicians or tasks.
 IF EXISTS(SELECT 1 FROM public.work_orders WHERE organization_id=v_org AND creation_request_id=p_request_id) THEN
  SELECT jsonb_agg(jsonb_build_object('id',id,'work_order_number',work_order_number) ORDER BY creation_sequence) INTO v_result FROM public.work_orders WHERE organization_id=v_org AND creation_request_id=p_request_id;
  RETURN v_result;
 END IF;
 IF p_service_request_id IS NOT NULL THEN
  SELECT * INTO v_request FROM public.service_requests WHERE id=p_service_request_id AND organization_id=v_org AND work_order_id IS NULL AND status NOT IN ('cancelled','closed','completed') FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Service request is missing, closed or already scheduled'; END IF;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_assignments) item WHERE (v_request.contact_id IS NOT NULL AND (item->'work_order'->>'contact_id')::uuid IS DISTINCT FROM v_request.contact_id)
    OR (item->'work_order'->>'contact_id')::uuid IS DISTINCT FROM (p_assignments->0->'work_order'->>'contact_id')::uuid
    OR (v_request.request_type='project' AND (item->'work_order'->>'project_id')::uuid IS DISTINCT FROM v_request.project_id)
    OR (item->'work_order'->>'start_date')::date<nullif(to_jsonb(v_request)->>'earliest_date','')::date) THEN RAISE EXCEPTION 'Keep the request customer/project and schedule on or after its earliest date'; END IF;
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('booking:'||v_org::text||':'||tech,0)) FROM (SELECT DISTINCT value->'work_order'->>'assigned_to' AS tech FROM jsonb_array_elements(p_assignments) ORDER BY tech) locks;
 FOR v_entry IN SELECT value FROM jsonb_array_elements(p_assignments) LOOP
  v_order:=jsonb_populate_record(NULL::public.work_orders,v_entry->'work_order');
  IF v_order.company_id IS DISTINCT FROM v_org OR NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=v_order.assigned_to AND organization_id=v_org AND is_active) THEN RAISE EXCEPTION 'Invalid organization or technician'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.contacts WHERE id=v_order.contact_id AND organization_id=v_org) THEN RAISE EXCEPTION 'Invalid customer'; END IF;
  IF v_order.project_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.projects WHERE id=v_order.project_id AND organization_id=v_org AND contact_id=v_order.contact_id) THEN RAISE EXCEPTION 'Project/customer mismatch'; END IF;
  IF EXISTS (SELECT 1 FROM public.customer_locations l WHERE l.customer_contact_id=v_order.contact_id AND l.is_active) THEN
   IF (v_entry->>'service_location_verified') IS DISTINCT FROM 'true' OR nullif(trim(v_order.service_location_address),'') IS NULL THEN
    RAISE EXCEPTION 'Verify the correct service location before creating the work order';
   END IF;
  END IF;
  IF v_order.customer_location_id IS NOT NULL AND NOT EXISTS (
   SELECT 1 FROM public.customer_locations l WHERE l.id=v_order.customer_location_id AND l.customer_contact_id=v_order.contact_id
  ) THEN RAISE EXCEPTION 'Service location/customer mismatch'; END IF;
  IF p_service_request_id IS NOT NULL AND v_request.contact_id IS NOT NULL AND v_request.request_type='service' AND
   ROW(v_order.customer_location_id,v_order.service_location_address,v_order.service_location_city,v_order.service_location_state,v_order.service_location_zip)
   IS DISTINCT FROM ROW(v_request.customer_location_id,nullif(v_request.job_location_address,''),nullif(v_request.job_location_city,''),nullif(v_request.job_location_state,''),nullif(v_request.job_location_zip,''))
  THEN RAISE EXCEPTION 'Work order must retain the service request location'; END IF;
  -- Remove generated/audit fields; let normal table defaults and triggers run.
  INSERT INTO public.work_orders(company_id,organization_id,contact_id,customer_location_id,project_id,labor_phase_id,labor_category_id,work_order_group_id,title,description,type,is_billable,billable_type,warranty_reference_type,warranty_reference_id,priority,status,assigned_to,start_date,scheduled_date,scheduled_start_time,scheduled_end_time,target_completion_date,estimated_hours,notes,internal_notes,send_appointment_reminder,reminder_email,reminder_sms,customer_contacted,created_by,office_id,is_recurring_parent,recurrence_rule,recurring_subscription_id,work_order_type_id,service_location_address,service_location_city,service_location_state,service_location_zip,address,creation_request_id,creation_sequence)
  VALUES(v_org,v_org,v_order.contact_id,v_order.customer_location_id,v_order.project_id,v_order.labor_phase_id,v_order.labor_category_id,v_order.work_order_group_id,v_order.title,v_order.description,v_order.type,v_order.is_billable,v_order.billable_type,v_order.warranty_reference_type,v_order.warranty_reference_id,v_order.priority,'assigned',v_order.assigned_to,v_order.start_date,v_order.start_date,(v_entry->'work_order'->>'start_time')::time,(v_entry->'work_order'->>'end_time')::time,v_order.target_completion_date,v_order.estimated_hours,v_order.notes,v_order.internal_notes,v_order.send_appointment_reminder,v_order.reminder_email,v_order.reminder_sms,v_order.customer_contacted,auth.uid(),v_order.office_id,v_order.is_recurring_parent,v_order.recurrence_rule,v_order.recurring_subscription_id,v_order.work_order_type_id,v_order.service_location_address,v_order.service_location_city,v_order.service_location_state,v_order.service_location_zip,v_order.address,p_request_id,jsonb_array_length(v_result)) RETURNING * INTO v_existing;
  v_index:=0;
  FOR v_task IN SELECT value FROM jsonb_array_elements(COALESCE(v_entry->'tasks','[]')) LOOP
   IF NULLIF(v_task->>'project_task_id','') IS NOT NULL THEN
    SELECT * INTO v_master FROM public.project_tasks WHERE id=(v_task->>'project_task_id')::uuid AND organization_id=v_org FOR UPDATE;
    IF NOT FOUND OR v_master.project_id IS DISTINCT FROM v_order.project_id OR v_master.status<>'open' THEN RAISE EXCEPTION 'Invalid project task assignment'; END IF;
   ELSE v_master:=NULL; END IF;
   INSERT INTO public.work_order_tasks(work_order_id,organization_id,assigned_to,project_task_id,title,description,estimated_hours,visit_instructions,status,sort_order)
   VALUES(v_existing.id,v_org,v_order.assigned_to,v_master.id,COALESCE(v_master.title,v_task->>'title'),CASE WHEN v_master.id IS NOT NULL THEN v_master.description ELSE v_task->>'description' END,COALESCE((v_task->>'estimated_hours')::numeric,0),v_task->>'visit_instructions','pending',v_index);
   v_index:=v_index+1;
  END LOOP;
  FOR v_part IN SELECT value FROM jsonb_array_elements(COALESCE(v_entry->'parts','[]')) LOOP
   INSERT INTO public.service_parts_used(work_order_id,organization_id,product_id,part_name,part_sku,quantity,unit_cost,unit_price,is_warranty)
   VALUES(v_existing.id,v_org,(v_part->>'product_id')::uuid,v_part->>'part_name',v_part->>'part_sku',(v_part->>'quantity')::numeric,(v_part->>'unit_cost')::numeric,(v_part->>'unit_price')::numeric,false);
  END LOOP;
  IF v_existing.is_recurring_parent AND v_existing.recurrence_rule IS NOT NULL THEN PERFORM public.generate_recurring_work_orders(v_existing.id); END IF;
  v_result:=v_result||jsonb_build_array(jsonb_build_object('id',v_existing.id,'work_order_number',v_existing.work_order_number));
 END LOOP;
 IF p_service_request_id IS NOT NULL THEN
  UPDATE public.service_requests SET contact_id=coalesce(contact_id,v_order.contact_id),status='scheduled',work_order_id=(v_result->0->>'id')::uuid,updated_at=now() WHERE id=p_service_request_id AND organization_id=v_org AND (contact_id IS NULL OR contact_id=v_order.contact_id) AND work_order_id IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Service request already scheduled or belongs to another customer'; END IF;
 END IF;
 RETURN v_result;
END; $$;
REVOKE ALL ON FUNCTION public.create_work_order_assignments(uuid,jsonb,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.create_work_order_assignments(uuid,jsonb,uuid) TO authenticated;
