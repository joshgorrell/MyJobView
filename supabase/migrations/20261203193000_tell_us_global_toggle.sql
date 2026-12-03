create table public.tell_us_platform_control (
 singleton boolean primary key default true check (singleton),
 ai_enabled boolean not null default false,
 updated_at timestamptz not null default now(),
 updated_by uuid
);
alter table public.tell_us_platform_control enable row level security;
revoke all on public.tell_us_platform_control from public,anon,authenticated;
grant select on public.tell_us_platform_control to service_role;
insert into public.tell_us_platform_control(singleton) values(true);
create function public.tell_us_get_control() returns boolean
language plpgsql security definer set search_path='' as $$
begin
 if not coalesce(public.is_global_admin(),false) then raise exception 'Forbidden' using errcode='42501'; end if;
 return (select ai_enabled from public.tell_us_platform_control where singleton);
end; $$;
create function public.tell_us_set_control(p_enabled boolean) returns boolean
language plpgsql security definer set search_path='' as $$
begin
 if not coalesce(public.is_global_admin(),false) then raise exception 'Forbidden' using errcode='42501'; end if;
 if p_enabled is null then raise exception 'Required setting'; end if;
 update public.tell_us_platform_control set ai_enabled=p_enabled,updated_at=now(),updated_by=auth.uid() where singleton;
 if not found then raise exception 'Missing platform control'; end if;
 return p_enabled;
end; $$;
revoke all on function public.tell_us_get_control() from public,anon;
revoke all on function public.tell_us_set_control(boolean) from public,anon;
grant execute on function public.tell_us_get_control(),public.tell_us_set_control(boolean) to authenticated;
