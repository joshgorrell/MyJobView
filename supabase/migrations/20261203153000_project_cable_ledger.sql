create table public.project_cable_records (
 project_id uuid not null references public.projects(id) on delete restrict,
 source_key text not null,
 ordinal integer not null check (ordinal > 0),
 prefix text not null check (prefix ~ '^[A-Z][A-Z0-9]{0,11}$'),
 sequence integer not null check (sequence > 0),
 room text not null default '',
 location text not null default '',
 model text not null default '',
 retired boolean not null default false,
 created_at timestamptz not null default now(),
 primary key(project_id,source_key,ordinal),
 unique(project_id,prefix,sequence)
);
alter table public.project_cable_records enable row level security;
revoke all on public.project_cable_records from public,anon,authenticated;
grant select on public.project_cable_records to authenticated;
create policy project_cable_read on public.project_cable_records for select to authenticated
using (exists(select 1 from public.projects p where p.id=project_id));
-- Writes intentionally unavailable to clients until trusted sold-scope reconciliation is installed.
create function public.guard_project_cable_identity() returns trigger language plpgsql set search_path='' as $$
begin
 if tg_op='DELETE' then raise exception 'Cable identities cannot be deleted'; end if;
 if (old.project_id,old.source_key,old.ordinal,old.prefix,old.sequence) is distinct from
 (new.project_id,new.source_key,new.ordinal,new.prefix,new.sequence) or (old.retired and not new.retired)
 then raise exception 'Cable identities are immutable'; end if;
 return new;
end;
$$;
create trigger guard_project_cable_identity before update or delete on public.project_cable_records
for each row execute function public.guard_project_cable_identity();
