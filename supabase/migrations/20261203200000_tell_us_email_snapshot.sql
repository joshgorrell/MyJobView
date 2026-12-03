alter table public.tell_us_notification_outbox add column delivery_outcome text;
create function public.tell_us_freeze_delivery(p_id uuid,p_token uuid,p_outcome text)
returns text language plpgsql security invoker set search_path='' as $$
declare v_text text;
begin
 if p_outcome is null or char_length(p_outcome) not between 1 and 8000 then return null; end if;
 update public.tell_us_notification_outbox
 set delivery_outcome=coalesce(delivery_outcome,p_outcome)
 where id=p_id and lease_token=p_token and status='sending' and lease_until>now() and event_key='outcome'
 returning delivery_outcome into v_text;
 return v_text;
end;$$;
revoke all on function public.tell_us_freeze_delivery(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.tell_us_freeze_delivery(uuid,uuid,text) to service_role;
