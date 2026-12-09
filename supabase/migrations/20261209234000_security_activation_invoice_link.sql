ALTER TABLE public.security_contracts
  ADD COLUMN activation_invoice_id uuid UNIQUE REFERENCES public.invoices(id) ON DELETE RESTRICT;

CREATE FUNCTION private.validate_security_activation_invoice()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  issued_invoice public.invoices%ROWTYPE;
BEGIN
  IF TG_OP='INSERT' THEN
    IF NEW.activation_invoice_id IS NOT NULL THEN
      RAISE EXCEPTION 'Link the issued monitoring invoice during authorized account activation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.activation_invoice_id IS NOT DISTINCT FROM OLD.activation_invoice_id THEN RETURN NEW; END IF;
  IF OLD.activation_invoice_id IS NOT NULL OR NEW.activation_invoice_id IS NULL
     OR OLD.status<>'approved' OR NEW.status<>'active'
     OR NEW.onboarding_agreement_snapshot IS NULL OR coalesce(NEW.agreement_type,'monitoring')<>'monitoring'
     OR current_setting('mjv.security_signing',true) IS DISTINCT FROM 'true'
     OR NOT private.security_staff_access(OLD.organization_id,true) THEN
    RAISE EXCEPTION 'Link the issued monitoring invoice during authorized account activation';
  END IF;
  IF NEW.monitoring_start_date > (now() AT TIME ZONE 'America/Chicago')::date THEN
    RAISE EXCEPTION 'Enter the date monitoring went live at the monitoring station';
  END IF;
  SELECT * INTO issued_invoice FROM public.invoices
  WHERE id=NEW.activation_invoice_id AND organization_id=OLD.organization_id AND contact_id=OLD.contact_id
  FOR UPDATE;
  IF NOT FOUND OR issued_invoice.status NOT IN ('submitted','partial','paid','overdue')
     OR issued_invoice.invoice_date IS DISTINCT FROM NEW.monitoring_start_date
     OR issued_invoice.tax_project_type IS DISTINCT FROM 'security_monitoring'
     OR issued_invoice.invoice_type='recurring'
     OR issued_invoice.security_billing_cycle_id IS NOT NULL
     OR NOT coalesce(issued_invoice.total>0,false)
     OR EXISTS (SELECT 1 FROM public.security_contracts c WHERE c.activation_invoice_id=issued_invoice.id)
     OR EXISTS (SELECT 1 FROM private.security_buyout_invoices b WHERE b.invoice_id=issued_invoice.id)
     OR EXISTS (SELECT 1 FROM public.recurring_invoices r WHERE r.invoice_id=issued_invoice.id)
     OR EXISTS (SELECT 1 FROM public.security_billing_cycles b WHERE b.contract_id=OLD.id) THEN
    RAISE EXCEPTION 'Choose an issued monitoring invoice for this customer dated on the monitoring start date';
  END IF;

  NEW.first_payment_date := (date_trunc('month',NEW.monitoring_start_date::timestamp)+interval '1 month')::date;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.validate_security_activation_invoice() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER security_activation_invoice_guard
  BEFORE INSERT OR UPDATE ON public.security_contracts
  FOR EACH ROW EXECUTE FUNCTION private.validate_security_activation_invoice();

-- The activation invoice is collected separately through normal Invoices.
-- Notice and debit maturity checks for recurring invoice collection stay in the worker.
DO $migration$
DECLARE
  staff_definition text := pg_get_functiondef('private.staff_security_onboarding(text,uuid,jsonb)'::regprocedure);
  schedule_definition text := pg_get_functiondef('private.security_billing_schedule_guard()'::regprocedure);
  staff_anchor text := $text$first_payment_date=(p_payload->>'first_payment_date')::date,$text$;
  schedule_anchor text := 'NEW.security_billing_anchor := NEW.monitoring_start_date;';
  notice_anchor text := 'IF NEW.first_payment_date < (now() AT TIME ZONE';
BEGIN
  IF strpos(staff_definition,staff_anchor)=0 OR strpos(schedule_definition,schedule_anchor)=0
     OR strpos(schedule_definition,notice_anchor)=0 THEN
    RAISE EXCEPTION 'Monitoring activation differs from the expected invoice and billing schedule workflow';
  END IF;
  EXECUTE replace(staff_definition,staff_anchor,staff_anchor ||
    $text$ activation_invoice_id=nullif(p_payload->>'activation_invoice_id','')::uuid,$text$);
  schedule_definition := replace(schedule_definition,schedule_anchor,
    'NEW.security_billing_anchor := CASE WHEN NEW.activation_invoice_id IS NOT NULL THEN NEW.first_payment_date ELSE NEW.monitoring_start_date END;');
  schedule_definition := replace(schedule_definition,notice_anchor,
    'IF NEW.activation_invoice_id IS NULL AND NEW.first_payment_date < (now() AT TIME ZONE');
  EXECUTE schedule_definition;
END
$migration$;

NOTIFY pgrst,'reload schema';
