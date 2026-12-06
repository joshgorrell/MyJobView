-- Record verified provider reversals independently of whether available credit
-- can cover them. Insufficient credit requires Finance review, never silent loss.
CREATE TABLE public.customer_credit_provider_reversals (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 receipt_entry_id uuid NOT NULL REFERENCES public.customer_credit_electronic_receipts(entry_id),
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 provider_ref text NOT NULL CHECK(length(provider_ref) BETWEEN 1 AND 200),
 kind text NOT NULL CHECK(kind IN ('refund','ach_return')),
 principal_cents bigint NOT NULL CHECK(principal_cents>0),
 ledger_entry_id uuid UNIQUE REFERENCES public.customer_credit_entries(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(receipt_entry_id,provider_ref)
);
ALTER TABLE public.customer_credit_provider_reversals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.customer_credit_provider_reversals FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.customer_credit_provider_reversals TO service_role;
CREATE FUNCTION public.reconcile_sandbox_credit_reversal(p_org uuid,p_account text,p_payment text,p_ref text,p_kind text,p_cents bigint)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r public.customer_credit_electronic_receipts%ROWTYPE; e public.customer_credit_entries%ROWTYPE; v public.customer_credit_provider_reversals%ROWTYPE; available bigint; posted uuid;
BEGIN
 IF p_kind IS NULL OR p_kind NOT IN ('refund','ach_return') OR p_cents IS NULL OR p_cents<=0 OR p_ref IS NULL OR length(p_ref) NOT BETWEEN 1 AND 200 THEN RAISE EXCEPTION 'Invalid reversal'; END IF;
 SELECT * INTO STRICT r FROM public.customer_credit_electronic_receipts WHERE organization_id=p_org AND processor='stripe' AND environment='sandbox' AND account_ref=p_account AND payment_ref=p_payment FOR UPDATE;
 IF NOT EXISTS(SELECT 1 FROM public.mjv_pay_connect_accounts WHERE organization_id=p_org AND stripe_account_id=p_account AND environment='sandbox') THEN RAISE EXCEPTION 'Sandbox merchant unavailable'; END IF;
 SELECT * INTO STRICT e FROM public.customer_credit_entries WHERE id=r.entry_id;
 PERFORM 1 FROM public.contacts WHERE id=e.contact_id AND organization_id=p_org FOR UPDATE;
 SELECT * INTO v FROM public.customer_credit_provider_reversals WHERE receipt_entry_id=r.entry_id AND provider_ref=p_ref;
 IF FOUND THEN
 IF v.kind<>p_kind OR v.principal_cents<>p_cents THEN RAISE EXCEPTION 'Reversal replay mismatch'; END IF;
 IF v.ledger_entry_id IS NOT NULL THEN RETURN v.id; END IF;
 ELSE
 IF EXISTS(SELECT 1 FROM public.customer_credit_provider_reversals WHERE receipt_entry_id=r.entry_id AND kind<>p_kind) OR (SELECT coalesce(sum(principal_cents),0) FROM public.customer_credit_provider_reversals WHERE receipt_entry_id=r.entry_id)+p_cents>r.principal_cents THEN RAISE EXCEPTION 'Reversal exceeds receipt or conflicts'; END IF;
 INSERT INTO public.customer_credit_provider_reversals(receipt_entry_id,organization_id,provider_ref,kind,principal_cents) VALUES(r.entry_id,p_org,p_ref,p_kind,p_cents) RETURNING * INTO v;
 END IF;
 SELECT coalesce(sum(amount_cents),0) INTO available FROM public.customer_credit_entries WHERE organization_id=p_org AND contact_id=e.contact_id;
 IF available>=p_cents THEN
 INSERT INTO public.customer_credit_entries(organization_id,contact_id,credit_memo_id,entry_kind,amount_cents,source_key) VALUES(p_org,e.contact_id,r.credit_memo_id,'reversal',-p_cents,'credit-provider-reversal:'||v.id::text) RETURNING id INTO posted;
 UPDATE public.customer_credit_provider_reversals SET ledger_entry_id=posted WHERE id=v.id;
 END IF;
 RETURN v.id;
END $$;
REVOKE ALL ON FUNCTION public.reconcile_sandbox_credit_reversal(uuid,text,text,text,text,bigint) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.reconcile_sandbox_credit_reversal(uuid,text,text,text,text,bigint) TO service_role;
