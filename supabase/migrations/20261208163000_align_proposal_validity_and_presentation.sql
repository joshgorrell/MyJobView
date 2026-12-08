-- Keep the existing server-side decision and share checks on expires_at.
-- The date-only legacy value is inclusive and projected in UTC. When both
-- fields exist, preserve the earlier deadline. Renewals explicitly set a
-- new timestamp and project a new validity day.
CREATE OR REPLACE FUNCTION public.sync_valid_until()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.valid_until IS NOT NULL AND NEW.status IN ('sent', 'portal', 'viewed', 'expired') THEN
    IF NEW.expires_at IS NULL OR TG_OP = 'INSERT' OR NEW.expires_at IS NOT DISTINCT FROM OLD.expires_at THEN
      NEW.expires_at := least(
        NEW.expires_at,
        (NEW.valid_until::timestamp AT TIME ZONE 'UTC') + interval '1 day' - interval '1 millisecond'
      );
    END IF;
  END IF;
  IF NEW.expires_at IS NOT NULL THEN
    NEW.valid_until := (NEW.expires_at AT TIME ZONE 'UTC')::date;
  END IF;
  RETURN NEW;
END;
$$;

-- Touch only open submissions with an older advertised deadline, or a
-- legacy validity date and no timestamp. Final decisions keep their dates.
UPDATE public.proposals
SET valid_until = valid_until
WHERE status IN ('sent', 'portal', 'viewed', 'expired')
  AND valid_until IS NOT NULL
  AND (expires_at IS NULL OR valid_until < (expires_at AT TIME ZONE 'UTC')::date);

