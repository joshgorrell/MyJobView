-- Persist recurrence exceptions so deleted appointments cannot be regenerated.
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
 IF parent.recurrence_rule ? 'stop_before' THEN horizon:=least(horizon,(parent.recurrence_rule->>'stop_before')::date-1); END IF;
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
   IF NOT EXISTS(SELECT 1 FROM public.work_orders WHERE recurrence_parent_id=parent.id AND scheduled_date=cursor_date) AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements_text(coalesce(rule->'excluded_dates','[]'::jsonb)) d WHERE d=cursor_date::text) THEN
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
