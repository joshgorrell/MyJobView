ALTER TABLE public.credit_memos ADD COLUMN tax_amount numeric(14,2), ADD COLUMN tax_review_required boolean NOT NULL DEFAULT true;
-- Draft-only: full original invoice credits can reproduce the exact billed tax.
-- Partial credits require verified per-line tax evidence before posting.
CREATE FUNCTION public.validate_credit_memo_original_lines()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_line jsonb; v_source public.invoice_line_items%ROWTYPE; v_invoice public.invoices%ROWTYPE; v_count integer; v_complete boolean:=true;
BEGIN
 NEW.tax_amount:=NULL; NEW.tax_review_required:=true;
 IF NEW.kind='advance' THEN
  IF NEW.original_invoice_id IS NOT NULL OR EXISTS(SELECT 1 FROM jsonb_array_elements(NEW.lines) l WHERE l->>'source_line_id' IS NOT NULL OR l->>'is_taxable' IS DISTINCT FROM 'false') THEN RAISE EXCEPTION 'Advance payment cannot carry invoice tax'; END IF;
  NEW.tax_amount:=0; NEW.tax_review_required:=false; RETURN NEW;
 END IF;
 IF NEW.original_invoice_id IS NOT NULL THEN
 SELECT * INTO STRICT v_invoice FROM public.invoices WHERE id=NEW.original_invoice_id AND organization_id=NEW.organization_id AND contact_id=NEW.contact_id;
 IF v_invoice.status IN ('draft','void','voided','cancelled') THEN RAISE EXCEPTION 'Original invoice must be issued'; END IF;
 END IF;
 FOR v_line IN SELECT value FROM jsonb_array_elements(NEW.lines) LOOP
 IF nullif(v_line->>'source_line_id','') IS NULL THEN v_complete:=false; CONTINUE; END IF;
 SELECT * INTO STRICT v_source FROM public.invoice_line_items WHERE id=(v_line->>'source_line_id')::uuid AND invoice_id=NEW.original_invoice_id;
 IF (v_line->>'quantity')::numeric>v_source.quantity OR (v_line->>'unit_price')::numeric IS DISTINCT FROM v_source.unit_price OR (v_line->>'is_taxable')::boolean IS DISTINCT FROM coalesce(v_source.is_taxable,true) OR nullif(v_line->>'product_id','')::uuid IS DISTINCT FROM v_source.product_id THEN RAISE EXCEPTION 'Original invoice line mismatch'; END IF;
 IF (v_line->>'quantity')::numeric<>v_source.quantity THEN v_complete:=false; END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(NEW.lines) l WHERE l->>'source_line_id' IS NOT NULL GROUP BY l->>'source_line_id' HAVING count(*)>1) THEN RAISE EXCEPTION 'Duplicate original invoice line'; END IF;
 IF NEW.original_invoice_id IS NOT NULL AND v_complete THEN
 SELECT count(*) INTO v_count FROM public.invoice_line_items WHERE invoice_id=NEW.original_invoice_id;
 IF v_count=jsonb_array_length(NEW.lines) AND NEW.subtotal=v_invoice.subtotal AND v_invoice.tax_amount>=0 AND v_invoice.total=NEW.subtotal+v_invoice.tax_amount THEN
 NEW.tax_amount:=v_invoice.tax_amount; NEW.tax_review_required:=false;
 END IF;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.validate_credit_memo_original_lines() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER credit_memo_original_lines BEFORE INSERT OR UPDATE ON public.credit_memos FOR EACH ROW EXECUTE FUNCTION public.validate_credit_memo_original_lines();
