-- Store only supported customer-facing boolean display settings per proposal.
ALTER TABLE public.proposals ADD COLUMN IF NOT EXISTS report_display_overrides jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.proposals ADD CONSTRAINT proposal_display_overrides_valid CHECK (
 jsonb_typeof(report_display_overrides) = 'object'
 AND (report_display_overrides - ARRAY['show_line_item_description','show_model_number','show_quantity','show_unit_price','show_line_item_total','show_area_subtotals','show_tax_breakdown','show_contract_terms','show_payment_schedule']) = '{}'::jsonb
 AND NOT jsonb_path_exists(report_display_overrides, '$.* ? (@.type() != "boolean")')
);
CREATE FUNCTION private.guard_proposal_display_overrides() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 IF TG_OP = 'UPDATE' AND NEW.report_display_overrides IS NOT DISTINCT FROM OLD.report_display_overrides THEN RETURN NEW; END IF;
 IF TG_OP = 'INSERT' AND NEW.report_display_overrides = '{}'::jsonb THEN RETURN NEW; END IF;
 IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id=auth.uid() AND is_active IS TRUE AND organization_id=NEW.organization_id AND role NOT IN ('portal_user','customer')) THEN
 RAISE EXCEPTION 'Staff authorization required for proposal display settings' USING ERRCODE='42501'; END IF;
 IF TG_OP = 'UPDATE' AND OLD.status IN ('sent','portal','approved','accepted','approved_pending_action','declined') THEN
 RAISE EXCEPTION 'Submitted proposal display settings are locked' USING ERRCODE='42501'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.guard_proposal_display_overrides() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER guard_proposal_display_overrides BEFORE INSERT OR UPDATE OF report_display_overrides ON public.proposals FOR EACH ROW EXECUTE FUNCTION private.guard_proposal_display_overrides();
-- Preserve the existing resolver's authorization checks; merge only for the saved proposal template.
ALTER FUNCTION public.get_proposal_display_template(uuid,uuid) RENAME TO get_proposal_display_template_base;
REVOKE ALL ON FUNCTION public.get_proposal_display_template_base(uuid,uuid) FROM PUBLIC,anon,authenticated;
CREATE FUNCTION public.get_proposal_display_template(p_proposal_id uuid,p_template_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE result jsonb; p public.proposals;
BEGIN
 result := public.get_proposal_display_template_base(p_proposal_id,p_template_id);
 SELECT * INTO p FROM public.proposals WHERE id=p_proposal_id;
 IF (p_template_id IS NULL OR p_template_id = p.report_template_id) AND p.report_display_overrides <> '{}'::jsonb AND jsonb_typeof(result->'template') = 'object' THEN
 result := jsonb_set(result,'{template}',(result->'template') || p.report_display_overrides);
 END IF;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.get_proposal_display_template(uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.get_proposal_display_template(uuid,uuid) TO authenticated;
NOTIFY pgrst,'reload schema';
