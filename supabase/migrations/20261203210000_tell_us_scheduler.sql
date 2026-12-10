-- No live activation: missing Vault entries cause a no-op.
create extension if not exists pg_cron;
create extension if not exists pg_net;
create or replace function public.tell_us_schedule_tick()
returns void language plpgsql security definer set search_path = '' as $$
declare endpoint text; credential text; enabled text;
begin
 select decrypted_secret into enabled from vault.decrypted_secrets where name='tell_us_scheduler_enabled';
 if enabled is distinct from 'true' then return; end if;
 select decrypted_secret into endpoint from vault.decrypted_secrets where name='tell_us_project_url';
 select decrypted_secret into credential from vault.decrypted_secrets where name='tell_us_scheduler_service_key';
 if endpoint is null or endpoint !~ '^https://[a-z0-9]+[.]supabase[.]co$' or coalesce(credential,'')='' then return; end if;
 perform net.http_post(url:=endpoint||'/functions/v1/tell-us-background-worker',
 headers:=jsonb_build_object('Authorization','Bearer '||credential,'apikey',credential,'Content-Type','application/json'),
 body:='{}'::jsonb,timeout_milliseconds:=180000);
end;
$$;
revoke all on function public.tell_us_schedule_tick() from public,anon,authenticated;
grant execute on function public.tell_us_schedule_tick() to service_role;
-- Retire the earlier independent schedules before registering the canonical worker.
select cron.unschedule(jobid) from cron.job
 where jobname in ('tell-us-investigation-worker','tell-us-notification-worker');
revoke execute on function public.tell_us_dispatch_worker(text) from service_role;
select cron.schedule('tell-us-background-worker','* * * * *','select public.tell_us_schedule_tick()');
