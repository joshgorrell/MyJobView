alter table public.tv_displays add column office_id uuid;

create function public.tv_check_office(p_org uuid, p_office_id uuid)
returns void language plpgsql stable set search_path = '' as $$
begin
  if p_org is null or (p_office_id is not null and not exists (
    select from public.company_offices where id = p_office_id and organization_id = p_org
  )) then
    raise exception 'Office unavailable' using errcode = '42501';
  end if;
end;
$$;

create function public.tv_pair_display(p_code text, p_display_name text, p_channel text, p_office_id uuid)
returns text
language plpgsql security definer
set search_path = ''
as $$
declare
  org uuid := public.tv_admin_organization();
  current_attempts integer;
begin
  if org is null then raise exception 'TV Channels administration required' using errcode = '42501'; end if;
  if p_code is null or p_code !~ '^[0-9]{6}$'
    or p_display_name is null or length(btrim(p_display_name)) not between 1 and 80
    or p_channel is null or p_channel not in ('sales', 'production') then
    raise exception 'Enter a six-digit code, display name, and channel' using errcode = '22023';
  end if;

  perform public.tv_check_office(org, p_office_id);

  insert into public.tv_pairing_limits as limits (organization_id, window_started_at, attempts)
  values (org, now(), 1)
  on conflict (organization_id) do update
    set attempts = case when limits.window_started_at <= now() - interval '10 minutes' then 1
                        else least(limits.attempts + 1, 9) end,
        window_started_at = case when limits.window_started_at <= now() - interval '10 minutes' then now()
                                 else limits.window_started_at end
  returning attempts into current_attempts;

  if current_attempts > 8 then return 'rate_limited'; end if;

  update public.tv_displays
  set organization_id = org, display_name = btrim(p_display_name), channel = p_channel,
      pairing_code = null, paired_at = now(), office_id = p_office_id
  where pairing_code = p_code and organization_id is null and pairing_expires_at > now();
  if not found then return 'unavailable'; end if;

  -- Count failed attempts while allowing an administrator to register multiple known displays.
  update public.tv_pairing_limits set attempts = attempts - 1 where organization_id = org;
  return 'paired';
end;
$$;

create or replace function public.tv_pair_display(p_code text, p_display_name text, p_channel text)
returns text language sql security definer set search_path = '' as $$
  select public.tv_pair_display(p_code, p_display_name, p_channel, null::uuid);
$$;

create function public.tv_manage_display(p_id uuid, p_action text, p_display_name text, p_channel text, p_enabled boolean, p_office_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare org uuid := public.tv_admin_organization();
begin
  if p_action = 'configure' then perform public.tv_check_office(org, p_office_id); end if;
  perform public.tv_manage_display(p_id, p_action, p_display_name, p_channel, p_enabled);
  if p_action = 'configure' then
    update public.tv_displays set office_id = p_office_id where id = p_id and organization_id = org;
  end if;
end;
$$;

create function public.tv_display_offices()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'offices', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'name', o.office_name) order by o.office_name, o.id)
      from public.company_offices o where o.organization_id = admin.org), '[]'::jsonb),
    'assignments', coalesce((select jsonb_object_agg(d.id::text, d.office_id)
      from public.tv_displays d where d.organization_id = admin.org and d.removed_at is null and d.office_id is not null), '{}'::jsonb)
  )
  from (select public.tv_admin_organization() as org) admin;
$$;

revoke execute on function public.tv_check_office(uuid, uuid), public.tv_pair_display(text, text, text, uuid),
  public.tv_manage_display(uuid, text, text, text, boolean, uuid), public.tv_display_offices() from public, anon, authenticated;
grant execute on function public.tv_pair_display(text, text, text, uuid),
  public.tv_manage_display(uuid, text, text, text, boolean, uuid), public.tv_display_offices() to authenticated;

