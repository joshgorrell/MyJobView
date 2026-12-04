\set ON_ERROR_STOP on
begin;
create role anon;
create role authenticated;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
create table public.profiles(id uuid primary key,organization_id uuid,is_active boolean,role text);
create table public.proposals(id uuid primary key,organization_id uuid);
create table public.projects(id uuid primary key,organization_id uuid,sales_order_id uuid,assigned_pm uuid);
create table public.sales_orders(id uuid primary key,proposal_id uuid,organization_id uuid);
create table public.products(id uuid primary key,organization_id uuid,name text,manufacturer_model_number text,sku text);
create table public.proposal_rooms(id uuid primary key,organization_id uuid,name text);
create table public.change_orders(sales_order_id uuid,status text,is_active boolean);
create table public.change_order_line_items(id uuid,organization_id uuid,room_name text,install_location text);
create table public.proposal_line_items(id uuid primary key,proposal_id uuid,organization_id uuid,quantity numeric,cable_prefix_snapshot text,is_hidden boolean,product_id uuid,room_id uuid,committed_change_order_line_id uuid,description text,sort_order integer);
create table public.project_cable_records(project_id uuid,source_key text,ordinal integer,prefix text,sequence integer,room text,location text,model text,retired boolean default false,primary key(project_id,source_key,ordinal),unique(project_id,prefix,sequence));
\ir ../../supabase/migrations/20261203183000_proposal_cable_numbering.sql
\ir ../../supabase/migrations/20261203190000_cable_notes.sql
\ir ../../supabase/migrations/20261203200000_cable_tracker_auto_sync.sql
\ir ../../supabase/migrations/20261204154000_shared_cable_notes.sql
insert into profiles values ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000010',true,'admin'),('00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000020',true,'admin');
insert into proposals values ('00000000-0000-0000-0000-000000000100','00000000-0000-0000-0000-000000000010');
insert into proposal_line_items(id,proposal_id,organization_id,quantity,cable_prefix_snapshot) values ('00000000-0000-0000-0000-000000000101','00000000-0000-0000-0000-000000000100','00000000-0000-0000-0000-000000000010',3,'DATA');
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',true);
select save_cable_note('00000000-0000-0000-0000-000000000100','00000000-0000-0000-0000-000000000101',1,'Touchscreen');
select save_cable_note('00000000-0000-0000-0000-000000000100','00000000-0000-0000-0000-000000000101',3,'Retired note');
update proposal_line_items set quantity=1;
update proposal_line_items set quantity=3;
do $$begin
 if (select array_agg(sequence order by sequence) from proposal_cable_records where not retired) is distinct from array[1,4,5] then raise exception 'Identifiers reused'; end if;
 if (select note from proposal_cable_records where sequence=1) <> 'Touchscreen' then raise exception 'Note lost'; end if;
 if not exists(select 1 from proposal_cable_records where sequence=3 and retired and note='Retired note') then raise exception 'Retired note lost'; end if;
 if exists(select 1 from proposal_cable_records where sequence in (4,5) and note<>'') then raise exception 'Note copied to new run'; end if;
end$$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',true);
do $$begin
 begin
 perform save_cable_note('00000000-0000-0000-0000-000000000100','00000000-0000-0000-0000-000000000101',1,'Unauthorized');
 raise exception 'Cross dealer write accepted';
 exception when insufficient_privilege then null; end;
end$$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',true);
insert into products values ('00000000-0000-0000-0000-000000000201','00000000-0000-0000-0000-000000000010','Network cable','CAT6','CAT6');
insert into proposal_rooms values ('00000000-0000-0000-0000-000000000202','00000000-0000-0000-0000-000000000010','Kitchen');
update proposal_line_items set product_id='00000000-0000-0000-0000-000000000201',room_id='00000000-0000-0000-0000-000000000202';
insert into sales_orders values ('00000000-0000-0000-0000-000000000301','00000000-0000-0000-0000-000000000100','00000000-0000-0000-0000-000000000010');
insert into projects values ('00000000-0000-0000-0000-000000000302','00000000-0000-0000-0000-000000000010','00000000-0000-0000-0000-000000000301','00000000-0000-0000-0000-000000000001');
set constraints sync_cables_on_project_link immediate;
do $check$begin
 if (select array_agg(sequence order by sequence) from project_cable_records where not retired) is distinct from array[1,4,5] then raise exception 'Handoff changed labels'; end if;
 if not exists(select 1 from project_cable_notes('00000000-0000-0000-0000-000000000302') where ordinal=1 and note='Touchscreen') then raise exception 'Handoff lost note'; end if;
 if exists(select 1 from project_cable_records where not retired and (room<>'Kitchen' or model<>'CAT6')) then raise exception 'Handoff lost room or model'; end if;
