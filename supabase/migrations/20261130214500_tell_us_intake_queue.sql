-- Foundation for #1370. No client access; future server handlers must authorize callers.
create table public.tell_us_submissions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  organization_id uuid,
  request_key uuid not null,
  feedback_type text not null check (feedback_type in ('bug','idea','general')),
  message text not null check (char_length(btrim(message)) between 1 and 10000),
  page_path text,
  status text not null default 'received' check (status in ('received','investigating','awaiting_user','admin_review','resolved','failed')),
  created_at timestamptz not null default now(),
  unique (user_id, request_key)
);
alter table public.tell_us_submissions enable row level security;
revoke all on public.tell_us_submissions from public, anon, authenticated;
grant select, insert, update on public.tell_us_submissions to service_role;

create table public.tell_us_notification_outbox (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null references public.tell_us_submissions(id) on delete restrict,
  event_key text not null,
  recipient text not null default 'MJV@ksav.com' check (recipient = 'MJV@ksav.com'),
  status text not null default 'pending' check (status in ('pending','sending','sent','failed')),
  attempts integer not null default 0 check (attempts >= 0),
  next_attempt_at timestamptz not null default now(),
  lease_until timestamptz,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  unique (submission_id, event_key)
);
alter table public.tell_us_notification_outbox enable row level security;
revoke all on public.tell_us_notification_outbox from public, anon, authenticated;
grant select, insert, update on public.tell_us_notification_outbox to service_role;
create index tell_us_outbox_pending_idx on public.tell_us_notification_outbox(next_attempt_at) where status = 'pending';

-- Atomic receipt creation; repeated requests cannot enqueue duplicate receipts.
create function public.tell_us_enqueue_receipt(
  p_user_id uuid, p_organization_id uuid, p_request_key uuid,
  p_feedback_type text, p_message text, p_page_path text
) returns uuid language plpgsql security invoker set search_path = '' as $$
declare v_id uuid;
begin
  insert into public.tell_us_submissions(user_id, organization_id, request_key, feedback_type, message, page_path)
  values (p_user_id, p_organization_id, p_request_key, p_feedback_type, p_message, p_page_path)
  on conflict (user_id, request_key) do nothing returning id into v_id;
  if v_id is null then
    select id into strict v_id from public.tell_us_submissions
      where user_id = p_user_id and request_key = p_request_key;
  end if;
  insert into public.tell_us_notification_outbox(submission_id,event_key)
  values (v_id,'receipt') on conflict (submission_id,event_key) do nothing;
  return v_id;
end;
$$;
revoke all on function public.tell_us_enqueue_receipt(uuid,uuid,uuid,text,text,text) from public, anon, authenticated;
grant execute on function public.tell_us_enqueue_receipt(uuid,uuid,uuid,text,text,text) to service_role;
