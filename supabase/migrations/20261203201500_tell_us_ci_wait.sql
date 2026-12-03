create function public.tell_us_defer_review_delivery(p_id uuid,p_token uuid)
returns boolean language plpgsql security invoker set search_path='' as $$
begin
 update public.tell_us_notification_outbox o
 set status='pending',attempts=greatest(0,o.attempts-1),lease_token=null,lease_until=null,
 next_attempt_at=least(now()+interval '1 minute',s.investigation_deadline)
 from public.tell_us_submissions s
 where o.submission_id=s.id and o.id=p_id and o.lease_token=p_token
 and o.status='sending' and o.lease_until>now() and o.event_key='outcome'
 and o.delivery_outcome is null and s.investigation_deadline>now()+interval '30 seconds';
 return found;
end;$$;
revoke all on function public.tell_us_defer_review_delivery(uuid,uuid) from public,anon,authenticated;
grant execute on function public.tell_us_defer_review_delivery(uuid,uuid) to service_role;
