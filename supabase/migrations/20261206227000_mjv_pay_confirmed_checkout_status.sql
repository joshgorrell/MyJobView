-- Confirmation is tied to the specific attempt returned to the authenticated
-- invoice owner. The procedure exposes no provider credentials or references.
CREATE FUNCTION public.read_confirmed_mjv_pay_invoice_session(p_org uuid,p_invoice uuid,p_contact uuid,p_attempt uuid)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS (
   SELECT 1 FROM public.invoice_checkout_attempts a
   JOIN public.invoices i ON i.id=a.invoice_id AND i.organization_id=a.organization_id
   WHERE current_setting('mjv.isolated_payment_test_database',true)='on'
     AND a.organization_id=p_org AND a.invoice_id=p_invoice AND i.contact_id=p_contact
     AND i.portal_visible AND i.security_billing_cycle_id IS NULL
     AND a.id=p_attempt AND a.connect_direct AND a.state='verified' AND a.payment_intent_id IS NOT NULL
 );
$$;
REVOKE ALL ON FUNCTION public.read_confirmed_mjv_pay_invoice_session(uuid,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.read_confirmed_mjv_pay_invoice_session(uuid,uuid,uuid,uuid) TO service_role;
