-- #1370: worker primitives only; no live sender or scheduler changes.
alter table public.tell_us_notification_outbox add column lease_token uuid;
create index tell_us_outbox_expired_idx on public.tell_us_notification_outbox(lease_until) where status = 'sending';

create function public.tell_us_claim_notifications(p_limit integer default 10)
returns setof public.tell_us_notification_outbox
language sql security invoker set search_path = '' as $$
  with exhausted as (
    update public.tell_us_notification_outbox
    set status = 'failed', lease_until = null, lease_token = null
    where status = 'sending' and lease_until <= now() and attempts >= 8
    returning id
  ), candidates as (
    select id from public.tell_us_notification_outbox
    where attempts < 8 and (
      (status = 'pending' and next_attempt_at <= now()) or
      (status = 'sending' and lease_until <= now())
    )
    order by next_attempt_at, id
    limit least(50, greatest(0, coalesce(p_limit, 0)))
    for update skip locked
  )
  update public.tell_us_notification_outbox o
  set status = 'sending', attempts = o.attempts + 1,
      lease_until = now() + interval '5 minutes', lease_token = gen_random_uuid()
  from candidates c where o.id = c.id returning o.*;
$$;

create function public.tell_us_finish_notification(p_id uuid, p_token uuid, p_sent boolean)
returns boolean language plpgsql security invoker set search_path = '' as $$
begin
  if p_sent is null then return false; end if;
  update public.tell_us_notification_outbox
  set status = case when p_sent then 'sent' when attempts >= 8 then 'failed' else 'pending' end,
      sent_at = case when p_sent then now() else null end,
      next_attempt_at = case when p_sent then next_attempt_at else now() + make_interval(mins => least(60, 1 << least(attempts, 6))) end,
      lease_token = null, lease_until = null
  where id = p_id and status = 'sending' and lease_token = p_token and lease_until > now();
  return found;
end;
$$;
revoke all on function public.tell_us_claim_notifications(integer) from public, anon, authenticated;
revoke all on function public.tell_us_finish_notification(uuid,uuid,boolean) from public, anon, authenticated;
grant execute on function public.tell_us_claim_notifications(integer) to service_role;
grant execute on function public.tell_us_finish_notification(uuid,uuid,boolean) to service_role;
