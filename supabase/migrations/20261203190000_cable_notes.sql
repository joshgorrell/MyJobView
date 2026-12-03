alter table public.proposal_cable_records add column note text not null default '' check(length(note)<=2000);
create function public.save_cable_note(p_proposal_id uuid,p_source_key text,p_ordinal integer,p_note text) returns void
language plpgsql security definer set search_path='' as $$
begin
 if p_note is null or length(p_note)>2000 then raise exception 'Invalid cable note'; end if;
 update public.proposal_cable_records c set note=p_note
 where c.proposal_id=p_proposal_id and c.source_key=p_source_key and c.ordinal=p_ordinal and not c.retired
 and exists(select 1 from public.profiles u where u.id=auth.uid() and u.is_active and u.organization_id=c.organization_id and u.role in ('admin','manager','sales','salesperson'))
 and exists(select 1 from public.proposals p where p.id=c.proposal_id and p.organization_id=c.organization_id);
 if not found then raise exception 'Cable note access denied' using errcode='42501'; end if;
end;
$$;
revoke all on function public.save_cable_note(uuid,text,integer,text) from public,anon;
grant execute on function public.save_cable_note(uuid,text,integer,text) to authenticated;
create function public.project_cable_notes(p_project_id uuid) returns table(proposal_id uuid,source_key text,ordinal integer,note text)
language sql stable security invoker set search_path='' as $$
 select c.proposal_id,c.source_key,c.ordinal,c.note from public.project_cable_records pc
 join public.projects p on p.id=pc.project_id
 join public.sales_orders s on s.id=p.sales_order_id and s.organization_id=p.organization_id
 join public.proposal_cable_records c on c.proposal_id=s.proposal_id and c.organization_id=p.organization_id and c.source_key=pc.source_key and c.ordinal=pc.ordinal
 where pc.project_id=p_project_id and not pc.retired and not c.retired;
$$;
revoke all on function public.project_cable_notes(uuid) from public,anon;
grant execute on function public.project_cable_notes(uuid) to authenticated;
