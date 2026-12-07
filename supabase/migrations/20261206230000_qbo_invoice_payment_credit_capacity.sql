-- Lock the invoice before checking unapplied principal. Use ledger cash
-- rather than cached amount_due, which QuickBooks invoice sync may update
-- before the corresponding Payment arrives.
CREATE FUNCTION public.guard_qbo_invoice_payment_capacity()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE i public.invoices%ROWTYPE; cash numeric;
BEGIN
 SELECT * INTO STRICT i FROM public.invoices WHERE id=NEW.invoice_id AND organization_id=NEW.organization_id FOR UPDATE;
 IF EXISTS(SELECT 1 FROM public.payments p WHERE p.invoice_id=i.id AND p.organization_id=i.organization_id
     AND p.qbo_payment_id=NEW.qbo_payment_id) THEN
   -- The existing allocation constraint and importer handle exact replay.
   RETURN NEW;
 END IF;
 IF i.status NOT IN ('submitted','sent','partial','overdue','paid') OR i.status IS NULL OR i.total IS NULL
   OR NEW.amount IS NULL OR NEW.amount<=0 OR NEW.convenience_fee_amount IS DISTINCT FROM 0
 THEN RAISE EXCEPTION 'QuickBooks allocation requires reconciliation review'; END IF;
 SELECT coalesce(sum(p.amount-coalesce(p.convenience_fee_amount,0)-coalesce(r.principal_cents,0)::numeric/100),0)
 INTO cash FROM public.payments p LEFT JOIN public.sandbox_stripe_refund_postings r ON r.payment_id=p.id
 WHERE p.invoice_id=i.id;
 IF cash<0 OR cash+coalesce(i.credit_applied_amount,0)+NEW.amount>i.total
 THEN RAISE EXCEPTION 'QuickBooks allocation exceeds remaining invoice principal'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_qbo_invoice_payment_capacity() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER a_guard_qbo_invoice_payment_capacity BEFORE INSERT ON public.payments FOR EACH ROW
 WHEN (NEW.invoice_id IS NOT NULL AND NEW.qbo_payment_id IS NOT NULL AND NEW.payment_method='qbo_payments')
 EXECUTE FUNCTION public.guard_qbo_invoice_payment_capacity();
