-- Read-only release gate. Run on the intended Supabase target as an authorized administrator.
-- No generation, billing, customer reads, notices, or writes. Do not repair the ledger
-- or activate automation merely because a migration version is present.
WITH expected_migrations(version) AS (
  VALUES ('20261211133000'),
         ('20261211145000'),
         ('20261211151000'),
         ('20261211154000'),
         ('20261211160000'),
         ('20261211162000'),
         ('20261211174000'),
         ('20261211180000'),
         ('20261211190000'),
         ('20261211193000'),
         ('20261211200000'),
         ('20261211203000'),
         ('20261211210000'),
         ('20261211213000'),
         ('20261211220000'),
         ('20261212140500'),
         ('20261212152000')
), expected_routines(signature) AS (
  VALUES ('public.update_monitoring_cost(uuid,text,uuid,integer,integer)'),
         ('public.save_monitoring_rate_proposals(uuid,uuid,date,jsonb)'),
         ('public.record_monitoring_rate_review(uuid,uuid,text,text,boolean,date,date,date)'),
         ('public.save_monitoring_rate_notice_draft(uuid,uuid,text,text,text,text)'),
         ('public.save_monitoring_rate_campaign_drafts(uuid,uuid[],text,text,text)'),
         ('public.approve_monitoring_rate_proposals(uuid,uuid[])'),
         ('public.cancel_monitoring_rate_approval(uuid,uuid,text)'),
         ('public.contact_monitoring_summary(uuid)'),
         ('public.contact_monitoring_indicators(uuid[])'),
         ('public.contact_monitoring_balance(uuid)'),
         ('public.monitoring_rate_schedule_readiness(uuid)'),
         ('public.monitoring_rate_application_history(uuid)'),
         ('public.monitoring_documentation_readiness(uuid)'),
         ('public.monitoring_acquisition_review_status(uuid)'),
         ('public.record_monitoring_acquisition_review(uuid,uuid,text,text,text,text,text,text)'),
         ('private.apply_monitoring_rate_for_subscription(uuid,date)'),
         ('private.monitoring_rate_baseline(uuid,uuid)')
), expected_columns(table_name,column_name) AS (
  VALUES ('security_monitoring_providers','monthly_default_cost_cents'),
         ('security_monitoring_accounts','monthly_override_cost_cents'),
         ('security_contracts','other_monthly_cost_cents'),
         ('security_contracts','financing_monthly_cost_cents')
), generator AS (
  SELECT coalesce(pg_get_functiondef(to_regprocedure('public.generate_recurring_invoices()')),'') AS definition
), checks AS (
  SELECT 'monitoring release' AS gate, 'migration ' || e.version AS item,
         EXISTS (SELECT 1 FROM supabase_migrations.schema_migrations m WHERE m.version=e.version) AS ready
  FROM expected_migrations e
  UNION ALL
  SELECT 'monitoring release', 'routine ' || signature, to_regprocedure(signature) IS NOT NULL FROM expected_routines
  UNION ALL
  SELECT 'monitoring release', 'column public.' || e.table_name || '.' || e.column_name,
         EXISTS (SELECT 1 FROM information_schema.columns c WHERE c.table_schema='public'
           AND c.table_name=e.table_name AND c.column_name=e.column_name AND c.data_type='integer')
  FROM expected_columns e
  UNION ALL
  SELECT 'automatic rate application (separate gate)', 'calendar billing migration 20261209224000',
         EXISTS (SELECT 1 FROM supabase_migrations.schema_migrations WHERE version='20261209224000')
  UNION ALL
  SELECT 'automatic rate application (separate gate)', 'calendar billing column',
         EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public'
           AND table_name='recurring_subscriptions' AND column_name='calendar_billing_months')
  UNION ALL
  SELECT 'automatic rate application (separate gate)', 'installed recurring generator calendar cadence',
         strpos(definition,'calendar_billing_months')>0 AND strpos(definition,'make_interval(months')>0 FROM generator
  UNION ALL
  SELECT 'automatic rate application (separate gate)', 'installed recurring generator row lock',
         definition ~* 'FOR[[:space:]]+UPDATE[[:space:]]+OF[[:space:]]+rs[[:space:]]+SKIP[[:space:]]+LOCKED' FROM generator
  UNION ALL
  SELECT 'automatic rate application (separate gate)', 'installed recurring generator rate hook',
         strpos(definition,'private.apply_monitoring_rate_for_subscription(')>0 FROM generator
  UNION ALL
  SELECT 'automatic rate application (separate gate)', 'installed recurring generator period tracking',
         strpos(definition,'recurring_invoices')>0 AND definition ~* 'INSERT[[:space:]]+INTO[[:space:]]+(public[.])?recurring_invoices' FROM generator
)
SELECT gate,item,CASE WHEN ready THEN 'PRESENT' ELSE 'BLOCKED' END AS status
FROM checks ORDER BY gate,item;