-- Reuse the assigned customer representative and explicit business number.
-- Contacts without an assigned office can still show the dealer office phone.
CREATE OR REPLACE FUNCTION public.get_customer_proposal_representative(p_proposal_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE result jsonb;
BEGIN
  PERFORM public.get_proposal_display_template(p_proposal_id, NULL);
  SELECT jsonb_build_object(
    'name', coalesce(u.full_name, 'Your representative'),
    'email', u.email,
    'phone', coalesce(nullif(btrim(o.phone), ''), nullif(btrim(org.phone), '')),
    'phone_kind', 'office',
    'office_phone', coalesce(nullif(btrim(o.phone), ''), nullif(btrim(org.phone), '')),
    'rep_phone', nullif(btrim(u.customer_contact_phone), '')
  ) INTO result
  FROM public.proposals p
  JOIN public.contacts c ON c.id = p.contact_id AND c.organization_id = p.organization_id
  JOIN public.profiles u ON u.id = c.assigned_to AND u.organization_id = p.organization_id
    AND u.is_active AND u.role NOT IN ('portal_user', 'customer')
  LEFT JOIN public.company_offices o ON o.id = c.office_id AND o.organization_id = p.organization_id
  LEFT JOIN public.organizations org ON org.id = p.organization_id
  WHERE p.id = p_proposal_id;
  RETURN result;
END;
$$;

ALTER TABLE public.proposals DROP CONSTRAINT proposal_display_overrides_valid;
ALTER TABLE public.proposals ADD CONSTRAINT proposal_display_overrides_valid CHECK (
  jsonb_typeof(report_display_overrides) = 'object'
  AND (report_display_overrides - ARRAY[
    'show_line_item_description','show_model_number','show_quantity','show_unit_price',
    'show_line_item_total','show_area_subtotals','show_tax_breakdown','show_contract_terms',
    'show_payment_schedule','show_area_descriptions','show_notes','show_deposit_amount',
    'show_sku','show_manufacturer','show_item_color','show_installed_price','show_labor_total',
    'show_labor_separate_from_parts','show_scope_of_work','show_product_images','include_cover_page'
  ]) = '{}'::jsonb
  AND NOT jsonb_path_exists(report_display_overrides, '$.* ? (@.type() != "boolean")')
);

-- The regular customer decision RPC already checks the canonical timestamp.
-- Guard deposit creation too, including staff and legacy invoice entry points.
CREATE FUNCTION private.guard_expired_proposal_deposit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE proposal public.proposals;
BEGIN
  IF NEW.invoice_type IS DISTINCT FROM 'deposit' OR NEW.proposal_id IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT * INTO proposal FROM public.proposals WHERE id = NEW.proposal_id FOR UPDATE;
  IF proposal.status NOT IN ('approved', 'accepted', 'approved_pending_action')
    AND (proposal.status = 'expired' OR least(
      proposal.expires_at,
      (proposal.valid_until::timestamp AT TIME ZONE 'UTC') + interval '1 day' - interval '1 millisecond'
    ) <= now()) THEN
    RAISE EXCEPTION 'Renew the expired proposal before creating a deposit invoice' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.guard_expired_proposal_deposit() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER guard_expired_proposal_deposit
BEFORE INSERT ON public.invoices
FOR EACH ROW EXECUTE FUNCTION private.guard_expired_proposal_deposit();

-- Use the same authorized template and chosen contract in the portal as in
-- the printable document. A proposal can save overrides before its dealer
-- creates a reusable template.
CREATE OR REPLACE FUNCTION public.get_proposal_display_template(p_proposal_id uuid, p_template_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  result jsonb;
  proposal public.proposals;
  terms jsonb;
BEGIN
  result := public.get_proposal_display_template_base(p_proposal_id, p_template_id);
  SELECT * INTO proposal FROM public.proposals WHERE id = p_proposal_id;
  IF (p_template_id IS NULL OR p_template_id = proposal.report_template_id)
     AND proposal.report_display_overrides <> '{}'::jsonb THEN
    result := jsonb_set(result, '{template}',
      coalesce(nullif(result->'template', 'null'::jsonb), '{}'::jsonb) || proposal.report_display_overrides);
  END IF;
  SELECT jsonb_build_object('name', c.name, 'content', c.content) INTO terms
  FROM public.proposal_settings s
  JOIN public.contracts c ON c.id = s.contract_id AND c.organization_id = s.organization_id
  WHERE s.proposal_id = proposal.id AND s.organization_id = proposal.organization_id;
  RETURN result || jsonb_build_object('contract', terms);
END;
$$;

-- Apply the existing staff/lock policy to all three parts of the proposal
-- presentation so separate requests cannot change a submitted presentation.
CREATE OR REPLACE FUNCTION private.guard_proposal_display_overrides() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP = 'UPDATE'
    AND NEW.report_display_overrides IS NOT DISTINCT FROM OLD.report_display_overrides
    AND NEW.report_template_id IS NOT DISTINCT FROM OLD.report_template_id
    AND NEW.include_promise_page IS NOT DISTINCT FROM OLD.include_promise_page THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' AND NEW.report_display_overrides = '{}'::jsonb THEN
    RETURN NEW;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND is_active IS TRUE AND organization_id = NEW.organization_id
      AND role NOT IN ('portal_user', 'customer')
  ) THEN
    RAISE EXCEPTION 'Staff authorization required for proposal display settings' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'UPDATE'
    AND (OLD.is_locked OR OLD.status IN ('sent', 'viewed', 'portal', 'approved', 'accepted', 'approved_pending_action', 'declined')) THEN
    RAISE EXCEPTION 'Submitted proposal display settings are locked' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER guard_proposal_display_overrides ON public.proposals;
CREATE TRIGGER guard_proposal_display_overrides
BEFORE INSERT OR UPDATE OF report_display_overrides, report_template_id, include_promise_page ON public.proposals
FOR EACH ROW EXECUTE FUNCTION private.guard_proposal_display_overrides();
NOTIFY pgrst, 'reload schema';

-- Legacy staff approval paths also write the proposal status directly.
-- Check the previous submission before its approval can create linked records.
CREATE FUNCTION private.guard_expired_proposal_approval() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.status IN ('approved', 'accepted', 'approved_pending_action')
    AND OLD.status NOT IN ('approved', 'accepted', 'approved_pending_action')
    AND (OLD.status = 'expired' OR (
      OLD.status IN ('sent', 'portal', 'viewed') AND least(
        OLD.expires_at,
        (OLD.valid_until::timestamp AT TIME ZONE 'UTC') + interval '1 day' - interval '1 millisecond'
      ) <= now()
    )) THEN
    RAISE EXCEPTION 'Renew the expired proposal before approval' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.guard_expired_proposal_approval() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER a_guard_expired_proposal_approval
BEFORE UPDATE OF status ON public.proposals
FOR EACH ROW EXECUTE FUNCTION private.guard_expired_proposal_approval();
