ALTER TABLE public.customer_credit_checkout_attempts ADD COLUMN cancelled_at timestamptz;
-- Retain all attempts; only one noncancelled attempt per draft.
ALTER TABLE public.customer_credit_checkout_attempts DROP CONSTRAINT customer_credit_checkout_attempts_credit_memo_id_key;
CREATE UNIQUE INDEX credit_checkout_active_memo ON public.customer_credit_checkout_attempts(credit_memo_id) WHERE cancelled_at IS NULL;
CREATE OR REPLACE FUNCTION public.guard_credit_checkout_attempt() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Checkout history immutable'; END IF;
 IF OLD.cancelled_at IS NOT NULL OR NEW.id IS DISTINCT FROM OLD.id OR NEW.organization_id IS DISTINCT FROM OLD.organization_id OR NEW.credit_memo_id IS DISTINCT FROM OLD.credit_memo_id OR NEW.revision IS DISTINCT FROM OLD.revision OR NEW.actor_id IS DISTINCT FROM OLD.actor_id OR NEW.processor IS DISTINCT FROM OLD.processor OR NEW.account_ref IS DISTINCT FROM OLD.account_ref OR NEW.principal_cents IS DISTINCT FROM OLD.principal_cents OR NEW.fee_cents IS DISTINCT FROM OLD.fee_cents OR NEW.payment_method IS DISTINCT FROM OLD.payment_method OR (OLD.payment_ref IS NOT NULL AND NEW.payment_ref IS DISTINCT FROM OLD.payment_ref) THEN RAISE EXCEPTION 'Checkout history immutable'; END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION public.reserve_credit_checkout_internal(p_org uuid,p_memo uuid,p_revision integer,p_actor uuid,p_processor text,p_account text,p_fee bigint,p_method text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE m public.credit_memos%ROWTYPE; a public.customer_credit_checkout_attempts%ROWTYPE; result uuid;
BEGIN
 IF current_setting('mjv.isolated_payment_test_database',true) IS DISTINCT FROM 'on' THEN RAISE EXCEPTION 'Credit checkout disabled'; END IF;
 IF p_method IS NULL OR p_method NOT IN ('card','ach') THEN RAISE EXCEPTION 'Invalid checkout method'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=p_actor AND organization_id=p_org AND is_active=true AND role IN ('admin','finance')) THEN RAISE EXCEPTION 'Finance access required'; END IF;
 SELECT * INTO STRICT m FROM public.credit_memos WHERE id=p_memo AND organization_id=p_org FOR UPDATE;
 IF m.status<>'draft' OR m.kind<>'advance' OR m.disposition<>'account' OR m.original_invoice_id IS NOT NULL OR m.revision IS DISTINCT FROM p_revision OR m.tax_review_required OR m.tax_amount IS DISTINCT FROM 0 THEN RAISE EXCEPTION 'Advance draft not eligible'; END IF;
 SELECT * INTO a FROM public.customer_credit_checkout_attempts WHERE credit_memo_id=m.id AND cancelled_at IS NULL;
 IF FOUND THEN
 IF a.payment_method IS DISTINCT FROM p_method OR a.revision IS DISTINCT FROM p_revision OR a.actor_id IS DISTINCT FROM p_actor OR a.processor IS DISTINCT FROM p_processor OR a.account_ref IS DISTINCT FROM p_account OR a.fee_cents IS DISTINCT FROM p_fee THEN RAISE EXCEPTION 'Checkout reservation mismatch'; END IF;
 RETURN a.id;
 END IF;
 INSERT INTO public.customer_credit_checkout_attempts(organization_id,credit_memo_id,revision,actor_id,processor,account_ref,principal_cents,fee_cents,payment_method) VALUES(p_org,m.id,p_revision,p_actor,p_processor,p_account,(m.subtotal*100)::bigint,p_fee,p_method) RETURNING id INTO result;
 RETURN result;
