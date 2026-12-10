-- Run with the disposable PostgreSQL service used by Cable Tracker CI.
\set ON_ERROR_STOP on
begin;

create table public.product_package_items (
  id uuid primary key,
  quantity numeric,
  include_labor boolean
);
insert into public.product_package_items values
  ('00000000-0000-0000-0000-000000000001', 100, true);

\ir ../../supabase/migrations/20261201174500_package_line_pricing_snapshots.sql

insert into public.product_package_items (
  id, quantity, include_labor, package_unit_price, package_labor_hours, package_labor_rate
) values ('00000000-0000-0000-0000-000000000002', 100, true, 0.38, 0.33, 125);

\ir ../../supabase/migrations/20261204174500_package_labor_per_line.sql

insert into public.product_package_items (
  id, quantity, include_labor, package_unit_price, package_labor_phase_id,
  package_labor_hours, package_labor_rate, package_labor_per_line
) values (
  '00000000-0000-0000-0000-000000000003', 100, true, 0.38,
  '00000000-0000-0000-0000-000000000004', 0.33, 125, true
);

-- Replay the original GitHub migrations over an already-upgraded database.
\ir ../../supabase/migrations/20261201174500_package_line_pricing_snapshots.sql
\ir ../../supabase/migrations/20261204174500_package_labor_per_line.sql

do $check$
begin
  if not exists (
    select 1 from public.product_package_items
    where id = '00000000-0000-0000-0000-000000000001'
      and quantity = 100 and include_labor and package_labor_per_line = false
      and package_unit_price is null and package_labor_hours is null
  ) then raise exception 'Legacy package defaults changed'; end if;

  if not exists (
    select 1 from public.product_package_items
    where id = '00000000-0000-0000-0000-000000000002'
      and quantity = 100 and package_unit_price = 0.38 and package_labor_hours = 0.33
      and package_labor_rate = 125 and package_labor_per_line = false
  ) then raise exception 'Existing fractional hours lost their per-unit setting'; end if;

  if not exists (
    select 1 from public.product_package_items
    where id = '00000000-0000-0000-0000-000000000003'
      and quantity = 100 and include_labor and package_unit_price = 0.38
      and package_labor_phase_id = '00000000-0000-0000-0000-000000000004'
      and package_labor_hours = 0.33 and package_labor_rate = 125 and package_labor_per_line
  ) then raise exception 'Fixed fractional labor did not round-trip'; end if;
end
$check$;

-- Exercise the editor RPC with authenticated privileges and tenant RLS.
create role anon;
create role authenticated;
create function public.get_user_org_id() returns uuid language sql stable as $org$
  select coalesce(
    nullif(current_setting('test.organization_id', true), ''),
    nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'organization_id'
  )::uuid
$org$;
create table public.product_packages (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null default public.get_user_org_id(),
  company_id uuid not null,
  package_name text not null,
  package_sku text,
  description text,
  package_price numeric,
  thumbnail_url text,
  is_active boolean
);
create table public.products (id uuid primary key);
insert into public.products values ('00000000-0000-0000-0000-000000000010');
alter table public.product_package_items
  alter column id set default gen_random_uuid(),
  add column package_id uuid references public.product_packages(id),
  add column product_id uuid references public.products(id),
  add column organization_id uuid default public.get_user_org_id(),
  add column sort_order integer;
alter table public.product_packages enable row level security;
alter table public.product_package_items enable row level security;
create policy package_tenant on public.product_packages to authenticated
  using (organization_id = public.get_user_org_id())
  with check (organization_id = public.get_user_org_id());
create policy package_item_tenant on public.product_package_items to authenticated
  using (organization_id = public.get_user_org_id())
  with check (organization_id = public.get_user_org_id());
grant select, insert, update on public.product_packages to authenticated;
grant select, insert, delete on public.product_package_items to authenticated;

\ir ../../supabase/migrations/20261205160000_atomic_product_package_save.sql
\ir ../../supabase/migrations/20261205160000_atomic_product_package_save.sql

set local role authenticated;
select set_config('test.organization_id', '00000000-0000-0000-0000-000000000020', true);
do $save$
declare
  v_company constant uuid := '00000000-0000-0000-0000-000000000030';
  v_owner constant text := '00000000-0000-0000-0000-000000000020';
  v_other constant text := '00000000-0000-0000-0000-000000000040';
  v_header constant jsonb := '{"package_name":"Wire run","package_price":79.25,"is_active":true}';
  v_lines constant jsonb := '[{"product_id":"00000000-0000-0000-0000-000000000010","quantity":100,"include_labor":true,"package_unit_price":0.38,"package_labor_hours":0.33,"package_labor_rate":125,"package_labor_per_line":true}]';
  v_invalid constant jsonb := '[{"product_id":"00000000-0000-0000-0000-000000000099","package_labor_per_line":false}]';
  v_id uuid;
begin
  if has_function_privilege('anon','public.save_product_package(uuid,uuid,jsonb,jsonb)','EXECUTE') then
    raise exception 'Anonymous package save access';
  end if;

  begin
    perform public.save_product_package(null, v_company, v_header, v_invalid);
    raise exception 'Save accepted an invalid product';
  exception when foreign_key_violation then null;
  end;
  if exists (select 1 from public.product_packages) then
    raise exception 'Failed create left an empty package';
  end if;

  v_id := public.save_product_package(null, v_company, v_header, v_lines);
  perform public.save_product_package(v_id, null, v_header || '{"package_name":"Updated wire run"}', v_lines);
  begin
    perform public.save_product_package(v_id, null, v_header || '{"package_name":"Failed edit"}', v_invalid);
    raise exception 'Edit accepted an invalid product';
  exception when foreign_key_violation then null;
  end;

  perform set_config('test.organization_id', v_other, true);
  begin
    perform public.save_product_package(v_id, null, v_header, v_lines);
    raise exception 'Foreign tenant edited the package';
  exception when insufficient_privilege then null;
  end;
  perform set_config('test.organization_id', v_owner, true);

  if not exists (
    select 1 from public.product_packages where id = v_id
      and package_name = 'Updated wire run' and package_price = 79.25 and company_id = v_company
  ) or (select count(*) from public.product_package_items where package_id = v_id) <> 1
  or not exists (
    select 1 from public.product_package_items where package_id = v_id and quantity = 100
      and package_unit_price = 0.38 and package_labor_hours = 0.33
      and package_labor_rate = 125 and package_labor_per_line and sort_order = 0
  ) then raise exception 'Failed edit did not preserve the original package and fractional labor'; end if;
end;
$save$;
reset role;
\if :{?package_rest}
create role package_rest_authenticator login noinherit password 'package-rest-test';
grant anon, authenticated to package_rest_authenticator;
commit;
\else
rollback;
\endif
