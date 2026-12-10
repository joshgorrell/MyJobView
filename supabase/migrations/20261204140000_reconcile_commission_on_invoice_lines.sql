-- Deferred so line changes and invoice totals are reconciled from the final transaction state.
CREATE FUNCTION private.reconcile_commission_on_invoice_line()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE invoice_row record;
BEGIN
 IF TG_OP IN ('UPDATE','DELETE') THEN
   SELECT id,organization_id INTO invoice_row FROM public.invoices WHERE id=OLD.invoice_id;
   IF FOUND THEN PERFORM private.reconcile_unlocked_invoice_commissions(invoice_row.id,invoice_row.organization_id); END IF;
 END IF;
 IF TG_OP='INSERT' OR (TG_OP='UPDATE' AND NEW.invoice_id IS DISTINCT FROM OLD.invoice_id) THEN
   SELECT id,organization_id INTO invoice_row FROM public.invoices WHERE id=NEW.invoice_id;
   IF FOUND THEN PERFORM private.reconcile_unlocked_invoice_commissions(invoice_row.id,invoice_row.organization_id); END IF;
 END IF;
 RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION private.reconcile_commission_on_invoice_line() FROM PUBLIC,anon,authenticated;
CREATE CONSTRAINT TRIGGER reconcile_commission_on_invoice_line
AFTER INSERT OR UPDATE OR DELETE ON public.invoice_line_items
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
EXECUTE FUNCTION private.reconcile_commission_on_invoice_line();
