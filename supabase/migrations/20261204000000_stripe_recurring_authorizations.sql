-- Provider references only; never store card or bank credentials.
CREATE TABLE public.stripe_recurring_authorizations(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 contact_id uuid NOT NULL,
 merchant_account_id text NOT NULL CHECK(merchant_account_id ~ '^acct_[A-Za-z0-9]+$'),
 stripe_customer_id text NOT NULL CHECK(stripe_customer_id ~ '^cus_[A-Za-z0-9]+$'),
 setup_intent_id text NOT NULL CHECK(setup_intent_id ~ '^seti_[A-Za-z0-9]+$'),
 payment_method_id text NOT NULL CHECK(payment_method_id ~ '^pm_[A-Za-z0-9]+$'),
 consent_reference text NOT NULL CHECK(length(trim(consent_reference)) BETWEEN 1 AND 200),
 max_amount_cents bigint NOT NULL CHECK(max_amount_cents>0),
 authorized_at timestamptz NOT NULL DEFAULT now(),
 revoked_at timestamptz,
 UNIQUE(organization_id,merchant_account_id,setup_intent_id)
);
ALTER TABLE public.stripe_recurring_authorizations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.stripe_recurring_authorizations FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.stripe_recurring_authorizations TO service_role;
CREATE FUNCTION public.revoke_sandbox_stripe_recurring_authorization(p_org uuid,p_contact uuid,p_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 UPDATE public.stripe_recurring_authorizations SET revoked_at=COALESCE(revoked_at,now()) WHERE id=p_id AND organization_id=p_org AND contact_id=p_contact;
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.revoke_sandbox_stripe_recurring_authorization(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_sandbox_stripe_recurring_authorization(uuid,uuid,uuid) TO service_role;