create or replace function public.tv_display_status(p_token text)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  credential_hash bytea;
  display public.tv_displays%rowtype;
  code text;
  random_bytes bytea;
  random_number integer;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object('state', 'invalid');
  end if;
  credential_hash := sha256(convert_to(p_token, 'UTF8'));
  select * into display from public.tv_displays where token_hash = credential_hash;

  if found and display.organization_id is not null then
    if display.revoked_at is not null
      or coalesce(display.last_seen_at, display.paired_at) <= now() - interval '365 days' then
      return jsonb_build_object('state', 'invalid');
    end if;
    if not display.enabled then return jsonb_build_object('state', 'disabled'); end if;

    update public.tv_displays set last_seen_at = now()
    where token_hash = credential_hash and enabled and revoked_at is null
      and (last_seen_at is null or last_seen_at < now() - interval '50 seconds');
    return jsonb_build_object('state', 'paired', 'channel', display.channel, 'name', display.display_name) ||
      case when display.office_id is null then '{}'::jsonb else jsonb_build_object('officeId', display.office_id) end;
  end if;

  if display.pairing_expires_at > now() then
    return jsonb_build_object('state', 'pairing', 'code', display.pairing_code);
  end if;

  -- Serialize allocations and prune expired anonymous rows before allocating a code.
  perform pg_advisory_xact_lock(56174, 1);
  delete from public.tv_displays where organization_id is null and pairing_expires_at <= now();
  select * into display from public.tv_displays where token_hash = credential_hash;
  if found then
    if display.organization_id is not null then return public.tv_display_status(p_token); end if;
    return jsonb_build_object('state', 'pairing', 'code', display.pairing_code);
  end if;
  if (select count(*) from public.tv_displays where organization_id is null) >= 250 then
    return jsonb_build_object('state', 'busy');
  end if;

  loop
    random_bytes := extensions.gen_random_bytes(3);
    random_number := get_byte(random_bytes, 0) * 65536 + get_byte(random_bytes, 1) * 256 + get_byte(random_bytes, 2);
    continue when random_number >= 16000000;
    code := lpad((random_number % 1000000)::text, 6, '0');
    insert into public.tv_displays (token_hash, pairing_code) values (credential_hash, code)
    on conflict (pairing_code) do nothing;
    exit when found;
  end loop;

  return jsonb_build_object('state', 'pairing', 'code', code);
end;
$$;


create or replace function public.tv_production_snapshot(p_token text, p_day date)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  org uuid;
  office uuid;
  utc_day date := (now() at time zone 'UTC')::date;
  snapshot jsonb;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then
    raise exception 'Display unavailable' using errcode = '42501';
  end if;

  select d.organization_id, d.office_id into org, office
  from public.tv_displays d
  where d.token_hash = sha256(convert_to(p_token, 'UTF8'))
    and d.enabled and d.revoked_at is null and d.channel = 'production'
    and coalesce(d.last_seen_at, d.paired_at) > now() - interval '365 days';
  if org is null then raise exception 'Display unavailable' using errcode = '42501'; end if;
  perform public.tv_check_office(org, office);
  if p_day is null or p_day not between utc_day - 1 and utc_day + 1 then
    raise exception 'Display date outside the supported range' using errcode = '22023';
  end if;

  with office_work as not materialized (
    select w.* from public.work_orders w
    where w.organization_id = org and (office is null or coalesce(w.office_id, (
      select p.office_id from public.projects p where p.id = w.project_id and p.organization_id = org
    )) = office)
  ), office_requests as not materialized (
    select r.* from public.service_requests r
    left join public.work_orders w on w.id = r.work_order_id and w.organization_id = org
    left join public.projects p on p.id = coalesce(r.project_id, w.project_id) and p.organization_id = org
    where r.organization_id = org and (office is null or coalesce(w.office_id, p.office_id) = office)
  ), work as (
    select id, work_order_number, status, assigned_to_name, needs_info, coalesce(scheduled_date, start_date) as work_day,
           coalesce(needs_info or lower(status) = 'blocked', false) as blocked,
           coalesce(lower(status) in ('completed', 'complete', 'closed'), false) as done
    from office_work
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
      from office_work wo
      where wo.organization_id = org and wo.assigned_to = entry.technician_id
        and wo.status in ('in_progress', 'traveling', 'on_site')
      order by wo.updated_at desc, wo.id limit 1
    ) assigned on true
    where entry.organization_id = org and entry.clock_out is null
      and (office is null or entry.office_id = office)
    order by entry.technician_id, entry.clock_in, entry.id
  ), requests as (
    select r.id, r.created_at, r.status, r.work_order_id, r.customer_name, r.job_description, r.updated_at
    from office_requests r
    where r.organization_id = org
      and r.status in ('open', 'pending', 'pending_customer', 'needs_more_info', 'scheduled', 'dispatched', 'in_progress')
  ), recent_requests as (
    select id, created_at, status, work_order_id is not null as has_work_order, customer_name,
           left(job_description, 512) as job_description,
           row_number() over (order by updated_at desc, id) as position
    from requests order by position limit 7
  ), punch as (
    select p.id, p.created_at from public.punchlist_tasks p
    where p.organization_id = org and (office is null or exists (select from office_work w where w.id = p.work_order_id)) and p.status in ('pending', 'submitted', 'in_progress')
  ), recent_punch as (
    select * from punch order by created_at, id limit 7
  ), drafts as (
    select t.id, t.created_at, p.project_number as "projectNumber"
    from public.project_tasks t
    join public.projects p on p.id = t.project_id and p.organization_id = org
    join public.contacts c on c.id = p.contact_id and c.organization_id = org
    where t.organization_id = org and (office is null or p.office_id = office) and t.is_test_and_tune and t.customer_draft_removed_at is null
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
    'officeName', (select office_name from public.company_offices where id = office and organization_id = org),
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
      from office_requests r
      where r.organization_id = org and (r.request_type is null or r.request_type = 'service')
        and r.first_scheduled_at between now() - interval '30 days' and now()
        and r.first_scheduled_at >= r.created_at),
    'partialFailure', false
  ) into snapshot
  from public.organizations o where o.id = org;
  return snapshot;
