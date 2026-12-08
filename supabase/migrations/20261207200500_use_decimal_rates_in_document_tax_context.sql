-- Use the same classification subtotal and decimal rate for all document types.
DO $migration$
DECLARE
  definition text := pg_get_functiondef('public.calculate_tax_context(text,uuid)'::regprocedure);
  percentage_calc constant text := 'v_tax_amount := round(v_taxable_subtotal * v_tax_rate / 100, 2);';
  subtotal_start constant text := $old$v_taxable_subtotal := v_material_amount + v_labor_amount + v_freight_amount
+ v_design_fee_amount + v_pm_amount + v_ccf_amount;
IF p_transaction_type = 'invoice' THEN
  SELECT COALESCE(sum(amount), 0) INTO v_taxable_subtotal$old$;
  subtotal_end constant text := $old$WHERE rule->>'taxability_status' = 'taxable';
END IF;$old$;
BEGIN
  IF strpos(definition, percentage_calc) = 0
     OR strpos(definition, subtotal_start) = 0
     OR strpos(definition, subtotal_end) = 0 THEN
    RAISE EXCEPTION 'Unexpected document tax context definition';
  END IF;
  definition := replace(definition, subtotal_start,
    'SELECT COALESCE(sum(amount), 0) INTO v_taxable_subtotal');
  definition := replace(definition, subtotal_end, 'WHERE rule->>''taxability_status'' = ''taxable'';');
  EXECUTE replace(definition, percentage_calc, 'v_tax_amount := round(v_taxable_subtotal * v_tax_rate, 2);');
END;
$migration$;
