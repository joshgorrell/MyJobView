-- Store a service invoice's tax destination separately from its billing address.
-- Use that address in the existing TaxJar calculation and verification snapshot.
DO $migration$
DECLARE
  save_definition text := pg_get_functiondef(
    'public.save_work_order_invoice(uuid,uuid[],jsonb,jsonb,boolean,boolean,uuid)'::regprocedure
  );
  context_definition text := pg_get_functiondef('public.calculate_tax_context(text,uuid)'::regprocedure);
  subtotal_anchor constant text := 'v_taxable_subtotal := v_material_amount + v_labor_amount + v_freight_amount
+ v_design_fee_amount + v_pm_amount + v_ccf_amount;';
  line_anchor constant text := 'WHERE ili.invoice_id = p_transaction_id;';
  destination_anchor constant text := 'v_destination_result := resolve_tax_destination(v_state, v_org_id, v_contact_id);';
BEGIN
  IF strpos(save_definition, 'subtotal=v_subtotal,tax_amount=') = 0
    OR strpos(save_definition, 'billing_city,billing_state,billing_zip)') = 0
    OR strpos(save_definition, 'header.billing_city,header.billing_state,header.billing_zip) RETURNING') = 0
    OR strpos(context_definition, destination_anchor) = 0
    OR strpos(context_definition, subtotal_anchor) = 0
    OR strpos(context_definition, line_anchor) = 0
    OR strpos(context_definition, 'v_tax_amount := round(v_taxable_subtotal * v_tax_rate / 100, 2);') = 0 THEN
    RAISE EXCEPTION 'Unexpected invoice tax function definition';
  END IF;

  save_definition := replace(save_definition, 'subtotal=v_subtotal,tax_amount=',
    'jobsite_address=header.jobsite_address,jobsite_city=header.jobsite_city,' ||
    'jobsite_state=header.jobsite_state,jobsite_zip=header.jobsite_zip,subtotal=v_subtotal,tax_amount=');
  save_definition := replace(save_definition, 'billing_city,billing_state,billing_zip)',
    'billing_city,billing_state,billing_zip,jobsite_address,jobsite_city,jobsite_state,jobsite_zip)');
  EXECUTE replace(save_definition, 'header.billing_city,header.billing_state,header.billing_zip) RETURNING',
    'header.billing_city,header.billing_state,header.billing_zip,header.jobsite_address,' ||
    'header.jobsite_city,header.jobsite_state,header.jobsite_zip) RETURNING');

  context_definition := replace(context_definition, destination_anchor, destination_anchor || $body$
IF p_transaction_type = 'invoice' THEN
  v_destination_result := v_destination_result || jsonb_build_object(
    'street', v_jobsite_street, 'city', v_jobsite_city,
    'state', v_jobsite_state, 'zip', v_jobsite_zip
  );
END IF;
$body$);
  context_definition := replace(context_definition, line_anchor,
    'WHERE ili.invoice_id = p_transaction_id AND ili.is_taxable IS DISTINCT FROM false;');
  context_definition := replace(context_definition, subtotal_anchor, subtotal_anchor || $body$
IF p_transaction_type = 'invoice' THEN
  SELECT COALESCE(sum(amount), 0) INTO v_taxable_subtotal
  FROM (VALUES
    (v_material_amount, v_material_taxability),
    (v_labor_amount, v_labor_taxability),
    (v_freight_amount, v_freight_taxability),
    (v_design_fee_amount, v_design_fee_taxability),
    (v_pm_amount, v_pm_taxability),
    (v_ccf_amount, v_ccf_taxability)
  ) AS classified(amount, rule)
  WHERE rule->>'taxability_status' = 'taxable';
END IF;
$body$);
  EXECUTE replace(context_definition, 'v_tax_amount := round(v_taxable_subtotal * v_tax_rate / 100, 2);',
    $body$IF p_transaction_type = 'invoice' THEN
  v_tax_amount := round(v_taxable_subtotal * v_tax_rate, 2);
ELSE
  v_tax_amount := round(v_taxable_subtotal * v_tax_rate / 100, 2);
END IF;$body$);
END;
$migration$;
