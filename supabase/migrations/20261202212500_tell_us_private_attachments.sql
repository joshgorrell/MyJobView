-- Store validated attachments atomically with the private report.
alter table public.tell_us_submissions add column attachments jsonb not null default '[]'::jsonb
 check (jsonb_typeof(attachments) = 'array' and jsonb_array_length(attachments) <= 5);
create function public.tell_us_enqueue_with_attachments(
 p_user_id uuid,p_organization_id uuid,p_request_key uuid,p_feedback_type text,
 p_message text,p_page_path text,p_attachments jsonb
) returns uuid language plpgsql security invoker set search_path = '' as $$
declare v_id uuid;
begin
 if p_attachments is null or jsonb_typeof(p_attachments) <> 'array' or octet_length(p_attachments::text)>28000000 then
 raise exception 'Invalid attachments'; end if;
 insert into public.tell_us_submissions(user_id,organization_id,request_key,feedback_type,message,page_path,attachments,investigation_deadline)
 values(p_user_id,p_organization_id,p_request_key,p_feedback_type,p_message,p_page_path,p_attachments,now()+interval '15 minutes')
 on conflict(user_id,request_key) do nothing returning id into v_id;
 if v_id is null then
 select id into strict v_id from public.tell_us_submissions where user_id=p_user_id and request_key=p_request_key
 and organization_id is not distinct from p_organization_id and feedback_type=p_feedback_type and message=p_message and attachments=p_attachments;
 end if;
 return v_id;
end;
$$;
revoke all on function public.tell_us_enqueue_with_attachments(uuid,uuid,uuid,text,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.tell_us_enqueue_with_attachments(uuid,uuid,uuid,text,text,text,jsonb) to service_role;
