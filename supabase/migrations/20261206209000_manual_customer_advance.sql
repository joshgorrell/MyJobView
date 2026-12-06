-- Manual advance receipt is not an invoice payment or a taxable sale.
CREATE TABLE public.customer_credit_advance_receipts (
 entry_id uuid PRIMARY KEY REFERENCES public.customer_credit_entries(id),
 credit_memo_id uuid NOT NULL UNIQUE REFERENCES public.credit_memos(id),
 method text NOT NULL CHECK(method IN ('cash','check')),
 received_date date NOT NULL,
 reference text NOT NULL CHECK(length(reference)<=200),
 received_by uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK(method<>'check' OR length(btrim(reference))>0)
);
ALTER TABLE public.customer_credit_advance_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.customer_credit_advance_receipts FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.customer_credit_advance_receipts TO service_role;
CREATE FUNCTION public.guard_credit_advance_receipt() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Advance receipt is immutable'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.customer_credit_entries e JOIN public.credit_memos m ON m.id=NEW.credit_memo_id AND m.id=e.credit_memo_id AND m.organization_id=e.organization_id AND m.contact_id=e.contact_id WHERE e.id=NEW.entry_id AND e.entry_kind='advance' AND m.kind='advance' AND e.amount_cents=m.subtotal*100 AND m.tax_amount=0 AND NOT m.tax_review_required) THEN RAISE EXCEPTION 'Advance receipt scope mismatch'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_credit_advance_receipt() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER guard_credit_advance_receipt BEFORE INSERT OR UPDATE OR DELETE ON public.customer_credit_advance_receipts FOR EACH ROW EXECUTE FUNCTION public.guard_credit_advance_receipt();
CREATE FUNCTION public.receive_manual_customer_advance_internal(p_org uuid,p_memo uuid,p_revision integer,p_actor uuid,p_method text,p_date date,p_reference text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE m public.credit_memos%ROWTYPE; receipt public.customer_credit_advance_receipts%ROWTYPE; entry uuid; ref text:=btrim(coalesce(p_reference,''));
BEGIN
 IF current_setting('mjv.isolated_payment_test_database',true) IS DISTINCT FROM 'on' THEN RAISE EXCEPTION 'Advance receipt disabled'; END IF;
 IF p_method IS NULL OR p_method NOT IN ('cash','check') OR p_date IS NULL OR p_date>current_date OR length(ref)>200 OR (p_method='check' AND ref='') OR NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=p_actor AND organization_id=p_org AND is_active=true AND role IN ('admin','finance')) THEN RAISE EXCEPTION 'Invalid advance receipt'; END IF;
 SELECT * INTO STRICT m FROM public.credit_memos WHERE id=p_memo AND organization_id=p_org FOR UPDATE;
 IF m.kind<>'advance' OR m.disposition<>'account' OR m.original_invoice_id IS NOT NULL THEN RAISE EXCEPTION 'Advance memo not eligible'; END IF;
 IF m.status='issued' THEN
 SELECT * INTO STRICT receipt FROM public.customer_credit_advance_receipts WHERE credit_memo_id=m.id;
 IF receipt.method IS DISTINCT FROM p_method OR receipt.received_date IS DISTINCT FROM p_date OR receipt.reference IS DISTINCT FROM ref THEN RAISE EXCEPTION 'Advance receipt replay mismatch'; END IF;
 RETURN receipt.entry_id;
 END IF;
 IF m.revision IS DISTINCT FROM p_revision THEN RAISE EXCEPTION 'Advance draft changed'; END IF;
 UPDATE public.credit_memos SET updated_at=now() WHERE id=m.id RETURNING * INTO m;
 IF m.tax_review_required OR m.tax_amount IS DISTINCT FROM 0 THEN RAISE EXCEPTION 'Advance tax requires review'; END IF;
 INSERT INTO public.customer_credit_entries(organization_id,contact_id,credit_memo_id,entry_kind,amount_cents,source_key) VALUES(p_org,m.contact_id,m.id,'advance',(m.subtotal*100)::bigint,'credit-memo:'||m.id::text) RETURNING id INTO entry;
 INSERT INTO public.customer_credit_advance_receipts(entry_id,credit_memo_id,method,received_date,reference,received_by) VALUES(entry,m.id,p_method,p_date,ref,p_actor);
 UPDATE public.credit_memos SET status='issued',issued_at=now(),issued_by=p_actor,revision=revision+1 WHERE id=m.id;
 RETURN entry;
END $$;
REVOKE ALL ON FUNCTION public.receive_manual_customer_advance_internal(uuid,uuid,integer,uuid,text,date,text) FROM PUBLIC,anon,authenticated,service_role;
