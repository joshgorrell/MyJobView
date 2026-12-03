create table public.proposal_cable_records (
 proposal_id uuid not null references public.proposals(id) on delete cascade,
 organization_id uuid not null,
 source_key text not null,
 ordinal integer not null check(ordinal>0),
 prefix text not null check(prefix ~ '^[A-Z][A-Z0-9]{0,11}$'),
 sequence integer not null check(sequence>0),
 retired boolean not null default false,
 primary key(proposal_id,source_key,ordinal),
 unique(proposal_id,prefix,sequence)
);
alter table public.proposal_cable_records enable row level security;
revoke all on public.proposal_cable_records from public,anon,authenticated;
grant select on public.proposal_cable_records to authenticated;
create policy proposal_cable_staff_read on public.proposal_cable_records for select to authenticated using(
 exists(select 1 from public.profiles u where u.id=auth.uid() and u.is_active and u.organization_id=proposal_cable_records.organization_id)
 and exists(select 1 from public.proposals p where p.id=proposal_cable_records.proposal_id and p.organization_id=proposal_cable_records.organization_id));
-- Seed already issued project identities before allocating any new numbers.
insert into public.proposal_cable_records(proposal_id,organization_id,source_key,ordinal,prefix,sequence,retired)
select s.proposal_id,p.organization_id,c.source_key,c.ordinal,c.prefix,c.sequence,c.retired
from public.project_cable_records c join public.projects p on p.id=c.project_id join public.sales_orders s on s.id=p.sales_order_id and s.organization_id=p.organization_id
where s.proposal_id is not null
on conflict do nothing;
create function public.sync_proposal_cable_line() returns trigger
language plpgsql security definer set search_path='' as $$
declare pid uuid; org uuid; k text; qty integer; pref text; n integer; ord integer; seq integer;
begin
 if tg_op='DELETE' then pid:=old.proposal_id;org:=old.organization_id;k:=old.id::text;qty:=0;
 else
 pid:=new.proposal_id;org:=new.organization_id;k:=new.id::text;pref:=new.cable_prefix_snapshot;
 if tg_op='UPDATE' then
 if new.proposal_id is distinct from old.proposal_id or new.organization_id is distinct from old.organization_id then raise exception 'Cannot move cable source across proposals'; end if;
 end if;
 if pref is null or new.is_hidden is true then qty:=0;
 else
 if new.quantity is null or new.quantity<0 or new.quantity<>trunc(new.quantity) or new.quantity>10000 then raise exception 'Invalid tracked cable quantity'; end if;
 qty:=new.quantity::integer;
 end if;
 end if;
 if qty=0 and not exists(select 1 from public.proposal_cable_records where proposal_id=pid and source_key=k) then return null; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(pid::text,0));
 select count(*) into n from public.proposal_cable_records where proposal_id=pid and source_key=k and not retired;
 if n>qty then
 update public.proposal_cable_records set retired=true where proposal_id=pid and source_key=k and ordinal in (select ordinal from public.proposal_cable_records where proposal_id=pid and source_key=k and not retired order by ordinal desc limit n-qty);
 n:=qty;
 end if;
 if n<qty then
 select coalesce(max(ordinal),0) into ord from public.proposal_cable_records where proposal_id=pid and source_key=k;
 select coalesce(max(sequence),0) into seq from public.proposal_cable_records where proposal_id=pid and prefix=pref;
 insert into public.proposal_cable_records(proposal_id,organization_id,source_key,ordinal,prefix,sequence)
 select pid,org,k,ord+i,pref,seq+i from pg_catalog.generate_series(1,qty-n) i;
 end if;
 return null;
end;
$$;
revoke all on function public.sync_proposal_cable_line() from public,anon,authenticated;
create trigger sync_proposal_cable_line after insert or update or delete on public.proposal_line_items for each row execute function public.sync_proposal_cable_line();
-- Allocate existing unnumbered proposal lines through the same trigger.
update public.proposal_line_items set cable_prefix_snapshot=cable_prefix_snapshot where cable_prefix_snapshot is not null;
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
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended((select proposal_id::text from public.sales_orders where id=p.sales_order_id),0));
 -- Copy the proposal ledger, including retired identifiers, before reconciling project scope.
 insert into public.project_cable_records(project_id,source_key,ordinal,prefix,sequence,room,location,model,retired)
 select p.id,c.source_key,c.ordinal,c.prefix,c.sequence,'','','',c.retired from public.proposal_cable_records c
 join public.sales_orders s on s.proposal_id=c.proposal_id and s.organization_id=c.organization_id where s.id=p.sales_order_id
 on conflict(project_id,source_key,ordinal) do nothing;
 update public.project_cable_records pc set retired=true from public.proposal_cable_records c,public.sales_orders s where s.id=p.sales_order_id and c.proposal_id=s.proposal_id and c.organization_id=p.organization_id and pc.project_id=p.id and pc.source_key=c.source_key and pc.ordinal=c.ordinal and c.retired and not pc.retired;
 for item in
 select l.id,l.quantity,l.cable_prefix_snapshot as cable_prefix,coalesce(r.name,cli.room_name,'Unassigned') room,
 coalesce(cli.install_location,l.description,pr.name,'') location,coalesce(pr.manufacturer_model_number,pr.sku,pr.name,'') model
 from public.sales_orders s join public.proposal_line_items l on l.proposal_id=s.proposal_id and l.organization_id=p.organization_id
 join public.products pr on pr.id=l.product_id and pr.organization_id=p.organization_id
 left join public.proposal_rooms r on r.id=l.room_id and r.organization_id=p.organization_id
 left join public.change_order_line_items cli on cli.id=l.committed_change_order_line_id and cli.organization_id=p.organization_id
 where s.id=p.sales_order_id and s.organization_id=p.organization_id and l.is_hidden is distinct from true and l.cable_prefix_snapshot is not null
 -- Packages are expanded into individual product rows by packageProposalRows.ts.
 -- A parent product with accessories is itself a sold product, not a package container.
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
