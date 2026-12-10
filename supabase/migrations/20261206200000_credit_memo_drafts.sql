CREATE TABLE public.credit_memos (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 contact_id uuid NOT NULL REFERENCES public.contacts(id),
 original_invoice_id uuid REFERENCES public.invoices(id),
 memo_number bigint GENERATED ALWAYS AS IDENTITY,
 memo_date date NOT NULL,
 kind text NOT NULL CHECK(kind IN ('adjustment','advance','refund')),
 disposition text NOT NULL CHECK(disposition IN ('account','invoice','refund')),
 notes text NOT NULL DEFAULT '',
 lines jsonb NOT NULL CHECK(jsonb_typeof(lines)='array'),
 subtotal numeric(14,2) NOT NULL CHECK(subtotal>0),
 status text NOT NULL DEFAULT 'draft' CHECK(status='draft'),
 revision integer NOT NULL DEFAULT 1,
 created_by uuid NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.credit_memos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.credit_memos FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.credit_memos TO authenticated;
CREATE POLICY credit_memo_draft_read ON public.credit_memos FOR SELECT TO authenticated USING (
 EXISTS(SELECT 1 FROM public.profiles p WHERE p.id=auth.uid() AND p.organization_id=credit_memos.organization_id AND p.is_active=true AND p.role IN ('admin','finance'))
);
CREATE FUNCTION public.save_credit_memo_draft(p_id uuid,p_revision integer,p_document jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_org uuid; v_contact uuid; v_invoice uuid; v_line jsonb; v_total numeric:=0; v_id uuid; v_qty numeric; v_rate numeric;
BEGIN
 SELECT organization_id INTO v_org FROM public.profiles WHERE id=auth.uid() AND is_active=true AND role IN ('admin','finance');
 IF v_org IS NULL THEN RAISE EXCEPTION 'Finance access required'; END IF;
 v_contact:=(p_document->>'contact_id')::uuid;
 v_invoice:=nullif(p_document->>'original_invoice_id','')::uuid;
 IF NOT EXISTS(SELECT 1 FROM public.contacts WHERE id=v_contact AND organization_id=v_org) THEN RAISE EXCEPTION 'Customer unavailable'; END IF;
 IF v_invoice IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.invoices WHERE id=v_invoice AND organization_id=v_org AND contact_id=v_contact) THEN RAISE EXCEPTION 'Invoice unavailable'; END IF;
 IF jsonb_typeof(p_document->'lines') IS DISTINCT FROM 'array' OR jsonb_array_length(p_document->'lines') NOT BETWEEN 1 AND 200 THEN RAISE EXCEPTION 'Invalid lines'; END IF;
 FOR v_line IN SELECT value FROM jsonb_array_elements(p_document->'lines') LOOP
  v_qty:=(v_line->>'quantity')::numeric; v_rate:=(v_line->>'unit_price')::numeric;
  IF coalesce(length(trim(v_line->>'description')),0) NOT BETWEEN 1 AND 1000 OR v_qty IS NULL OR v_rate IS NULL OR NOT(v_qty>0 AND v_qty<=100000 AND v_rate>=0 AND v_rate<=1000000) OR v_line->>'item_type' IS NULL OR v_line->>'item_type' NOT IN ('material','labor','custom','advance') THEN RAISE EXCEPTION 'Invalid credit line'; END IF;
  IF nullif(v_line->>'product_id','') IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.products WHERE id=(v_line->>'product_id')::uuid AND organization_id=v_org) THEN RAISE EXCEPTION 'Product unavailable'; END IF;
  IF (p_document->>'kind'='advance') IS DISTINCT FROM (v_line->>'item_type'='advance') THEN RAISE EXCEPTION 'Advance lines must be separate from returns'; END IF;
  v_total:=v_total+round(v_qty*v_rate,2);
 END LOOP;
 IF v_total<=0 OR v_total>99999999 THEN RAISE EXCEPTION 'Invalid total'; END IF;
 IF p_id IS NULL THEN
 INSERT INTO public.credit_memos(organization_id,contact_id,original_invoice_id,memo_date,kind,disposition,notes,lines,subtotal,created_by)
 VALUES(v_org,v_contact,v_invoice,(p_document->>'memo_date')::date,p_document->>'kind',p_document->>'disposition',coalesce(p_document->>'notes',''),p_document->'lines',v_total,auth.uid()) RETURNING id INTO v_id;
 ELSE
 UPDATE public.credit_memos SET contact_id=v_contact,original_invoice_id=v_invoice,memo_date=(p_document->>'memo_date')::date,kind=p_document->>'kind',disposition=p_document->>'disposition',notes=coalesce(p_document->>'notes',''),lines=p_document->'lines',subtotal=v_total,revision=revision+1,updated_at=now()
 WHERE id=p_id AND organization_id=v_org AND revision=p_revision AND status='draft' RETURNING id INTO v_id;
 IF v_id IS NULL THEN RAISE EXCEPTION 'Draft changed or unavailable'; END IF;
 END IF;
 RETURN v_id;
END $$;
REVOKE ALL ON FUNCTION public.save_credit_memo_draft(uuid,integer,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.save_credit_memo_draft(uuid,integer,jsonb) TO authenticated;
