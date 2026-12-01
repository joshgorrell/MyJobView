-- Expand only customer-facing fields already supported by the document generator.
ALTER TABLE public.proposals DROP CONSTRAINT proposal_display_overrides_valid;
ALTER TABLE public.proposals ADD CONSTRAINT proposal_display_overrides_valid CHECK (
 jsonb_typeof(report_display_overrides) = 'object'
 AND (report_display_overrides - ARRAY['show_line_item_description','show_model_number','show_quantity','show_unit_price','show_line_item_total','show_area_subtotals','show_tax_breakdown','show_contract_terms','show_payment_schedule','show_area_descriptions','show_notes','show_deposit_amount','show_sku','show_manufacturer','show_item_color','show_installed_price','show_labor_total','show_labor_separate_from_parts','show_scope_of_work']) = '{}'::jsonb
 AND NOT jsonb_path_exists(report_display_overrides, '$.* ? (@.type() != "boolean")')
);
