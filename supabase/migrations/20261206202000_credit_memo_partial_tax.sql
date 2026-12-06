CREATE OR REPLACE FUNCTION public.validate_credit_memo_original_lines()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_line jsonb; v_source public.invoice_line_items%ROWTYPE; v_invoice public.invoices%ROWTYPE; v_count integer; v_complete boolean:=true; v_all_linked boolean:=true; v_taxable_credit boolean:=false; v_snapshot public.tax_snapshots%ROWTYPE;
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
 IF nullif(v_line->>'source_line_id','') IS NULL THEN v_complete:=false; v_all_linked:=false; CONTINUE; END IF;
 SELECT * INTO STRICT v_source FROM public.invoice_line_items WHERE id=(v_line->>'source_line_id')::uuid AND invoice_id=NEW.original_invoice_id;
 IF (v_line->>'quantity')::numeric>v_source.quantity OR (v_line->>'unit_price')::numeric IS DISTINCT FROM v_source.unit_price OR (v_line->>'is_taxable')::boolean IS DISTINCT FROM coalesce(v_source.is_taxable,true) OR nullif(v_line->>'product_id','')::uuid IS DISTINCT FROM v_source.product_id THEN RAISE EXCEPTION 'Original invoice line mismatch'; END IF;
 IF coalesce(v_source.is_taxable,true) THEN v_taxable_credit:=true; END IF;
 IF (v_line->>'quantity')::numeric<>v_source.quantity THEN v_complete:=false; END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(NEW.lines) l WHERE l->>'source_line_id' IS NOT NULL GROUP BY l->>'source_line_id' HAVING count(*)>1) THEN RAISE EXCEPTION 'Duplicate original invoice line'; END IF;
 IF NEW.original_invoice_id IS NOT NULL AND v_complete THEN
 SELECT count(*) INTO v_count FROM public.invoice_line_items WHERE invoice_id=NEW.original_invoice_id;
 IF v_count=jsonb_array_length(NEW.lines) AND NEW.subtotal=v_invoice.subtotal AND v_invoice.tax_amount>=0 AND v_invoice.total=NEW.subtotal+v_invoice.tax_amount THEN
 NEW.tax_amount:=v_invoice.tax_amount; NEW.tax_review_required:=false;
 END IF;
 END IF;
 IF NEW.tax_review_required AND NEW.original_invoice_id IS NOT NULL AND v_all_linked AND v_invoice.total=v_invoice.subtotal+v_invoice.tax_amount AND v_invoice.tax_amount>=0 AND NEW.subtotal<=v_invoice.subtotal AND v_invoice.tax_amount=0 THEN
 NEW.tax_amount:=0; NEW.tax_review_required:=false;
 END IF;
 IF NEW.tax_review_required AND NEW.original_invoice_id IS NOT NULL AND v_all_linked AND v_invoice.tax_snapshot_id IS NOT NULL AND v_invoice.tax_override IS NOT TRUE AND v_invoice.tax_amount>0 AND v_invoice.total=v_invoice.subtotal+v_invoice.tax_amount AND NEW.subtotal<=v_invoice.subtotal THEN
 SELECT * INTO v_snapshot FROM public.tax_snapshots WHERE id=v_invoice.tax_snapshot_id AND transaction_type='invoice' AND transaction_id=v_invoice.id;
 IF FOUND AND v_snapshot.taxjar_verified_at IS NOT NULL AND v_snapshot.sales_tax=v_invoice.tax_amount AND v_snapshot.taxable_subtotal=v_invoice.subtotal AND v_invoice.subtotal>0 AND NOT EXISTS(SELECT 1 FROM public.invoice_line_items WHERE invoice_id=v_invoice.id AND (is_taxable IS NOT TRUE OR quantity<=0 OR unit_price<0)) AND (SELECT sum(round(quantity*unit_price,2)) FROM public.invoice_line_items WHERE invoice_id=v_invoice.id)=v_invoice.subtotal THEN
 NEW.tax_amount:=round(NEW.subtotal*v_snapshot.sales_tax/v_snapshot.taxable_subtotal,2);
 NEW.tax_review_required:=false;
 END IF;
 END IF;
 RETURN NEW;
END $$;
