-- Cost and operational-only edits must not cause the pre-existing automatic
-- pricing triggers to recompute the contractual amounts.
CREATE FUNCTION private.is_proposal_internal_line_edit(old_line jsonb,new_line jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT (old_line - ARRAY['cost','notes','internal_notes','install_notes','tech_notes','updated_at','task_completed','tasks_seeded_at','task_notes','programming_notes'])
    = (new_line - ARRAY['cost','notes','internal_notes','install_notes','tech_notes','updated_at','task_completed','tasks_seeded_at','task_notes','programming_notes'])
 AND ((old_line->'task_notes') IS NOT DISTINCT FROM (new_line->'task_notes')
      OR (coalesce(old_line->>'show_task_notes','false') <> 'true' AND coalesce(new_line->>'show_task_notes','false') <> 'true'))
 AND ((old_line->'programming_notes') IS NOT DISTINCT FROM (new_line->'programming_notes')
      OR (coalesce(old_line->>'show_programming_notes','false') <> 'true' AND coalesce(new_line->>'show_programming_notes','false') <> 'true'));
$$;
REVOKE ALL ON FUNCTION private.is_proposal_internal_line_edit(jsonb,jsonb) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION auto_compute_line_item_totals()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND private.is_proposal_internal_line_edit(to_jsonb(OLD),to_jsonb(NEW))
    AND (NEW.is_customer_supplied IS NOT TRUE OR coalesce(NEW.cost,0)=0) THEN RETURN NEW; END IF;
  -- If customer-supplied, force only material pricing to zero; labor stays editable
  IF NEW.is_customer_supplied = true THEN
    NEW.unit_price  := 0;
    NEW.line_total  := 0;
    NEW.cost        := 0;
    -- Still compute labor_total if labor fields are set
    IF NEW.labor_hours IS NOT NULL AND NEW.labor_hours > 0
       AND NEW.labor_rate IS NOT NULL AND NEW.labor_rate > 0
    THEN
      NEW.labor_total := NEW.labor_hours * COALESCE(NEW.quantity, 1) * NEW.labor_rate;
    END IF;
    RETURN NEW;
  END IF;

  -- Auto-compute line_total if unit_price is set but line_total is missing/zero
  IF NEW.unit_price IS NOT NULL AND NEW.unit_price > 0
     AND NEW.quantity IS NOT NULL AND NEW.quantity > 0
     AND (NEW.line_total IS NULL OR NEW.line_total = 0)
  THEN
    NEW.line_total := NEW.quantity * NEW.unit_price;
  END IF;

  -- Auto-compute labor_total if labor_hours and labor_rate are set but labor_total is missing/zero
  IF NEW.labor_hours IS NOT NULL AND NEW.labor_hours > 0
     AND NEW.labor_rate IS NOT NULL AND NEW.labor_rate > 0
     AND (NEW.labor_total IS NULL OR NEW.labor_total = 0)
  THEN
    NEW.labor_total := NEW.labor_hours * COALESCE(NEW.quantity, 1) * NEW.labor_rate;
  END IF;

  RETURN NEW;
END;
$$;

-- Step 2: Update calculate_proposal_line_item_labor to NOT zero labor for customer-supplied
CREATE OR REPLACE FUNCTION calculate_proposal_line_item_labor()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND private.is_proposal_internal_line_edit(to_jsonb(OLD),to_jsonb(NEW)) THEN RETURN NEW; END IF;
  -- Compute labor normally regardless of is_customer_supplied
  IF NEW.labor_hours IS NOT NULL AND NEW.labor_rate IS NOT NULL THEN
    NEW.labor_total := NEW.labor_hours * COALESCE(NEW.quantity, 1) * NEW.labor_rate;
  ELSE
    NEW.labor_total := 0;
  END IF;

  RETURN NEW;
END;
$$;


-- Use the existing recalculation entry point, skipping operational-only edits
-- even when an AFTER trigger would otherwise recalculate the entire proposal.
CREATE OR REPLACE FUNCTION public.trigger_recalculate_proposal_totals()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF TG_OP='UPDATE' AND private.is_proposal_internal_line_edit(to_jsonb(OLD),to_jsonb(NEW)) THEN RETURN NEW; END IF;
 IF TG_OP='DELETE' THEN PERFORM public.calculate_proposal_totals(OLD.proposal_id); RETURN OLD; END IF;
 PERFORM public.calculate_proposal_totals(NEW.proposal_id); RETURN NEW;
END $$;

-- Serialize direct child-row writes against publication using the parent row
-- lock. Restrict open offers without changing separate accepted-order and
-- change-order guard mechanisms.
CREATE FUNCTION private.guard_open_proposal_child_edit()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE target uuid; p public.proposals; k text; changed boolean;
BEGIN
 FOR target IN SELECT DISTINCT x FROM unnest(ARRAY[
   CASE WHEN TG_OP<>'INSERT' THEN OLD.proposal_id END,
   CASE WHEN TG_OP<>'DELETE' THEN NEW.proposal_id END
 ]) x WHERE x IS NOT NULL ORDER BY x
 LOOP
   SELECT * INTO p FROM public.proposals WHERE id=target FOR UPDATE;
   IF FOUND AND p.status IN ('sent','viewed','portal') AND (p.is_portal_visible OR p.is_locked) THEN
     IF TG_TABLE_NAME='proposal_line_items' AND TG_OP='UPDATE'
        AND private.is_proposal_internal_line_edit(to_jsonb(OLD),to_jsonb(NEW)) THEN
       CONTINUE;
     END IF;
     IF TG_TABLE_NAME='proposal_settings' AND TG_OP='UPDATE' THEN
       changed := false;
       FOREACH k IN ARRAY ARRAY['proposal_id','organization_id','scope_of_work','contract_id','class_display_mode',
         'deposit_type','deposit_amount','deposit_percent','require_deposit','acceptance_methods','progress_invoice_terms',
         'balance_payment_terms','cover_page_image_url','payment_terms_type','payment_schedule','project_management_percent','system_design_percent','credit_card_fee_percent','misc_parts_percent','discount_percent','project_design_percent','show_classes_in_pdf','class_summary_page','progress_billing_type','payment_methods_allowed','selected_areas']
       LOOP
         IF (to_jsonb(OLD)->k) IS DISTINCT FROM (to_jsonb(NEW)->k) THEN changed := true; END IF;
       END LOOP;
       IF NOT changed THEN CONTINUE; END IF;
     END IF;
     IF TG_OP='UPDATE' AND (to_jsonb(OLD)-'updated_at')=(to_jsonb(NEW)-'updated_at') THEN CONTINUE; END IF;
     RAISE EXCEPTION 'Return the proposal to Designing before changing the published offer' USING ERRCODE='23514';
   END IF;
 END LOOP;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.guard_open_proposal_child_edit() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER zz_guard_open_proposal_line_edit BEFORE INSERT OR UPDATE OR DELETE ON public.proposal_line_items
FOR EACH ROW EXECUTE FUNCTION private.guard_open_proposal_child_edit();
CREATE TRIGGER zz_guard_open_proposal_room_edit BEFORE INSERT OR UPDATE OR DELETE ON public.proposal_rooms
FOR EACH ROW EXECUTE FUNCTION private.guard_open_proposal_child_edit();

CREATE TRIGGER zz_guard_open_proposal_billing_edit BEFORE INSERT OR UPDATE OR DELETE ON public.proposal_billing_phases
FOR EACH ROW EXECUTE FUNCTION private.guard_open_proposal_child_edit();
CREATE TRIGGER zz_guard_open_proposal_recordings_edit BEFORE INSERT OR UPDATE OR DELETE ON public.proposal_recordings
FOR EACH ROW EXECUTE FUNCTION private.guard_open_proposal_child_edit();
CREATE TRIGGER zz_guard_open_proposal_settings_edit BEFORE INSERT OR UPDATE OR DELETE ON public.proposal_settings
FOR EACH ROW EXECUTE FUNCTION private.guard_open_proposal_child_edit();

-- Protect the financial and customer-facing fields on the parent row as
-- well as the item details. Status/notification/engagement/operational
-- metadata may still change; returning to Designing is an explicit unlock.
CREATE FUNCTION private.guard_open_proposal_offer_edit()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE k text;
BEGIN
 IF OLD.status IN ('sent','viewed','portal') AND (OLD.is_portal_visible OR OLD.is_locked)
    AND NOT (NEW.status='designing' AND NEW.is_portal_visible IS NOT TRUE) THEN
   FOREACH k IN ARRAY ARRAY['title','customer_notes','scope_of_work','total','subtotal','parts_total','labor_total',
      'tax_amount','discount_amount','discount_percent','project_management_amount','deposit_amount_due',
      'deposit_percent','deposit_amount','tax_rate','project_design_amount','payment_terms','customer_id','contact_id','bill_to_contact_id','jobsite_id','require_deposit','acceptance_methods','report_template_id','report_display_overrides','include_promise_page']
   LOOP
     IF (to_jsonb(OLD)->k) IS DISTINCT FROM (to_jsonb(NEW)->k) THEN
       RAISE EXCEPTION 'Return the proposal to Designing before changing the published offer' USING ERRCODE='23514';
     END IF;
   END LOOP;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.guard_open_proposal_offer_edit() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER zzz_guard_open_proposal_offer_edit BEFORE UPDATE ON public.proposals
FOR EACH ROW EXECUTE FUNCTION private.guard_open_proposal_offer_edit();
NOTIFY pgrst,'reload schema';
