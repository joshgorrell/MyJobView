-- Verified provider settlement boundary. No provider calls or public grants.
CREATE TABLE public.customer_credit_electronic_receipts (
 entry_id uuid PRIMARY KEY REFERENCES public.customer_credit_entries(id),
 credit_memo_id uuid NOT NULL UNIQUE REFERENCES public.credit_memos(id),
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 processor text NOT NULL CHECK(processor IN ('stripe','quickbooks_payments')),
 environment text NOT NULL CHECK(environment='sandbox'),
 account_ref text NOT NULL CHECK(length(account_ref) BETWEEN 1 AND 200),
 payment_ref text NOT NULL CHECK(length(payment_ref) BETWEEN 1 AND 200),
 principal_cents bigint NOT NULL CHECK(principal_cents BETWEEN 1 AND 9999999999),
 fee_cents bigint NOT NULL CHECK(fee_cents BETWEEN 0 AND 9999999999),
 settled_at timestamptz NOT NULL,
 UNIQUE(organization_id,processor,environment,account_ref,payment_ref)
);
ALTER TABLE public.customer_credit_electronic_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.customer_credit_electronic_receipts FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.customer_credit_electronic_receipts TO service_role;
CREATE FUNCTION public.guard_electronic_credit_receipt() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Electronic receipt is immutable'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.customer_credit_entries e JOIN public.credit_memos m ON m.id=e.credit_memo_id AND m.organization_id=e.organization_id AND m.contact_id=e.contact_id WHERE e.id=NEW.entry_id AND e.organization_id=NEW.organization_id AND m.id=NEW.credit_memo_id AND m.kind='advance' AND e.entry_kind='advance' AND e.amount_cents=NEW.principal_cents AND m.subtotal*100=NEW.principal_cents AND m.tax_amount=0 AND NOT m.tax_review_required) THEN RAISE EXCEPTION 'Electronic receipt scope mismatch'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_electronic_credit_receipt() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER guard_electronic_credit_receipt BEFORE INSERT OR UPDATE OR DELETE ON public.customer_credit_electronic_receipts FOR EACH ROW EXECUTE FUNCTION public.guard_electronic_credit_receipt();
CREATE FUNCTION public.record_verified_credit_advance_internal(p_org uuid,p_memo uuid,p_revision integer,p_actor uuid,p_processor text,p_account text,p_payment text,p_principal bigint,p_fee bigint,p_settled timestamptz)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE m public.credit_memos%ROWTYPE; receipt public.customer_credit_electronic_receipts%ROWTYPE; entry uuid;
BEGIN
 IF current_setting('mjv.isolated_payment_test_database',true) IS DISTINCT FROM 'on' THEN RAISE EXCEPTION 'Electronic advance disabled'; END IF;
 IF p_processor IS NULL OR p_processor NOT IN ('stripe','quickbooks_payments') OR p_account IS NULL OR length(btrim(p_account)) NOT BETWEEN 1 AND 200 OR p_payment IS NULL OR length(btrim(p_payment)) NOT BETWEEN 1 AND 200 OR p_principal IS NULL OR p_principal NOT BETWEEN 1 AND 9999999999 OR p_fee IS NULL OR p_fee NOT BETWEEN 0 AND 9999999999 OR p_settled IS NULL OR p_settled>now() OR NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=p_actor AND organization_id=p_org AND is_active=true AND role IN ('admin','finance')) THEN RAISE EXCEPTION 'Invalid electronic advance'; END IF;
 SELECT * INTO STRICT m FROM public.credit_memos WHERE id=p_memo AND organization_id=p_org FOR UPDATE;
 IF m.kind<>'advance' OR m.disposition<>'account' OR m.original_invoice_id IS NOT NULL OR m.subtotal*100<>p_principal THEN RAISE EXCEPTION 'Advance amount or memo mismatch'; END IF;
 IF m.status='issued' THEN
 SELECT * INTO STRICT receipt FROM public.customer_credit_electronic_receipts WHERE credit_memo_id=m.id;
 IF receipt.processor IS DISTINCT FROM p_processor OR receipt.account_ref IS DISTINCT FROM p_account OR receipt.payment_ref IS DISTINCT FROM p_payment OR receipt.principal_cents IS DISTINCT FROM p_principal OR receipt.fee_cents IS DISTINCT FROM p_fee OR receipt.settled_at IS DISTINCT FROM p_settled THEN RAISE EXCEPTION 'Electronic advance replay mismatch'; END IF;
 RETURN receipt.entry_id;
 END IF;
 IF m.revision IS DISTINCT FROM p_revision THEN RAISE EXCEPTION 'Advance draft changed'; END IF;
 UPDATE public.credit_memos SET updated_at=now() WHERE id=m.id RETURNING * INTO m;
 IF m.tax_review_required OR m.tax_amount IS DISTINCT FROM 0 THEN RAISE EXCEPTION 'Advance tax requires review'; END IF;
 INSERT INTO public.customer_credit_entries(organization_id,contact_id,credit_memo_id,entry_kind,amount_cents,source_key) VALUES(p_org,m.contact_id,m.id,'advance',p_principal,'credit-memo:'||m.id::text) RETURNING id INTO entry;
 INSERT INTO public.customer_credit_electronic_receipts(entry_id,credit_memo_id,organization_id,processor,environment,account_ref,payment_ref,principal_cents,fee_cents,settled_at) VALUES(entry,m.id,p_org,p_processor,'sandbox',p_account,p_payment,p_principal,p_fee,p_settled);
 INSERT INTO public.customer_credit_external_refs(entry_id,organization_id,system,environment,account_ref,object_type,object_ref) VALUES(entry,p_org,p_processor,'sandbox',p_account,'payment',p_payment);
 UPDATE public.credit_memos SET status='issued',issued_at=now(),issued_by=p_actor,revision=revision+1 WHERE id=m.id;
 RETURN entry;
END $$;
REVOKE ALL ON FUNCTION public.record_verified_credit_advance_internal(uuid,uuid,integer,uuid,text,text,text,bigint,bigint,timestamptz) FROM PUBLIC,anon,authenticated,service_role;
