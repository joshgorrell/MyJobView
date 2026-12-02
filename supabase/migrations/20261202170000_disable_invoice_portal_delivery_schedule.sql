-- Defense in depth for environments where the earlier migration was already applied.
-- Do not activate customer invoice delivery until the controlled billing rollout.
DO $$
BEGIN
  IF pg_catalog.to_regclass('cron.job') IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM cron.job
      WHERE jobname = 'invoice-portal-delivery-every-minute'
    )
  THEN
    PERFORM cron.unschedule('invoice-portal-delivery-every-minute');
  END IF;
END
$$;
