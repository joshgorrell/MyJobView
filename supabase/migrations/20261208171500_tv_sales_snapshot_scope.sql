-- Only the Sales TV Edge Function may resolve a device credential to a tenant.
create function public.tv_sales_snapshot_scope(p_token text)
returns uuid
language sql stable security definer
set search_path = ''
as $$
  select d.organization_id
  from public.tv_displays d
  where p_token ~ '^[0-9a-f]{64}$'
    and d.token_hash = sha256(convert_to(p_token, 'UTF8'))
    and d.enabled and d.revoked_at is null and d.channel = 'sales'
    and coalesce(d.last_seen_at, d.paired_at) > now() - interval '365 days';
$$;

revoke execute on function public.tv_sales_snapshot_scope(text) from public, anon, authenticated;
grant execute on function public.tv_sales_snapshot_scope(text) to service_role;
