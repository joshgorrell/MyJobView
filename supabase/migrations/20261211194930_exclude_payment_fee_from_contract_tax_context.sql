-- Payment-method fees belong to invoice payment activity, not contract pricing.
-- Restore the proposal/CO exclusion from 20260921154650, which later tax-context
-- schema repairs unintentionally removed. Preserve the current invoice branch,
-- taxability rules, decimal rate, destination and authorization behavior.
DO $migration$
DECLARE
  definition text := pg_get_functiondef('public.calculate_tax_context(text,uuid)'::regprocedure);
  proposal_anchor constant text := $old$-- CCF from proposal-level field
SELECT COALESCE(credit_card_fee_amount, 0) INTO v_ccf_amount
FROM proposals WHERE id = p_transaction_id;$old$;
  co_anchor constant text := $old$SELECT COALESCE(SUM(CASE WHEN tc.code = 'credit_card_fee' THEN coli.change_amount ELSE 0 END), 0)
INTO v_ccf_amount
FROM change_order_line_items coli
LEFT JOIN tax_classifications tc ON tc.id = coli.tax_classification_id
WHERE coli.change_order_id = p_transaction_id;$old$;
BEGIN
  IF strpos(definition, proposal_anchor) = 0 OR strpos(definition, co_anchor) = 0 THEN
    RAISE EXCEPTION 'Unexpected contract tax context definition; inspect before applying payment fee exclusion';
  END IF;

  definition := replace(definition, proposal_anchor,
    '-- v_ccf_amount remains zero: payment-method fees are not proposal pricing.');
  definition := replace(definition, co_anchor,
    '-- v_ccf_amount remains zero: payment-method fees are not change order pricing.');
  EXECUTE definition;
END;
$migration$;
