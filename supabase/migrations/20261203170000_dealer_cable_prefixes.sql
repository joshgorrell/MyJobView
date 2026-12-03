create table public.dealer_cable_prefixes (
 organization_id uuid not null references public.organizations(id) on delete cascade,
 prefix text not null check(prefix ~ '^[A-Z][A-Z0-9]{0,11}$'),
 description text not null check(length(trim(description)) between 1 and 100),
 active boolean not null default true,
 primary key(organization_id,prefix)
);
alter table public.dealer_cable_prefixes enable row level security;
revoke all on public.dealer_cable_prefixes from public,anon,authenticated;
grant select,insert,update on public.dealer_cable_prefixes to authenticated;
create policy cable_prefix_read on public.dealer_cable_prefixes for select to authenticated using(organization_id=public.get_user_org_id());
create policy cable_prefix_insert on public.dealer_cable_prefixes for insert to authenticated with check(organization_id=public.get_user_org_id() and exists(select 1 from public.profiles where id=auth.uid() and role='admin' and is_active));
create policy cable_prefix_update on public.dealer_cable_prefixes for update to authenticated using(organization_id=public.get_user_org_id() and exists(select 1 from public.profiles where id=auth.uid() and role='admin' and is_active)) with check(organization_id=public.get_user_org_id() and exists(select 1 from public.profiles where id=auth.uid() and role='admin' and is_active));
create function public.list_cable_prefixes() returns table(prefix text,description text,active boolean)
language sql stable security invoker set search_path='' as $$
 select coalesce(d.prefix,b.prefix),coalesce(d.description,b.description),coalesce(d.active,true)
 from (values ('DATA','Network / Data'),('SP','Speaker'),('TV','Television'),('CAM','Camera'),('AP','Access Point'),('SEC','Security'),('AC','Access Control'),('SH','Shade'),('CTRL','Control'),('FIB','Fiber'),('COAX','Coaxial')) b(prefix,description)
 full join (select * from public.dealer_cable_prefixes where organization_id=public.get_user_org_id()) d on d.prefix=b.prefix
 where public.get_user_org_id() is not null
 order by 1;
$$;
revoke all on function public.list_cable_prefixes() from public,anon;
grant execute on function public.list_cable_prefixes() to authenticated;
