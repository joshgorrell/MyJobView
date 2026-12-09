create function public.tv_office_sales_data(org uuid, office uuid, p_timezone text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  local_day date;
  month_start timestamptz;
  year_start timestamptz;
  result jsonb;
begin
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


revoke all on function public.tv_office_sales_data(uuid, uuid, text) from public, anon, authenticated;
create or replace function public.tv_office_sales_snapshot(p_token text, p_timezone text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  org uuid;
  office uuid;
begin
  select d.organization_id, d.office_id into org, office from public.tv_displays d
  where p_token ~ '^[0-9a-f]{64}$' and d.token_hash = sha256(convert_to(p_token, 'UTF8'))
    and d.enabled and d.revoked_at is null and d.channel = 'sales'
    and coalesce(d.last_seen_at, d.paired_at) > now() - interval '365 days';
  if office is null then raise exception 'Display unavailable' using errcode = '42501'; end if;
  return public.tv_office_sales_data(org, office, p_timezone);
end;
$$;

create function public.tv_admin_office_sales_preview(p_office_id uuid, p_timezone text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare org uuid := public.tv_admin_organization();
begin
  if org is null or p_office_id is null then raise exception 'TV Channels administration required' using errcode = '42501'; end if;
  return public.tv_office_sales_data(org, p_office_id, p_timezone);
end;
$$;
revoke all on function public.tv_admin_office_sales_preview(uuid,text) from public, anon, authenticated;
grant execute on function public.tv_admin_office_sales_preview(uuid,text) to authenticated;
