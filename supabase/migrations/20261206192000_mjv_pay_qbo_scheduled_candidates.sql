CREATE FUNCTION public.list_sandbox_mjv_pay_qbo_scheduled_candidates()
RETURNS TABLE(organization_id uuid,payment_id uuid) LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT a.organization_id,p.id FROM public.mjv_pay_connect_accounts a
 JOIN public.quickbooks_settings q ON q.organization_id=a.organization_id AND q.is_connected=true AND q.environment='sandbox'
 CROSS JOIN LATERAL public.list_sandbox_mjv_pay_qbo_export_candidates(a.organization_id) p(id)
 WHERE current_setting('mjv.isolated_payment_test_database',true)='on'
 ORDER BY p.id LIMIT 5;
$$;
REVOKE ALL ON FUNCTION public.list_sandbox_mjv_pay_qbo_scheduled_candidates() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.list_sandbox_mjv_pay_qbo_scheduled_candidates() TO service_role;
