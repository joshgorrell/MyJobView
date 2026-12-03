-- Vault values are provisioned separately by platform operations; no credentials in cron text.
create or replace function public.tell_us_dispatch_worker(p_worker text)
returns bigint language plpgsql security definer set search_path = '' as $$
declare v_url text; v_key text; v_request bigint;
begin
 if p_worker not in ('tell-us-investigation-worker','tell-us-notification-worker') or p_worker is null then
  raise exception 'Unsupported worker';
 end if;
 select decrypted_secret into v_url from vault.decrypted_secrets where name='tell_us_project_url';
 select decrypted_secret into v_key from vault.decrypted_secrets where name='tell_us_service_role_key';
 if v_url is null or v_key is null or v_url !~ '^https://[a-z0-9]+[.]supabase[.]co$' or length(v_key)<20 then
  return null;
 end if;
 select net.http_post(url:=v_url||'/functions/v1/'||p_worker,
  headers:=jsonb_build_object('Authorization','Bearer '||v_key,'Content-Type','application/json'),
  body:='{}'::jsonb,timeout_milliseconds:=120000) into v_request;
 return v_request;
end;
$$;
revoke all on function public.tell_us_dispatch_worker(text) from public,anon,authenticated;
grant execute on function public.tell_us_dispatch_worker(text) to service_role;
select cron.schedule('tell-us-investigation-worker','* * * * *',$job$select public.tell_us_dispatch_worker('tell-us-investigation-worker');$job$);
select cron.schedule('tell-us-notification-worker','* * * * *',$job$select public.tell_us_dispatch_worker('tell-us-notification-worker');$job$);
