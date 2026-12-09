-- Staff approval creates the order. Billing records are created separately.
DO $migration$
DECLARE
  existing_check text;
  approval_sql text := pg_get_functiondef('public.handle_unified_proposal_approval()'::regprocedure);
  notification_sql text := pg_get_functiondef('public.notify_pending_deposit()'::regprocedure);
  deposit_branch constant text := 'ELSIF NOT v_require_deposit THEN';
  deposit_case constant text := 'WHEN v_require_deposit AND NOT NEW.deposit_paid THEN';
  notification_condition constant text := 'AND NEW.require_deposit IS TRUE';
BEGIN
  SELECT pg_get_expr(conbin, conrelid) INTO existing_check
  FROM pg_constraint
  WHERE conrelid = 'public.proposals'::regclass
    AND conname = 'proposals_billing_action_type_check';

  IF existing_check IS NOT NULL THEN
    ALTER TABLE public.proposals DROP CONSTRAINT proposals_billing_action_type_check;
    EXECUTE format(
      'ALTER TABLE public.proposals ADD CONSTRAINT proposals_billing_action_type_check CHECK ((%s) OR billing_action_type = %L)',
      existing_check, 'manual_billing'
    );
  END IF;

  IF strpos(approval_sql, deposit_branch) = 0
      OR strpos(approval_sql, deposit_case) = 0
      OR strpos(notification_sql, notification_condition) = 0 THEN
    RAISE EXCEPTION 'Proposal approval functions differ from the expected billing workflow';
  END IF;

  -- Keep PO validation and the shared Sales Order and Project creation.
  approval_sql := replace(approval_sql, deposit_branch, $branch$ELSIF v_accepted_via_method = 'verbal' AND NEW.billing_action_type = 'manual_billing' THEN
    v_sales_order_status := 'planning';
ELSIF NOT v_require_deposit THEN$branch$);
  approval_sql := replace(approval_sql, deposit_case,
    'WHEN NEW.billing_action_type IS DISTINCT FROM ''manual_billing'' AND v_require_deposit AND NOT NEW.deposit_paid THEN');
  EXECUTE approval_sql;

  notification_sql := replace(notification_sql, notification_condition,
    'AND NEW.billing_action_type IS DISTINCT FROM ''manual_billing'' AND NEW.require_deposit IS TRUE');
  EXECUTE notification_sql;
END;
$migration$;
