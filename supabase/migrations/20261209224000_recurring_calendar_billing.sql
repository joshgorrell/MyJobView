-- Opt in only new subscriptions created from a prorated activation invoice.
ALTER TABLE public.recurring_subscriptions
  ADD COLUMN calendar_billing_months smallint,
  ADD CONSTRAINT recurring_calendar_billing_anchor CHECK (
    calendar_billing_months IS NULL OR
    (calendar_billing_months IN (1, 3, 12) AND next_billing_date IS NOT NULL
      AND extract(day FROM next_billing_date) = 1)
  );

-- Preserve the installed generator, including unrelated hosted fixes.
DO $migration$
DECLARE
  definition text := pg_get_functiondef('public.generate_recurring_invoices()'::regprocedure);
  old_period text := $old$v_period_end := v_period_start \+ \(v_sub\.billing_interval_days \|\| ' days'\)::interval - 1;[[:space:]]+v_next_date := v_period_end \+ 1;$old$;
  old_due text := 'CURRENT_DATE, CURRENT_DATE + 10, v_subtotal, v_tax_amount, v_total,';
  old_selection text := $old$AND rs[.]next_billing_date <= CURRENT_DATE[[:space:]]+LOOP$old$;
BEGIN
  IF definition !~ old_period OR strpos(definition, old_due) = 0
     OR definition !~ old_selection THEN
    RAISE EXCEPTION 'Recurring invoice generator differs from the expected scheduling and due-date logic';
  END IF;

  definition := regexp_replace(definition, old_period, $new$IF v_sub.calendar_billing_months IS NOT NULL THEN
            v_next_date := (v_period_start + make_interval(months => v_sub.calendar_billing_months))::date;
            v_period_end := v_next_date - 1;
          ELSE
            v_next_date := v_period_start + v_sub.billing_interval_days::integer;
            v_period_end := v_next_date - 1;
          END IF;$new$);
  definition := replace(definition, old_due, $new$CURRENT_DATE, CASE WHEN v_sub.calendar_billing_months IS NOT NULL
              THEN CURRENT_DATE ELSE CURRENT_DATE + 10 END, v_subtotal, v_tax_amount, v_total,$new$);
  definition := regexp_replace(definition, old_selection, $new$AND rs.next_billing_date <= CURRENT_DATE
        FOR UPDATE OF rs SKIP LOCKED
      LOOP$new$);
  IF strpos(definition, 'IF v_is_annual THEN') = 0 THEN
    RAISE EXCEPTION 'Recurring invoice generator differs from the expected discount logic';
  END IF;
  definition := replace(definition, 'IF v_is_annual THEN',
    'IF v_is_annual AND v_sub.calendar_billing_months IS NULL THEN');
  EXECUTE definition;
END
$migration$;
