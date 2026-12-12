-- Read-only acquisition documentation indicators. Never return signed documents,
-- evidence paths, personal information, payment details, or station credentials.
CREATE FUNCTION public.monitoring_documentation_readiness(p_organization_id uuid)
RETURNS TABLE(
  contract_id uuid, contract_number text, signature_evidence text,
  customer_linked boolean, property_recorded boolean, term_recorded boolean,
  activation_recorded boolean, provider_linked boolean, financing_recorded boolean
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT private.security_staff_access(p_organization_id,true) THEN
   RAISE EXCEPTION 'Contract Management permission is required' USING ERRCODE='42501';
 END IF;
 RETURN QUERY
 SELECT c.id,c.contract_number::text,
 CASE
   WHEN doc.terms_recorded AND doc.paper_recorded AND doc.paper_date_recorded
     AND doc.paper_path ~ ('^'||c.organization_id::text||'/'||c.id::text||'/[0-9a-f-]{36}[.](pdf|png|jpg)$')
     AND EXISTS(SELECT 1 FROM storage.objects o WHERE o.bucket_id='security-signed-agreements' AND o.name=doc.paper_path)
     THEN 'paper_attachment_recorded'
   WHEN doc.paper_recorded THEN 'paper_original_recorded'
   WHEN doc.terms_recorded AND sig.electronic_recorded THEN 'electronic_document_recorded'
   WHEN sig.electronic_recorded OR c.customer_signature_date IS NOT NULL OR nullif(btrim(c.customer_signature),'') IS NOT NULL
     THEN 'signature_only'
   ELSE 'missing'
 END,
 EXISTS(SELECT 1 FROM public.contacts x WHERE x.id=c.contact_id AND x.organization_id=c.organization_id),
 (nullif(btrim(coalesce(nullif(btrim(d.snapshot->'propertyInfo'->>'address_line1'),''),c.property_address)),'') IS NOT NULL
  AND nullif(btrim(coalesce(nullif(btrim(d.snapshot->'propertyInfo'->>'city'),''),c.property_city)),'') IS NOT NULL
  AND nullif(btrim(coalesce(nullif(btrim(d.snapshot->'propertyInfo'->>'state'),''),c.property_state)),'') IS NOT NULL
  AND nullif(btrim(coalesce(nullif(btrim(d.snapshot->'propertyInfo'->>'zip_code'),''),c.property_zip)),'') IS NOT NULL),
 (c.term_months IS NOT NULL AND c.term_months>=0 AND c.renewal_term_months IS NOT NULL AND c.renewal_term_months>0),
 (c.activated_at IS NOT NULL AND c.activated_at<=now()),
 EXISTS(SELECT 1 FROM public.security_monitoring_accounts a
   JOIN public.security_monitoring_providers p ON p.id=a.provider_id AND p.organization_id=a.organization_id
   WHERE a.contract_id=c.id AND a.organization_id=c.organization_id),
 (c.financing_monthly_cost_cents IS NOT NULL AND c.financing_monthly_cost_cents>=0)
 FROM public.security_contracts c
 CROSS JOIN LATERAL (SELECT CASE WHEN c.onboarding_original_snapshot IS NOT NULL
   THEN c.onboarding_original_snapshot->'document' ELSE c.onboarding_agreement_snapshot END AS snapshot) d
 CROSS JOIN LATERAL (SELECT
   coalesce(jsonb_typeof(d.snapshot)='object' AND d.snapshot ? 'term_months' AND d.snapshot ? 'monthly_price'
     AND nullif(btrim(d.snapshot->'template'->>'contract_terms'),'') IS NOT NULL,false) AS terms_recorded,
   coalesce(d.snapshot->>'paper_original_retained'='true',false) AS paper_recorded,
   coalesce(d.snapshot->>'paper_signature_date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$',false) AS paper_date_recorded,
   nullif(btrim(d.snapshot->>'signed_agreement_path'),'') AS paper_path) doc
 CROSS JOIN LATERAL (SELECT CASE WHEN c.onboarding_original_snapshot IS NOT NULL THEN
   coalesce(c.onboarding_original_snapshot->>'signature' LIKE 'data:image/png;base64,%'
     AND length(c.onboarding_original_snapshot->>'signature')>22
     AND nullif(btrim(c.onboarding_original_snapshot->>'signed_at'),'') IS NOT NULL,false)
   ELSE coalesce(c.customer_signature LIKE 'data:image/png;base64,%' AND length(c.customer_signature)>22
     AND c.customer_signature_date IS NOT NULL AND c.customer_signature_date<=now(),false) END AS electronic_recorded) sig
 WHERE c.organization_id=p_organization_id AND c.status='active'
   AND coalesce(c.agreement_type,'monitoring')='monitoring'
 ORDER BY c.id;
END $$;
REVOKE ALL ON FUNCTION public.monitoring_documentation_readiness(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.monitoring_documentation_readiness(uuid) TO authenticated;