END $$;
CREATE OR REPLACE FUNCTION public.guard_reserved_credit_draft() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM public.customer_credit_checkout_attempts WHERE credit_memo_id=OLD.id AND cancelled_at IS NULL) THEN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Advance checkout reserved'; END IF;
 IF NEW.contact_id IS DISTINCT FROM OLD.contact_id OR NEW.organization_id IS DISTINCT FROM OLD.organization_id OR NEW.kind IS DISTINCT FROM OLD.kind OR NEW.disposition IS DISTINCT FROM OLD.disposition OR NEW.original_invoice_id IS DISTINCT FROM OLD.original_invoice_id OR NEW.lines IS DISTINCT FROM OLD.lines OR NEW.subtotal IS DISTINCT FROM OLD.subtotal OR NEW.memo_date IS DISTINCT FROM OLD.memo_date OR NEW.notes IS DISTINCT FROM OLD.notes OR (NEW.status='draft' AND NEW.revision IS DISTINCT FROM OLD.revision) THEN RAISE EXCEPTION 'Advance checkout reserved'; END IF;
 END IF;
 RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
END $$;
CREATE OR REPLACE FUNCTION public.guard_reserved_credit_funding() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NEW.entry_kind='advance' AND EXISTS(SELECT 1 FROM public.customer_credit_checkout_attempts WHERE credit_memo_id=NEW.credit_memo_id AND cancelled_at IS NULL) AND NOT EXISTS(SELECT 1 FROM public.customer_credit_checkout_attempts WHERE credit_memo_id=NEW.credit_memo_id AND cancelled_at IS NULL AND payment_ref IS NOT NULL AND id::text=current_setting('mjv.bound_credit_checkout',true)) THEN RAISE EXCEPTION 'Advance checkout reserved'; END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION public.settle_bound_credit_checkout_internal(p_org uuid,p_attempt uuid,p_processor text,p_account text,p_payment text,p_gross bigint,p_settled timestamptz)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a public.customer_credit_checkout_attempts%ROWTYPE;
BEGIN
 IF current_setting('mjv.isolated_payment_test_database',true) IS DISTINCT FROM 'on' THEN RAISE EXCEPTION 'Credit checkout disabled'; END IF;
 SELECT * INTO STRICT a FROM public.customer_credit_checkout_attempts WHERE id=p_attempt AND organization_id=p_org;
 IF a.cancelled_at IS NOT NULL OR a.payment_ref IS NULL OR a.payment_ref IS DISTINCT FROM p_payment OR a.processor IS DISTINCT FROM p_processor OR a.account_ref IS DISTINCT FROM p_account OR a.principal_cents+a.fee_cents IS DISTINCT FROM p_gross THEN RAISE EXCEPTION 'Checkout settlement mismatch'; END IF;
 PERFORM set_config('mjv.bound_credit_checkout',a.id::text,true);
 RETURN public.record_verified_credit_advance_internal(p_org,a.credit_memo_id,a.revision,a.actor_id,a.processor,a.account_ref,a.payment_ref,a.principal_cents,a.fee_cents,p_settled);
END $$;
CREATE FUNCTION public.cancel_sandbox_credit_checkout(p_org uuid,p_attempt uuid,p_account text,p_payment text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a public.customer_credit_checkout_attempts%ROWTYPE;
BEGIN
 SELECT * INTO STRICT a FROM public.customer_credit_checkout_attempts WHERE id=p_attempt AND organization_id=p_org;
 PERFORM 1 FROM public.credit_memos WHERE id=a.credit_memo_id AND status='draft' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Advance already issued'; END IF;
 SELECT * INTO STRICT a FROM public.customer_credit_checkout_attempts WHERE id=p_attempt AND organization_id=p_org FOR UPDATE;
 IF a.processor<>'stripe' OR a.account_ref IS DISTINCT FROM p_account OR a.payment_ref IS NULL OR a.payment_ref IS DISTINCT FROM p_payment OR NOT EXISTS(SELECT 1 FROM public.mjv_pay_connect_accounts WHERE organization_id=p_org AND stripe_account_id=p_account AND environment='sandbox') THEN RAISE EXCEPTION 'Cancellation binding mismatch'; END IF;
 IF a.cancelled_at IS NOT NULL THEN RETURN; END IF;
 UPDATE public.customer_credit_checkout_attempts SET cancelled_at=now() WHERE id=a.id;
END $$;
REVOKE ALL ON FUNCTION public.cancel_sandbox_credit_checkout(uuid,uuid,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.cancel_sandbox_credit_checkout(uuid,uuid,text,text) TO service_role;
-- Retire the older reservation overloads which do not filter cancelled attempts.
REVOKE ALL ON FUNCTION public.reserve_sandbox_credit_checkout(uuid,uuid,integer,uuid,text) FROM service_role;
