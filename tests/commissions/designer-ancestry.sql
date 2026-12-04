BEGIN;
CREATE TEMP TABLE proposals(id int PRIMARY KEY, parent_proposal_id int, organization_id int);
INSERT INTO proposals VALUES (1,NULL,1),(2,1,1),(3,2,1),(4,5,1),(5,4,1),(6,7,1),(7,NULL,2),(8,99,1);
CREATE FUNCTION pg_temp.root_for(start_id int, tenant int) RETURNS int LANGUAGE sql AS $$
 WITH RECURSIVE ancestry AS (
 SELECT p.id,p.parent_proposal_id,ARRAY[p.id] AS visited FROM proposals p WHERE p.id=start_id AND p.organization_id=tenant
 UNION ALL
 SELECT p.id,p.parent_proposal_id,a.visited||p.id FROM ancestry a JOIN proposals p ON p.id=a.parent_proposal_id
 WHERE p.organization_id=tenant AND NOT p.id=ANY(a.visited)
 ) SELECT id FROM ancestry WHERE parent_proposal_id IS NULL;
$$;
DO $$ BEGIN
 IF pg_temp.root_for(1,1) IS DISTINCT FROM 1 OR pg_temp.root_for(3,1) IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'revision root mismatch'; END IF;
 IF pg_temp.root_for(4,1) IS NOT NULL OR pg_temp.root_for(6,1) IS NOT NULL OR pg_temp.root_for(8,1) IS NOT NULL OR pg_temp.root_for(7,1) IS NOT NULL THEN RAISE EXCEPTION 'invalid ancestry accepted'; END IF;
END $$;
ROLLBACK;
