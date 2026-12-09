CREATE TABLE private.security_buyout_invoices (
  cancellation_id uuid PRIMARY KEY REFERENCES public.security_contract_cancellations(id) ON DELETE CASCADE,
  invoice_id uuid NOT NULL UNIQUE REFERENCES public.invoices(id) ON DELETE CASCADE,
  tax_configured boolean NOT NULL DEFAULT false,
  discount_reason text,
  discounted_by uuid,
  discounted_at timestamptz
);
REVOKE ALL ON private.security_buyout_invoices FROM PUBLIC,anon,authenticated;

CREATE FUNCTION private.create_security_buyout_draft(request public.security_contract_cancellations)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  agreement public.security_contracts%ROWTYPE;
  customer public.contacts%ROWTYPE;
  draft_id uuid;
  invoice_day date := (now() AT TIME ZONE 'America/Chicago')::date;
BEGIN
  IF request.status IS DISTINCT FROM 'completed' OR coalesce(request.buyout_override_amount,0)<=0 THEN RETURN NULL; END IF;
  SELECT invoice_id INTO draft_id FROM private.security_buyout_invoices WHERE cancellation_id=request.id;
  IF draft_id IS NOT NULL THEN RETURN draft_id; END IF;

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
    'tax_project_type','security_monitoring','tax_rate',0
  ),jsonb_build_array(jsonb_build_object(
    'description',concat('Security monitoring agreement buyout · ',coalesce(agreement.contract_number,agreement.id::text),
      ' · Effective ',request.requested_end_date),
    'quantity',1,'unit_price',request.buyout_override_amount,'amount',request.buyout_override_amount,
    'item_type','labor','source_type','manual','is_taxable',true,
    'tax_classification_id',NULL,'sort_order',0
  )),false);

  INSERT INTO private.security_buyout_invoices(cancellation_id,invoice_id) VALUES (request.id,draft_id);
  RETURN draft_id;
END $$;
REVOKE ALL ON FUNCTION private.create_security_buyout_draft(public.security_contract_cancellations) FROM PUBLIC,anon,authenticated;

CREATE FUNCTION private.generate_security_buyout_draft()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM private.create_security_buyout_draft(NEW);
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION private.generate_security_buyout_draft() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER security_generate_buyout_draft
  AFTER UPDATE OF status ON public.security_contract_cancellations
  FOR EACH ROW WHEN (NEW.status='completed' AND OLD.status IS DISTINCT FROM 'completed')
  EXECUTE FUNCTION private.generate_security_buyout_draft();

CREATE FUNCTION private.security_buyout_admin(p_org uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT private.security_staff_access(p_org,true) AND EXISTS (
    SELECT 1 FROM public.profiles WHERE id=auth.uid() AND organization_id=p_org AND role='admin'
  )
$$;
REVOKE ALL ON FUNCTION private.security_buyout_admin(uuid) FROM PUBLIC,anon,authenticated;

CREATE FUNCTION public.security_buyout_invoice(
  p_cancellation_id uuid,
  p_tax_classification_id uuid DEFAULT NULL,
  p_tax_project_type text DEFAULT NULL,
  p_discount_reason text DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  request public.security_contract_cancellations%ROWTYPE;
  linked private.security_buyout_invoices%ROWTYPE;
  draft_id uuid;
  draft_status text;
BEGIN
  SELECT * INTO request FROM public.security_contract_cancellations
  WHERE id=p_cancellation_id AND organization_id=public.get_user_org_id() FOR UPDATE;
  IF NOT FOUND OR NOT private.security_buyout_admin(request.organization_id) THEN
    RAISE EXCEPTION 'Only a dealer Admin can manage a buyout invoice' USING ERRCODE='42501';
  END IF;
  draft_id := private.create_security_buyout_draft(request);
  IF draft_id IS NULL THEN
    RAISE EXCEPTION 'A completed cancellation with a positive Admin-confirmed buyout is required';
  END IF;
  SELECT * INTO linked FROM private.security_buyout_invoices WHERE invoice_id=draft_id;
  SELECT status INTO draft_status FROM public.invoices WHERE id=draft_id FOR UPDATE;

  IF p_discount_reason IS NOT NULL AND linked.discounted_at IS NULL THEN
    IF draft_status<>'draft' OR length(btrim(p_discount_reason)) NOT BETWEEN 1 AND 500 THEN
      RAISE EXCEPTION 'Enter a discount reason for an unbilled buyout draft';
    END IF;
    INSERT INTO public.invoice_line_items(invoice_id,organization_id,description,quantity,unit_price,amount,sort_order,item_type,source_type,is_taxable)
    VALUES (draft_id,request.organization_id,'Admin buyout discount',1,-request.buyout_override_amount,
      -request.buyout_override_amount,1,'labor','manual',false);
    UPDATE private.security_buyout_invoices SET discount_reason=btrim(p_discount_reason),discounted_by=auth.uid(),discounted_at=now()
    WHERE invoice_id=draft_id;
    UPDATE public.invoices SET status='void',subtotal=0,tax_amount=0,total=0,amount_due=0,portal_visible=false
    WHERE id=draft_id;
    RETURN jsonb_build_object('invoice_id',draft_id,'review_tax',false,'discounted',true);
  END IF;

  IF p_tax_classification_id IS NOT NULL OR p_tax_project_type IS NOT NULL THEN
    IF draft_status<>'draft' OR p_tax_project_type IS NULL OR p_tax_project_type NOT IN (
      'original_construction','remodel','general_installation_repair','exempt_project',
      'design_services','maintenance_agreement','membership','security_monitoring'
    ) OR NOT EXISTS (
      SELECT 1 FROM public.tax_classifications t WHERE t.id=p_tax_classification_id
        AND t.organization_id=request.organization_id AND t.is_active
    ) THEN RAISE EXCEPTION 'Select an active dealer tax classification and tax scenario for the draft'; END IF;
    UPDATE public.invoice_line_items SET tax_classification_id=p_tax_classification_id WHERE invoice_id=draft_id;
    UPDATE public.invoices SET tax_project_type=p_tax_project_type WHERE id=draft_id;
    UPDATE private.security_buyout_invoices SET tax_configured=true WHERE invoice_id=draft_id;
    linked.tax_configured := true;
  END IF;
  RETURN jsonb_build_object('invoice_id',draft_id,
    'review_tax',draft_status='draft' AND NOT linked.tax_configured,'discounted',linked.discounted_at IS NOT NULL);
END $$;
REVOKE ALL ON FUNCTION public.security_buyout_invoice(uuid,uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.security_buyout_invoice(uuid,uuid,text,text) TO authenticated;

CREATE FUNCTION private.guard_security_buyout_invoice_submission()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE linked private.security_buyout_invoices%ROWTYPE;
BEGIN
  SELECT * INTO linked FROM private.security_buyout_invoices WHERE invoice_id=OLD.id;
  IF NOT FOUND THEN RETURN NEW; END IF;
  IF linked.discounted_at IS NOT NULL OR NOT private.security_buyout_admin(OLD.organization_id) OR NOT linked.tax_configured THEN
    RAISE EXCEPTION 'A dealer Admin must review the buyout tax settings before billing';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.guard_security_buyout_invoice_submission() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER security_buyout_invoice_submission
  BEFORE UPDATE OF status ON public.invoices
  FOR EACH ROW WHEN (OLD.status IN ('draft','void') AND NEW.status IN ('submitted','partial','paid','overdue'))
  EXECUTE FUNCTION private.guard_security_buyout_invoice_submission();
