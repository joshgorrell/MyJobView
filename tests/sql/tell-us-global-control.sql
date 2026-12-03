\set ON_ERROR_STOP on
begin;
create role anon;
create role authenticated;
create role service_role bypassrls;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
create table public.profiles(id uuid primary key,is_global_admin boolean not null);
create function public.is_global_admin() returns boolean language sql stable security definer set search_path=public as $$select exists(select 1 from profiles where id=auth.uid() and is_global_admin)$$;
insert into profiles values ('00000000-0000-0000-0000-000000000001',true),('00000000-0000-0000-0000-000000000002',false);
\ir ../../supabase/migrations/20261203193000_tell_us_global_toggle.sql
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',true);
do $$begin
 begin perform public.tell_us_get_control(); raise exception 'Unauthorized read succeeded'; exception when insufficient_privilege then null; end;
 begin perform public.tell_us_set_control(true); raise exception 'Unauthorized write succeeded'; exception when insufficient_privilege then null; end;
 begin update public.tell_us_platform_control set ai_enabled=true; raise exception 'Direct write succeeded'; exception when insufficient_privilege then null; end;
end$$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',true);
do $$begin
 if public.tell_us_get_control() is distinct from false then raise exception 'Default not disabled'; end if;
 if public.tell_us_set_control(true) is distinct from true or public.tell_us_get_control() is distinct from true then raise exception 'Enable failed'; end if;
 if public.tell_us_set_control(false) is distinct from false or public.tell_us_get_control() is distinct from false then raise exception 'Disable failed'; end if;
end$$;
reset role;
set local role service_role;
do $$begin
 if (select ai_enabled from public.tell_us_platform_control where singleton) is distinct from false then raise exception 'Worker read failed'; end if;
end$$;
reset role;
set local role anon;
do $$begin
 begin perform public.tell_us_get_control(); raise exception 'Anonymous read succeeded'; exception when insufficient_privilege then null; end;
end$$;
rollback;
