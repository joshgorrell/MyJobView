-- Restrict internal wiring documentation to dealer staff, not customer portal users.
drop policy project_cable_read on public.project_cable_records;
create policy project_cable_read on public.project_cable_records for select to authenticated
using (exists(select 1 from public.projects p where p.id=project_id and p.organization_id=public.get_user_org_id())
 and exists(select 1 from public.profiles u where u.id=auth.uid() and u.organization_id=public.get_user_org_id() and u.is_active));
create or replace function public.generate_project_cables(p_project_id uuid) returns integer
language plpgsql security definer set search_path='' as $$
declare
 p public.projects%rowtype;
 item record;
 n integer;
 seq integer;
 ord integer;
 total integer:=0;
begin
 select * into p from public.projects where id=p_project_id for update;
 if not found or auth.uid() is null or not exists(
 select 1 from public.profiles u where u.id=auth.uid() and u.organization_id=p.organization_id and u.is_active
 and (u.role in ('admin','manager') or u.id=p.assigned_pm))
 then raise exception 'Project access denied' using errcode='42501'; end if;
 -- Until change-order normalization is verified, fail closed rather than print stale scope.
 if exists(select 1 from public.change_orders c where c.sales_order_id=p.sales_order_id and c.status='approved' and c.is_active is distinct from false)
 then raise exception 'Approved change orders require cable scope reconciliation'; end if;
 for item in
 select l.id,l.quantity,pr.cable_prefix,coalesce(r.name,'Unassigned') room,
 coalesce(l.description,pr.name,'') location,coalesce(pr.manufacturer_model_number,pr.sku,pr.name,'') model
 from public.sales_orders s join public.proposal_line_items l on l.proposal_id=s.proposal_id and l.organization_id=p.organization_id
 join public.products pr on pr.id=l.product_id and pr.organization_id=p.organization_id
 left join public.proposal_rooms r on r.id=l.room_id and r.organization_id=p.organization_id
 where s.id=p.sales_order_id and s.organization_id=p.organization_id and pr.cable_prefix is not null
 and not exists(select 1 from public.proposal_line_items child where child.parent_item_id=l.id and child.organization_id=p.organization_id)
 order by l.sort_order,l.id
 loop
 if item.quantity is null or item.quantity<0 or item.quantity<>trunc(item.quantity) or item.quantity>10000 then raise exception 'Invalid tracked cable quantity'; end if;
 select count(*) into n from public.project_cable_records where project_id=p.id and source_key=item.id::text and not retired;
 if n>item.quantity then raise exception 'Cable quantity reduction requires reconciliation'; end if;
 select coalesce(max(ordinal),0) into ord from public.project_cable_records where project_id=p.id and source_key=item.id::text;
 select coalesce(max(sequence),0) into seq from public.project_cable_records where project_id=p.id and prefix=item.cable_prefix;
 while n<item.quantity loop
 ord:=ord+1;seq:=seq+1;n:=n+1;
 insert into public.project_cable_records(project_id,source_key,ordinal,prefix,sequence,room,location,model)
 values(p.id,item.id::text,ord,item.cable_prefix,seq,item.room,item.location,item.model);
 total:=total+1;
 end loop;
 end loop;
 return total;
end;
$$;
revoke all on function public.generate_project_cables(uuid) from public,anon;
grant execute on function public.generate_project_cables(uuid) to authenticated;
