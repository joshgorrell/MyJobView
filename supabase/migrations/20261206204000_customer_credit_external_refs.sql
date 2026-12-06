-- Provider references are independent of accounting references.
-- Linking a provider or accounting object never creates a balance entry.
CREATE TABLE public.customer_credit_external_refs (
 entry_id uuid NOT NULL REFERENCES public.customer_credit_entries(id),
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 system text NOT NULL CHECK(system IN ('stripe','quickbooks_payments','quickbooks_accounting','manual')),
 environment text NOT NULL CHECK(environment IN ('sandbox','production','local')),
 account_ref text NOT NULL CHECK(length(account_ref) BETWEEN 1 AND 200),
 object_type text NOT NULL CHECK(object_type IN ('payment','refund','credit_memo','deposit','application','reversal')),
 object_ref text NOT NULL CHECK(length(object_ref) BETWEEN 1 AND 200),
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(entry_id,system,environment,account_ref,object_type),
 UNIQUE(organization_id,system,environment,account_ref,object_type,object_ref),
 CHECK((system='manual' AND environment='local') OR (system<>'manual' AND environment<>'local'))
);
ALTER TABLE public.customer_credit_external_refs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.customer_credit_external_refs FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.customer_credit_external_refs TO service_role;
CREATE FUNCTION public.guard_customer_credit_external_ref() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Credit references are immutable'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.customer_credit_entries WHERE id=NEW.entry_id AND organization_id=NEW.organization_id) THEN RAISE EXCEPTION 'Credit entry unavailable'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_customer_credit_external_ref() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER customer_credit_external_ref_guard BEFORE INSERT OR UPDATE OR DELETE ON public.customer_credit_external_refs FOR EACH ROW EXECUTE FUNCTION public.guard_customer_credit_external_ref();
