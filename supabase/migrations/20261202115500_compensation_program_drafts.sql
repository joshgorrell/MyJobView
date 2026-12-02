-- Draft configuration only: existing accrual and payout paths do not consume this table.
-- No backfill, activation, or change to existing dealer settings.
CREATE TABLE public.compensation_program_drafts (
  organization_id uuid PRIMARY KEY,
  sales_commissions_enabled boolean NOT NULL,
  project_incentives_enabled boolean NOT NULL DEFAULT false,
  pm_allowance_bps integer NOT NULL CHECK (pm_allowance_bps BETWEEN 0 AND 10000)
);
ALTER TABLE public.compensation_program_drafts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.compensation_program_drafts FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.compensation_program_drafts TO authenticated;
CREATE POLICY compensation_program_drafts_admin
ON public.compensation_program_drafts FOR ALL TO authenticated
USING (EXISTS (
  SELECT 1 FROM public.profiles actor
  WHERE actor.id = auth.uid() AND actor.is_active AND actor.role = 'admin'
    AND actor.organization_id = compensation_program_drafts.organization_id
))
WITH CHECK (EXISTS (
  SELECT 1 FROM public.profiles actor
  WHERE actor.id = auth.uid() AND actor.is_active AND actor.role = 'admin'
    AND actor.organization_id = compensation_program_drafts.organization_id
));
-- Prevent changing the tenant key even for a privileged authenticated client.
REVOKE UPDATE ON public.compensation_program_drafts FROM authenticated;
GRANT UPDATE (sales_commissions_enabled, project_incentives_enabled, pm_allowance_bps)
ON public.compensation_program_drafts TO authenticated;
