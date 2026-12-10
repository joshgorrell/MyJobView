-- Adopt Josh's card background for Electronic Life. Keep personal uploads in
-- place so they are available if a dealer ever stops using shared artwork.
ALTER TABLE public.company_settings
  ADD COLUMN IF NOT EXISTS business_card_use_shared_banner boolean NOT NULL DEFAULT false;
GRANT SELECT (business_card_use_shared_banner) ON public.company_settings TO authenticated;

UPDATE public.company_settings settings
SET business_card_use_shared_banner = true,
    business_card_banner_url = COALESCE((
      SELECT NULLIF(card.banner_url, '')
      FROM public.business_cards card
      JOIN public.profiles owner ON owner.id = card.user_id
      WHERE card.slug = 'josh'
        AND owner.organization_id = org.id
        AND (card.organization_id IS NULL OR card.organization_id = org.id)
      LIMIT 1
    ), settings.business_card_banner_url)
FROM public.organizations org
WHERE org.id = settings.organization_id
  AND org.subdomain = 'elife'
  AND NOT settings.business_card_use_shared_banner;

-- Return the dealer banner preference with the card owner's public branding.
CREATE OR REPLACE FUNCTION public.get_business_card_branding(p_slug text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'organization_id', p.organization_id,
    'company_name', s.company_name,
    'company_logo_url', s.company_logo_url,
    'website', s.website,
    'business_card_banner_url', s.business_card_banner_url,
    'business_card_use_shared_banner', s.business_card_use_shared_banner,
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

create or replace function public.get_company_directory()
returns table (user_id uuid, full_name text, title text, email text, phone text, photo_url text, slug text, office_name text, banner_url text)
language sql stable security definer set search_path = public
as $$
  select p.id, coalesce(nullif(b.full_name,''),p.full_name)::text,
    coalesce(b.title,'')::text, coalesce(b.email,'')::text,
    coalesce(b.phone,'')::text, coalesce(b.photo_url,p.avatar_url)::text,
    b.slug::text, o.office_name::text,
    (case when cs.business_card_use_shared_banner then cs.business_card_banner_url
      else coalesce(b.banner_url, cs.business_card_banner_url) end)::text
  from public.profiles p
  join public.company_directory_settings s on s.organization_id=p.organization_id and s.enabled
  join public.profiles viewer on viewer.id=auth.uid() and viewer.is_active and viewer.organization_id=p.organization_id
  left join public.business_cards b on b.user_id=p.id and b.is_active and (b.organization_id is null or b.organization_id=p.organization_id)
  left join public.company_offices o on o.id=p.primary_office_id
  left join public.company_settings cs on cs.organization_id=p.organization_id
  where p.is_active
  order by p.full_name;
$$;
revoke all on function public.get_company_directory() from public, anon;
grant execute on function public.get_company_directory() to authenticated;
