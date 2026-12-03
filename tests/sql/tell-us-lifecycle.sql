\set ON_ERROR_STOP on
begin;
create role anon;
create role authenticated;
create role service_role bypassrls;
\ir ../../supabase/migrations/20261130214500_tell_us_intake_queue.sql
\ir ../../supabase/migrations/20261201193000_tell_us_outbox_leases.sql
\ir ../../supabase/migrations/20261202131000_tell_us_ai_first_queue.sql
\ir ../../supabase/migrations/20261202212500_tell_us_private_attachments.sql
\ir ../../supabase/migrations/20261203200000_tell_us_email_snapshot.sql
\ir ../../supabase/migrations/20261203201500_tell_us_ci_wait.sql
set local role service_role;
do $$
declare u uuid:=gen_random_uuid(); k uuid:=gen_random_uuid(); s uuid; t uuid; a jsonb:='[{"filename":"test.txt","contentType":"text/plain","content":"dGVzdA=="}]'; report record; mail record; retry record;
begin
 s:=public.tell_us_enqueue_with_attachments(u,null,k,'bug','Test report',null,a);
 if s is distinct from public.tell_us_enqueue_with_attachments(u,null,k,'bug','Test report',null,a) then raise exception 'Duplicate intake'; end if;
 if exists(select 1 from public.tell_us_notification_outbox) then raise exception 'Premature email'; end if;
 select * into strict report from public.tell_us_claim_investigation();
 if report.id<>s or report.attachments<>a then raise exception 'Report mismatch'; end if;
 if public.tell_us_finish_investigation(s,gen_random_uuid(),'stale') then raise exception 'Stale investigator accepted'; end if;
 if not public.tell_us_finish_investigation(s,report.investigation_token,'AI disabled. Admin review required.') then raise exception 'Outcome failed'; end if;
 if public.tell_us_finish_investigation(s,report.investigation_token,'duplicate') then raise exception 'Duplicate outcome'; end if;
 select * into strict mail from public.tell_us_claim_notifications(5);
 if mail.recipient<>'MJV@ksav.com' or mail.event_key<>'outcome' then raise exception 'Invalid delivery'; end if;
 if public.tell_us_defer_review_delivery(mail.id,gen_random_uuid()) then raise exception 'Stale deferral accepted'; end if;
 if not public.tell_us_defer_review_delivery(mail.id,mail.lease_token) then raise exception 'Deferral failed'; end if;
 update public.tell_us_notification_outbox set next_attempt_at=now() where id=mail.id;
 select * into strict mail from public.tell_us_claim_notifications(5);
 if mail.attempts<>1 then raise exception 'Deferral consumed attempt'; end if;
 update public.tell_us_submissions set investigation_deadline=now() where id=s;
 if public.tell_us_defer_review_delivery(mail.id,mail.lease_token) then raise exception 'Deadline ignored'; end if;
 if public.tell_us_freeze_delivery(mail.id,gen_random_uuid(),'stale') is not null then raise exception 'Stale freeze accepted'; end if;
 if public.tell_us_freeze_delivery(mail.id,mail.lease_token,'First snapshot') is distinct from 'First snapshot' then raise exception 'Freeze failed'; end if;
 if not public.tell_us_finish_notification(mail.id,mail.lease_token,false) then raise exception 'Retry failed'; end if;
 update public.tell_us_notification_outbox set next_attempt_at=now() where id=mail.id;
 select * into strict retry from public.tell_us_claim_notifications(5);
 if retry.id<>mail.id or retry.lease_token=mail.lease_token then raise exception 'Retry identity failure'; end if;
 if public.tell_us_freeze_delivery(retry.id,retry.lease_token,'Changed snapshot') is distinct from 'First snapshot' then raise exception 'Retry payload changed'; end if;
 if public.tell_us_finish_notification(mail.id,mail.lease_token,true) then raise exception 'Stale sender accepted'; end if;
 if not public.tell_us_finish_notification(retry.id,retry.lease_token,true) then raise exception 'Completion failed'; end if;
 if exists(select 1 from public.tell_us_claim_notifications(5)) then raise exception 'Duplicate send'; end if;
 t:=public.tell_us_enqueue_with_attachments(u,null,gen_random_uuid(),'idea','Deadline report',null,'[]');
 update public.tell_us_submissions set investigation_deadline=now() where id=t;
 if public.tell_us_expire_investigations()<>1 then raise exception 'Deadline fallback missing'; end if;
 if public.tell_us_expire_investigations()<>0 then raise exception 'Duplicate fallback'; end if;
 if (select count(*) from public.tell_us_notification_outbox)<>2 then raise exception 'Incorrect outbox count'; end if;
end$$;
rollback;
