-- Portal identities share the authenticated DB role with staff. A permissive
-- same-organization policy is therefore insufficient to protect dealer costs.
-- Restrictive policies are ANDed with every existing permissive policy.
CREATE FUNCTION public.can_access_internal_proposal_lines(p_org uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT EXISTS(SELECT 1 FROM public.profiles u
    WHERE u.id=auth.uid() AND u.organization_id=p_org AND u.is_active
      AND u.role NOT IN ('portal_user','customer'));
$$;
REVOKE ALL ON FUNCTION public.can_access_internal_proposal_lines(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.can_access_internal_proposal_lines(uuid) TO authenticated;
CREATE POLICY "Only staff may access raw proposal lines"
ON public.proposal_line_items AS RESTRICTIVE FOR ALL TO authenticated
USING(public.can_access_internal_proposal_lines(organization_id))
WITH CHECK(public.can_access_internal_proposal_lines(organization_id));
CREATE POLICY "Anonymous users cannot access raw proposal lines"
ON public.proposal_line_items AS RESTRICTIVE FOR ALL TO anon
USING(false) WITH CHECK(false);

-- Product master rows also contain dealer cost and margin. Customer proposal
-- product details are provided by the allowlisted projection below.
CREATE POLICY "Only staff may access raw proposal catalog"
ON public.products AS RESTRICTIVE FOR ALL TO authenticated
USING(public.can_access_internal_proposal_lines(organization_id))
WITH CHECK(public.can_access_internal_proposal_lines(organization_id));
CREATE POLICY "Anonymous users cannot access raw proposal catalog"
ON public.products AS RESTRICTIVE FOR ALL TO anon
USING(false) WITH CHECK(false);

-- Customer projection never returns whole line/product records, even when a
-- column is added later. No caller-supplied organization or contact identity.
CREATE FUNCTION public.get_customer_proposal_lines(p_proposal_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE p public.proposals; frozen_products jsonb;
BEGIN
  SELECT * INTO p FROM public.proposals WHERE id=p_proposal_id;
  IF NOT FOUND OR auth.uid() IS NULL OR NOT EXISTS(
    SELECT 1 FROM public.contacts c WHERE c.id=p.contact_id
      AND c.organization_id=p.organization_id AND c.portal_user_id=auth.uid()
  ) OR EXISTS(
    SELECT 1 FROM public.profiles u WHERE u.id=auth.uid()
      AND (u.organization_id IS DISTINCT FROM p.organization_id OR u.is_active IS NOT TRUE
        OR u.role IS NULL OR u.role NOT IN ('portal_user','customer'))
  ) THEN
    RAISE EXCEPTION 'Customer proposal access denied' USING ERRCODE='42501';
  END IF;
  IF NOT (
    (p.is_portal_visible IS TRUE AND p.is_active_revision IS TRUE
      AND p.status IN ('sent','viewed','portal','expired','approved','accepted','approved_pending_action'))
    OR (p.status IN ('approved','accepted','approved_pending_action') AND EXISTS(
      SELECT 1 FROM public.sales_orders so WHERE so.proposal_id=p.id
        AND so.organization_id=p.organization_id AND so.contact_id=p.contact_id))
  ) THEN
    RAISE EXCEPTION 'This proposal is not currently available' USING ERRCODE='42501';
  END IF;
  SELECT snapshot_data->'presentation'->'product_details' INTO frozen_products
    FROM public.proposal_portal_versions WHERE proposal_id=p.id AND organization_id=p.organization_id
      AND portal_version_number=p.current_portal_version AND capture_format='publication_presentation_v1';
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'id',i.id,'room_id',i.room_id,'class_id',i.class_id,'description',i.description,
      'quantity',i.quantity,'unit_price',i.unit_price,'line_total',i.line_total,
      'labor_hours',i.labor_hours,'labor_rate',i.labor_rate,'labor_total',i.labor_total,
      'is_hidden',false,'parent_item_id',i.parent_item_id,'item_type',i.item_type,
      'is_customer_supplied',i.is_customer_supplied,'product_id',i.product_id,
      'products',CASE WHEN frozen_products IS NOT NULL THEN frozen_products->i.product_id::text WHEN pr.id IS NULL THEN NULL ELSE jsonb_build_object(
        'image_url',pr.image_url,'item_color',pr.item_color,'sku',pr.sku,
        'manufacturer_model_number',pr.manufacturer_model_number,'manufacturer',pr.manufacturer) END
    ) ORDER BY i.sort_order,i.id)
    FROM public.proposal_line_items i
    LEFT JOIN public.products pr ON pr.id=i.product_id AND pr.organization_id=p.organization_id
    WHERE i.proposal_id=p.id AND i.organization_id=p.organization_id AND i.is_hidden IS NOT TRUE
  ),'[]'::jsonb);
END $$;
REVOKE ALL ON FUNCTION public.get_customer_proposal_lines(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.get_customer_proposal_lines(uuid) TO authenticated;
NOTIFY pgrst,'reload schema';
