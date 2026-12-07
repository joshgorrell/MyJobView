-- A refund reservation holds the original advance principal while Stripe
-- processes the request. The verified provider event attaches the refund ID.
ALTER TABLE public.customer_credit_provider_reversals
 ALTER COLUMN provider_ref DROP NOT NULL,
 ADD COLUMN request_id uuid UNIQUE,
 ADD CONSTRAINT credit_refund_request_identity CHECK (
   provider_ref IS NOT NULL OR (kind='refund' AND request_id IS NOT NULL)
 );

CREATE FUNCTION public.reserve_sandbox_credit_refund(p_org uuid,p_memo uuid,p_actor uuid,p_request uuid,p_cents bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r public.customer_credit_electronic_receipts%ROWTYPE; v public.customer_credit_provider_reversals%ROWTYPE; customer uuid;
BEGIN
 IF p_request IS NULL OR p_cents IS NULL OR p_cents<=0 OR NOT EXISTS (
   SELECT 1 FROM public.profiles WHERE id=p_actor AND organization_id=p_org AND is_active AND role IN ('admin','finance')
 ) THEN RAISE EXCEPTION 'Invalid refund request'; END IF;
 SELECT * INTO STRICT r FROM public.customer_credit_electronic_receipts
 WHERE credit_memo_id=p_memo AND organization_id=p_org AND processor='stripe' AND environment='sandbox' FOR UPDATE;
 SELECT contact_id INTO STRICT customer FROM public.customer_credit_entries WHERE id=r.entry_id;
 PERFORM 1 FROM public.contacts WHERE id=customer AND organization_id=p_org FOR UPDATE;
 SELECT * INTO v FROM public.customer_credit_provider_reversals WHERE request_id=p_request;
 IF FOUND THEN
   IF v.receipt_entry_id<>r.entry_id OR v.principal_cents<>p_cents THEN RAISE EXCEPTION 'Refund replay mismatch'; END IF;
   RETURN jsonb_build_object('state',CASE WHEN v.ledger_entry_id IS NULL THEN 'review_required' ELSE 'confirmed' END);
 END IF;
 IF r.fee_cents<>0 OR p_cents>public.customer_credit_source_available(r.entry_id)
 OR NOT EXISTS (SELECT 1 FROM public.mjv_pay_connect_accounts
   WHERE organization_id=p_org AND stripe_account_id=r.account_ref AND environment='sandbox')
 OR EXISTS(SELECT 1 FROM public.customer_credit_qbo_exports WHERE entry_id=r.entry_id)
 OR EXISTS (SELECT 1 FROM public.customer_credit_provider_reversals WHERE receipt_entry_id=r.entry_id
   AND (ledger_entry_id IS NULL OR kind<>'refund'))
 OR EXISTS (
   SELECT 1 FROM public.customer_credit_entries e JOIN public.customer_credit_applications a ON a.entry_id=e.id
   WHERE e.organization_id=p_org AND e.contact_id=customer
     AND NOT EXISTS (SELECT 1 FROM public.customer_credit_application_reversals ar WHERE ar.application_id=a.entry_id)
     AND NOT EXISTS (SELECT 1 FROM public.customer_credit_application_sources s WHERE s.application_id=a.entry_id)
 ) OR p_cents>(SELECT coalesce(sum(amount_cents),0) FROM public.customer_credit_entries WHERE organization_id=p_org AND contact_id=customer)
 THEN RAISE EXCEPTION 'Refund is ineligible or requires Finance review'; END IF;
 INSERT INTO public.customer_credit_provider_reversals(receipt_entry_id,organization_id,kind,principal_cents,request_id)
 VALUES(r.entry_id,p_org,'refund',p_cents,p_request);
 RETURN jsonb_build_object('state','reserved','receipt',to_jsonb(r));
END $$;

CREATE FUNCTION public.reconcile_sandbox_requested_credit_refund(p_org uuid,p_account text,p_payment text,p_ref text,p_kind text,p_cents bigint,p_request uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r public.customer_credit_electronic_receipts%ROWTYPE; v public.customer_credit_provider_reversals%ROWTYPE;
BEGIN
 IF p_kind IS DISTINCT FROM 'refund' OR p_ref IS NULL OR p_ref !~ '^re_[A-Za-z0-9]+$' THEN RAISE EXCEPTION 'Invalid refund evidence'; END IF;
 SELECT * INTO STRICT r FROM public.customer_credit_electronic_receipts WHERE organization_id=p_org
 AND processor='stripe' AND environment='sandbox' AND account_ref=p_account AND payment_ref=p_payment FOR UPDATE;
 SELECT * INTO STRICT v FROM public.customer_credit_provider_reversals
 WHERE request_id=p_request AND receipt_entry_id=r.entry_id AND organization_id=p_org FOR UPDATE;
 IF v.principal_cents IS DISTINCT FROM p_cents OR (v.provider_ref IS NOT NULL AND v.provider_ref<>p_ref)
 THEN RAISE EXCEPTION 'Refund evidence does not match the reservation'; END IF;
 UPDATE public.customer_credit_provider_reversals SET provider_ref=p_ref WHERE id=v.id AND provider_ref IS NULL;
 RETURN public.reconcile_sandbox_credit_reversal(p_org,p_account,p_payment,p_ref,p_kind,p_cents);
END $$;
REVOKE ALL ON FUNCTION public.reserve_sandbox_credit_refund(uuid,uuid,uuid,uuid,bigint),public.reconcile_sandbox_requested_credit_refund(uuid,text,text,text,text,bigint,uuid)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.reserve_sandbox_credit_refund(uuid,uuid,uuid,uuid,bigint),public.reconcile_sandbox_requested_credit_refund(uuid,text,text,text,text,bigint,uuid)
 TO service_role;

CREATE OR REPLACE FUNCTION public.reserve_credit_qbo_export(p_org uuid,p_entry uuid,p_realm text,p_customer text,p_type text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE e public.customer_credit_entries%ROWTYPE; n integer;
BEGIN
 SELECT * INTO STRICT e FROM public.customer_credit_entries WHERE id=p_entry AND organization_id=p_org;
 PERFORM 1 FROM public.contacts WHERE id=e.contact_id AND organization_id=p_org FOR UPDATE;
 IF EXISTS(SELECT 1 FROM public.customer_credit_provider_reversals WHERE receipt_entry_id=e.id)
 THEN RAISE EXCEPTION 'Refunded advance requires accounting review'; END IF;
 IF p_realm IS NULL OR p_realm !~ '^[0-9]+$' OR p_customer IS NULL OR p_customer !~ '^[0-9]+$' OR NOT ((e.entry_kind='advance' AND p_type='payment') OR (e.entry_kind='adjustment' AND p_type='credit_memo')) THEN RAISE EXCEPTION 'Invalid accounting export'; END IF;
 INSERT INTO public.customer_credit_qbo_exports(entry_id,organization_id,realm_id,customer_ref,object_type,request_id) VALUES(e.id,p_org,p_realm,p_customer,p_type,'credit-'||e.id::text) ON CONFLICT(entry_id) DO NOTHING;
 GET DIAGNOSTICS n=ROW_COUNT;
 RETURN n=1;
END $$;

-- Read-only Finance visibility for pending reversals and checkout state.
CREATE OR REPLACE FUNCTION public.read_credit_memo_activity(p_memo uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE m public.credit_memos%ROWTYPE; result jsonb;
BEGIN
 SELECT * INTO STRICT m FROM public.credit_memos WHERE id=p_memo AND organization_id IN (SELECT organization_id FROM public.profiles WHERE id=auth.uid() AND is_active=true AND role IN ('admin','finance'));
 SELECT jsonb_build_object('status',m.status,'balance_cents',(SELECT coalesce(sum(amount_cents),0) FROM public.customer_credit_entries WHERE organization_id=m.organization_id AND contact_id=m.contact_id),'refund_available_cents',coalesce((SELECT public.customer_credit_source_available(r.entry_id)
   FROM public.customer_credit_electronic_receipts r WHERE r.credit_memo_id=m.id AND r.organization_id=m.organization_id
   AND r.processor='stripe' AND r.environment='sandbox' AND r.fee_cents=0
   AND NOT EXISTS(SELECT 1 FROM public.customer_credit_qbo_exports q WHERE q.entry_id=r.entry_id)
   AND NOT EXISTS(SELECT 1 FROM public.customer_credit_provider_reversals v WHERE v.receipt_entry_id=r.entry_id AND (v.ledger_entry_id IS NULL OR v.kind<>'refund'))),0),'checkout',(SELECT jsonb_build_object('method',payment_method,'bound',payment_ref IS NOT NULL,'created_at',created_at) FROM public.customer_credit_checkout_attempts WHERE credit_memo_id=m.id AND cancelled_at IS NULL),'reversals',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',v.id,'kind',v.kind,'principal_cents',v.principal_cents,'posted',v.ledger_entry_id IS NOT NULL,'created_at',v.created_at) ORDER BY v.created_at DESC),'[]'::jsonb) FROM public.customer_credit_provider_reversals v JOIN public.customer_credit_electronic_receipts r ON r.entry_id=v.receipt_entry_id WHERE r.credit_memo_id=m.id AND v.organization_id=m.organization_id)) INTO result;
 RETURN result;
END $$;
