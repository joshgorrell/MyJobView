-- The transaction may have an established tax rate, an exemption, or a
-- dealer destination without a ZIP on the customer record.
CREATE OR REPLACE FUNCTION private.require_document_customer_zip()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE n jsonb := to_jsonb(NEW); o jsonb;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    o := to_jsonb(OLD);
    IF (n->>'organization_id', n->>'contact_id', n->>'customer_location_id')
       IS NOT DISTINCT FROM (o->>'organization_id', o->>'contact_id', o->>'customer_location_id') THEN
      RETURN NEW;
    END IF;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.contacts c
    WHERE c.id = nullif(n->>'contact_id','')::uuid
      AND c.organization_id = nullif(n->>'organization_id','')::uuid
  ) THEN
    RAISE EXCEPTION 'Customer must belong to the document organization' USING ERRCODE = '23514';
  END IF;
  IF n->>'customer_location_id' IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.customer_locations l
    WHERE l.id = (n->>'customer_location_id')::uuid
      AND l.customer_contact_id = (n->>'contact_id')::uuid
  ) THEN
    RAISE EXCEPTION 'Location must belong to the document customer' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
