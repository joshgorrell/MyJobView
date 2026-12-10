-- Return configured office contact details with the card owner's public branding.
CREATE OR REPLACE FUNCTION public.get_business_card_branding(p_slug text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'organization_id', p.organization_id,
    'company_name', s.company_name,
    'company_logo_url', s.company_logo_url,
    'website', s.website,
    'business_card_banner_url', s.business_card_banner_url,
    'offices', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'office_name', office.office_name, 'phone', office.phone,
        'address_line1', office.address_line1, 'address_line2', office.address_line2,
        'city', office.city, 'state', office.state, 'zip', office.zip
      ) ORDER BY office.display_order, office.id)
      FROM public.company_offices office
      WHERE office.organization_id = p.organization_id AND office.is_active
    ), '[]'::jsonb)
  )
  FROM public.business_cards c
  JOIN public.profiles p ON p.id = c.user_id
  JOIN public.organizations o ON o.id = p.organization_id
  JOIN public.company_settings s ON s.organization_id = p.organization_id
  WHERE c.slug = p_slug
    AND (c.organization_id IS NULL OR c.organization_id = p.organization_id)
    AND ((c.is_active AND p.is_active AND o.is_active) OR c.user_id = (SELECT auth.uid()))
  LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.get_business_card_branding(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_business_card_branding(text) TO anon, authenticated;
