-- Retain the approved transaction tax context during atomic draft creation.
-- Keep the existing caller permissions, locks, and billing allocations.
DO $migration$
DECLARE
  definition text := pg_get_functiondef(
    'public.create_sales_order_invoice_atomic(jsonb,jsonb,jsonb,jsonb,jsonb)'::regprocedure
  );
  insert_columns constant text := 'invoice_date, due_date, status, subtotal, tax_amount, total,';
BEGIN
  IF array_length(string_to_array(definition, insert_columns), 1) IS DISTINCT FROM 3 THEN
    RAISE EXCEPTION 'Unexpected Sales Order invoice insert definition';
  END IF;
  EXECUTE replace(definition, insert_columns,
    'invoice_date, due_date, status, subtotal, tax_amount, tax_rate, total,
    jobsite_address, jobsite_city, jobsite_state, jobsite_zip,');
END;
$migration$;
