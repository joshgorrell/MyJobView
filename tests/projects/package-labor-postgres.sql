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

rollback;
