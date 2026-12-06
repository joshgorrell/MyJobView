-- Private append-only customer credit ledger. No public posting RPC in this migration.
CREATE TABLE public.customer_credit_entries (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 contact_id uuid NOT NULL REFERENCES public.contacts(id),
 credit_memo_id uuid REFERENCES public.credit_memos(id),
 entry_kind text NOT NULL CHECK(entry_kind IN ('adjustment','advance','application','refund','reversal')),
 amount_cents bigint NOT NULL CHECK(amount_cents BETWEEN -9999999999 AND 9999999999 AND amount_cents<>0),
 source_key text NOT NULL CHECK(length(source_key) BETWEEN 1 AND 200),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(organization_id,source_key),
 CHECK((entry_kind IN ('adjustment','advance') AND amount_cents>0) OR (entry_kind IN ('application','refund') AND amount_cents<0) OR entry_kind='reversal')
);
CREATE INDEX customer_credit_entries_customer_idx ON public.customer_credit_entries(organization_id,contact_id);
ALTER TABLE public.customer_credit_entries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.customer_credit_entries FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.customer_credit_entries TO service_role;
CREATE FUNCTION public.guard_customer_credit_entry() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_balance numeric;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Credit ledger is append only'; END IF;
 PERFORM 1 FROM public.contacts WHERE id=NEW.contact_id AND organization_id=NEW.organization_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Customer unavailable'; END IF;
 IF NEW.credit_memo_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.credit_memos WHERE id=NEW.credit_memo_id AND organization_id=NEW.organization_id AND contact_id=NEW.contact_id) THEN RAISE EXCEPTION 'Credit memo unavailable'; END IF;
 SELECT coalesce(sum(amount_cents),0) INTO v_balance FROM public.customer_credit_entries WHERE organization_id=NEW.organization_id AND contact_id=NEW.contact_id;
 IF v_balance+NEW.amount_cents<0 THEN RAISE EXCEPTION 'Insufficient customer credit'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_customer_credit_entry() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER customer_credit_entry_guard BEFORE INSERT OR UPDATE OR DELETE ON public.customer_credit_entries FOR EACH ROW EXECUTE FUNCTION public.guard_customer_credit_entry();
CREATE FUNCTION public.read_customer_credit_balance(p_contact uuid) RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_org uuid; v_balance bigint;
BEGIN
 SELECT organization_id INTO v_org FROM public.profiles WHERE id=auth.uid() AND is_active=true AND role IN ('admin','finance');
 IF v_org IS NULL OR NOT EXISTS(SELECT 1 FROM public.contacts WHERE id=p_contact AND organization_id=v_org) THEN RAISE EXCEPTION 'Customer unavailable'; END IF;
 SELECT coalesce(sum(amount_cents),0)::bigint INTO v_balance FROM public.customer_credit_entries WHERE organization_id=v_org AND contact_id=p_contact;
 RETURN v_balance;
END $$;
REVOKE ALL ON FUNCTION public.read_customer_credit_balance(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.read_customer_credit_balance(uuid) TO authenticated;
