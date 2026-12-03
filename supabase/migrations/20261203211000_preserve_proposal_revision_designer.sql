-- Patch the installed revision function rather than replacing unrelated revision behavior.
DO $migration$
DECLARE definition text; updated text;
BEGIN
 SELECT pg_get_functiondef('public.create_proposal_revision(uuid,text,uuid)'::regprocedure) INTO definition;
 updated:=replace(definition,$old$    organization_id
  )
  SELECT
    company_id$old$,$new$    organization_id, designer_id
  )
  SELECT
    company_id$new$);
 IF updated=definition THEN RAISE EXCEPTION 'Unexpected proposal revision insert columns'; END IF;
 definition:=updated;
 updated:=replace(definition,$old$    organization_id
  FROM proposals
  WHERE id = p_proposal_id$old$,$new$    organization_id, designer_id
  FROM proposals
  WHERE id = p_proposal_id$new$);
 IF updated=definition THEN RAISE EXCEPTION 'Unexpected proposal revision source columns'; END IF;
 EXECUTE updated;
END;
$migration$;
