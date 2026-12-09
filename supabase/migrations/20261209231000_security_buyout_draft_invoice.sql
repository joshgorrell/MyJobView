-- Keep a single invoice per completed cancellation, including concurrent retries.
CREATE TABLE private.security_buyout_invoices (
  cancellation_id uuid PRIMARY KEY REFERENCES public.security_contract_cancellations(id) ON DELETE CASCADE,
  invoice_id uuid NOT NULL UNIQUE REFERENCES public.invoices(id) ON DELETE CASCADE
);
REVOKE ALL ON private.security_buyout_invoices FROM PUBLIC,anon,authenticated;

CREATE FUNCTION public.security_buyout_invoice(
  p_cancellation_id uuid,
  p_tax_classification_id uuid DEFAULT NULL,
  p_tax_project_type text DEFAULT NULL
)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  request public.security_contract_cancellations%ROWTYPE;
  agreement public.security_contracts%ROWTYPE;
  customer public.contacts%ROWTYPE;
  draft_id uuid;
  invoice_day date := (now() AT TIME ZONE 'America/Chicago')::date;
BEGIN
  SELECT * INTO request FROM public.security_contract_cancellations
  WHERE id=p_cancellation_id AND organization_id=public.get_user_org_id() FOR UPDATE;
  IF NOT FOUND OR NOT private.security_staff_access(request.organization_id,true)
     OR NOT public.can_view_all_org_invoices() THEN
    RAISE EXCEPTION 'Contract Management and Billing access are required' USING ERRCODE='42501';
  END IF;

  SELECT invoice_id INTO draft_id FROM private.security_buyout_invoices
  WHERE cancellation_id=request.id;
  IF draft_id IS NOT NULL THEN RETURN draft_id; END IF;

  -- A lookup alone never creates a draft.
  IF p_tax_classification_id IS NULL AND p_tax_project_type IS NULL THEN RETURN NULL; END IF;
  IF request.status<>'completed' OR coalesce(request.buyout_override_amount,0)<=0 THEN
    RAISE EXCEPTION 'A completed cancellation with a positive Admin-confirmed buyout is required';
  END IF;
  IF p_tax_project_type IS NULL OR p_tax_project_type NOT IN (
    'original_construction','remodel','general_installation_repair','exempt_project',
    'design_services','maintenance_agreement','membership','security_monitoring'
  ) OR NOT EXISTS (
    SELECT 1 FROM public.tax_classifications t WHERE t.id=p_tax_classification_id
      AND t.organization_id=request.organization_id AND t.is_active
  ) THEN RAISE EXCEPTION 'Select an active dealer tax classification and tax scenario'; END IF;

  SELECT * INTO agreement FROM public.security_contracts
  WHERE id=request.contract_id AND organization_id=request.organization_id AND contact_id=request.contact_id
    AND coalesce(agreement_type,'monitoring')='monitoring';
  IF NOT FOUND THEN RAISE EXCEPTION 'The monitoring agreement could not be located'; END IF;

  SELECT * INTO customer FROM public.contacts WHERE id=request.contact_id AND organization_id=request.organization_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'The agreement customer could not be located'; END IF;

  draft_id := public.create_manual_invoice_atomic(jsonb_build_object(
    'company_id',request.organization_id,'contact_id',request.contact_id,
    'invoice_date',invoice_day,'due_date',invoice_day,'payment_terms','due_on_receipt',
    'customer_visible_on_submit',true,
    'subtotal',request.buyout_override_amount,'tax_amount',0,'total',request.buyout_override_amount,
    'billing_name',customer.full_name,'billing_address_line1',customer.street_address,
    'billing_city',customer.city,'billing_state',customer.state,'billing_zip',customer.zip_code,
    'jobsite_address',coalesce(agreement.onboarding_agreement_snapshot->'propertyInfo'->>'address_line1',agreement.property_address),
    'jobsite_city',coalesce(agreement.onboarding_agreement_snapshot->'propertyInfo'->>'city',agreement.property_city),
    'jobsite_state',coalesce(agreement.onboarding_agreement_snapshot->'propertyInfo'->>'state',agreement.property_state),
    'jobsite_zip',coalesce(agreement.onboarding_agreement_snapshot->'propertyInfo'->>'zip_code',agreement.property_zip),
    'tax_environment',CASE WHEN agreement.account_type='commercial' THEN 'commercial' ELSE 'residential' END,
    'tax_project_type',p_tax_project_type,'tax_rate',0
  ),jsonb_build_array(jsonb_build_object(
    'description',concat('Security monitoring agreement buyout · ',coalesce(agreement.contract_number,agreement.id::text),
      ' · Effective ',request.requested_end_date),
    'quantity',1,'unit_price',request.buyout_override_amount,'amount',request.buyout_override_amount,
    'item_type','labor','source_type','manual','is_taxable',true,
    'tax_classification_id',p_tax_classification_id,'sort_order',0
  )),false);

  INSERT INTO private.security_buyout_invoices(cancellation_id,invoice_id) VALUES (request.id,draft_id);
  RETURN draft_id;
END
$$;
REVOKE ALL ON FUNCTION public.security_buyout_invoice(uuid,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.security_buyout_invoice(uuid,uuid,text) TO authenticated;
