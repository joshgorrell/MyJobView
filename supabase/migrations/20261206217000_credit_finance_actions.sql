CREATE FUNCTION public.sandbox_credit_finance_action(p_org uuid,p_actor uuid,p_action text,p_id uuid,p_revision integer DEFAULT NULL,p_method text DEFAULT NULL,p_date date DEFAULT NULL,p_reference text DEFAULT NULL,p_cents bigint DEFAULT NULL,p_request uuid DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=p_actor AND organization_id=p_org AND is_active=true AND role IN ('admin','finance')) THEN RAISE EXCEPTION 'Finance access required'; END IF;
 PERFORM set_config('mjv.isolated_payment_test_database','on',true);
 CASE p_action
 WHEN 'issue' THEN RETURN public.issue_credit_memo_internal(p_org,p_id,p_revision,p_actor);
 WHEN 'receive' THEN RETURN public.receive_manual_customer_advance_internal(p_org,p_id,p_revision,p_actor,p_method,p_date,p_reference);
 WHEN 'apply' THEN RETURN public.allocate_customer_credit_internal(p_org,p_id,p_cents,p_request,p_actor);
 WHEN 'reverse' THEN RETURN public.reverse_customer_credit_application_internal(p_org,p_id,p_actor,p_reference);
 ELSE RAISE EXCEPTION 'Unknown Finance action';
 END CASE;
END $$;
REVOKE ALL ON FUNCTION public.sandbox_credit_finance_action(uuid,uuid,text,uuid,integer,text,date,text,bigint,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.sandbox_credit_finance_action(uuid,uuid,text,uuid,integer,text,date,text,bigint,uuid) TO service_role;
CREATE FUNCTION public.read_customer_credit_applications(p_contact uuid)
RETURNS TABLE(application_id uuid,invoice_id uuid,amount_cents bigint,reversed boolean)
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT a.entry_id,a.invoice_id,a.amount_cents,EXISTS(SELECT 1 FROM public.customer_credit_application_reversals v WHERE v.application_id=a.entry_id)
 FROM public.customer_credit_applications a JOIN public.customer_credit_entries e ON e.id=a.entry_id
 WHERE e.contact_id=p_contact AND e.organization_id IN (SELECT organization_id FROM public.profiles WHERE id=auth.uid() AND is_active=true AND role IN ('admin','finance'))
 ORDER BY a.created_at DESC;
$$;
REVOKE ALL ON FUNCTION public.read_customer_credit_applications(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.read_customer_credit_applications(uuid) TO authenticated;
