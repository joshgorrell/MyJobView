ALTER TABLE public.customer_credit_checkout_attempts ADD COLUMN payment_method text NOT NULL DEFAULT 'card' CHECK(payment_method IN ('card','ach'));
-- Preserve reservation history; bound attempts cannot change payment identity.
CREATE FUNCTION public.guard_credit_checkout_attempt() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Checkout history immutable'; END IF;
 IF NEW.id IS DISTINCT FROM OLD.id OR NEW.organization_id IS DISTINCT FROM OLD.organization_id OR NEW.credit_memo_id IS DISTINCT FROM OLD.credit_memo_id OR NEW.revision IS DISTINCT FROM OLD.revision OR NEW.actor_id IS DISTINCT FROM OLD.actor_id OR NEW.processor IS DISTINCT FROM OLD.processor OR NEW.account_ref IS DISTINCT FROM OLD.account_ref OR NEW.principal_cents IS DISTINCT FROM OLD.principal_cents OR NEW.fee_cents IS DISTINCT FROM OLD.fee_cents OR NEW.payment_method IS DISTINCT FROM OLD.payment_method OR (OLD.payment_ref IS NOT NULL AND NEW.payment_ref IS DISTINCT FROM OLD.payment_ref) THEN RAISE EXCEPTION 'Checkout history immutable'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_credit_checkout_attempt() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER guard_credit_checkout_attempt BEFORE UPDATE OR DELETE ON public.customer_credit_checkout_attempts FOR EACH ROW EXECUTE FUNCTION public.guard_credit_checkout_attempt();
CREATE FUNCTION public.reserve_credit_checkout_internal(p_org uuid,p_memo uuid,p_revision integer,p_actor uuid,p_processor text,p_account text,p_fee bigint,p_method text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE m public.credit_memos%ROWTYPE; a public.customer_credit_checkout_attempts%ROWTYPE; result uuid;
BEGIN
 IF current_setting('mjv.isolated_payment_test_database',true) IS DISTINCT FROM 'on' THEN RAISE EXCEPTION 'Credit checkout disabled'; END IF;
 IF p_method IS NULL OR p_method NOT IN ('card','ach') THEN RAISE EXCEPTION 'Invalid checkout method'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=p_actor AND organization_id=p_org AND is_active=true AND role IN ('admin','finance')) THEN RAISE EXCEPTION 'Finance access required'; END IF;
 SELECT * INTO STRICT m FROM public.credit_memos WHERE id=p_memo AND organization_id=p_org FOR UPDATE;
 IF m.status<>'draft' OR m.kind<>'advance' OR m.disposition<>'account' OR m.original_invoice_id IS NOT NULL OR m.revision IS DISTINCT FROM p_revision OR m.tax_review_required OR m.tax_amount IS DISTINCT FROM 0 THEN RAISE EXCEPTION 'Advance draft not eligible'; END IF;
 SELECT * INTO a FROM public.customer_credit_checkout_attempts WHERE credit_memo_id=m.id;
 IF FOUND THEN
 IF a.payment_method IS DISTINCT FROM p_method OR a.revision IS DISTINCT FROM p_revision OR a.actor_id IS DISTINCT FROM p_actor OR a.processor IS DISTINCT FROM p_processor OR a.account_ref IS DISTINCT FROM p_account OR a.fee_cents IS DISTINCT FROM p_fee THEN RAISE EXCEPTION 'Checkout reservation mismatch'; END IF;
 RETURN a.id;
 END IF;
 INSERT INTO public.customer_credit_checkout_attempts(organization_id,credit_memo_id,revision,actor_id,processor,account_ref,principal_cents,fee_cents,payment_method) VALUES(p_org,m.id,p_revision,p_actor,p_processor,p_account,(m.subtotal*100)::bigint,p_fee,p_method) RETURNING id INTO result;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.reserve_credit_checkout_internal(uuid,uuid,integer,uuid,text,text,bigint,text) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.reserve_sandbox_credit_checkout(p_org uuid,p_memo uuid,p_revision integer,p_actor uuid,p_account text,p_method text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.mjv_pay_connect_accounts WHERE organization_id=p_org AND stripe_account_id=p_account AND environment='sandbox') THEN RAISE EXCEPTION 'Sandbox merchant unavailable'; END IF;
 PERFORM set_config('mjv.isolated_payment_test_database','on',true);
 RETURN public.reserve_credit_checkout_internal(p_org,p_memo,p_revision,p_actor,'stripe',p_account,0,p_method);
END $$;
REVOKE ALL ON FUNCTION public.reserve_sandbox_credit_checkout(uuid,uuid,integer,uuid,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.reserve_sandbox_credit_checkout(uuid,uuid,integer,uuid,text,text) TO service_role;
