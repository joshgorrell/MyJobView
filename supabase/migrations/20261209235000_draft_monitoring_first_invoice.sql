CREATE TABLE private.security_first_invoices (
  contract_id uuid PRIMARY KEY REFERENCES public.security_contracts(id) ON DELETE CASCADE,
  invoice_id uuid NOT NULL UNIQUE REFERENCES public.invoices(id) ON DELETE CASCADE
);
REVOKE ALL ON private.security_first_invoices FROM PUBLIC,anon,authenticated;

-- Saving the actual service date drafts the first invoice. Issuing the invoice
-- and starting recurring billing remain separate staff actions.
CREATE FUNCTION public.security_first_invoice(p_contract_id uuid,p_service_start date DEFAULT NULL,p_account_numbers jsonb DEFAULT NULL,p_monitoring_accounts jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  agreement public.security_contracts%ROWTYPE;
  customer public.contacts%ROWTYPE;
  existing public.invoices%ROWTYPE;
  today date := (now() AT TIME ZONE 'America/Chicago')::date;
  month_start date;
  next_month date;
  monthly_service numeric;
  service_amount numeric;
  paper_fee numeric;
  draft_id uuid;
  items jsonb;
  service_numbers jsonb;
  previous_signing_setting text := current_setting('mjv.security_signing',true);
BEGIN
  SELECT * INTO agreement FROM public.security_contracts WHERE id=p_contract_id FOR UPDATE;
  IF NOT FOUND OR NOT private.security_staff_access(agreement.organization_id,true) THEN
    RAISE EXCEPTION 'Contract Management access is required' USING ERRCODE='42501';
  END IF;
  IF agreement.status<>'approved' OR agreement.customer_completed_at IS NULL
     OR agreement.onboarding_agreement_snapshot IS NULL OR coalesce(agreement.agreement_type,'monitoring')<>'monitoring' THEN
    RAISE EXCEPTION 'Complete customer onboarding and approve the monitoring agreement first';
  END IF;

  IF p_monitoring_accounts IS NOT NULL THEN
    IF p_service_start IS NULL THEN RAISE EXCEPTION 'Record the monitoring start date'; END IF;
    PERFORM private.save_monitoring_accounts(agreement.id,agreement.organization_id,p_monitoring_accounts);
    p_account_numbers := jsonb_build_object('primary',p_monitoring_accounts->0->>'account_number','services','{}'::jsonb);
  END IF;

  IF p_account_numbers IS NOT NULL THEN
    IF p_service_start IS NULL OR jsonb_typeof(p_account_numbers) IS DISTINCT FROM 'object'
       OR jsonb_typeof(p_account_numbers->'primary') IS DISTINCT FROM 'string'
       OR length(p_account_numbers->>'primary')>100
       OR jsonb_typeof(p_account_numbers->'services') IS DISTINCT FROM 'object'
       OR EXISTS (
         SELECT 1 FROM jsonb_each(p_account_numbers->'services') AS number
         WHERE number.key NOT IN ('dial_up','telguard','alarmnet','alarm_com','video_monitoring','access_control')
           OR jsonb_typeof(number.value)<>'string' OR length(number.value #>> '{}')>100
       ) THEN RAISE EXCEPTION 'Enter valid monitoring account numbers'; END IF;
    SELECT coalesce(jsonb_object_agg(number.key,nullif(btrim(number.value),'')),'{}'::jsonb)
    INTO service_numbers FROM jsonb_each_text(p_account_numbers->'services') AS number;
    -- Station identifiers are operational account fields, outside the signed snapshot.
    PERFORM set_config('mjv.security_signing','true',true);
    UPDATE public.security_contracts
    SET account_number=nullif(btrim(p_account_numbers->>'primary'),''),
        service_account_numbers=jsonb_strip_nulls(coalesce(agreement.service_account_numbers,'{}'::jsonb) || service_numbers)
    WHERE id=agreement.id;
    PERFORM set_config('mjv.security_signing',coalesce(previous_signing_setting,'false'),true);
  END IF;

  SELECT i.* INTO existing FROM private.security_first_invoices f
    JOIN public.invoices i ON i.id=f.invoice_id AND i.organization_id=agreement.organization_id
      AND i.contact_id=agreement.contact_id
    WHERE f.contract_id=agreement.id;
  IF FOUND THEN
    IF p_service_start IS NOT NULL AND p_service_start IS DISTINCT FROM existing.invoice_date THEN
      RAISE EXCEPTION 'The first invoice already uses %. Correct the existing invoice before changing the service start date.',existing.invoice_date;
    END IF;
    RETURN jsonb_build_object('invoice_id',existing.id,'service_start',existing.invoice_date,'status',existing.status);
  END IF;
  IF p_service_start IS NULL THEN RETURN NULL; END IF;
  IF p_service_start>today OR p_service_start<today-31 THEN
    RAISE EXCEPTION 'Record the date monitoring went live, within the last 31 days';
  END IF;
  -- Existing manually issued first invoices can still be linked in the handoff.
  IF EXISTS (
    SELECT 1 FROM public.invoices i WHERE i.organization_id=agreement.organization_id AND i.contact_id=agreement.contact_id
      AND i.invoice_date=p_service_start AND i.tax_project_type='security_monitoring'
      AND i.security_billing_cycle_id IS NULL AND i.status IN ('draft','submitted','partial','paid','overdue')
      AND i.invoice_type IS DISTINCT FROM 'recurring'
      AND NOT EXISTS(SELECT 1 FROM private.security_buyout_invoices b WHERE b.invoice_id=i.id)
  ) THEN RETURN NULL; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.tax_classifications t
    WHERE t.id=agreement.monitoring_tax_classification_id AND t.organization_id=agreement.organization_id AND t.is_active
  ) THEN RAISE EXCEPTION 'Select the monitoring tax classification before drafting the first invoice'; END IF;

  month_start := date_trunc('month',p_service_start::timestamp)::date;
  next_month := (month_start+interval '1 month')::date;
  monthly_service := (agreement.onboarding_agreement_snapshot->>'monthly_price')::numeric
    - coalesce((agreement.onboarding_agreement_snapshot->>'mail_invoice_fee')::numeric,0);
  service_amount := round(monthly_service*(next_month-p_service_start)/(next_month-month_start),2);
  paper_fee := CASE WHEN coalesce((agreement.onboarding_agreement_snapshot->>'mailed_paper_statements')::boolean,
    agreement.mailed_paper_statements,false) THEN 5 ELSE 0 END;
  IF NOT coalesce(service_amount>0,false) THEN RAISE EXCEPTION 'The signed monitoring rate does not produce a positive first invoice'; END IF;

  SELECT * INTO customer FROM public.contacts WHERE id=agreement.contact_id AND organization_id=agreement.organization_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'The agreement customer could not be located'; END IF;

  items := jsonb_build_array(jsonb_build_object(
    'description',concat('Prorated monitoring · ',p_service_start,' through ',next_month-1,' · ',agreement.contract_number),
    'quantity',1,'unit_price',service_amount,'amount',service_amount,'item_type','labor','source_type','manual',
    'is_taxable',true,'tax_classification_id',agreement.monitoring_tax_classification_id,'sort_order',0));
  IF paper_fee>0 THEN
    items := items || jsonb_build_array(jsonb_build_object(
      'description','Mailed paper statement fee','quantity',1,'unit_price',paper_fee,'amount',paper_fee,
      'item_type','labor','source_type','manual','is_taxable',true,
      'tax_classification_id',agreement.monitoring_tax_classification_id,'sort_order',1));
  END IF;
  draft_id := public.create_manual_invoice_atomic(jsonb_build_object(
    'company_id',agreement.organization_id,'contact_id',agreement.contact_id,
    'invoice_date',p_service_start,'due_date',today,'payment_terms','due_on_receipt',
    'customer_visible_on_submit',true,
    'subtotal',service_amount+paper_fee,'tax_amount',0,'total',service_amount+paper_fee,
    'billing_name',customer.full_name,'billing_address_line1',customer.street_address,
    'billing_city',customer.city,'billing_state',customer.state,'billing_zip',customer.zip_code,
    'jobsite_address',coalesce(agreement.onboarding_agreement_snapshot->'propertyInfo'->>'address_line1',agreement.property_address),
    'jobsite_city',coalesce(agreement.onboarding_agreement_snapshot->'propertyInfo'->>'city',agreement.property_city),
    'jobsite_state',coalesce(agreement.onboarding_agreement_snapshot->'propertyInfo'->>'state',agreement.property_state),
    'jobsite_zip',coalesce(agreement.onboarding_agreement_snapshot->'propertyInfo'->>'zip_code',agreement.property_zip),
    'tax_environment',CASE WHEN agreement.account_type='commercial' THEN 'commercial' ELSE 'residential' END,
    'tax_project_type','security_monitoring','tax_rate',0
  ),items,false);

  INSERT INTO private.security_first_invoices(contract_id,invoice_id) VALUES (agreement.id,draft_id);
  RETURN jsonb_build_object('invoice_id',draft_id,'service_start',p_service_start,'status','draft');
END $$;
REVOKE ALL ON FUNCTION public.security_first_invoice(uuid,date,jsonb,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.security_first_invoice(uuid,date,jsonb,jsonb) TO authenticated;

NOTIFY pgrst,'reload schema';