end;
$$;


-- Existing sent_at values can represent a resend or renewal. Record the original
-- submission prospectively without fabricating history for existing proposals.
alter table public.proposals add column first_customer_submitted_at timestamptz;

create function public.track_first_customer_submission()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    new.first_customer_submitted_at := old.first_customer_submitted_at;
    if old.first_customer_submitted_at is not null or old.sent_at is not null then return new; end if;
  else
    new.first_customer_submitted_at := null;
  end if;
  if new.status in ('sent', 'viewed', 'portal') and new.sent_at >= new.created_at
    and new.last_renewed_at is null then
    new.first_customer_submitted_at := new.sent_at;
  end if;
  return new;
end;
$$;

create trigger track_first_customer_submission before insert or update
on public.proposals for each row execute function public.track_first_customer_submission();

revoke execute on function public.track_first_customer_submission() from public, anon, authenticated;

-- Invoker privileges retain the existing proposal access rules for employee viewers.
create function public.tv_proposal_metrics(p_organization_id uuid, p_office_id uuid)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with proposals as (
    select p.*, coalesce(p.approved_at, p.approval_completed_at) as decision_approved_at,
      p.status in ('sent', 'viewed', 'portal') and
      (p.sent_at is not null or p.first_customer_submitted_at is not null) and
      (p.expires_at is null or p.expires_at > now()) and
      (p.valid_until is null or p.valid_until >= (now() at time zone 'UTC')::date) as awaiting
    from public.proposals p
    where p.organization_id = p_organization_id and (p_office_id is null or p.office_id = p_office_id)
  )
  select jsonb_build_object(
    'pipelineValue', coalesce(sum(total) filter (where awaiting), 0),
    'proposalsOut', count(*) filter (where awaiting),
    'aging', jsonb_build_object(
      'toSubmissionDays', avg(extract(epoch from (first_customer_submitted_at - created_at)) / 86400)
        filter (where first_customer_submitted_at between now() - interval '90 days' and now()),
      'activeDays', avg(extract(epoch from (now() - first_customer_submitted_at)) / 86400)
        filter (where awaiting and first_customer_submitted_at <= now()),
      'toApprovalDays', avg(extract(epoch from (decision_approved_at - created_at)) / 86400)
        filter (where status in ('approved', 'accepted', 'approved_pending_action')
          and decision_approved_at >= created_at and decision_approved_at between now() - interval '90 days' and now())
    )
  ) from proposals;
$$;

revoke execute on function public.tv_proposal_metrics(uuid, uuid) from public, anon, authenticated;
grant execute on function public.tv_proposal_metrics(uuid, uuid) to authenticated, service_role;

