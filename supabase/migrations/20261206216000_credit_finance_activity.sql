-- Read-only Finance visibility for pending reversals and checkout state.
CREATE FUNCTION public.read_credit_memo_activity(p_memo uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE m public.credit_memos%ROWTYPE; result jsonb;
BEGIN
 SELECT * INTO STRICT m FROM public.credit_memos WHERE id=p_memo AND organization_id IN (SELECT organization_id FROM public.profiles WHERE id=auth.uid() AND is_active=true AND role IN ('admin','finance'));
 SELECT jsonb_build_object('status',m.status,'balance_cents',(SELECT coalesce(sum(amount_cents),0) FROM public.customer_credit_entries WHERE organization_id=m.organization_id AND contact_id=m.contact_id),'checkout',(SELECT jsonb_build_object('method',payment_method,'bound',payment_ref IS NOT NULL,'created_at',created_at) FROM public.customer_credit_checkout_attempts WHERE credit_memo_id=m.id AND cancelled_at IS NULL),'reversals',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',v.id,'kind',v.kind,'principal_cents',v.principal_cents,'posted',v.ledger_entry_id IS NOT NULL,'created_at',v.created_at) ORDER BY v.created_at DESC),'[]'::jsonb) FROM public.customer_credit_provider_reversals v JOIN public.customer_credit_electronic_receipts r ON r.entry_id=v.receipt_entry_id WHERE r.credit_memo_id=m.id AND v.organization_id=m.organization_id)) INTO result;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.read_credit_memo_activity(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.read_credit_memo_activity(uuid) TO authenticated;
-- Prevent spending credit while a verified reversal is awaiting posting.
CREATE FUNCTION public.guard_pending_credit_reversal() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NEW.amount_cents<0 AND NEW.entry_kind<>'reversal' AND EXISTS(SELECT 1 FROM public.customer_credit_provider_reversals v JOIN public.customer_credit_entries e ON e.id=v.receipt_entry_id WHERE v.organization_id=NEW.organization_id AND e.contact_id=NEW.contact_id AND v.ledger_entry_id IS NULL) THEN RAISE EXCEPTION 'Customer credit reversal requires Finance review'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_pending_credit_reversal() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER zz_guard_pending_credit_reversal BEFORE INSERT ON public.customer_credit_entries FOR EACH ROW EXECUTE FUNCTION public.guard_pending_credit_reversal();
