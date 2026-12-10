-- The invoice writer still uses the caller's invoice and line-item RLS.
-- This helper records a designation without granting staff-attribution access.
CREATE FUNCTION private.save_initial_invoice_designation(p_invoice_id uuid,p_designation text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid := public.get_user_org_id();
BEGIN
  IF p_designation IS NULL OR p_designation NOT IN ('retail','service') THEN
    RAISE EXCEPTION 'Select Retail or Service for the standalone invoice.';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.invoices WHERE id=p_invoice_id AND organization_id=org
      AND created_by=auth.uid() AND status='draft' AND project_id IS NULL AND sales_order_id IS NULL
  ) THEN RAISE EXCEPTION 'A standalone draft you created is required.' USING ERRCODE='42501'; END IF;

  INSERT INTO public.invoice_staff_assignments(invoice_id,invoice_kind)
  VALUES (p_invoice_id,p_designation);
END $$;
REVOKE ALL ON FUNCTION private.save_initial_invoice_designation(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION private.save_initial_invoice_designation(uuid,text) TO authenticated;

CREATE FUNCTION public.create_designated_manual_invoice(p_invoice jsonb,p_line_items jsonb,p_designation text)
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE
  draft_id uuid;
  standalone boolean := nullif(p_invoice->>'project_id','') IS NULL
    AND nullif(p_invoice->>'sales_order_id','') IS NULL;
BEGIN
  IF standalone AND (p_designation IS NULL OR p_designation NOT IN ('retail','service')) THEN
    RAISE EXCEPTION 'Select Retail or Service for the standalone invoice.';
  END IF;

  draft_id := public.create_manual_invoice_atomic(p_invoice,p_line_items,false);
  IF standalone THEN
    PERFORM private.save_initial_invoice_designation(draft_id,p_designation);
  END IF;
  RETURN draft_id;
END $$;
REVOKE ALL ON FUNCTION public.create_designated_manual_invoice(jsonb,jsonb,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.create_designated_manual_invoice(jsonb,jsonb,text) TO authenticated;

NOTIFY pgrst,'reload schema';
