-- A deadline-only renewal keeps the existing quote and tax snapshot.
-- Tax checks still apply to initial submissions, edits that change the quote,
-- and approval. Compare the records after excluding renewal and lock metadata.
CREATE FUNCTION private.is_proposal_deadline_renewal(previous jsonb, renewed jsonb)
RETURNS boolean
LANGUAGE sql STABLE SET search_path = ''
AS $$
  SELECT COALESCE(
    renewed->>'status' = 'sent'
    AND (previous->>'status' = 'expired' OR (
      previous->>'status' IN ('sent', 'viewed', 'portal')
      AND least(
        (previous->>'expires_at')::timestamptz,
        ((previous->>'valid_until')::date::timestamp AT TIME ZONE 'UTC')
          + interval '1 day' - interval '1 millisecond'
      ) <= now()
    ))
    AND (renewed->>'expires_at')::timestamptz > now()
    AND renewed->>'sent_at' IS NOT NULL
    AND (renewed->>'sent_at')::timestamptz IS DISTINCT FROM (previous->>'sent_at')::timestamptz
    AND previous - metadata.columns = renewed - metadata.columns,
    false
  )
  FROM (VALUES (ARRAY[
    'status', 'expires_at', 'valid_until', 'sent_at', 'updated_at',
    'is_portal_visible', 'is_locked', 'locked_at', 'locked_by'
  ])) AS metadata(columns);
$$;
REVOKE ALL ON FUNCTION private.is_proposal_deadline_renewal(jsonb, jsonb) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.guard_finalization_tax_check()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tax_status text;
  v_is_finalizing boolean := false;
  v_calc_result jsonb;
  v_resolved_status text;
  v_transaction_type text;
  v_transaction_id uuid;
BEGIN
  IF TG_TABLE_NAME = 'proposals' THEN
    IF NEW.status = 'sent' AND OLD.status IN ('expired', 'viewed', 'portal')
      AND private.is_proposal_deadline_renewal(to_jsonb(OLD), to_jsonb(NEW)) THEN
      RETURN NEW;
    END IF;
    IF NEW.status IN ('sent', 'approved') AND COALESCE(OLD.status, '') NOT IN ('sent', 'approved') THEN
      v_is_finalizing := true;
    END IF;
    v_transaction_type := 'proposal';
    v_transaction_id := NEW.id;
  ELSIF TG_TABLE_NAME = 'change_orders' THEN
    IF NEW.status = 'approved' AND COALESCE(OLD.status, '') <> 'approved' THEN
      v_is_finalizing := true;
    END IF;
    v_transaction_type := 'change_order';
    v_transaction_id := NEW.id;
  ELSIF TG_TABLE_NAME = 'invoices' THEN
    IF NEW.status = 'submitted' AND COALESCE(OLD.status, '') <> 'submitted' THEN
      v_is_finalizing := true;
    END IF;
    v_transaction_type := 'invoice';
    v_transaction_id := NEW.id;
  END IF;

  IF NOT v_is_finalizing THEN
    RETURN NEW;
  END IF;

  v_tax_status := NEW.tax_calculation_status;

  IF v_tax_status IN ('ready', 'exempt', 'not_collecting') THEN
    RETURN NEW;
  END IF;

  IF v_tax_status = 'review_required' THEN
    BEGIN
      v_calc_result := calculate_tax_context(v_transaction_type, v_transaction_id);
      v_resolved_status := v_calc_result->>'tax_calculation_status';
      IF COALESCE((v_calc_result->>'taxable_subtotal')::numeric, 0) = 0 THEN
        NEW.tax_calculation_status := v_resolved_status;
        NEW.tax_review_required := false;
        NEW.tax_amount := 0;
        RETURN NEW;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'Cannot finalize %: tax calculation requires review. Please resolve tax review issues before finalizing.', TG_TABLE_NAME
      USING ERRCODE = 'check_violation';
    END;
    RAISE EXCEPTION 'Cannot finalize %: tax calculation requires review. Please resolve tax review issues before finalizing.', TG_TABLE_NAME
    USING ERRCODE = 'check_violation';
  END IF;

  IF v_tax_status IS NULL OR v_tax_status NOT IN ('ready', 'exempt', 'not_collecting', 'review_required') THEN
    BEGIN
      v_calc_result := calculate_tax_context(v_transaction_type, v_transaction_id);
      v_resolved_status := v_calc_result->>'tax_calculation_status';
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'Cannot finalize %: tax calculation could not be resolved. Please run tax calculation and resolve any issues before finalizing.', TG_TABLE_NAME
      USING ERRCODE = 'check_violation';
    END;

    IF v_resolved_status IN ('ready', 'exempt', 'not_collecting') THEN
      NEW.tax_calculation_status := v_resolved_status;
      NEW.tax_review_required := false;
      NEW.tax_amount := COALESCE((v_calc_result->>'tax_amount')::numeric, 0);
      RETURN NEW;
    ELSIF v_resolved_status = 'review_required' THEN
      IF COALESCE((v_calc_result->>'taxable_subtotal')::numeric, 0) = 0 THEN
        NEW.tax_calculation_status := v_resolved_status;
        NEW.tax_review_required := false;
        NEW.tax_amount := 0;
        RETURN NEW;
      END IF;
      RAISE EXCEPTION 'Cannot finalize %: tax calculation requires review. Please resolve tax review issues before finalizing.', TG_TABLE_NAME
      USING ERRCODE = 'check_violation';
    ELSE
      RAISE EXCEPTION 'Cannot finalize %: tax calculation returned an unrecognized status. Please run tax calculation and resolve any issues before finalizing.', TG_TABLE_NAME
      USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  RAISE EXCEPTION 'Cannot finalize %: tax calculation status must be resolved before finalizing.', TG_TABLE_NAME
  USING ERRCODE = 'check_violation';
END;
$$;

CREATE OR REPLACE FUNCTION public.write_tax_snapshot_on_proposal_sent()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NOT private.is_proposal_deadline_renewal(to_jsonb(OLD), to_jsonb(NEW)) THEN
    PERFORM write_tax_snapshot('proposal', NEW.id);
  END IF;
  RETURN NEW;
END;
$$;
