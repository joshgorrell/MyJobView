-- Reconcile after invoice financial fields change, independently of payment events.
CREATE FUNCTION private.reconcile_commission_on_invoice_revision()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM private.reconcile_unlocked_invoice_commissions(NEW.id,NEW.organization_id);
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.reconcile_commission_on_invoice_revision() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER reconcile_commission_on_invoice_revision
AFTER UPDATE OF total,subtotal,amount_paid,tax_snapshot_id ON public.invoices
FOR EACH ROW WHEN (
 OLD.total IS DISTINCT FROM NEW.total OR OLD.subtotal IS DISTINCT FROM NEW.subtotal
 OR OLD.amount_paid IS DISTINCT FROM NEW.amount_paid OR OLD.tax_snapshot_id IS DISTINCT FROM NEW.tax_snapshot_id
)
EXECUTE FUNCTION private.reconcile_commission_on_invoice_revision();
