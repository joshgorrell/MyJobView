-- Separate verified evidence from posted principal; unposted evidence never affects balances.
CREATE TABLE public.sandbox_stripe_refund_postings(
 payment_id uuid PRIMARY KEY REFERENCES public.payments(id) ON DELETE RESTRICT,
 principal_cents bigint NOT NULL CHECK(principal_cents>=0)
);
ALTER TABLE public.sandbox_stripe_refund_postings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.sandbox_stripe_refund_postings FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.sandbox_stripe_refund_postings TO service_role;
CREATE FUNCTION public.persist_sandbox_refund_posting(p_org uuid,p_payment uuid)
RETURNS numeric LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE p public.payments%ROWTYPE; cents bigint; result numeric;
BEGIN
 IF current_setting('mjv.isolated_payment_test_database',true) IS DISTINCT FROM 'on' THEN RAISE EXCEPTION 'Sandbox ledger disabled'; END IF;
 SELECT * INTO STRICT p FROM public.payments WHERE id=p_payment AND organization_id=p_org AND payment_processor='stripe' AND provider_environment='sandbox';
 PERFORM 1 FROM public.invoices WHERE id=p.invoice_id AND organization_id=p_org FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Invoice unavailable'; END IF;
 -- Post all verified evidence on this invoice together, matching the existing recomputation.
 IF EXISTS(SELECT 1 FROM public.payments x JOIN public.stripe_payment_refund_evidence e ON e.payment_id=x.id WHERE x.invoice_id=p.invoice_id AND (x.organization_id IS DISTINCT FROM p_org OR x.provider_environment IS DISTINCT FROM 'sandbox' OR x.payment_processor IS DISTINCT FROM 'stripe' OR x.convenience_fee_amount IS DISTINCT FROM 0)) THEN RAISE EXCEPTION 'Refund allocation requires review'; END IF;
 INSERT INTO public.sandbox_stripe_refund_postings(payment_id,principal_cents)
 SELECT x.id,sum(e.amount_cents)::bigint FROM public.payments x JOIN public.stripe_payment_refund_evidence e ON e.payment_id=x.id WHERE x.invoice_id=p.invoice_id GROUP BY x.id
 ON CONFLICT(payment_id) DO UPDATE SET principal_cents=excluded.principal_cents;
 SELECT public.apply_sandbox_stripe_refund_balance(p_org,p_payment) INTO result;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.persist_sandbox_refund_posting(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.persist_sandbox_refund_posting(uuid,uuid) TO service_role;
-- A later payment change must not silently discard previously posted reversals.
-- Fail closed outside the isolated database, leaving all ordinary invoices untouched.
CREATE FUNCTION public.restore_posted_sandbox_refund_balance()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE invoice_key uuid; reversed numeric; paid numeric;
BEGIN
 FOR invoice_key IN SELECT DISTINCT k FROM unnest(ARRAY[CASE WHEN TG_OP<>'INSERT' THEN OLD.invoice_id END,CASE WHEN TG_OP<>'DELETE' THEN NEW.invoice_id END]) AS u(k) WHERE k IS NOT NULL LOOP
 SELECT sum(r.principal_cents)/100 INTO reversed FROM public.sandbox_stripe_refund_postings r JOIN public.payments p ON p.id=r.payment_id WHERE p.invoice_id=invoice_key;
 IF reversed IS NULL THEN CONTINUE; END IF;
 IF current_setting('mjv.isolated_payment_test_database',true) IS DISTINCT FROM 'on' THEN RAISE EXCEPTION 'Sandbox ledger disabled'; END IF;
 PERFORM 1 FROM public.invoices WHERE id=invoice_key FOR UPDATE;
 SELECT COALESCE(sum(amount-convenience_fee_amount),0)-reversed INTO paid FROM public.payments WHERE invoice_id=invoice_key;
 IF paid<0 THEN RAISE EXCEPTION 'Refund exceeds principal'; END IF;
 UPDATE public.invoices SET amount_paid=paid,amount_due=total-paid,status=CASE WHEN paid=0 THEN 'submitted' WHEN paid>=total THEN 'paid' ELSE 'partial' END,updated_at=now() WHERE id=invoice_key;
 END LOOP;
 RETURN COALESCE(NEW,OLD);
END $$;
CREATE TRIGGER zz_restore_posted_sandbox_refund_balance AFTER INSERT OR UPDATE OR DELETE ON public.payments FOR EACH ROW EXECUTE FUNCTION public.restore_posted_sandbox_refund_balance();
