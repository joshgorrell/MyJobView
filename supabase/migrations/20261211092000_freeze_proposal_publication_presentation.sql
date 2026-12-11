-- Resolve presentation at the moment of publication, not when a customer
-- subsequently opens it. Preserve existing history without retroactive fill.
CREATE FUNCTION private.freeze_proposal_publication_presentation()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  p jsonb := NEW.snapshot_data->'proposal';
  chosen uuid := nullif(p->>'report_template_id','')::uuid;
  t jsonb;
  terms jsonb;
  product_details jsonb;
BEGIN
  IF NEW.capture_format <> 'publication_rows_v1' THEN RETURN NEW; END IF;
  IF chosen IS NULL THEN
    SELECT id INTO chosen FROM public.proposal_report_templates
     WHERE organization_id=NEW.organization_id AND is_default AND NOT is_personal
     ORDER BY id LIMIT 1;
  END IF;
  IF chosen IS NOT NULL THEN
    SELECT to_jsonb(rt)-'created_by'-'company_id'-'organization_id' INTO t
      FROM public.proposal_report_templates rt WHERE id=chosen AND organization_id=NEW.organization_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Selected proposal template is unavailable' USING ERRCODE='23514'; END IF;
  END IF;
  IF coalesce(p->'report_display_overrides','{}'::jsonb) <> '{}'::jsonb THEN
    t := coalesce(t,'{}'::jsonb) || (p->'report_display_overrides');
  END IF;
  SELECT jsonb_build_object('name',c.name,'content',c.content) INTO terms
    FROM public.proposal_settings s JOIN public.contracts c
      ON c.id=s.contract_id AND c.organization_id=s.organization_id
    WHERE s.proposal_id=NEW.proposal_id AND s.organization_id=NEW.organization_id
    LIMIT 1;
  -- Only public catalog attributes; no cost, margin, supplier or internal notes.
  SELECT coalesce(jsonb_object_agg(pr.id::text,jsonb_build_object(
      'image_url',pr.image_url,'item_color',pr.item_color,'sku',pr.sku,
      'manufacturer_model_number',pr.manufacturer_model_number,'manufacturer',pr.manufacturer)),'{}'::jsonb)
    INTO product_details FROM public.products pr
    WHERE pr.organization_id=NEW.organization_id AND EXISTS(
      SELECT 1 FROM public.proposal_line_items i WHERE i.proposal_id=NEW.proposal_id
        AND i.organization_id=NEW.organization_id AND i.product_id=pr.id AND i.is_hidden IS NOT TRUE);
  NEW.snapshot_data := NEW.snapshot_data || jsonb_build_object('presentation',jsonb_build_object(
    'template',t,'contract',terms,'product_details',product_details));
  NEW.capture_format := 'publication_presentation_v1';
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.freeze_proposal_publication_presentation() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER freeze_proposal_publication_presentation BEFORE INSERT ON public.proposal_portal_versions
FOR EACH ROW EXECUTE FUNCTION private.freeze_proposal_publication_presentation();

-- Keep the existing authorization and override rules. For the published
-- proposal's assigned/default presentation, both portal and PDF use frozen
-- settings and terms. Explicit sales-order templates retain their separate
-- presentation override, but do not replace the captured contractual terms.
ALTER FUNCTION public.get_proposal_display_template(uuid,uuid) SET SCHEMA private;
ALTER FUNCTION private.get_proposal_display_template(uuid,uuid) RENAME TO get_live_proposal_display_template;
REVOKE ALL ON FUNCTION private.get_live_proposal_display_template(uuid,uuid) FROM PUBLIC,anon,authenticated;
CREATE FUNCTION public.get_proposal_display_template(p_proposal_id uuid,p_template_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE
  p public.proposals;
  v jsonb;
  result jsonb;
BEGIN
  -- The existing function validates the actor, organization, contact and any
  -- requested private/order template before returning anything.
  result := private.get_live_proposal_display_template(p_proposal_id,p_template_id);
  SELECT * INTO p FROM public.proposals WHERE id=p_proposal_id;
  IF result->>'can_customize' IS DISTINCT FROM 'true' AND NOT (
    (p.is_portal_visible IS TRUE AND p.is_active_revision IS TRUE
      AND p.status IN ('sent','viewed','portal','expired','approved','accepted','approved_pending_action'))
    OR (p.status IN ('approved','accepted','approved_pending_action') AND EXISTS(
      SELECT 1 FROM public.sales_orders so WHERE so.proposal_id=p.id
        AND so.organization_id=p.organization_id AND so.contact_id=p.contact_id))
  ) THEN
    RAISE EXCEPTION 'This proposal is not currently available' USING ERRCODE='42501';
  END IF;
  IF p.is_portal_visible IS TRUE OR p.is_locked IS TRUE
     OR p.status IN ('approved','accepted','approved_pending_action') THEN
    SELECT snapshot_data->'presentation' INTO v FROM public.proposal_portal_versions
     WHERE proposal_id=p.id AND organization_id=p.organization_id AND portal_version_number=p.current_portal_version
       AND capture_format='publication_presentation_v1';
    IF FOUND THEN
      IF p_template_id IS NULL OR p_template_id IS NOT DISTINCT FROM p.report_template_id
        OR p_template_id::text IS NOT DISTINCT FROM v->'template'->>'id' THEN
        result := jsonb_set(result,'{template}',coalesce(v->'template','null'::jsonb));
      END IF;
      result := jsonb_set(result,'{contract}',coalesce(v->'contract','null'::jsonb));
      IF v ? 'product_details' THEN
        result := result || jsonb_build_object('published_product_details',v->'product_details');
      END IF;
    END IF;
  END IF;
  RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.get_proposal_display_template(uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.get_proposal_display_template(uuid,uuid) TO authenticated;
NOTIFY pgrst,'reload schema';
