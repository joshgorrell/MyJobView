-- Preserve the current RPC, including all later permission and routing changes.
DO $migration$
DECLARE
  definition text;
  updated text;
BEGIN
  SELECT pg_get_functiondef('public.get_flow_events(jsonb,bigint,integer)'::regprocedure) INTO definition;
  updated := regexp_replace(definition,
    '(order[[:space:]]+by[[:space:]]+e\.id[[:space:]]+desc[[:space:]]+limit)',
    'and (not coalesce((p_filters->>''viewed_only'')::boolean,false) or v.event_id is not null) \1',
    'i');
  IF updated = definition THEN
    RAISE EXCEPTION 'Flow RPC pagination predicate not found; review current function before migration';
  END IF;
  EXECUTE updated;
END;
$migration$;