end$check$;
insert into change_orders values ('00000000-0000-0000-0000-000000000301','approved',true);
do $check$begin
 begin
 perform generate_project_cables('00000000-0000-0000-0000-000000000302');
 raise exception 'Unapplied change accepted';
 exception when raise_exception then
 if sqlerrm <> 'Unapplied approved change order requires review' then raise; end if;
 end;
end$check$;
-- Simulate the committed proposal-line mutation produced by the existing change-order writer.
update proposal_line_items set quantity=4;
update change_orders set is_active=false;
set constraints sync_cables_on_committed_change immediate;
do $auto$begin
 if (select array_agg(sequence order by sequence) from project_cable_records where not retired) is distinct from array[1,4,5,6] then raise exception 'Automatic change synchronization failed'; end if;
end$auto$;
select generate_project_cables('00000000-0000-0000-0000-000000000302');
do $check$begin
 if (select array_agg(sequence order by sequence) from project_cable_records where not retired) is distinct from array[1,4,5,6] then raise exception 'Committed change duplicated or renumbered cables'; end if;
 if not exists(select 1 from project_cable_notes('00000000-0000-0000-0000-000000000302') where ordinal=1 and note='Touchscreen') then raise exception 'Change lost note'; end if;
end$check$;
-- Exercise actual authenticated-role grants, not just mocked auth.uid as postgres.
grant usage on schema auth to authenticated;
grant select on public.profiles,public.proposals,public.projects,public.sales_orders to authenticated;
alter table public.project_cable_records enable row level security;
revoke all on public.project_cable_records from public,anon,authenticated;
grant select on public.project_cable_records to authenticated;
create function public.get_user_org_id() returns uuid language sql stable as $org$ select organization_id from public.profiles where id=auth.uid() $org$;
create policy project_cable_read on public.project_cable_records for select to authenticated
using (exists(select 1 from public.projects p where p.id=project_id and p.organization_id=public.get_user_org_id())
 and exists(select 1 from public.profiles u where u.id=auth.uid() and u.organization_id=public.get_user_org_id() and u.is_active));
insert into profiles values ('00000000-0000-0000-0000-000000000003','00000000-0000-0000-0000-000000000010',true,'technician');
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000003',true);
do $staff$begin
 if (select count(*) from project_cable_records where not retired) <> 4 then raise exception 'Technician cannot read cables'; end if;
 if not exists(select 1 from project_cable_notes('00000000-0000-0000-0000-000000000302') where note='Touchscreen') then raise exception 'Technician cannot read notes'; end if;
 if has_function_privilege(current_user,'public.sync_project_cables_internal(uuid)','EXECUTE') then raise exception 'Internal sync exposed'; end if;
 begin
 perform generate_project_cables('00000000-0000-0000-0000-000000000302');
 raise exception 'Technician can regenerate';
 exception when insufficient_privilege then null; end;
 perform save_cable_note('00000000-0000-0000-0000-000000000100','00000000-0000-0000-0000-000000000101',1,'Technician update');
 if not exists(select 1 from project_cable_notes('00000000-0000-0000-0000-000000000302') where note='Technician update') then raise exception 'Shared note update missing'; end if;
end$staff$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',true);
do $tenant$begin
 if exists(select 1 from project_cable_records) then raise exception 'Cross dealer cable read'; end if;
 if exists(select 1 from project_cable_notes('00000000-0000-0000-0000-000000000302')) then raise exception 'Cross dealer note read'; end if;
end$tenant$;
reset role;
rollback;
