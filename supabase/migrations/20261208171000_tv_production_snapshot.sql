-- Read-only display projection. The browser supplies its local day, never a dealer or office ID.
create function public.tv_production_snapshot(p_token text, p_day date)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  org uuid;
  utc_day date := (now() at time zone 'UTC')::date;
  snapshot jsonb;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then
    raise exception 'Display unavailable' using errcode = '42501';
  end if;

  select d.organization_id into org
  from public.tv_displays d
  where d.token_hash = sha256(convert_to(p_token, 'UTF8'))
    and d.enabled and d.revoked_at is null and d.channel = 'production'
    and coalesce(d.last_seen_at, d.paired_at) > now() - interval '365 days';
  if org is null then raise exception 'Display unavailable' using errcode = '42501'; end if;
  if p_day is null or p_day not between utc_day - 1 and utc_day + 1 then
    raise exception 'Display date outside the supported range' using errcode = '22023';
  end if;

  with work as (
    select id, work_order_number, status, assigned_to_name, needs_info, coalesce(scheduled_date, start_date) as work_day,
           coalesce(needs_info or lower(status) = 'blocked', false) as blocked,
           coalesce(lower(status) in ('completed', 'complete', 'closed'), false) as done
    from public.work_orders
    where organization_id = org and coalesce(scheduled_date, start_date) in (p_day, p_day - 1)
      and status not in ('cancelled', 'archived')
  ), ordered_work as (
    select *, row_number() over (
      partition by work_day
      order by case when work_day = p_day then blocked::int else (not done)::int end desc,
               case when work_day = p_day then (not done)::int else blocked::int end desc,
               work_order_number, id
    ) as position
    from work
  ), techs as (
    select distinct on (entry.technician_id)
      entry.technician_id as id, concat_ws(' ', profile.first_name, profile.last_name) as name,
      entry.clock_in, assigned.work_order_number,
      case when assigned.work_order_number is null then 'available'
           when assigned.status = 'traveling' then 'traveling' else 'on_job' end as status
    from public.daily_clock_entries entry
    join public.profiles profile on profile.id = entry.technician_id and profile.organization_id = org
    left join lateral (
      select wo.work_order_number, wo.status
      from public.work_orders wo
      where wo.organization_id = org and wo.assigned_to = entry.technician_id
        and wo.status in ('in_progress', 'traveling', 'on_site')
      order by wo.updated_at desc, wo.id limit 1
    ) assigned on true
    where entry.organization_id = org and entry.clock_out is null
    order by entry.technician_id, entry.clock_in, entry.id
  ), requests as (
    select r.id, r.created_at, r.status, r.work_order_id, r.customer_name, r.job_description, r.updated_at
    from public.service_requests r
    where r.organization_id = org
      and r.status in ('open', 'pending', 'pending_customer', 'needs_more_info', 'scheduled', 'dispatched', 'in_progress')
  ), recent_requests as (
    select id, created_at, status, work_order_id is not null as has_work_order, customer_name,
           left(job_description, 512) as job_description,
           row_number() over (order by updated_at desc, id) as position
    from requests order by position limit 7
  ), punch as (
    select p.id, p.created_at from public.punchlist_tasks p
    where p.organization_id = org and p.status in ('pending', 'submitted', 'in_progress')
  ), recent_punch as (
    select * from punch order by created_at, id limit 7
  ), drafts as (
    select t.id, t.created_at, p.project_number as "projectNumber"
    from public.project_tasks t
    join public.projects p on p.id = t.project_id and p.organization_id = org
    join public.contacts c on c.id = p.contact_id and c.organization_id = org
    where t.organization_id = org and t.is_test_and_tune and t.customer_draft_removed_at is null
      and p.substantial_completion_date <= current_date and t.source = 'customer' and t.status = 'open'
      and not exists (
        select 1 from public.project_punchlist_requests link
        join public.service_requests r on r.id = link.request_id and r.organization_id = org
        where link.task_id = t.id and link.organization_id = org
      )
  ), recent_drafts as (
    select * from drafts order by created_at desc, id limit 7
  )
  select jsonb_build_object(
    'dealerName', o.name, 'dealerLogo', o.logo_url,
    'techs', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name,
      'clockInTime', clock_in, 'status', status, 'currentJob', work_order_number) order by clock_in, id)
      from techs), '[]'::jsonb),
    'today', coalesce((select jsonb_agg(to_jsonb(w) - array['work_day','blocked','done','position'] order by position)
      from ordered_work w where work_day = p_day and position <= 7), '[]'::jsonb),
    'yesterday', coalesce((select jsonb_agg(to_jsonb(w) - array['work_day','blocked','done','position'] order by position)
      from ordered_work w where work_day = p_day - 1 and position <= 7), '[]'::jsonb),
    'service', coalesce((select jsonb_agg(to_jsonb(r) - 'position' order by position) from recent_requests r), '[]'::jsonb),
    'punch', coalesce((select jsonb_agg(to_jsonb(p) order by created_at,id) from recent_punch p), '[]'::jsonb),
    'customerDrafts', coalesce((select jsonb_agg(to_jsonb(d) order by created_at desc,id) from recent_drafts d), '[]'::jsonb),
    'currentCount', (select count(*) from work where work_day = p_day),
    'previousCount', (select count(*) from work where work_day = p_day - 1),
    'incompleteYesterday', (select count(*) from work where work_day = p_day - 1 and not done),
    'serviceCount', (select count(*) from requests),
    'punchCount', (select count(*) from punch),
    'draftCount', (select count(*) from drafts),
    'averageWait', (select avg(extract(epoch from (r.first_scheduled_at - r.created_at)) / 60)
      from public.service_requests r
      where r.organization_id = org and (r.request_type is null or r.request_type = 'service')
        and r.first_scheduled_at between now() - interval '30 days' and now()
        and r.first_scheduled_at >= r.created_at),
    'partialFailure', false
  ) into snapshot
  from public.organizations o where o.id = org;
  return snapshot;
end;
$$;

revoke execute on function public.tv_production_snapshot(text, date) from public, anon, authenticated;
grant execute on function public.tv_production_snapshot(text, date) to anon;
