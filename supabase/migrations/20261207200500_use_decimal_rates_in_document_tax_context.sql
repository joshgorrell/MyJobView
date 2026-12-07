-- Proposals, change orders, and invoices store decimal tax rates.
DO $migration$
DECLARE
  definition text := pg_get_functiondef('public.calculate_tax_context(text,uuid)'::regprocedure);
  percentage_calc constant text := 'v_tax_amount := round(v_taxable_subtotal * v_tax_rate / 100, 2);';
BEGIN
  IF strpos(definition, percentage_calc) = 0 THEN
    RAISE EXCEPTION 'Unexpected document tax rate calculation';
  END IF;
  EXECUTE replace(definition, percentage_calc, 'v_tax_amount := round(v_taxable_subtotal * v_tax_rate, 2);');
END;
$migration$;
