-- Optional, internal acquisition evidence review. Never edit the signed contract,
-- activate/deactivate service, make a legal determination, or affect billing.
CREATE TABLE private.monitoring_acquisition_reviews (
  revision bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  organization_id uuid NOT NULL,
  contract_id uuid NOT NULL REFERENCES public.security_contracts(id) ON DELETE CASCADE,
  evidence_token text NOT NULL CHECK (length(evidence_token)=64),
  holder_status text NOT NULL CHECK (holder_status IN ('dealer','third_party','shared','unknown')),
  assignment_status text NOT NULL CHECK (assignment_status IN ('permitted','consent_required','restricted','unknown')),
  equipment_status text NOT NULL CHECK (equipment_status IN ('customer','dealer','third_party','mixed','unknown')),
  evidence_reference text NOT NULL CHECK (length(btrim(evidence_reference)) BETWEEN 1 AND 300),
  reviewed_by uuid NOT NULL,
  reviewed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX monitoring_acquisition_reviews_contract_revision
  ON private.monitoring_acquisition_reviews (contract_id,organization_id,revision DESC);
-- The dependent review history is removed only if its contract is actually deleted.
ALTER TABLE private.monitoring_acquisition_reviews ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.monitoring_acquisition_reviews FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON SEQUENCE private.monitoring_acquisition_reviews_revision_seq FROM PUBLIC,anon,authenticated,service_role;

-- Reuse the signed-document presence check. Bind to preserved original terms and
-- signature (when present), the linked holder/contact, relevant contract terms,
-- and the paper object's metadata if applicable. Return only a revision token.
CREATE FUNCTION private.monitoring_acquisition_review_evidence(p_organization_id uuid)
RETURNS TABLE(contract_id uuid,evidence_token text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' SET timezone='UTC' AS $$
 SELECT r.contract_id,
   CASE WHEN r.signature_evidence IN ('electronic_document_recorded','paper_attachment_recorded')
   THEN encode(sha256(convert_to(jsonb_build_array(
     c.id,c.organization_id,c.contact_id,c.term_months,c.renewal_term_months,
     r.signature_evidence,
     coalesce(c.onboarding_original_snapshot,c.onboarding_agreement_snapshot),
     CASE WHEN c.onboarding_original_snapshot IS NULL THEN c.customer_signature END,
     CASE WHEN c.onboarding_original_snapshot IS NULL THEN extract(epoch FROM c.customer_signature_date) END,
     CASE WHEN r.signature_evidence='paper_attachment_recorded' THEN (
       SELECT jsonb_build_array(to_jsonb(o)->'id',to_jsonb(o)->'version',to_jsonb(o)->'updated_at') FROM storage.objects o
       WHERE o.bucket_id='security-signed-agreements'
         AND o.name= CASE WHEN c.onboarding_original_snapshot IS NOT NULL
           THEN c.onboarding_original_snapshot->'document'->>'signed_agreement_path'
           ELSE c.onboarding_agreement_snapshot->>'signed_agreement_path' END
       LIMIT 1
     ) END
   )::text,'UTF8')),'hex') END
 FROM public.monitoring_documentation_readiness(p_organization_id) r
 JOIN public.security_contracts c ON c.id=r.contract_id AND c.organization_id=p_organization_id
$$;
REVOKE ALL ON FUNCTION private.monitoring_acquisition_review_evidence(uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.monitoring_acquisition_review_status(p_organization_id uuid)
RETURNS TABLE(contract_id uuid,evidence_token text,review_revision text,review_status text,
  holder_status text,assignment_status text,equipment_status text,reviewed_at timestamptz,evidence_reference text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_admin boolean;
BEGIN
 IF NOT private.security_staff_access(p_organization_id,true) THEN
   RAISE EXCEPTION 'Contract Management permission is required' USING ERRCODE='42501';
 END IF;
 SELECT EXISTS(SELECT 1 FROM public.profiles p WHERE p.id=auth.uid() AND p.organization_id=p_organization_id
   AND p.is_active AND p.role='admin') INTO v_admin;
 RETURN QUERY
 SELECT e.contract_id,
   CASE WHEN v_admin THEN e.evidence_token END,
   CASE WHEN v_admin THEN last_review.revision::text END,
   CASE WHEN last_review.revision IS NOT NULL AND NOT current_review.matches THEN 'stale'
        WHEN current_review.matches THEN 'current'
        WHEN e.evidence_token IS NULL THEN 'missing_evidence'
        ELSE 'unreviewed' END,
   CASE WHEN current_review.matches THEN last_review.holder_status END,
   CASE WHEN current_review.matches THEN last_review.assignment_status END,
   CASE WHEN current_review.matches THEN last_review.equipment_status END,
   CASE WHEN current_review.matches THEN last_review.reviewed_at END,
   CASE WHEN v_admin AND current_review.matches THEN last_review.evidence_reference END
 FROM private.monitoring_acquisition_review_evidence(p_organization_id) e
 LEFT JOIN LATERAL (
   SELECT a.* FROM private.monitoring_acquisition_reviews a
   WHERE a.organization_id=p_organization_id AND a.contract_id=e.contract_id
   ORDER BY a.revision DESC LIMIT 1
 ) last_review ON true
 CROSS JOIN LATERAL (SELECT coalesce(last_review.evidence_token=e.evidence_token,false) AS matches) current_review
 ORDER BY e.contract_id;
END $$;
REVOKE ALL ON FUNCTION public.monitoring_acquisition_review_status(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.monitoring_acquisition_review_status(uuid) TO authenticated;

CREATE FUNCTION public.record_monitoring_acquisition_review(
 p_organization_id uuid,p_contract_id uuid,p_evidence_token text,p_expected_revision text,
 p_holder_status text,p_assignment_status text,p_equipment_status text,p_evidence_reference text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_token text; v_revision text;
BEGIN
 IF NOT private.security_staff_access(p_organization_id,true) OR NOT EXISTS(
   SELECT 1 FROM public.profiles p WHERE p.id=auth.uid() AND p.organization_id=p_organization_id
     AND p.is_active AND p.role='admin') THEN
   RAISE EXCEPTION 'Admin permission is required' USING ERRCODE='42501';
 END IF;
 IF p_holder_status IS NULL OR p_holder_status NOT IN ('dealer','third_party','shared','unknown')
   OR p_assignment_status IS NULL OR p_assignment_status NOT IN ('permitted','consent_required','restricted','unknown')
   OR p_equipment_status IS NULL OR p_equipment_status NOT IN ('customer','dealer','third_party','mixed','unknown')
   OR p_evidence_reference IS NULL OR length(btrim(p_evidence_reference)) NOT BETWEEN 1 AND 300 THEN
   RAISE EXCEPTION 'Valid review findings and an evidence reference are required' USING ERRCODE='22023';
 END IF;
 -- Serialize review writes for this agreement; never modify its terms.
 PERFORM 1 FROM public.security_contracts c WHERE c.id=p_contract_id AND c.organization_id=p_organization_id
   AND c.status='active' AND coalesce(c.agreement_type,'monitoring')='monitoring' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Active monitoring agreement unavailable' USING ERRCODE='42501'; END IF;
 SELECT e.evidence_token INTO v_token FROM private.monitoring_acquisition_review_evidence(p_organization_id) e
   WHERE e.contract_id=p_contract_id;
 IF v_token IS NULL OR p_evidence_token IS DISTINCT FROM v_token THEN
   RAISE EXCEPTION 'Signed evidence changed or is unavailable; refresh and review again' USING ERRCODE='40001';
 END IF;
 SELECT a.revision::text INTO v_revision FROM private.monitoring_acquisition_reviews a
   WHERE a.organization_id=p_organization_id AND a.contract_id=p_contract_id ORDER BY a.revision DESC LIMIT 1;
 IF p_expected_revision IS DISTINCT FROM v_revision THEN
   RAISE EXCEPTION 'Another review was recorded; refresh and review again' USING ERRCODE='40001';
 END IF;
 INSERT INTO private.monitoring_acquisition_reviews(organization_id,contract_id,evidence_token,holder_status,
   assignment_status,equipment_status,evidence_reference,reviewed_by)
 VALUES(p_organization_id,p_contract_id,v_token,p_holder_status,p_assignment_status,p_equipment_status,
   btrim(p_evidence_reference),auth.uid());
END $$;
REVOKE ALL ON FUNCTION public.record_monitoring_acquisition_review(uuid,uuid,text,text,text,text,text,text)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.record_monitoring_acquisition_review(uuid,uuid,text,text,text,text,text,text) TO authenticated;
