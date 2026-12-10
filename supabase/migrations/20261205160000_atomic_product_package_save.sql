create or replace function public.save_product_package(
  p_package_id uuid,
  p_company_id uuid,
  p_package jsonb,
  p_items jsonb
) returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_package public.product_packages;
  v_package_id uuid;
begin
  if jsonb_typeof(p_items) is distinct from 'array' then
    raise exception 'Package items must be an array' using errcode = '22023';
  end if;
  if jsonb_array_length(p_items) = 0 then
    raise exception 'Add at least one package item' using errcode = '22023';
  end if;

  v_package := jsonb_populate_record(null::public.product_packages, p_package);

  if p_package_id is null then
    insert into public.product_packages (
      company_id, package_name, package_sku, description, package_price, thumbnail_url, is_active
    ) values (
      p_company_id, v_package.package_name, v_package.package_sku, v_package.description,
      v_package.package_price, v_package.thumbnail_url, v_package.is_active
    ) returning id into v_package_id;
  else
    update public.product_packages
    set package_name = v_package.package_name,
        package_sku = v_package.package_sku,
        description = v_package.description,
        package_price = v_package.package_price,
        thumbnail_url = v_package.thumbnail_url,
        is_active = v_package.is_active
    where id = p_package_id
    returning id into v_package_id;

    if not found then
      raise exception 'Package unavailable for editing' using errcode = '42501';
    end if;

    delete from public.product_package_items where package_id = v_package_id;
    if exists (select 1 from public.product_package_items where package_id = v_package_id) then
      raise exception 'Package items could not be replaced' using errcode = '42501';
    end if;
  end if;

  insert into public.product_package_items (
    package_id, product_id, quantity, include_labor, package_unit_price, package_labor_phase_id,
    package_labor_hours, package_labor_per_line, package_labor_rate, sort_order
  )
  select v_package_id, item.product_id, item.quantity, item.include_labor,
         item.package_unit_price, item.package_labor_phase_id, item.package_labor_hours,
         item.package_labor_per_line, item.package_labor_rate, (entry.position - 1)::integer
  from jsonb_array_elements(p_items) with ordinality as entry(value, position)
  cross join lateral jsonb_populate_record(null::public.product_package_items, entry.value) as item;

  return v_package_id;
end;
$$;

revoke all on function public.save_product_package(uuid, uuid, jsonb, jsonb) from public, anon;
grant execute on function public.save_product_package(uuid, uuid, jsonb, jsonb) to authenticated;
