-- Draft #1286. Fee-free cash/check manual recording only; do not deploy before staging validation.
-- Caller remains subject to existing invoice/payment RLS and privileges.
CREATE OR REPLACE FUNCTION public.record_manual_invoice_payment_batch(
  p_batch_id uuid, p_contact_id uuid, p_method text, p_date date,
  p_reference text, p_notes text, p_allocations jsonb
) RETURNS TABLE(payment_id uuid, invoice_id uuid)
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  v_org uuid := public.get_user_org_id();
  v_count integer; v_existing integer; v_match integer;
  v_row record;
BEGIN
  IF v_org IS NULL OR p_batch_id IS NULL OR p_contact_id IS NULL OR p_date IS NULL
     OR p_method IS NULL OR p_method NOT IN ('cash','check')
     OR (p_method='check' AND nullif(btrim(p_reference),'') IS NULL)
     OR p_allocations IS NULL OR jsonb_typeof(p_allocations) <> 'array' THEN
    RAISE EXCEPTION 'Invalid manual payment request';
  END IF;
  v_count := jsonb_array_length(p_allocations);
  IF v_count < 1 OR v_count > 100 OR EXISTS (
    SELECT 1 FROM jsonb_to_recordset(p_allocations) AS a(invoice_id uuid, principal_cents bigint, expected_due_cents bigint)
    WHERE a.invoice_id IS NULL OR a.principal_cents IS NULL OR a.expected_due_cents IS NULL
      OR a.principal_cents <= 0 OR a.expected_due_cents < a.principal_cents
      -- Deployed invoices.amount_due and payments.amount are numeric(10,2).
      OR a.expected_due_cents > 9999999999
  ) OR (SELECT sum(a.principal_cents) FROM jsonb_to_recordset(p_allocations) AS a(principal_cents bigint)) > 9007199254740991
    OR (SELECT count(DISTINCT a.invoice_id) FROM jsonb_to_recordset(p_allocations) AS a(invoice_id uuid)) <> v_count THEN
    RAISE EXCEPTION 'Invalid allocation';
  END IF;
  -- Serialize identical dealer/batch requests, including concurrent retries.
  PERFORM pg_advisory_xact_lock(hashtextextended(v_org::text || ':' || p_batch_id::text, 0));
  SELECT count(*) INTO v_existing FROM public.payments p
    WHERE p.organization_id=v_org AND p.manual_payment_batch_id=p_batch_id;
  IF v_existing > 0 THEN
    SELECT count(*) INTO v_match FROM public.payments p
      JOIN public.invoices i ON i.id=p.invoice_id AND i.organization_id=v_org AND i.contact_id=p_contact_id
      JOIN jsonb_to_recordset(p_allocations) AS a(invoice_id uuid, principal_cents bigint) ON a.invoice_id=p.invoice_id
      WHERE p.organization_id=v_org AND p.company_id=v_org AND p.manual_payment_batch_id=p_batch_id
        AND p.amount=a.principal_cents::numeric/100 AND p.convenience_fee_amount=0
        AND p.payment_method=p_method AND p.payment_date=p_date
        AND p.reference_number IS NOT DISTINCT FROM p_reference AND p.notes IS NOT DISTINCT FROM p_notes
        AND p.qbo_payment_id IS NULL AND p.payment_processor IS NULL;
    IF v_existing <> v_count OR v_match <> v_count THEN RAISE EXCEPTION 'Manual payment batch requires review'; END IF;
    RETURN QUERY SELECT p.id,p.invoice_id FROM public.payments p
      WHERE p.organization_id=v_org AND p.manual_payment_batch_id=p_batch_id ORDER BY p.invoice_id;
    RETURN;
  END IF;
  -- Lock every invoice in stable order before inserting any ledger rows.
  FOR v_row IN SELECT a.invoice_id,a.principal_cents,a.expected_due_cents,i.amount_due,i.status
    FROM jsonb_to_recordset(p_allocations) AS a(invoice_id uuid, principal_cents bigint, expected_due_cents bigint)
    JOIN public.invoices i ON i.id=a.invoice_id AND i.organization_id=v_org AND i.contact_id=p_contact_id
    ORDER BY i.id FOR UPDATE OF i
  LOOP
    IF v_row.status IS NULL OR v_row.status NOT IN ('submitted','sent','partial','overdue')
      OR v_row.amount_due IS NULL OR v_row.amount_due*100 <> v_row.expected_due_cents
      OR v_row.amount_due*100 < v_row.principal_cents THEN RAISE EXCEPTION 'Invoice balance or status changed'; END IF;
    v_count := v_count-1;
  END LOOP;
  IF v_count <> 0 THEN RAISE EXCEPTION 'Invoice selection unavailable'; END IF;
  RETURN QUERY INSERT INTO public.payments AS p
    (organization_id,company_id,invoice_id,amount,convenience_fee_amount,payment_method,payment_date,reference_number,notes,manual_payment_batch_id)
    SELECT v_org,v_org,a.invoice_id,a.principal_cents::numeric/100,0,p_method,p_date,p_reference,p_notes,p_batch_id
      FROM jsonb_to_recordset(p_allocations) AS a(invoice_id uuid, principal_cents bigint)
    RETURNING p.id,p.invoice_id;
END;
$$;
REVOKE ALL ON FUNCTION public.record_manual_invoice_payment_batch(uuid,uuid,text,date,text,text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_manual_invoice_payment_batch(uuid,uuid,text,date,text,text,jsonb) TO authenticated;
