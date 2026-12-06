-- Issuance remains service-only until invoice application and accounting are ready.
ALTER TABLE public.credit_memos DROP CONSTRAINT credit_memos_status_check;
ALTER TABLE public.credit_memos ADD CONSTRAINT credit_memos_status_check CHECK(status IN ('draft','issued'));
ALTER TABLE public.credit_memos ADD COLUMN issued_at timestamptz, ADD COLUMN issued_by uuid;
CREATE FUNCTION public.guard_issued_credit_memo() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF OLD.status='issued' THEN RAISE EXCEPTION 'Issued credit memo is immutable'; END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER a_guard_issued_credit_memo BEFORE UPDATE OR DELETE ON public.credit_memos FOR EACH ROW EXECUTE FUNCTION public.guard_issued_credit_memo();
REVOKE ALL ON FUNCTION public.guard_issued_credit_memo() FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.issue_credit_memo_internal(p_org uuid,p_id uuid,p_revision integer,p_actor uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE m public.credit_memos%ROWTYPE; i public.invoices%ROWTYPE; l jsonb; prior_qty numeric; prior_subtotal numeric; prior_tax numeric; entry uuid;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=p_actor AND organization_id=p_org AND is_active=true AND role IN ('admin','finance')) THEN RAISE EXCEPTION 'Finance access required'; END IF;
 SELECT * INTO STRICT m FROM public.credit_memos WHERE id=p_id AND organization_id=p_org FOR UPDATE;
 IF m.status='issued' THEN
 SELECT id INTO STRICT entry FROM public.customer_credit_entries WHERE organization_id=p_org AND source_key='credit-memo:'||p_id::text AND credit_memo_id=p_id;
 RETURN entry;
 END IF;
 IF m.revision IS DISTINCT FROM p_revision OR m.kind<>'adjustment' OR m.disposition<>'account' OR m.original_invoice_id IS NULL THEN RAISE EXCEPTION 'Credit memo not eligible'; END IF;
 SELECT * INTO STRICT i FROM public.invoices WHERE id=m.original_invoice_id AND organization_id=p_org AND contact_id=m.contact_id FOR UPDATE;
 IF i.status NOT IN ('sent','submitted','paid','partial','overdue') THEN RAISE EXCEPTION 'Original invoice not eligible'; END IF;
 -- Re-run the existing historical tax validation trigger inside the transaction.
 UPDATE public.credit_memos SET updated_at=now() WHERE id=p_id RETURNING * INTO m;
 IF m.tax_review_required OR m.tax_amount IS NULL OR EXISTS(SELECT 1 FROM jsonb_array_elements(m.lines) x WHERE nullif(x->>'source_line_id','') IS NULL) THEN RAISE EXCEPTION 'Verified original tax and lines required'; END IF;
 SELECT coalesce(sum(subtotal),0),coalesce(sum(tax_amount),0) INTO prior_subtotal,prior_tax FROM public.credit_memos WHERE organization_id=p_org AND original_invoice_id=i.id AND status='issued';
 IF prior_subtotal+m.subtotal>i.subtotal OR prior_tax+m.tax_amount>i.tax_amount THEN RAISE EXCEPTION 'Original invoice credit cap exceeded'; END IF;
 FOR l IN SELECT value FROM jsonb_array_elements(m.lines) LOOP
 SELECT coalesce(sum((x->>'quantity')::numeric),0) INTO prior_qty FROM public.credit_memos cm CROSS JOIN LATERAL jsonb_array_elements(cm.lines) x WHERE cm.organization_id=p_org AND cm.original_invoice_id=i.id AND cm.status='issued' AND x->>'source_line_id'=l->>'source_line_id';
 IF prior_qty+(l->>'quantity')::numeric>(SELECT quantity FROM public.invoice_line_items WHERE id=(l->>'source_line_id')::uuid AND invoice_id=i.id) THEN RAISE EXCEPTION 'Original line credit cap exceeded'; END IF;
 END LOOP;
 INSERT INTO public.customer_credit_entries(organization_id,contact_id,credit_memo_id,entry_kind,amount_cents,source_key) VALUES(p_org,m.contact_id,m.id,'adjustment',((m.subtotal+m.tax_amount)*100)::bigint,'credit-memo:'||m.id::text) RETURNING id INTO entry;
 UPDATE public.credit_memos SET status='issued',issued_at=now(),issued_by=p_actor,revision=revision+1 WHERE id=m.id;
 RETURN entry;
END $$;
REVOKE ALL ON FUNCTION public.issue_credit_memo_internal(uuid,uuid,integer,uuid) FROM PUBLIC,anon,authenticated,service_role;
-- Intentionally no grant until the complete accounting/application workflow is ready.