-- Office bookings use the project office, falling back to the originating proposal office.
-- Dealer-wide sales imports and employee quotas have no office attribution.
create function public.tv_office_sales_snapshot(p_token text, p_timezone text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  org uuid;
  office uuid;
  local_day date;
  month_start timestamptz;
  year_start timestamptz;
  result jsonb;
begin
  select d.organization_id, d.office_id into org, office from public.tv_displays d
  where p_token ~ '^[0-9a-f]{64}$' and d.token_hash = sha256(convert_to(p_token, 'UTF8'))
    and d.enabled and d.revoked_at is null and d.channel = 'sales'
    and coalesce(d.last_seen_at, d.paired_at) > now() - interval '365 days';
  if office is null then raise exception 'Display unavailable' using errcode = '42501'; end if;
  perform public.tv_check_office(org, office);
  if p_timezone is null or length(p_timezone) > 80 then
    raise exception 'Invalid display time zone' using errcode = '22023';
  end if;
  local_day := (now() at time zone p_timezone)::date;
  month_start := date_trunc('month', local_day::timestamp) at time zone p_timezone;
  year_start := date_trunc('year', local_day::timestamp) at time zone p_timezone;

  with orders as (
    select s.id, s.booked_at, s.contract_total, coalesce(s.sales_rep_id, s.created_by) as rep_id, s.created_by_name
    from public.sales_orders s
    left join public.projects p on p.id = s.project_id and p.organization_id = org
    left join public.proposals q on q.id = s.proposal_id and q.organization_id = org
    where s.organization_id = org and coalesce(p.office_id, q.office_id) = office
      and s.status not in ('cancelled', 'voided') and s.booked_at <= now()
  ), totals as (
    select rep_id, sum(contract_total) as ytd, coalesce(sum(contract_total) filter (where booked_at >= month_start), 0) as mtd
    from orders where booked_at >= year_start and rep_id is not null group by rep_id
  ), pipeline as (
    select public.tv_proposal_metrics(org, office) as metrics
  ), recent as (
    select a.*, p.full_name from orders a left join public.profiles p on p.id = a.rep_id and p.organization_id = org
    order by a.booked_at desc, a.id limit 7
  )
  select jsonb_build_object(
    'dealerName', o.name, 'dealerLogo', o.logo_url, 'officeName', c.office_name,
    'aging', pipeline.metrics -> 'aging',
    'data', jsonb_build_object(
      'monthlyRevenue', (select coalesce(sum(contract_total), 0) from orders where booked_at >= month_start),
      'ytdTotal', (select coalesce(sum(contract_total), 0) from orders where booked_at >= year_start),
      'salesOrderCount', (select count(*) from orders where booked_at >= month_start),
      'pipelineValue', pipeline.metrics -> 'pipelineValue', 'proposalsOut', pipeline.metrics -> 'proposalsOut'),
    'reps', coalesce((select jsonb_agg(jsonb_build_object('repId', t.rep_id, 'repName', coalesce(p.full_name, 'Sales team'),
      'annualQuota', 0, 'monthlyQuota', 0, 'quotaProgress', 0, 'ytdSales', t.ytd, 'thisMonthSales', t.mtd)
      order by t.ytd desc, t.rep_id)
      from totals t join public.profiles p on p.id = t.rep_id and p.organization_id = org), '[]'::jsonb),
    'recentSales', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'repId', null,
      'creator', coalesce(full_name, created_by_name), 'bookedAt', booked_at) order by booked_at desc, id)
      from recent), '[]'::jsonb)
  ) into result
  from public.organizations o cross join pipeline
  join public.company_offices c on c.id = office and c.organization_id = org
  where o.id = org;
  return result;
end;
$$;

revoke execute on function public.tv_office_sales_snapshot(text, text) from public, anon, authenticated;
grant execute on function public.tv_office_sales_snapshot(text, text) to anon;

-- Keep the dealer-wide Edge endpoint unavailable to office-scoped devices.
create or replace function public.tv_sales_snapshot_scope(p_token text)
returns uuid language sql stable security definer set search_path = '' as $$
  select d.organization_id from public.tv_displays d
  where p_token ~ '^[0-9a-f]{64}$' and d.token_hash = sha256(convert_to(p_token, 'UTF8'))
    and d.enabled and d.revoked_at is null and d.channel = 'sales' and d.office_id is null
    and coalesce(d.last_seen_at, d.paired_at) > now() - interval '365 days';
$$;
