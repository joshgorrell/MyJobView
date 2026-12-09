-- Setup evidence is owned by the draft. It is neither a contract payment
-- method nor an authorization eligible for the shared invoice worker.
ALTER TABLE public.stripe_recurring_setup_requests
 ADD COLUMN security_contract_id uuid REFERENCES public.security_contracts(id) ON DELETE CASCADE,
 ADD COLUMN security_test_reference text,
 ADD COLUMN security_test_setup_id text,
 ADD COLUMN security_test_verified_at timestamptz,
 ADD CONSTRAINT stripe_recurring_security_test_scope CHECK (
   (security_contract_id IS NULL AND security_test_reference IS NULL AND security_test_setup_id IS NULL AND security_test_verified_at IS NULL)
   OR (security_contract_id IS NOT NULL AND security_test_reference IS NOT NULL
       AND security_test_reference ~ '^security-[0-9a-f]{64}$'
       AND ((security_test_setup_id IS NULL AND security_test_verified_at IS NULL)
          OR (security_test_setup_id IS NOT NULL AND security_test_setup_id ~ '^seti_[A-Za-z0-9]+$' AND security_test_verified_at IS NOT NULL)))
 );
CREATE INDEX stripe_recurring_security_test_contract_idx ON public.stripe_recurring_setup_requests(security_contract_id)
 WHERE security_contract_id IS NOT NULL;

CREATE FUNCTION public.security_record_sandbox_setup(
 p_org uuid,p_contract uuid,p_contact uuid,p_request uuid,p_merchant text,p_max bigint,
 p_version text,p_reference text,p_setup text DEFAULT NULL,p_reserve boolean DEFAULT true
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE document jsonb;
BEGIN
 IF p_reference IS NULL OR p_reference !~ '^security-[0-9a-f]{64}$' OR
    (p_setup IS NOT NULL AND p_setup !~ '^seti_[A-Za-z0-9]+$') OR
    p_max IS NULL OR p_max NOT BETWEEN 1 AND 9999999999 THEN RETURN false; END IF;

 PERFORM 1 FROM public.security_contracts
 WHERE id=p_contract AND organization_id=p_org AND contact_id=p_contact
   AND status='draft' AND invitation_sent_at IS NULL AND customer_completed_at IS NULL
   AND coalesce(agreement_type,'monitoring')='monitoring' AND security_billing_mode='autopay'
 FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 document := private.security_staff_document(p_contract);
 IF document IS NULL OR md5(document::text) IS DISTINCT FROM p_version OR
    round((document->>'monthly_price')::numeric * 100) IS DISTINCT FROM p_max::numeric THEN RETURN false; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.mjv_pay_connect_accounts
   WHERE organization_id=p_org AND stripe_account_id=p_merchant AND environment='sandbox'
     AND activated_at IS NOT NULL AND charges_enabled AND NOT restricted) THEN RETURN false; END IF;

 IF p_setup IS NULL AND p_reserve IS TRUE THEN
   INSERT INTO public.stripe_recurring_setup_requests
    (organization_id,contact_id,request_id,merchant_account_id,max_amount_cents,security_contract_id,security_test_reference)
   VALUES (p_org,p_contact,p_request,p_merchant,p_max,p_contract,p_reference)
   ON CONFLICT DO NOTHING;
 END IF;

 IF p_setup IS NOT NULL THEN
   UPDATE public.stripe_recurring_setup_requests
   SET security_test_setup_id=p_setup,security_test_verified_at=coalesce(security_test_verified_at,clock_timestamp())
   WHERE organization_id=p_org AND contact_id=p_contact AND request_id=p_request
     AND merchant_account_id=p_merchant AND max_amount_cents=p_max AND security_contract_id=p_contract
     AND security_test_reference=p_reference AND (security_test_setup_id IS NULL OR security_test_setup_id=p_setup)
     AND created_at>clock_timestamp()-interval '23 hours';
   RETURN FOUND;
 END IF;

 RETURN EXISTS(SELECT 1 FROM public.stripe_recurring_setup_requests
   WHERE organization_id=p_org AND contact_id=p_contact AND request_id=p_request
     AND merchant_account_id=p_merchant AND max_amount_cents=p_max AND security_contract_id=p_contract
     AND security_test_reference=p_reference AND created_at>clock_timestamp()-interval '23 hours');
END $$;
REVOKE ALL ON FUNCTION public.security_record_sandbox_setup(uuid,uuid,uuid,uuid,text,bigint,text,text,text,boolean)
 FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.security_record_sandbox_setup(uuid,uuid,uuid,uuid,text,bigint,text,text,text,boolean)
 TO service_role;
