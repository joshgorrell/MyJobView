CREATE TABLE public.customer_credit_qbo_exports (
 entry_id uuid PRIMARY KEY REFERENCES public.customer_credit_entries(id),
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 realm_id text NOT NULL,
 customer_ref text NOT NULL,
 object_type text NOT NULL CHECK(object_type IN ('credit_memo','payment')),
 request_id text NOT NULL UNIQUE,
 state text NOT NULL DEFAULT 'reserved' CHECK(state IN ('reserved','review_required','confirmed')),
 object_ref text,
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(organization_id,realm_id,object_type,object_ref)
);
ALTER TABLE public.customer_credit_qbo_exports ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.customer_credit_qbo_exports FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.customer_credit_qbo_exports TO service_role;
CREATE FUNCTION public.reserve_credit_qbo_export(p_org uuid,p_entry uuid,p_realm text,p_customer text,p_type text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE e public.customer_credit_entries%ROWTYPE; n integer;
BEGIN
 SELECT * INTO STRICT e FROM public.customer_credit_entries WHERE id=p_entry AND organization_id=p_org FOR UPDATE;
 IF p_realm IS NULL OR p_realm !~ '^[0-9]+$' OR p_customer IS NULL OR p_customer !~ '^[0-9]+$' OR NOT ((e.entry_kind='advance' AND p_type='payment') OR (e.entry_kind='adjustment' AND p_type='credit_memo')) THEN RAISE EXCEPTION 'Invalid accounting export'; END IF;
 INSERT INTO public.customer_credit_qbo_exports(entry_id,organization_id,realm_id,customer_ref,object_type,request_id) VALUES(e.id,p_org,p_realm,p_customer,p_type,'credit-'||e.id::text) ON CONFLICT(entry_id) DO NOTHING;
 GET DIAGNOSTICS n=ROW_COUNT;
 RETURN n=1;
END $$;
CREATE FUNCTION public.finish_credit_qbo_export(p_org uuid,p_entry uuid,p_realm text,p_ref text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE x public.customer_credit_qbo_exports%ROWTYPE;
BEGIN
 SELECT * INTO STRICT x FROM public.customer_credit_qbo_exports WHERE entry_id=p_entry AND organization_id=p_org AND realm_id=p_realm FOR UPDATE;
 IF x.state='confirmed' THEN RETURN x.object_ref IS NOT DISTINCT FROM p_ref; END IF;
 IF p_ref IS NULL THEN UPDATE public.customer_credit_qbo_exports SET state='review_required' WHERE entry_id=p_entry; RETURN false; END IF;
 IF p_ref !~ '^[0-9]+$' THEN RAISE EXCEPTION 'Invalid accounting reference'; END IF;
 INSERT INTO public.customer_credit_external_refs(entry_id,organization_id,system,environment,account_ref,object_type,object_ref) VALUES(p_entry,p_org,'quickbooks_accounting','sandbox',p_realm,x.object_type,p_ref);
 UPDATE public.customer_credit_qbo_exports SET state='confirmed',object_ref=p_ref WHERE entry_id=p_entry;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.reserve_credit_qbo_export(uuid,uuid,text,text,text),public.finish_credit_qbo_export(uuid,uuid,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.reserve_credit_qbo_export(uuid,uuid,text,text,text),public.finish_credit_qbo_export(uuid,uuid,text,text) TO service_role;
