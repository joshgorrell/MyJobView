-- Private AI-first intake. Existing receipt RPC remains untouched until cutover.
alter table public.tell_us_submissions add column investigation_deadline timestamptz;
alter table public.tell_us_submissions add column outcome_text text;
alter table public.tell_us_submissions add column investigation_token uuid;
alter table public.tell_us_submissions add column investigation_lease_until timestamptz;
create index tell_us_investigation_pending_idx on public.tell_us_submissions(investigation_deadline)
where investigation_deadline is not null and outcome_text is null;
create function public.tell_us_enqueue_investigation(
 p_user_id uuid, p_organization_id uuid, p_request_key uuid,
 p_feedback_type text, p_message text, p_page_path text
) returns uuid language plpgsql security invoker set search_path = '' as $$
declare v_id uuid;
begin
 insert into public.tell_us_submissions(user_id,organization_id,request_key,feedback_type,message,page_path,investigation_deadline)
 values(p_user_id,p_organization_id,p_request_key,p_feedback_type,p_message,p_page_path,now()+interval '15 minutes')
 on conflict(user_id,request_key) do nothing returning id into v_id;
 if v_id is null then
  select id into strict v_id from public.tell_us_submissions where user_id=p_user_id and request_key=p_request_key;
 end if;
 return v_id;
end;
$$;
create function public.tell_us_claim_investigation()
returns setof public.tell_us_submissions language sql security invoker set search_path = '' as $$
 with candidate as (
 select id from public.tell_us_submissions where investigation_deadline > now() and outcome_text is null
 and (investigation_lease_until is null or investigation_lease_until <= now())
 order by investigation_deadline limit 1 for update skip locked
 )
 update public.tell_us_submissions s set status='investigating', investigation_token=gen_random_uuid(),
 investigation_lease_until=now()+interval '2 minutes' from candidate c where s.id=c.id returning s.*;
$$;
create function public.tell_us_finish_investigation(p_id uuid,p_token uuid,p_outcome text)
returns boolean language plpgsql security invoker set search_path = '' as $$
begin
 if p_outcome is null or char_length(btrim(p_outcome)) not between 1 and 6000 then return false; end if;
 update public.tell_us_submissions set outcome_text=p_outcome,status='admin_review',
 investigation_token=null,investigation_lease_until=null
 where id=p_id and investigation_token=p_token and investigation_lease_until>now()
 and investigation_deadline>now() and outcome_text is null;
 if not found then return false; end if;
 insert into public.tell_us_notification_outbox(submission_id,event_key) values(p_id,'outcome')
 on conflict(submission_id,event_key) do nothing;
 return true;
end;
$$;
create function public.tell_us_expire_investigations()
returns integer language plpgsql security invoker set search_path = '' as $$
declare n integer;
begin
 with expired as (
 update public.tell_us_submissions set outcome_text='AI investigation deadline exceeded. Admin review required.',
 status='failed',investigation_token=null,investigation_lease_until=null
 where investigation_deadline<=now() and outcome_text is null returning id
 )
 insert into public.tell_us_notification_outbox(submission_id,event_key)
 select id,'outcome' from expired on conflict(submission_id,event_key) do nothing;
 get diagnostics n = row_count;
 return n;
end;
$$;
revoke all on function public.tell_us_enqueue_investigation(uuid,uuid,uuid,text,text,text), public.tell_us_claim_investigation(), public.tell_us_finish_investigation(uuid,uuid,text), public.tell_us_expire_investigations() from public,anon,authenticated;
grant execute on function public.tell_us_enqueue_investigation(uuid,uuid,uuid,text,text,text), public.tell_us_claim_investigation(), public.tell_us_finish_investigation(uuid,uuid,text), public.tell_us_expire_investigations() to service_role;
