-- A verified inbound Payment can complete the same reservation as the
-- exporter or its recovery worker. Keep the company and payment ID canonical.
CREATE FUNCTION public.confirm_sandbox_mjv_pay_qbo_import(
 p_org uuid,p_payment uuid,p_merchant text,p_intent text,p_qbo_id text,p_invoice uuid,p_cents bigint,p_realm text
)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE export_row public.mjv_pay_qbo_exports%ROWTYPE; bound_id uuid;
BEGIN
 IF p_realm IS NULL OR NOT EXISTS(
   SELECT 1 FROM public.quickbooks_settings
   WHERE organization_id=p_org AND realm_id::text=p_realm AND is_connected AND environment='sandbox' FOR SHARE
 ) THEN RAISE EXCEPTION 'Sandbox accounting connection changed'; END IF;
 PERFORM 1 FROM public.invoices WHERE id=p_invoice AND organization_id=p_org FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Invoice unavailable'; END IF;
 PERFORM 1 FROM public.payments WHERE id=p_payment AND invoice_id=p_invoice AND organization_id=p_org FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Receipt unavailable'; END IF;
 SELECT * INTO export_row FROM public.mjv_pay_qbo_exports
 WHERE payment_id=p_payment AND organization_id=p_org FOR UPDATE;
 IF export_row.sandbox_realm_id IS NOT NULL AND export_row.sandbox_realm_id<>p_realm
 THEN RAISE EXCEPTION 'Export belongs to another QuickBooks company'; END IF;
 IF export_row.state='confirmed' AND export_row.qbo_payment_id IS DISTINCT FROM p_qbo_id
 THEN RAISE EXCEPTION 'Accounting payment already confirmed'; END IF;

 bound_id:=public.bind_sandbox_mjv_pay_qbo_payment(p_org,p_payment,p_merchant,p_intent,p_qbo_id,p_invoice,p_cents);
 INSERT INTO public.mjv_pay_qbo_exports(payment_id,organization_id,request_id,state,qbo_payment_id,sandbox_realm_id)
 VALUES(p_payment,p_org,'mjv-'||p_payment::text,'confirmed',p_qbo_id,p_realm)
 ON CONFLICT(payment_id) DO UPDATE
 SET state='confirmed',qbo_payment_id=excluded.qbo_payment_id,sandbox_realm_id=excluded.sandbox_realm_id
 WHERE mjv_pay_qbo_exports.organization_id=p_org;
 IF NOT FOUND THEN RAISE EXCEPTION 'Export organization mismatch'; END IF;
 RETURN bound_id;
END $$;
REVOKE ALL ON FUNCTION public.confirm_sandbox_mjv_pay_qbo_import(uuid,uuid,text,text,text,uuid,bigint,text)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.confirm_sandbox_mjv_pay_qbo_import(uuid,uuid,text,text,text,uuid,bigint,text)
 TO service_role;
