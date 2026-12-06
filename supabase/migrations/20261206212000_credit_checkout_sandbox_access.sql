-- Explicit sandbox-only access for the trusted Edge Function. Existing internal
-- functions retain their isolated database guard; wrappers set it transaction-locally.
CREATE FUNCTION public.reserve_sandbox_credit_checkout(p_org uuid,p_memo uuid,p_revision integer,p_actor uuid,p_account text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.mjv_pay_connect_accounts WHERE organization_id=p_org AND stripe_account_id=p_account AND environment='sandbox') THEN RAISE EXCEPTION 'Sandbox merchant unavailable'; END IF;
 PERFORM set_config('mjv.isolated_payment_test_database','on',true);
 RETURN public.reserve_credit_checkout_internal(p_org,p_memo,p_revision,p_actor,'stripe',p_account,0);
END $$;
CREATE FUNCTION public.bind_sandbox_credit_checkout(p_org uuid,p_attempt uuid,p_payment text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.customer_credit_checkout_attempts a JOIN public.mjv_pay_connect_accounts m ON m.organization_id=a.organization_id AND m.stripe_account_id=a.account_ref AND m.environment='sandbox' WHERE a.id=p_attempt AND a.organization_id=p_org AND a.processor='stripe') THEN RAISE EXCEPTION 'Sandbox merchant unavailable'; END IF;
 PERFORM set_config('mjv.isolated_payment_test_database','on',true);
 PERFORM public.bind_credit_checkout_internal(p_org,p_attempt,p_payment);
END $$;
CREATE FUNCTION public.settle_sandbox_credit_checkout(p_org uuid,p_attempt uuid,p_processor text,p_account text,p_payment text,p_gross bigint,p_settled timestamptz)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF p_processor IS DISTINCT FROM 'stripe' OR NOT EXISTS(SELECT 1 FROM public.mjv_pay_connect_accounts WHERE organization_id=p_org AND stripe_account_id=p_account AND environment='sandbox') THEN RAISE EXCEPTION 'Sandbox merchant unavailable'; END IF;
 PERFORM set_config('mjv.isolated_payment_test_database','on',true);
 RETURN public.settle_bound_credit_checkout_internal(p_org,p_attempt,p_processor,p_account,p_payment,p_gross,p_settled);
END $$;
REVOKE ALL ON FUNCTION public.reserve_sandbox_credit_checkout(uuid,uuid,integer,uuid,text),public.bind_sandbox_credit_checkout(uuid,uuid,text),public.settle_sandbox_credit_checkout(uuid,uuid,text,text,text,bigint,timestamptz) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.reserve_sandbox_credit_checkout(uuid,uuid,integer,uuid,text),public.bind_sandbox_credit_checkout(uuid,uuid,text),public.settle_sandbox_credit_checkout(uuid,uuid,text,text,text,bigint,timestamptz) TO service_role;
-- Freeze draft edits while checkout is reserved; issuance and tax revalidation
-- are permitted, but financial fields cannot change under a pending intent.
CREATE FUNCTION public.guard_reserved_credit_draft() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM public.customer_credit_checkout_attempts WHERE credit_memo_id=OLD.id) THEN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Advance checkout reserved'; END IF;
 IF NEW.contact_id IS DISTINCT FROM OLD.contact_id OR NEW.organization_id IS DISTINCT FROM OLD.organization_id OR NEW.kind IS DISTINCT FROM OLD.kind OR NEW.disposition IS DISTINCT FROM OLD.disposition OR NEW.original_invoice_id IS DISTINCT FROM OLD.original_invoice_id OR NEW.lines IS DISTINCT FROM OLD.lines OR NEW.subtotal IS DISTINCT FROM OLD.subtotal OR NEW.memo_date IS DISTINCT FROM OLD.memo_date OR NEW.notes IS DISTINCT FROM OLD.notes OR (NEW.status='draft' AND NEW.revision IS DISTINCT FROM OLD.revision) THEN RAISE EXCEPTION 'Advance checkout reserved'; END IF;
 END IF;
 RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
END $$;
REVOKE ALL ON FUNCTION public.guard_reserved_credit_draft() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER guard_reserved_credit_draft BEFORE UPDATE OR DELETE ON public.credit_memos FOR EACH ROW EXECUTE FUNCTION public.guard_reserved_credit_draft();
-- Prevent manual funding while an electronic checkout is outstanding.
CREATE FUNCTION public.guard_reserved_credit_funding() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NEW.entry_kind='advance' AND EXISTS(SELECT 1 FROM public.customer_credit_checkout_attempts WHERE credit_memo_id=NEW.credit_memo_id) AND NOT EXISTS(SELECT 1 FROM public.customer_credit_checkout_attempts WHERE credit_memo_id=NEW.credit_memo_id AND payment_ref IS NOT NULL AND id::text=current_setting('mjv.bound_credit_checkout',true)) THEN RAISE EXCEPTION 'Advance checkout reserved'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_reserved_credit_funding() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER guard_reserved_credit_funding BEFORE INSERT ON public.customer_credit_entries FOR EACH ROW EXECUTE FUNCTION public.guard_reserved_credit_funding();
CREATE OR REPLACE FUNCTION public.settle_bound_credit_checkout_internal(p_org uuid,p_attempt uuid,p_processor text,p_account text,p_payment text,p_gross bigint,p_settled timestamptz)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a public.customer_credit_checkout_attempts%ROWTYPE;
BEGIN
 IF current_setting('mjv.isolated_payment_test_database',true) IS DISTINCT FROM 'on' THEN RAISE EXCEPTION 'Credit checkout disabled'; END IF;
 SELECT * INTO STRICT a FROM public.customer_credit_checkout_attempts WHERE id=p_attempt AND organization_id=p_org;
 IF a.payment_ref IS NULL OR a.payment_ref IS DISTINCT FROM p_payment OR a.processor IS DISTINCT FROM p_processor OR a.account_ref IS DISTINCT FROM p_account OR a.principal_cents+a.fee_cents IS DISTINCT FROM p_gross THEN RAISE EXCEPTION 'Checkout settlement mismatch'; END IF;
 PERFORM set_config('mjv.bound_credit_checkout',a.id::text,true);
 RETURN public.record_verified_credit_advance_internal(p_org,a.credit_memo_id,a.revision,a.actor_id,a.processor,a.account_ref,a.payment_ref,a.principal_cents,a.fee_cents,p_settled);
END $$;
