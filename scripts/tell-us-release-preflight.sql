-- Run with psql as platform operator. Never returns secret values.
begin read only;
select name, ready from (values
 ('private submissions table',to_regclass('public.tell_us_submissions') is not null),
 ('private outbox table',to_regclass('public.tell_us_notification_outbox') is not null),
 ('global control table',to_regclass('public.tell_us_platform_control') is not null),
 ('investigation claim RPC',to_regprocedure('public.tell_us_claim_investigation()') is not null),
 ('delivery freeze RPC',to_regprocedure('public.tell_us_freeze_delivery(uuid,uuid,text)') is not null),
 ('background scheduler',exists(select 1 from cron.job where jobname='tell-us-background-worker' and active)),
 ('scheduler opt-in',exists(select 1 from vault.decrypted_secrets where name='tell_us_scheduler_enabled' and decrypted_secret='true')),
 ('project URL vault entry',exists(select 1 from vault.secrets where name='tell_us_project_url')),
 ('service role vault entry',exists(select 1 from vault.secrets where name='tell_us_scheduler_service_key'))
) as checks(name,ready);
select c.relname,c.relrowsecurity as rls_enabled,
 has_table_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,DELETE') as anon_access,
 has_table_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,DELETE') as authenticated_access
 from pg_class c join pg_namespace n on n.oid=c.relnamespace
 where n.nspname='public' and c.relkind='r' and c.relname like 'tell_us_%';
select p.proname,pg_get_function_identity_arguments(p.oid) as arguments,
 has_function_privilege('anon',p.oid,'EXECUTE') as anon_execute,
 has_function_privilege('authenticated',p.oid,'EXECUTE') as authenticated_execute
 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 where n.nspname='public' and p.proname like 'tell_us_%';
rollback;
