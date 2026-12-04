create or replace function public.save_cable_note(p_proposal_id uuid,p_source_key text,p_ordinal integer,p_note text) returns void
language plpgsql security definer set search_path='' as $$
begin
 if p_note is null or length(p_note)>2000 then raise exception 'Invalid cable note'; end if;
 update public.proposal_cable_records c set note=p_note
 where c.proposal_id=p_proposal_id and c.source_key=p_source_key and c.ordinal=p_ordinal and not c.retired
 and exists(select 1 from public.profiles u where u.id=auth.uid() and u.is_active and u.organization_id=c.organization_id)
 and exists(select 1 from public.proposals p where p.id=c.proposal_id and p.organization_id=c.organization_id);
 if not found then raise exception 'Cable note access denied' using errcode='42501'; end if;
end;
$$;
revoke all on function public.save_cable_note(uuid,text,integer,text) from public,anon;
grant execute on function public.save_cable_note(uuid,text,integer,text) to authenticated;
