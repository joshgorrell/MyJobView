create or replace function public.generate_project_cables(p_project_id uuid) returns integer
language plpgsql security definer set search_path='' as $$
declare
 p public.projects%rowtype;
 item record;
 n integer;
 seq integer;
 ord integer;
 total integer:=0;
 seen text[]:='{}';
begin
 select * into p from public.projects where id=p_project_id for update;
 if not found or auth.uid() is null or not exists(
 select 1 from public.profiles u where u.id=auth.uid() and u.organization_id=p.organization_id and u.is_active
 and (u.role in ('admin','manager') or u.id=p.assigned_pm))
 then raise exception 'Project access denied' using errcode='42501'; end if;
 -- Approved changes are applied to proposal_line_items by approve_and_apply_change_order.
 -- Do not replay committed change order rows. Serialize with the existing revision writer.
 perform 1 from public.sales_orders where id=p.sales_order_id and organization_id=p.organization_id for update;
 if not found then raise exception 'Sales order missing'; end if;
 if exists(select 1 from public.change_orders c where c.sales_order_id=p.sales_order_id and c.status='approved' and c.is_active is distinct from false)
 then raise exception 'Unapplied approved change order requires review'; end if;
 for item in
 select l.id,l.quantity,pr.cable_prefix,coalesce(r.name,cli.room_name,'Unassigned') room,
 coalesce(cli.install_location,l.description,pr.name,'') location,coalesce(pr.manufacturer_model_number,pr.sku,pr.name,'') model
 from public.sales_orders s join public.proposal_line_items l on l.proposal_id=s.proposal_id and l.organization_id=p.organization_id
 join public.products pr on pr.id=l.product_id and pr.organization_id=p.organization_id
 left join public.proposal_rooms r on r.id=l.room_id and r.organization_id=p.organization_id
 left join public.change_order_line_items cli on cli.id=l.committed_change_order_line_id and cli.organization_id=p.organization_id
 where s.id=p.sales_order_id and s.organization_id=p.organization_id and l.is_hidden is distinct from true and pr.cable_prefix is not null
 and not exists(select 1 from public.proposal_line_items child where child.parent_item_id=l.id and child.organization_id=p.organization_id and child.is_hidden is distinct from true)
 order by l.sort_order,l.id
 loop
 if item.quantity is null or item.quantity<0 or item.quantity<>trunc(item.quantity) or item.quantity>10000 then raise exception 'Invalid tracked cable quantity'; end if;
 select count(*) into n from public.project_cable_records where project_id=p.id and source_key=item.id::text and not retired;
 seen:=array_append(seen,item.id::text);
 if n>item.quantity then
 update public.project_cable_records set retired=true where project_id=p.id and source_key=item.id::text and ordinal in (select ordinal from public.project_cable_records where project_id=p.id and source_key=item.id::text and not retired order by ordinal desc limit (n-item.quantity)::integer);
 n:=item.quantity;
 end if;
 update public.project_cable_records set room=item.room,location=item.location,model=item.model where project_id=p.id and source_key=item.id::text and not retired;
 select coalesce(max(ordinal),0) into ord from public.project_cable_records where project_id=p.id and source_key=item.id::text;
 select coalesce(max(sequence),0) into seq from public.project_cable_records where project_id=p.id and prefix=item.cable_prefix;
 while n<item.quantity loop
 ord:=ord+1;seq:=seq+1;n:=n+1;
 insert into public.project_cable_records(project_id,source_key,ordinal,prefix,sequence,room,location,model)
 values(p.id,item.id::text,ord,item.cable_prefix,seq,item.room,item.location,item.model);
 total:=total+1;
 end loop;
 end loop;
 update public.project_cable_records set retired=true where project_id=p.id and not retired and not(source_key=any(seen));
 return total;
end;
$$;
revoke all on function public.generate_project_cables(uuid) from public,anon;
grant execute on function public.generate_project_cables(uuid) to authenticated;
